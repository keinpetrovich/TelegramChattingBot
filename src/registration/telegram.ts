// Telegram side of registration: the main menu, asking each question with the
// right buttons, review and submit, My Profile, Contact Admin, and admin tools.

import { Composer, GrammyError, InputFile, type Context } from "grammy";
import type { InlineKeyboardButton, InlineKeyboardMarkup, Message, ReplyKeyboardMarkup } from "grammy/types";
import type { CommunityLink } from "../config.ts";
import { splitMessage } from "../format.ts";
import {
  CONSENT,
  REVIEW,
  advance,
  answer,
  finishMulti,
  questionById,
  startRegistration,
  toggleOption,
  type RegistrationState,
  type StepResult,
} from "./flow.ts";
import type { Profile, ProfileStore } from "./profiles.ts";
import type { Question } from "./questions.ts";
import { formatAnswers, formatDate, toCsv } from "./summary.ts";

const SHARE_PHONE = "📱 Share my number";
const SKIP = "⏭ Skip";
const CANCEL = "✖ Cancel";
const REMOVE_KEYBOARD = { remove_keyboard: true } as const;
/** First line of every message sent to admins; replying to such a message reaches that user. */
const USER_TAG = /^🆔 User ID: (\d+)/;

type RegisterSession = { kind: "register"; state: RegistrationState; promptId?: number };
type ContactSession = { kind: "contact"; promptId?: number };
type Session = RegisterSession | ContactSession;

export interface RegistrationOptions {
  profiles: ProfileStore;
  adminIds: Set<number>;
  /** Where "Explore Opportunity" sends registered users. */
  community: CommunityLink;
}

export interface Registration {
  composer: Composer<Context>;
  showMenu(ctx: Context, intro?: string): Promise<void>;
}

// ---------- Small Telegram helpers ----------

const button = (text: string, data: string): InlineKeyboardButton => ({ text, callback_data: data });

function inline(rows: InlineKeyboardButton[][]): InlineKeyboardMarkup {
  return { inline_keyboard: rows.filter((row) => row.length > 0) };
}

function inRows<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}

const PHONE_KEYBOARD: ReplyKeyboardMarkup = {
  keyboard: [[{ text: SHARE_PHONE, request_contact: true }], [{ text: SKIP }, { text: CANCEL }]],
  resize_keyboard: true,
  one_time_keyboard: true,
  input_field_placeholder: "09171234567",
};

/** Sends text that may be longer than one Telegram message; buttons go on the last part. */
async function sendLong(ctx: Context, text: string, markup?: InlineKeyboardMarkup): Promise<Message.TextMessage> {
  const chunks = splitMessage(text);
  let last!: Message.TextMessage;
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    last = await ctx.reply(chunks[i], isLast && markup ? { reply_markup: markup } : undefined);
  }
  return last;
}

// Edits can fail harmlessly (message too old, unchanged, or not an inline keyboard).
async function removeButtons(ctx: Context, messageId: number | undefined): Promise<void> {
  if (messageId !== undefined) await ctx.api.editMessageReplyMarkup(ctx.chat!.id, messageId).catch(() => {});
}

async function replaceText(ctx: Context, messageId: number | undefined, text: string): Promise<void> {
  if (messageId !== undefined) await ctx.api.editMessageText(ctx.chat!.id, messageId, text).catch(() => {});
}

function promptText(q: Question): string {
  return q.optional ? `${q.prompt}\n\n(Optional – you can tap Skip.)` : q.prompt;
}

function pickedLabels(q: Question, state: RegistrationState): string {
  if (q.kind !== "multi") return "";
  const picked = state.answers[q.id];
  const keys = Array.isArray(picked) ? picked : [];
  return q.options.filter((o) => keys.includes(o.key)).map((o) => o.label).join(", ");
}

function questionButtons(q: Question, state: RegistrationState): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  if (q.kind === "choice") {
    rows.push(...inRows(q.options.map((label, i) => button(label, `ans:${q.id}:${i}`)), q.columns));
  }
  if (q.kind === "multi") {
    const picked = Array.isArray(state.answers[q.id]) ? (state.answers[q.id] as string[]) : [];
    q.options.forEach((o, i) => rows.push([button(`${picked.includes(o.key) ? "☑️" : "⬜"} ${o.label}`, `tog:${q.id}:${i}`)]));
    rows.push([button("✅ Done", `tog:${q.id}:done`)]);
  }
  rows.push([...(q.optional ? [button(SKIP, `ans:${q.id}:skip`)] : []), button(CANCEL, "reg:cancel")]);
  return inline(rows);
}

function telegramName(from: { first_name: string; last_name?: string }): string {
  return [from.first_name, from.last_name].filter(Boolean).join(" ");
}

function adminHeader(from: { id: number; first_name: string; last_name?: string; username?: string }): string {
  const handle = from.username ? ` (@${from.username})` : "";
  return `🆔 User ID: ${from.id}\n👤 Telegram: ${telegramName(from)}${handle}\n↩️ Reply to this message to answer them.`;
}

// ---------- The registration module ----------

export function createRegistration({ profiles, adminIds, community }: RegistrationOptions): Registration {
  const sessions = new Map<number, Session>();
  const composer = new Composer<Context>();
  const dm = composer.chatType("private");

  async function showMenu(ctx: Context, intro = "What would you like to do?"): Promise<void> {
    await ctx.reply(intro, {
      reply_markup: inline([
        [button("📝 Register", "menu:register")],
        [button("👤 My Profile", "menu:profile")],
        [button("💼 Explore Opportunity", "menu:explore")],
        [button("📞 Contact Admin", "menu:contact")],
      ]),
    });
  }

  /** Ends whatever the person was in the middle of; returns what it was. */
  async function endSession(ctx: Context): Promise<Session | undefined> {
    const session = sessions.get(ctx.from!.id);
    sessions.delete(ctx.from!.id);
    await removeButtons(ctx, session?.promptId);
    return session;
  }

  async function notifyAdmins(ctx: Context, text: string): Promise<number> {
    let delivered = 0;
    for (const adminId of adminIds) {
      try {
        for (const chunk of splitMessage(text)) await ctx.api.sendMessage(adminId, chunk);
        delivered++;
      } catch (error) {
        const reason = error instanceof GrammyError ? error.description : error;
        console.warn(`[admin] Could not message admin ${adminId} (they may need to /start the bot first):`, reason);
      }
    }
    return delivered;
  }

  // ----- Registration -----

  async function beginRegistration(ctx: Context): Promise<void> {
    await endSession(ctx);
    const existing = await profiles.get(ctx.from!.id);
    const session: RegisterSession = { kind: "register", state: startRegistration() };
    sessions.set(ctx.from!.id, session);

    const heading = existing
      ? "✏️ Update your registration\n\nYou're already registered. Your new answers will replace your current ones."
      : "📝 Registration";
    const message = await ctx.reply(
      `${heading}\n\nI'll ask a few questions about you and the support you need. ` +
        "It takes about 3–5 minutes, and optional questions can be skipped.\n\n" +
        "🔒 Your answers are saved by our team and used only to connect you with support. " +
        "You can view or delete them anytime under My Profile.\n\nDo you agree to continue?",
      { reply_markup: inline([[button("✅ I agree – let's start", "reg:agree")], [button(CANCEL, "reg:cancel")]]) },
    );
    session.promptId = message.message_id;
  }

  async function ask(ctx: Context, session: RegisterSession): Promise<void> {
    if (session.state.step === REVIEW) {
      const message = await sendLong(
        ctx,
        `📋 Please check your answers:\n\n${formatAnswers(session.state.answers)}\n\nIs everything correct?`,
        inline([[button("✅ Submit", "reg:submit")], [button("🔄 Start over", "reg:restart"), button(CANCEL, "reg:cancel")]]),
      );
      session.promptId = message.message_id;
      return;
    }
    const q = questionById(session.state.step)!;
    const message = await ctx.reply(promptText(q), {
      reply_markup: q.kind === "phone" ? PHONE_KEYBOARD : questionButtons(q, session.state),
    });
    session.promptId = message.message_id;
  }

  /** Acts on the outcome of an answer. `shown` is the picked option, echoed into the question message. */
  async function applyResult(ctx: Context, session: RegisterSession, result: StepResult, shown?: string): Promise<void> {
    if (result.status === "retry") {
      await ctx.reply(`⚠️ ${result.error}`);
      return;
    }
    const answered = questionById(session.state.step);
    if (answered && shown !== undefined) await replaceText(ctx, session.promptId, `${promptText(answered)}\n\n➡️ ${shown}`);
    else await removeButtons(ctx, session.promptId);

    if (result.status === "stop") {
      sessions.delete(ctx.from!.id);
      await ctx.reply(result.message, { reply_markup: REMOVE_KEYBOARD });
      await showMenu(ctx);
      return;
    }
    if (answered?.kind === "phone") await ctx.reply("👍 Got it.", { reply_markup: REMOVE_KEYBOARD });
    session.state = result.state;
    await ask(ctx, session);
  }

  async function cancel(ctx: Context): Promise<void> {
    const session = await endSession(ctx);
    const text =
      session?.kind === "register"
        ? "Registration cancelled. Nothing was saved or changed."
        : session?.kind === "contact"
          ? "Message cancelled."
          : "There's nothing to cancel.";
    await ctx.reply(text, { reply_markup: REMOVE_KEYBOARD });
    await showMenu(ctx);
  }

  async function submit(ctx: Context, session: RegisterSession): Promise<void> {
    const from = ctx.from!;
    sessions.delete(from.id);
    await removeButtons(ctx, session.promptId);

    const existing = await profiles.get(from.id);
    const now = new Date().toISOString();
    const profile: Profile = {
      version: 1,
      telegramId: from.id,
      telegramUsername: from.username ?? null,
      telegramName: telegramName(from),
      registeredAt: existing?.registeredAt ?? now,
      updatedAt: now,
      answers: session.state.answers,
    };
    await profiles.save(profile);

    await ctx.reply(
      existing
        ? "✅ Your registration has been updated. Thank you!"
        : `🎉 Thank you, ${from.first_name}! Your registration has been submitted.\n\n` +
            "Our team will review it and reach out to you here on Telegram or by phone.",
    );
    const title = existing ? "✏️ Registration updated" : "🆕 New registration";
    await notifyAdmins(ctx, `${adminHeader(from)}\n\n${title}\n\n${formatAnswers(profile.answers)}`);
    await showMenu(ctx);
  }

  // ----- My Profile -----

  async function showProfile(ctx: Context): Promise<void> {
    await endSession(ctx);
    const profile = await profiles.get(ctx.from!.id);
    if (!profile) {
      await ctx.reply("You haven't registered yet.", { reply_markup: inline([[button("📝 Register now", "menu:register")]]) });
      return;
    }
    const updated = profile.updatedAt !== profile.registeredAt ? `\n🗓 Last updated: ${formatDate(profile.updatedAt)}` : "";
    await sendLong(
      ctx,
      `👤 My Profile\n\n🆔 Telegram ID: ${profile.telegramId}\n\n${formatAnswers(profile.answers)}\n\n` +
        `🗓 Registered: ${formatDate(profile.registeredAt)}${updated}`,
      inline([[button("✏️ Update", "menu:register"), button("🗑 Delete my data", "prof:delete")]]),
    );
  }

  // ----- Explore Opportunity (registered users only) -----

  async function exploreOpportunity(ctx: Context): Promise<void> {
    await endSession(ctx);
    if (!(await profiles.get(ctx.from!.id))) {
      await ctx.reply(
        "💼 Explore Opportunity is only for registered users.\n\nPlease register first. It takes about 3–5 minutes.",
        { reply_markup: inline([[button("📝 Register now", "menu:register")]]) },
      );
      return;
    }
    await ctx.reply(
      `💼 Explore Opportunity\n\nOpportunities are shared in our community, ${community.label}. Tap below to open it.`,
      { reply_markup: inline([[{ text: `👉 Open ${community.label}`, url: community.url }]]) },
    );
  }

  // ----- Contact Admin -----

  async function beginContact(ctx: Context): Promise<void> {
    await endSession(ctx);
    if (adminIds.size === 0) {
      await ctx.reply("Sorry, contacting the admin isn't available yet.");
      return;
    }
    const session: ContactSession = { kind: "contact" };
    sessions.set(ctx.from!.id, session);
    const message = await ctx.reply(
      "📞 Contact Admin\n\nType your message and send it here. I'll pass it to our admin, and their reply will come to this chat.",
      { reply_markup: inline([[button(CANCEL, "contact:cancel")]]) },
    );
    session.promptId = message.message_id;
  }

  async function deliverToAdmin(ctx: Context, session: ContactSession, text: string): Promise<void> {
    if (text.length > 3500) {
      await ctx.reply("⚠️ That's a bit long. Please keep your message under 3,500 characters.");
      return;
    }
    const from = ctx.from!;
    const profile = await profiles.get(from.id);
    const registered = profile ? `📝 Registered as: ${String(profile.answers.fullName)}` : "📝 Not registered yet";
    const delivered = await notifyAdmins(ctx, `${adminHeader(from)}\n\n📩 Message from a user\n${registered}\n\n${text}`);

    sessions.delete(from.id);
    await removeButtons(ctx, session.promptId);
    await ctx.reply(
      delivered > 0
        ? "✅ Your message was sent to the admin. Their reply will appear here."
        : "Sorry, I couldn't reach the admin right now. Please try again later.",
    );
    await showMenu(ctx);
  }

  // ----- Button presses -----

  async function onButton(ctx: Context): Promise<string | void> {
    const [scope, a, b] = ctx.callbackQuery!.data!.split(":");
    const session = sessions.get(ctx.from!.id);

    if (scope === "menu") {
      if (a === "register") return beginRegistration(ctx);
      if (a === "profile") return showProfile(ctx);
      if (a === "explore") return exploreOpportunity(ctx);
      if (a === "contact") return beginContact(ctx);
      return;
    }

    if (scope === "contact") {
      if (session?.kind === "contact") return cancel(ctx);
      return "This has already ended.";
    }

    if (scope === "prof") {
      if (a === "delete") {
        await ctx.reply("Are you sure you want to delete your registration? This can't be undone.", {
          reply_markup: inline([[button("🗑 Yes, delete it", "prof:delete-yes"), button("Keep it", "prof:delete-no")]]),
        });
        return;
      }
      await removeButtons(ctx, ctx.callbackQuery!.message?.message_id);
      if (a === "delete-yes") {
        if (await profiles.delete(ctx.from!.id)) {
          await ctx.reply("🗑 Your registration has been deleted.");
          await notifyAdmins(ctx, `${adminHeader(ctx.from!)}\n\n🗑 This user deleted their registration.`);
        } else {
          await ctx.reply("There was no registration to delete.");
        }
      } else {
        await ctx.reply("OK, your registration was kept.");
      }
      await showMenu(ctx);
      return;
    }

    if (session?.kind !== "register") return "This registration has ended. Tap Register to start again.";
    const { state } = session;

    if (scope === "reg") {
      if (a === "cancel") return cancel(ctx);
      if (a === "agree" && state.step === CONSENT) {
        await removeButtons(ctx, session.promptId);
        session.state = advance(state);
        return ask(ctx, session);
      }
      if (a === "submit" && state.step === REVIEW) return submit(ctx, session);
      if (a === "restart" && state.step === REVIEW) {
        await removeButtons(ctx, session.promptId);
        session.state = advance(startRegistration());
        return ask(ctx, session);
      }
      return "This button is no longer active.";
    }

    if (state.step !== a) return "This question was already answered.";
    const q = questionById(a)!;

    if (scope === "ans") {
      if (b === "skip") return applyResult(ctx, session, answer(state, { type: "skip" }), "Skipped");
      const index = Number(b);
      const shown = q.kind === "choice" ? q.options[index] : undefined;
      return applyResult(ctx, session, answer(state, { type: "option", index }), shown);
    }

    if (scope === "tog") {
      if (b === "done") {
        const result = finishMulti(state);
        if (result.status === "retry") return result.error;
        return applyResult(ctx, session, result, pickedLabels(q, state));
      }
      session.state = toggleOption(state, Number(b));
      await ctx.editMessageReplyMarkup({ reply_markup: questionButtons(q, session.state) }).catch(() => {});
    }
  }

  // ---------- Handlers (order matters) ----------

  // An admin replying to a tagged message sends that reply to the user.
  dm.on("message", async (ctx, next) => {
    const replied = ctx.message.reply_to_message;
    const match = USER_TAG.exec(replied?.text ?? "");
    if (!adminIds.has(ctx.from.id) || replied?.from?.id !== ctx.me.id || !match) return next();
    const userId = Number(match[1]);
    try {
      await ctx.api.sendMessage(userId, "💬 Message from the admin (to reply, send /start and tap Contact Admin):");
      await ctx.api.copyMessage(userId, ctx.chat.id, ctx.message.message_id);
      await ctx.reply("✅ Delivered.", { reply_parameters: { message_id: ctx.message.message_id } });
    } catch (error) {
      await ctx.reply(`⚠️ Couldn't deliver it: ${error instanceof GrammyError ? error.description : String(error)}`);
    }
  });

  composer.chatType(["group", "supergroup"]).command(["start", "menu"], (ctx) =>
    ctx.reply("👋 To register, see your profile or contact the admin, please message me privately.", {
      reply_markup: inline([[{ text: "Open private chat", url: `https://t.me/${ctx.me.username}` }]]),
    }),
  );

  dm.command(["start", "menu", "help"], async (ctx) => {
    const previous = await endSession(ctx);
    if (previous?.kind === "register") {
      await ctx.reply("(Your unfinished registration was cancelled.)", { reply_markup: REMOVE_KEYBOARD });
    }
    await showMenu(
      ctx,
      `👋 Hi ${ctx.from.first_name}! Welcome to TalentChater.\n\n` +
        "I can register you for job, livelihood and assistance programs, show your profile, " +
        "show registered users where to explore opportunities, or pass a message to our admin.\n\n" +
        "What would you like to do?",
    );
  });

  dm.command("cancel", (ctx) => cancel(ctx));

  dm.command("myid", (ctx) => ctx.reply(`Your Telegram user ID is ${ctx.from.id}.`));

  dm.command("export", async (ctx) => {
    if (!adminIds.has(ctx.from.id)) {
      await ctx.reply("This command is only for admins.");
      return;
    }
    const all = await profiles.all();
    if (all.length === 0) {
      await ctx.reply("No registrations yet.");
      return;
    }
    const file = new InputFile(Buffer.from(toCsv(all), "utf8"), `registrations-${new Date().toISOString().slice(0, 10)}.csv`);
    await ctx.replyWithDocument(file, { caption: `📊 ${all.length} registration(s).` });
  });

  const SCOPES = new Set(["menu", "reg", "ans", "tog", "prof", "contact"]);
  dm.on("callback_query:data", async (ctx, next) => {
    if (!SCOPES.has(ctx.callbackQuery.data.split(":")[0])) return next();
    let notice: string | void = undefined;
    try {
      notice = await onButton(ctx);
    } finally {
      await ctx.answerCallbackQuery(notice ? { text: notice } : undefined).catch(() => {});
    }
  });

  dm.on("message:contact", async (ctx, next) => {
    const session = sessions.get(ctx.from.id);
    if (session?.kind !== "register" || questionById(session.state.step)?.kind !== "phone") return next();
    if (ctx.message.contact.user_id !== ctx.from.id) {
      await ctx.reply("⚠️ Please share your own number with the button below, or type it.");
      return;
    }
    await applyResult(ctx, session, answer(session.state, { type: "contact", phone: ctx.message.contact.phone_number }));
  });

  dm.on("message:text", async (ctx, next) => {
    const session = sessions.get(ctx.from.id);
    if (!session) return next();
    const text = ctx.message.text;
    if (text.startsWith("/")) {
      await ctx.reply("To stop, send /cancel. Otherwise, please answer the question above.");
      return;
    }
    if (session.kind === "contact") return deliverToAdmin(ctx, session, text);

    const step = session.state.step;
    if (step === CONSENT || step === REVIEW) {
      await ctx.reply("Please tap one of the buttons above.");
      return;
    }
    if (questionById(step)?.kind === "phone") {
      if (text === CANCEL) return cancel(ctx);
      if (text === SKIP) return applyResult(ctx, session, answer(session.state, { type: "skip" }));
    }
    await applyResult(ctx, session, answer(session.state, { type: "text", text }));
  });

  dm.on("message", async (ctx, next) => {
    if (!sessions.has(ctx.from.id)) return next();
    await ctx.reply("Please answer with a text message, or use the buttons above.");
  });

  return { composer, showMenu };
}

// Free-form AI chat with Claude. Only switched on when ANTHROPIC_API_KEY is set;
// it answers text messages that aren't part of registration or Contact Admin.

import Anthropic from "@anthropic-ai/sdk";
import { Composer, type Context } from "grammy";
import { ClaudeChat, type Message } from "./claude.ts";
import type { Config } from "./config.ts";
import { splitMessage } from "./format.ts";
import { HistoryStore } from "./history.ts";
import { KeyedQueue } from "./queue.ts";
import path from "node:path";

function chatKey(ctx: Context): string {
  return String(ctx.chat!.id);
}

/** Private messages are always for the bot; in groups it must be mentioned or replied to. */
function isAddressedToBot(ctx: Context): boolean {
  const message = ctx.message;
  if (!message || !ctx.chat) return false;
  if (ctx.chat.type === "private") return true;
  const text = (message.text ?? message.caption ?? "").toLowerCase();
  const mentioned = text.includes(`@${ctx.me.username}`.toLowerCase());
  const repliedToBot = message.reply_to_message?.from?.id === ctx.me.id;
  return mentioned || repliedToBot;
}

/** Shows "typing…" in the chat until the returned function is called. */
function keepTyping(ctx: Context): () => void {
  const ping = () => ctx.replyWithChatAction("typing").catch(() => {});
  void ping();
  const timer = setInterval(ping, 4500); // Telegram clears the indicator after ~5 seconds
  return () => clearInterval(timer);
}

async function sendText(ctx: Context, text: string): Promise<void> {
  // In groups, thread the answer under the message it responds to.
  const replyTo = ctx.chat?.type !== "private" ? ctx.message?.message_id : undefined;
  const chunks = splitMessage(text);
  for (let i = 0; i < chunks.length; i++) {
    await ctx.reply(
      chunks[i],
      i === 0 && replyTo !== undefined
        ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }
        : undefined,
    );
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError) {
    return "I'm a bit overwhelmed right now. Please try again in a minute.";
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return "I couldn't reach my brain just now. Please try again in a moment.";
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    console.error("[claude] The API key was rejected. Check ANTHROPIC_API_KEY in .env.");
    return "I'm not set up correctly right now. The bot owner needs to check the logs.";
  }
  return "Something went wrong on my side. Please try again — and if it keeps happening, send /reset.";
}

export function createClaudeChat(config: Config): Composer<Context> {
  const claude = new ClaudeChat({ model: config.model, effort: config.effort });
  const history = new HistoryStore(path.join(config.dataDir, "chats"), config.maxHistoryMessages);
  const queue = new KeyedQueue();
  const composer = new Composer<Context>();

  /** Runs work for a chat in the background, one task at a time per chat. */
  function enqueue(ctx: Context, task: () => Promise<void>): void {
    void queue.run(chatKey(ctx), async () => {
      try {
        await task();
      } catch (error) {
        console.error(`[chat] Failed to handle a message in chat ${chatKey(ctx)}:`, error);
        await ctx.reply(describeFailure(error)).catch(() => {});
      }
    });
  }

  /** The text to send to Claude, or null when the bot should stay quiet. */
  function promptFrom(ctx: Context): string | null {
    const message = ctx.message;
    if (!message?.text || !ctx.chat || !isAddressedToBot(ctx)) return null;
    if (ctx.chat.type === "private") return message.text;

    const text = message.text.replace(new RegExp(`@${ctx.me.username}`, "gi"), "").trim();
    if (!text) return null;
    const sender = message.from?.first_name ?? "Someone";
    return `${sender}: ${text}`;
  }

  async function respond(ctx: Context, prompt: string): Promise<void> {
    const stopTyping = keepTyping(ctx);
    try {
      const key = chatKey(ctx);
      const past = await history.load(key);
      const userMessage: Message = { role: "user", content: prompt };
      const result = await claude.reply(past, userMessage);

      if (result.kind === "refusal") {
        await sendText(ctx, "Sorry, that's not something I can help with. Want to talk about something else?");
        return;
      }
      if (result.kind === "empty") {
        await sendText(ctx, "Hmm, I lost my train of thought there. Could you say that again?");
        return;
      }

      await history.append(key, [userMessage, result.assistant]);
      await sendText(ctx, result.text);
    } finally {
      stopTyping();
    }
  }

  composer.command("reset", (ctx) => {
    enqueue(ctx, async () => {
      await history.clear(chatKey(ctx));
      await ctx.reply("Done — I've forgotten our chat. Fresh start! ✨");
    });
  });

  composer.on("message:text", (ctx, next) => {
    if (ctx.message.text.startsWith("/")) return next();
    const prompt = promptFrom(ctx);
    if (prompt === null) return next();
    enqueue(ctx, () => respond(ctx, prompt));
  });

  return composer;
}

import path from "node:path";
import { Bot, GrammyError, HttpError } from "grammy";
import type { BotCommand } from "grammy/types";
import { createClaudeChat } from "./chat.ts";
import { ConfigError, loadConfig, redactUri, type Config } from "./config.ts";
import { COLLECTION, MongoProfileStore, importJsonProfiles } from "./registration/mongo-profiles.ts";
import { FileProfileStore, type ProfileStore } from "./registration/profiles.ts";
import { createRegistration } from "./registration/telegram.ts";

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`Setup problem: ${error.message}`);
    process.exit(1);
  }
  throw error;
}

// ---------- Where registrations are saved ----------

const jsonDir = path.join(config.dataDir, "profiles");
let mongo: MongoProfileStore | undefined;
let profiles: ProfileStore;
if (config.mongoUri) {
  try {
    mongo = await MongoProfileStore.connect(config.mongoUri, config.mongoDb);
  } catch (error) {
    console.error(
      `Setup problem: could not connect to MongoDB at ${redactUri(config.mongoUri)}.\n` +
        "Check that MongoDB is running (on this PC: the \"MongoDB\" Windows service) and that MONGODB_URI is right.\n" +
        `Details: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
  const { imported, alreadyThere } = await importJsonProfiles(
    mongo,
    jsonDir,
    path.join(config.dataDir, "profiles-imported"),
  );
  if (imported + alreadyThere > 0) {
    console.log(
      `Copied ${imported} registration(s) from ${jsonDir} into MongoDB` +
        (alreadyThere ? ` (${alreadyThere} were already there)` : "") +
        `. The old files are in ${path.join(config.dataDir, "profiles-imported")}.`,
    );
  }
  profiles = mongo;
} else {
  profiles = new FileProfileStore(jsonDir);
}

const bot = new Bot(config.telegramToken);
const registration = createRegistration({ profiles, adminIds: config.adminIds, community: config.community });

// ---------- Access control ----------

bot.use(async (ctx, next) => {
  if (config.allowedUserIds.size === 0) return next();
  const userId = ctx.from?.id;
  if (userId !== undefined && (config.allowedUserIds.has(userId) || config.adminIds.has(userId))) return next();
  if (ctx.chat?.type === "private" && userId !== undefined) {
    await ctx.reply(`Sorry, this bot is private. (Your Telegram user ID is ${userId}.)`);
  }
});

// ---------- Handlers, in priority order ----------

// 1. Menu, registration, My Profile, Contact Admin and admin tools.
bot.use(registration.composer);

// 2. Free-form AI chat, when a Claude API key is set.
if (config.claudeEnabled) bot.use(createClaudeChat(config));

// 3. Anything else in a private chat: show the menu.
bot.chatType("private").on("message", (ctx) => registration.showMenu(ctx, "Please choose an option below 👇"));

bot.catch((err) => {
  const e = err.error;
  if (e instanceof GrammyError) console.error("[telegram] Request failed:", e.description);
  else if (e instanceof HttpError) console.error("[telegram] Could not reach Telegram:", e);
  else console.error("[telegram] Unexpected error:", e);
});

// ---------- Start ----------

try {
  await bot.init();
} catch (error) {
  if (error instanceof GrammyError && error.error_code === 401) {
    console.error("Setup problem: Telegram rejected TELEGRAM_BOT_TOKEN. Copy the token from @BotFather again.");
    process.exit(1);
  }
  throw error;
}

const commands: BotCommand[] = [
  { command: "start", description: "Main menu" },
  { command: "cancel", description: "Cancel what you're doing" },
  { command: "myid", description: "Show your Telegram user ID" },
];
if (config.claudeEnabled) commands.push({ command: "reset", description: "Clear the AI chat memory" });
await bot.api.setMyCommands(commands);
for (const adminId of config.adminIds) {
  // Admins also see /export in their command menu. Fails until that admin has opened the bot once.
  await bot.api
    .setMyCommands([...commands, { command: "export", description: "Download all registrations (CSV)" }], {
      scope: { type: "chat", chat_id: adminId },
    })
    .catch(() => console.warn(`[admin] Admin ${adminId} hasn't opened the bot yet; ask them to send it /start.`));
}

const stop = () => bot.stop();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

console.log(
  config.claudeEnabled
    ? `AI chat is on (${config.model}, effort: ${config.effort}).`
    : "AI chat is off (no ANTHROPIC_API_KEY); other messages get the menu.",
);
console.log(
  config.adminIds.size > 0
    ? `${config.adminIds.size} admin(s) set.`
    : "No ADMIN_IDS set: Contact Admin and new-registration alerts are off.",
);
console.log(
  mongo
    ? `Registrations are saved in MongoDB: database "${config.mongoDb}", collection "${COLLECTION}".`
    : `Registrations are saved as JSON files in ${jsonDir} (set MONGODB_URI to use MongoDB).`,
);
if (config.allowedUserIds.size > 0) {
  console.log(`Private mode: only ${config.allowedUserIds.size} allowed user(s) can use the bot.`);
}
try {
  await bot.start({
    onStart: (me) => console.log(`@${me.username} is online. Press Ctrl+C to stop.`),
  });
} finally {
  await mongo?.close();
}

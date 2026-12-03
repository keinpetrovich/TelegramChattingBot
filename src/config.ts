const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface Config {
  telegramToken: string;
  /** False when no Claude API key is set; the bot then sends a fixed reply. */
  claudeEnabled: boolean;
  model: string;
  effort: Effort;
  maxHistoryMessages: number;
  allowedUserIds: Set<number>;
  /** Telegram user IDs that receive Contact Admin messages and registration alerts. */
  adminIds: Set<number>;
  dataDir: string;
  /** When set, registrations are saved in MongoDB instead of JSON files. */
  mongoUri: string | undefined;
  mongoDb: string;
  /** Where "Explore Opportunity" sends registered users. */
  community: CommunityLink;
}

export interface CommunityLink {
  url: string;
  /** How the link is named in messages, like "@dogs_community". */
  label: string;
}

export class ConfigError extends Error {}

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function parseEffort(raw: string | undefined): Effort {
  if (raw === undefined) return "low";
  const effort = EFFORTS.find((e) => e === raw.toLowerCase());
  if (!effort) {
    throw new ConfigError(`CLAUDE_EFFORT must be one of: ${EFFORTS.join(", ")} (got "${raw}").`);
  }
  return effort;
}

function parsePositiveInt(name: string, fallback: number, min: number): number {
  const raw = env(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new ConfigError(`${name} must be a whole number >= ${min} (got "${raw}").`);
  }
  return value;
}

function parseUserIds(name: string): Set<number> {
  const ids = new Set<number>();
  for (const part of (env(name) ?? "").split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const id = Number(trimmed);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new ConfigError(`${name} must be comma-separated numeric Telegram user IDs (got "${trimmed}").`);
    }
    ids.add(id);
  }
  return ids;
}

function parseMongoUri(): string | undefined {
  const uri = env("MONGODB_URI");
  if (uri !== undefined && !/^mongodb(\+srv)?:\/\//.test(uri)) {
    throw new ConfigError('MONGODB_URI must start with "mongodb://" or "mongodb+srv://".');
  }
  return uri;
}

function parseDbName(): string {
  const name = env("MONGODB_DB") ?? "talentchater";
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(name)) {
    throw new ConfigError(`MONGODB_DB may only use letters, digits, "_" and "-" (got "${name}").`);
  }
  return name;
}

const TELEGRAM_USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

/**
 * Accepts "@name", "name", "t.me/name" or a full "https://t.me/..." link, including
 * private invite links ("https://t.me/+AbCd..."), which are shown as "our community".
 */
export function parseCommunityLink(raw: string): CommunityLink {
  const value = raw.trim();
  const link = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(.+)$/i.exec(value);
  const path = link ? link[1].replace(/\/+$/, "") : value.replace(/^@/, "");
  if (TELEGRAM_USERNAME.test(path)) return { url: `https://t.me/${path}`, label: `@${path}` };
  if (link && /^(\+|joinchat\/)[A-Za-z0-9_-]+$/.test(path)) return { url: `https://t.me/${path}`, label: "our community" };
  throw new ConfigError(
    `EXPLORE_COMMUNITY must be a Telegram username like @dogs_community or a t.me link (got "${raw}").`,
  );
}

/** Hides the password in a connection string before it is printed. */
export function redactUri(uri: string): string {
  return uri.replace(/\/\/[^@/]*@/, "//***@");
}

export function loadConfig(): Config {
  const telegramToken = env("TELEGRAM_BOT_TOKEN");
  if (!telegramToken) {
    throw new ConfigError(
      "TELEGRAM_BOT_TOKEN is not set. Copy .env.example to .env and paste the token @BotFather gave you.",
    );
  }
  return {
    telegramToken,
    claudeEnabled: env("ANTHROPIC_API_KEY") !== undefined || env("ANTHROPIC_AUTH_TOKEN") !== undefined,
    model: env("CLAUDE_MODEL") ?? "claude-opus-5-5",
    effort: parseEffort(env("CLAUDE_EFFORT")),
    maxHistoryMessages: parsePositiveInt("MAX_HISTORY_MESSAGES", 40, 4),
    allowedUserIds: parseUserIds("ALLOWED_USER_IDS"),
    adminIds: parseUserIds("ADMIN_IDS"),
    dataDir: env("DATA_DIR") ?? "data",
    mongoUri: parseMongoUri(),
    mongoDb: parseDbName(),
    community: parseCommunityLink(env("EXPLORE_COMMUNITY") ?? "@dogs_community"),
  };
}

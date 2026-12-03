import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { writeJsonAtomic } from "./storage.ts";

export type Message = Anthropic.Beta.BetaMessageParam;

interface StoredChat {
  version: 1;
  messages: Message[];
}

/**
 * Removes Claude's thinking blocks from assistant turns. Done whenever older
 * turns are cut off, because those blocks were produced with the full history
 * present and would no longer match the shortened one.
 */
function stripThinking(message: Message): Message {
  if (message.role !== "assistant" || typeof message.content === "string") return message;
  return {
    ...message,
    content: message.content.filter((block) => block.type !== "thinking" && block.type !== "redacted_thinking"),
  };
}

/**
 * Keeps the history from growing forever. Once it exceeds `max` messages, it is
 * cut back to the most recent half (starting on a user turn). Cutting in one big
 * step, rather than one message at a time, keeps the prompt cache warm between cuts.
 */
export function trimHistory(messages: Message[], max: number): Message[] {
  if (messages.length <= max) return messages;
  let start = messages.length - Math.max(2, Math.floor(max / 2));
  while (start < messages.length && messages[start].role !== "user") start++;
  return messages
    .slice(start)
    .map(stripThinking)
    .filter((m) => !Array.isArray(m.content) || m.content.length > 0);
}

/** Per-chat conversation memory, kept in memory and saved as one JSON file per chat. */
export class HistoryStore {
  readonly #dir: string;
  readonly #maxMessages: number;
  readonly #cache = new Map<string, Message[]>();

  constructor(dir: string, maxMessages: number) {
    this.#dir = dir;
    this.#maxMessages = maxMessages;
  }

  #file(chatId: string): string {
    return path.join(this.#dir, `${chatId}.json`);
  }

  async load(chatId: string): Promise<Message[]> {
    const cached = this.#cache.get(chatId);
    if (cached) return cached;

    let messages: Message[] = [];
    try {
      const stored = JSON.parse(await readFile(this.#file(chatId), "utf8")) as StoredChat;
      if (Array.isArray(stored.messages)) messages = stored.messages;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn(`[history] Could not read history for chat ${chatId}; starting fresh.`, error);
      }
    }
    this.#cache.set(chatId, messages);
    return messages;
  }

  async append(chatId: string, newMessages: Message[]): Promise<void> {
    const messages = trimHistory([...(await this.load(chatId)), ...newMessages], this.#maxMessages);
    this.#cache.set(chatId, messages);
    const stored: StoredChat = { version: 1, messages };
    await writeJsonAtomic(this.#file(chatId), stored);
  }

  async clear(chatId: string): Promise<void> {
    this.#cache.set(chatId, []);
    await rm(this.#file(chatId), { force: true });
  }
}

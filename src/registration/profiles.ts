import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { writeJsonAtomic } from "../storage.ts";
import type { Answers } from "./questions.ts";

export interface Profile {
  version: 1;
  telegramId: number;
  telegramUsername: string | null;
  telegramName: string;
  registeredAt: string;
  updatedAt: string;
  answers: Answers;
}

/** Where registrations are saved: MongoDB (see mongo-profiles.ts) or JSON files. */
export interface ProfileStore {
  get(telegramId: number): Promise<Profile | null>;
  save(profile: Profile): Promise<void>;
  /** Returns false when there was nothing to delete. */
  delete(telegramId: number): Promise<boolean>;
  /** Every saved registration, oldest first. */
  all(): Promise<Profile[]>;
}

/** Saved registrations, one JSON file per Telegram user. Used when MONGODB_URI is not set. */
export class FileProfileStore implements ProfileStore {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  pathFor(telegramId: number): string {
    return path.join(this.#dir, `${telegramId}.json`);
  }

  async get(telegramId: number): Promise<Profile | null> {
    try {
      return JSON.parse(await readFile(this.pathFor(telegramId), "utf8")) as Profile;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async save(profile: Profile): Promise<void> {
    await writeJsonAtomic(this.pathFor(profile.telegramId), profile);
  }

  async delete(telegramId: number): Promise<boolean> {
    const existed = (await this.get(telegramId)) !== null;
    await rm(this.pathFor(telegramId), { force: true });
    return existed;
  }

  async all(): Promise<Profile[]> {
    let names: string[];
    try {
      names = await readdir(this.#dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const profiles: Profile[] = [];
    for (const name of names) {
      if (!/^\d+\.json$/.test(name)) continue;
      try {
        profiles.push(JSON.parse(await readFile(path.join(this.#dir, name), "utf8")) as Profile);
      } catch (error) {
        console.warn(`[profiles] Skipping unreadable file ${name}:`, error);
      }
    }
    return profiles.sort((a, b) => a.registeredAt.localeCompare(b.registeredAt));
  }
}

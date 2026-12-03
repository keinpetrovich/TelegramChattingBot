import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { MongoClient, type Collection } from "mongodb";
import { FileProfileStore, type Profile, type ProfileStore } from "./profiles.ts";
import type { Answers } from "./questions.ts";

export const COLLECTION = "registrations";

/** How a registration looks in MongoDB. `_id` is the person's Telegram user ID. */
interface RegistrationDoc {
  _id: number;
  telegramName: string;
  telegramUsername: string | null;
  registeredAt: Date;
  updatedAt: Date;
  answers: Answers;
  version: 1;
}

function toDoc(p: Profile): RegistrationDoc {
  return {
    _id: p.telegramId,
    telegramName: p.telegramName,
    telegramUsername: p.telegramUsername,
    registeredAt: new Date(p.registeredAt),
    updatedAt: new Date(p.updatedAt),
    answers: p.answers,
    version: p.version,
  };
}

/** Dates are stored as real dates; this also copes with one edited into a string by hand. */
const iso = (value: Date | string): string => (value instanceof Date ? value.toISOString() : String(value));

function fromDoc(d: RegistrationDoc): Profile {
  return {
    version: 1,
    telegramId: d._id,
    telegramUsername: d.telegramUsername ?? null,
    telegramName: d.telegramName ?? "",
    registeredAt: iso(d.registeredAt),
    updatedAt: iso(d.updatedAt),
    answers: d.answers ?? {},
  };
}

/** Saved registrations, one document per Telegram user in the "registrations" collection. */
export class MongoProfileStore implements ProfileStore {
  readonly #client: MongoClient;
  readonly #registrations: Collection<RegistrationDoc>;

  private constructor(client: MongoClient, dbName: string) {
    this.#client = client;
    this.#registrations = client.db(dbName).collection<RegistrationDoc>(COLLECTION);
  }

  /** Connects and checks the server answers. Throws if MongoDB can't be reached within 5 seconds. */
  static async connect(uri: string, dbName: string): Promise<MongoProfileStore> {
    const client = new MongoClient(uri, { appName: "TalentChater", serverSelectionTimeoutMS: 5000 });
    try {
      await client.connect();
      await client.db(dbName).command({ ping: 1 });
      const store = new MongoProfileStore(client, dbName);
      // Also creates the collection, so it shows up in Compass before anyone registers.
      await store.#registrations.createIndex({ registeredAt: 1 });
      return store;
    } catch (error) {
      await client.close().catch(() => {});
      throw error;
    }
  }

  async get(telegramId: number): Promise<Profile | null> {
    const doc = await this.#registrations.findOne({ _id: telegramId });
    return doc ? fromDoc(doc) : null;
  }

  async save(profile: Profile): Promise<void> {
    const { _id, ...rest } = toDoc(profile);
    await this.#registrations.replaceOne({ _id }, rest, { upsert: true });
  }

  async delete(telegramId: number): Promise<boolean> {
    const result = await this.#registrations.deleteOne({ _id: telegramId });
    return result.deletedCount > 0;
  }

  async all(): Promise<Profile[]> {
    const docs = await this.#registrations.find().sort({ registeredAt: 1 }).toArray();
    return docs.map(fromDoc);
  }

  /** Saves the profile only if this person isn't in MongoDB yet. Returns whether it was saved. */
  async insertIfMissing(profile: Profile): Promise<boolean> {
    const { _id, ...rest } = toDoc(profile);
    const result = await this.#registrations.updateOne({ _id }, { $setOnInsert: rest }, { upsert: true });
    return result.upsertedCount === 1;
  }

  async close(): Promise<void> {
    await this.#client.close();
  }
}

/**
 * Copies registrations saved as JSON files (from before MongoDB was set up) into MongoDB.
 * Each file is then moved to `archiveDir` so it is copied only once. Someone already in
 * MongoDB keeps their MongoDB data.
 */
export async function importJsonProfiles(
  store: MongoProfileStore,
  fromDir: string,
  archiveDir: string,
): Promise<{ imported: number; alreadyThere: number }> {
  const files = new FileProfileStore(fromDir);
  const profiles = await files.all();
  let imported = 0;
  for (const profile of profiles) {
    if (await store.insertIfMissing(profile)) imported++;
    await mkdir(archiveDir, { recursive: true });
    const file = files.pathFor(profile.telegramId);
    await rename(file, path.join(archiveDir, path.basename(file))).catch((error: unknown) =>
      console.warn(`[profiles] Copied ${path.basename(file)} into MongoDB but couldn't move the file:`, error),
    );
  }
  return { imported, alreadyThere: profiles.length - imported };
}

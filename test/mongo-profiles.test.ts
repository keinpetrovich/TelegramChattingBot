// Runs against a real MongoDB server, in a throwaway database that is dropped afterwards:
//   $env:MONGODB_TEST_URI = "mongodb://localhost:27017"; npm.cmd test
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { MongoClient } from "mongodb";
import { COLLECTION, MongoProfileStore, importJsonProfiles } from "../src/registration/mongo-profiles.ts";
import type { Profile } from "../src/registration/profiles.ts";

const uri = process.env.MONGODB_TEST_URI;

function profile(id: number, name: string, at: string): Profile {
  return {
    version: 1,
    telegramId: id,
    telegramUsername: null,
    telegramName: name,
    registeredAt: at,
    updatedAt: at,
    answers: { fullName: name, age: 30, needs: ["employment", "financial"] },
  };
}

if (!uri) {
  test("MongoDB profile store", { skip: "set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run" }, () => {});
} else {
  describe("MongoDB profile store", () => {
    const dbName = `talentchater_test_${process.pid}_${Date.now()}`;
    let store: MongoProfileStore;
    let raw: MongoClient;

    before(async () => {
      store = await MongoProfileStore.connect(uri, dbName);
      raw = await MongoClient.connect(uri);
    });
    after(async () => {
      await raw?.db(dbName).dropDatabase();
      await raw?.close();
      await store?.close();
    });

    test("saves, reads, updates, lists and deletes", async () => {
      const later = profile(2, "Ben Reyes", "2026-11-28T05:00:00.000Z");
      const earlier = profile(1, "Ana Santos", "2026-11-27T05:00:00.000Z");
      await store.save(later);
      await store.save(earlier);
      assert.deepEqual(await store.get(1), earlier);
      assert.equal(await store.get(3), null);
      assert.deepEqual(
        (await store.all()).map((p) => p.telegramId),
        [1, 2],
        "oldest registration first",
      );

      const updated = { ...earlier, updatedAt: "2026-11-28T06:00:00.000Z", answers: { fullName: "Ana S. Santos" } };
      await store.save(updated);
      assert.deepEqual(await store.get(1), updated, "saving again replaces the old answers");

      assert.equal(await store.delete(1), true);
      assert.equal(await store.delete(1), false);
      assert.equal(await store.get(1), null);
      await store.delete(2);
    });

    test("uses the Telegram ID as _id and stores real dates", async () => {
      await store.save(profile(7, "Cora Lim", "2026-11-28T00:00:00.000Z"));
      const doc = await raw.db(dbName).collection<{ _id: number } & Record<string, any>>(COLLECTION).findOne({ _id: 7 });
      assert.ok(doc);
      assert.ok(doc.registeredAt instanceof Date && doc.updatedAt instanceof Date);
      assert.deepEqual(doc.answers.needs, ["employment", "financial"]);
      assert.deepEqual(Object.keys(doc).sort(), [
        "_id",
        "answers",
        "registeredAt",
        "telegramName",
        "telegramUsername",
        "updatedAt",
        "version",
      ]);
      await store.delete(7);
    });

    test("JSON files are copied once and never overwrite MongoDB data", async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "talentchater-import-"));
      const fromDir = path.join(dir, "profiles");
      const archiveDir = path.join(dir, "profiles-imported");
      try {
        await mkdir(fromDir);
        for (const p of [profile(101, "From File", "2026-11-01T00:00:00.000Z"), profile(102, "Old Name", "2026-11-02T00:00:00.000Z")]) {
          await writeFile(path.join(fromDir, `${p.telegramId}.json`), JSON.stringify(p));
        }
        await store.save(profile(102, "Newer In Mongo", "2026-11-02T00:00:00.000Z"));

        assert.deepEqual(await importJsonProfiles(store, fromDir, archiveDir), { imported: 1, alreadyThere: 1 });
        assert.equal((await store.get(101))?.telegramName, "From File");
        assert.equal((await store.get(102))?.telegramName, "Newer In Mongo");
        assert.deepEqual(await readdir(fromDir), [], "imported files are moved away");
        assert.deepEqual((await readdir(archiveDir)).sort(), ["101.json", "102.json"]);

        await store.delete(101);
        assert.deepEqual(await importJsonProfiles(store, fromDir, archiveDir), { imported: 0, alreadyThere: 0 });
        assert.equal(await store.get(101), null, "a deleted registration doesn't come back on the next start");
      } finally {
        await store.delete(102);
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
}

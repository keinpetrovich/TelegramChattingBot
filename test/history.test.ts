import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { HistoryStore, trimHistory, type Message } from "../src/history.ts";

const tmpDirs: string[] = [];
after(async () => {
  for (const dir of tmpDirs) await rm(dir, { recursive: true, force: true });
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "talentchater-test-"));
  tmpDirs.push(dir);
  return dir;
}

function exchange(i: number): Message[] {
  return [
    { role: "user", content: `question ${i}` },
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "", signature: `sig-${i}` },
        { type: "text", text: `answer ${i}` },
      ],
    },
  ];
}

test("history under the limit is left untouched, thinking included", () => {
  const messages = [...exchange(1), ...exchange(2)];
  assert.equal(trimHistory(messages, 10), messages);
});

test("history over the limit is cut to the recent half, starting on a user turn, without thinking", () => {
  const messages = Array.from({ length: 6 }, (_, i) => exchange(i)).flat(); // 12 messages
  const trimmed = trimHistory(messages, 10);

  assert.equal(trimmed.length, 5 - 1); // last 5 would start on an assistant turn, so 4 remain
  assert.equal(trimmed[0].role, "user");
  assert.equal(trimmed[0].content, "question 4");
  for (const m of trimmed) {
    if (Array.isArray(m.content)) {
      assert.ok(m.content.every((b) => b.type !== "thinking"), "thinking block survived trimming");
    }
  }
  assert.deepEqual(trimmed.at(-1), { role: "assistant", content: [{ type: "text", text: "answer 5" }] });
});

test("store persists, reloads, and clears a chat", async () => {
  const dir = await tempDir();
  const store = new HistoryStore(dir, 40);
  await store.append("42", exchange(1));

  const reloaded = new HistoryStore(dir, 40);
  assert.deepEqual(await reloaded.load("42"), exchange(1));
  assert.deepEqual(await reloaded.load("-100999"), [], "unknown chats start empty");

  await reloaded.clear("42");
  assert.deepEqual(await new HistoryStore(dir, 40).load("42"), []);
});

test("store writes valid JSON and applies the limit when appending", async () => {
  const dir = await tempDir();
  const store = new HistoryStore(dir, 4);
  for (let i = 0; i < 3; i++) await store.append("7", exchange(i));

  const saved = JSON.parse(await readFile(path.join(dir, "7.json"), "utf8"));
  assert.equal(saved.version, 1);
  assert.ok(saved.messages.length <= 4);
  assert.equal(saved.messages[0].role, "user");
});

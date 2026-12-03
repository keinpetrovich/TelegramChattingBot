import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { KeyedQueue } from "../src/queue.ts";

test("tasks for the same chat run one after another", async () => {
  const queue = new KeyedQueue();
  const log: string[] = [];
  const task = (name: string, ms: number) => async () => {
    log.push(`${name} start`);
    await sleep(ms);
    log.push(`${name} end`);
  };
  await Promise.all([queue.run("a", task("first", 30)), queue.run("a", task("second", 1))]);
  assert.deepEqual(log, ["first start", "first end", "second start", "second end"]);
});

test("different chats run in parallel", async () => {
  const queue = new KeyedQueue();
  const log: string[] = [];
  const slow = queue.run("a", async () => {
    await sleep(30);
    log.push("a");
  });
  const fast = queue.run("b", async () => {
    log.push("b");
  });
  await Promise.all([slow, fast]);
  assert.deepEqual(log, ["b", "a"]);
});

test("a failed task does not block the next one", async () => {
  const queue = new KeyedQueue();
  const failed = queue.run("a", async () => {
    throw new Error("boom");
  });
  let ran = false;
  const next = queue.run("a", async () => {
    ran = true;
  });
  await assert.rejects(failed);
  await next;
  assert.ok(ran);
});

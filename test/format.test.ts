import assert from "node:assert/strict";
import { test } from "node:test";
import { splitMessage } from "../src/format.ts";

test("short text stays in one piece", () => {
  assert.deepEqual(splitMessage("  hello there  "), ["hello there"]);
});

test("empty text produces no chunks", () => {
  assert.deepEqual(splitMessage("   "), []);
});

test("long text splits on paragraph breaks and every chunk fits", () => {
  const paragraph = "word ".repeat(150).trim(); // ~750 chars
  const text = Array.from({ length: 12 }, () => paragraph).join("\n\n");
  const chunks = splitMessage(text, 4000);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) assert.ok(chunk.length <= 4000, `chunk too long: ${chunk.length}`);
  assert.equal(chunks.join("\n\n"), text);
});

test("text without spaces is hard-cut without breaking emoji", () => {
  const text = "a".repeat(9) + "😀".repeat(10); // emoji are 2 UTF-16 units each
  const chunks = splitMessage(text, 10);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 10);
    assert.ok(!/[\uD800-\uDBFF]$/.test(chunk), "chunk ends with half an emoji");
  }
  assert.equal(chunks.join(""), text);
});

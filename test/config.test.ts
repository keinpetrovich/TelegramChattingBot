import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, parseCommunityLink, redactUri } from "../src/config.ts";

test("community links accept @name, name and t.me links", () => {
  const expected = { url: "https://t.me/dogs_community", label: "@dogs_community" };
  for (const raw of ["@dogs_community", "dogs_community", " t.me/dogs_community ", "https://t.me/dogs_community/"]) {
    assert.deepEqual(parseCommunityLink(raw), expected, raw);
  }
});

test("private invite links are kept as they are", () => {
  assert.deepEqual(parseCommunityLink("https://t.me/+AbC123_-x"), {
    url: "https://t.me/+AbC123_-x",
    label: "our community",
  });
});

test("anything else is rejected", () => {
  for (const raw of ["", "@ab", "dogs community", "https://example.com/dogs", "@1dogs", "javascript:alert(1)"]) {
    assert.throws(() => parseCommunityLink(raw), ConfigError, raw);
  }
});

test("passwords are hidden in printed MongoDB addresses", () => {
  assert.equal(redactUri("mongodb+srv://bot:s3cret@cluster0.x.mongodb.net/db"), "mongodb+srv://***@cluster0.x.mongodb.net/db");
  assert.equal(redactUri("mongodb://localhost:27017"), "mongodb://localhost:27017");
});

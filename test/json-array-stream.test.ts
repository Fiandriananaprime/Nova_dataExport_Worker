import test from "node:test";
import assert from "node:assert/strict";
import { createJsonArrayStream } from "../src/archive/json-array-stream.js";

async function* records(): AsyncGenerator<unknown> {
  yield { id: "1", name: "Product" };
  yield { id: "2", password_hash: "remove-me" };
}

test("serializes an async iterator to a valid JSON array without collecting all records", async () => {
  const chunks: string[] = [];
  for await (const chunk of createJsonArrayStream(records())) chunks.push(String(chunk));
  const parsed: unknown = JSON.parse(chunks.join(""));
  assert.deepEqual(parsed, [{ id: "1", name: "Product" }, { id: "2" }]);
});

test("writes an empty dataset as an empty JSON array", async () => {
  const chunks: string[] = [];
  for await (const chunk of createJsonArrayStream((async function* () {})())) chunks.push(String(chunk));
  assert.deepEqual(JSON.parse(chunks.join("")), []);
});

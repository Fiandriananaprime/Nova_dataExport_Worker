import test from "node:test";
import assert from "node:assert/strict";
import { parseExportRequestedEvent } from "../src/domain/export-event.js";

const validEvent = {
  eventId: "d1f0d1f0-1111-4111-8111-111111111111",
  eventType: "data.export.requested",
  exportId: "d2f0d2f0-2222-4222-8222-222222222222",
  userId: "d3f0d3f0-3333-4333-8333-333333333333",
  role: "BUYER",
  requestedAt: "2026-10-20T10:00:00.000Z"
};

test("accepts explicit BUYER role", () => {
  assert.equal(parseExportRequestedEvent(validEvent).role, "BUYER");
});

test("accepts explicit SELLER role", () => {
  assert.equal(parseExportRequestedEvent({ ...validEvent, role: "SELLER" }).role, "SELLER");
});

test("rejects missing, lowercase or unsupported role", () => {
  assert.throws(() => parseExportRequestedEvent({ ...validEvent, role: undefined }), /role must be exactly/);
  assert.throws(() => parseExportRequestedEvent({ ...validEvent, role: "seller" }), /role must be exactly/);
  assert.throws(() => parseExportRequestedEvent({ ...validEvent, role: "ADMIN" }), /role must be exactly/);
});

test("rejects non-UUID owner and export identifiers", () => {
  assert.throws(() => parseExportRequestedEvent({ ...validEvent, userId: "123" }), /userId must be a UUID/);
  assert.throws(() => parseExportRequestedEvent({ ...validEvent, exportId: "123" }), /exportId must be a UUID/);
});

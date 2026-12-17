import assert from "node:assert/strict";
import test from "node:test";
import grpc from "@grpc/grpc-js";
import { InternalExportClient } from "../src/clients/internal-export-client.js";
import type { AppConfig } from "../src/config/env.js";
import type { ExportRequestedEvent } from "../src/domain/export-event.js";
import type { DatasetDefinition } from "../src/domain/export-plan.js";

const config = {
  internalServiceToken: "test-internal-token",
  exportPageSize: 2,
  exportMaxPageBytes: 1024,
  exportMaxPagesPerDataset: 5,
  exportServiceTimeoutMs: 1000
} as AppConfig;
const event: ExportRequestedEvent = {
  eventId: "0ed7ad00-a111-4b54-a09e-111111111111",
  eventType: "data.export.requested",
  exportId: "0ed7ad00-a111-4b54-a09e-222222222222",
  userId: "0ed7ad00-a111-4b54-a09e-333333333333",
  role: "BUYER",
  requestedAt: "2026-12-16T00:00:00.000Z",
  correlationId: "trace-123"
};
const dataset: DatasetDefinition = {
  service: "user",
  key: "addresses",
  entryPath: "addresses.json",
  title: "Addresses",
  description: "Addresses",
  fields: []
};

function fakeClient(
  pages: Array<{ records: string[]; nextCursor: string }>,
  calls: Array<{ request: Record<string, unknown>; metadata: grpc.Metadata }>
) {
  return {
    GetDatasetPage(request: Record<string, unknown>, metadata: grpc.Metadata, _options: unknown, callback: (error: null, response: { records: string[]; nextCursor: string }) => void) {
      calls.push({ request, metadata });
      const response = pages.shift();
      assert.ok(response);
      callback(null, response);
      return {} as grpc.ClientUnaryCall;
    },
    close() {}
  };
}

test("streams gRPC pages using the same cursor and internal metadata", async () => {
  const calls: Array<{ request: Record<string, unknown>; metadata: grpc.Metadata }> = [];
  const client = new InternalExportClient(config, { debug() {} } as never, {
    user: fakeClient([
      { records: ['{"id":"a"}', '{"id":"b"}'], nextCursor: "cursor/2" },
      { records: ['{"id":"c"}'], nextCursor: "" }
    ], calls)
  } as never);

  const rows: unknown[] = [];
  for await (const row of client.streamDataset(event, dataset)) rows.push(row);

  assert.deepEqual(rows, [{ id: "a" }, { id: "b" }, { id: "c" }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.request.cursor, "");
  assert.equal(calls[1]!.request.cursor, "cursor/2");
  assert.equal(calls[0]!.request.userId, event.userId);
  assert.equal(calls[0]!.request.datasetKey, dataset.key);
  assert.equal(calls[0]!.metadata.get("x-internal-service-token")[0], config.internalServiceToken);
  assert.equal(calls[0]!.metadata.get("x-export-id")[0], event.exportId);
  assert.equal(calls[0]!.metadata.get("x-event-id")[0], event.eventId);
  assert.equal(calls[0]!.metadata.get("x-correlation-id")[0], event.correlationId);
  client.close();
});

test("fails on repeated cursors rather than looping", async () => {
  const calls: Array<{ request: Record<string, unknown>; metadata: grpc.Metadata }> = [];
  const client = new InternalExportClient(config, { debug() {} } as never, {
    user: fakeClient([
      { records: [], nextCursor: "same-cursor" },
      { records: [], nextCursor: "same-cursor" }
    ], calls)
  } as never);

  await assert.rejects(async () => {
    for await (const _row of client.streamDataset(event, dataset)) {}
  }, /repeated a pagination cursor/);
  assert.equal(calls.length, 2);
  client.close();
});

test("rejects pages exceeding the requested item or byte bounds", async () => {
  const countCalls: Array<{ request: Record<string, unknown>; metadata: grpc.Metadata }> = [];
  const countBoundClient = new InternalExportClient(config, { debug() {} } as never, {
    user: fakeClient([{ records: ["1", "2", "3"], nextCursor: "" }], countCalls)
  } as never);
  await assert.rejects(async () => {
    for await (const _row of countBoundClient.streamDataset(event, dataset)) {}
  }, /more than the requested page size/);
  countBoundClient.close();

  const byteCalls: Array<{ request: Record<string, unknown>; metadata: grpc.Metadata }> = [];
  const byteBoundClient = new InternalExportClient(
    { ...config, exportMaxPageBytes: 4 } as AppConfig,
    { debug() {} } as never,
    { user: fakeClient([{ records: ['{"id":"a"}'], nextCursor: "" }], byteCalls) } as never
  );
  await assert.rejects(async () => {
    for await (const _row of byteBoundClient.streamDataset(event, dataset)) {}
  }, /configured page size limit/);
  byteBoundClient.close();
});

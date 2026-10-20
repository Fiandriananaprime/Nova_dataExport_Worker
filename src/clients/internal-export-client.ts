import type { AppConfig } from "../config/env.js";
import type { ExportRequestedEvent } from "../domain/export-event.js";
import type { DatasetDefinition } from "../domain/export-plan.js";
import type { Logger } from "pino";

interface DatasetPage {
  items: unknown[];
  nextCursor?: string | null;
}

function parsePage(value: unknown): DatasetPage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Export endpoint returned a non-object page");
  }
  const page = value as Record<string, unknown>;
  if (!Array.isArray(page.items)) throw new Error("Export endpoint page must contain an items array");
  if (page.nextCursor !== undefined && page.nextCursor !== null && typeof page.nextCursor !== "string") {
    throw new Error("Export endpoint nextCursor must be a string or null");
  }
  return { items: page.items, ...(typeof page.nextCursor === "string" ? { nextCursor: page.nextCursor } : {}) };
}

export class InternalExportClient {
  constructor(private readonly config: AppConfig, private readonly logger: Logger) {}

  async *streamDataset(event: ExportRequestedEvent, dataset: DatasetDefinition): AsyncGenerator<unknown> {
    const baseUrl = this.config.serviceUrls[dataset.service];
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    let pageNumber = 0;

    while (true) {
      pageNumber += 1;
      if (pageNumber > this.config.exportMaxPagesPerDataset) {
        throw new Error(`Dataset ${dataset.key} exceeded EXPORT_MAX_PAGES_PER_DATASET`);
      }

      const url = new URL(
        `${baseUrl}/internal/data-export/v1/${event.role.toLowerCase()}/${encodeURIComponent(event.userId)}/${encodeURIComponent(dataset.key)}`
      );
      url.searchParams.set("limit", String(this.config.exportPageSize));
      if (cursor !== undefined) url.searchParams.set("cursor", cursor);

      const response = await fetch(url, {
        method: "GET",
        redirect: "error",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${this.config.internalServiceToken}`,
          "x-export-id": event.exportId,
          "x-event-id": event.eventId,
          ...(event.correlationId ? { "x-correlation-id": event.correlationId } : {})
        },
        signal: AbortSignal.timeout(this.config.exportServiceTimeoutMs)
      });

      if (!response.ok) {
        const status = response.status;
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Export endpoint ${dataset.service}/${dataset.key} returned HTTP ${status}`);
      }

      let page: DatasetPage;
      try { page = parsePage(await readJsonResponseBounded(response, this.config.exportMaxPageBytes)); }
      catch (error) { throw new Error(`Invalid page from ${dataset.service}/${dataset.key}: ${errorMessage(error)}`); }

      if (page.items.length > this.config.exportPageSize) {
        throw new Error(`Export endpoint ${dataset.service}/${dataset.key} returned more than the requested page size`);
      }
      this.logger.debug({ service: dataset.service, dataset: dataset.key, pageNumber, itemCount: page.items.length }, "Received export page");
      for (const item of page.items) yield item;

      const nextCursor = page.nextCursor;
      if (!nextCursor) break;
      if (nextCursor.length > 4096) throw new Error(`Export endpoint ${dataset.service}/${dataset.key} returned an oversized cursor`);
      if (seenCursors.has(nextCursor) || nextCursor === cursor) {
        throw new Error(`Export endpoint ${dataset.service}/${dataset.key} repeated a pagination cursor`);
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readJsonResponseBounded(response: Response, maxBytes: number): Promise<unknown> {
  if (!response.body) throw new Error("Export endpoint returned an empty HTTP body");
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      const chunk = Buffer.from(result.value);
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Export page exceeded configured limit of ${maxBytes} bytes`);
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, totalBytes).toString("utf8")) as unknown;
}

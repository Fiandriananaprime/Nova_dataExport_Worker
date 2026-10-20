import { Readable } from "node:stream";
import { sanitizeExportValue } from "../security/sanitize-record.js";

export function createJsonArrayStream(records: AsyncIterable<unknown>, onRecord?: () => void): Readable {
  async function* serialize(): AsyncGenerator<string> {
    let first = true;
    yield "[\n";
    for await (const record of records) {
      const safeRecord = sanitizeExportValue(record);
      yield `${first ? "" : ",\n"}${JSON.stringify(safeRecord)}`;
      first = false;
      onRecord?.();
    }
    yield "\n]\n";
  }
  return Readable.from(serialize(), { objectMode: false });
}

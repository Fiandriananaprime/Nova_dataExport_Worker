import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import { createRequire } from "node:module";
import type { AppConfig } from "../config/env.js";
import type { ExportRequestedEvent } from "../domain/export-event.js";
import type { DatasetDefinition, ServiceName } from "../domain/export-plan.js";
import type { Logger } from "pino";

interface DatasetPageRequest {
  role: string;
  userId: string;
  datasetKey: string;
  pageSize: number;
  cursor: string;
}

interface DatasetPageResponse {
  records: string[];
  nextCursor: string;
}

interface DatasetRpcClient {
  GetDatasetPage(
    request: DatasetPageRequest,
    metadata: grpc.Metadata,
    options: { deadline: Date },
    callback: (error: grpc.ServiceError | null, response: DatasetPageResponse) => void
  ): grpc.ClientUnaryCall;
  close(): void;
}

type DatasetRpcClients = Partial<Record<ServiceName, DatasetRpcClient>>;

const SERVICE_NAMES: readonly ServiceName[] = [
  "auth", "user", "product", "store", "order", "payment", "delivery", "admin", "notification"
];
const GRPC_MESSAGE_OVERHEAD_BYTES = 64 * 1024;
const require = createRequire(import.meta.url);

function createClients(config: AppConfig): Record<ServiceName, DatasetRpcClient> {
  const protoPath = require.resolve("@Fiandriananaprime/nova_grpc/proto/data-export.proto");
  const packageDefinition = protoLoader.loadSync(protoPath, { defaults: true, arrays: true });
  const grpcObject = grpc.loadPackageDefinition(packageDefinition);
  const dataExportPackage = grpcObject["dataexport"] as unknown as {
    DataExportService: new (
      address: string,
      credentials: grpc.ChannelCredentials,
      options: grpc.ClientOptions
    ) => DatasetRpcClient;
  };
  const maxReceiveMessageLength = config.exportMaxPageBytes + GRPC_MESSAGE_OVERHEAD_BYTES;

  return Object.fromEntries(SERVICE_NAMES.map((service) => [
    service,
    new dataExportPackage.DataExportService(
      config.serviceGrpcAddresses[service],
      grpc.credentials.createInsecure(),
      { "grpc.max_receive_message_length": maxReceiveMessageLength }
    )
  ])) as Record<ServiceName, DatasetRpcClient>;
}

export class InternalExportClient {
  private readonly clients: DatasetRpcClients;

  constructor(
    private readonly config: AppConfig,
    private readonly logger: Logger,
    clients?: DatasetRpcClients
  ) {
    this.clients = clients ?? createClients(config);
  }

  async *streamDataset(event: ExportRequestedEvent, dataset: DatasetDefinition): AsyncGenerator<unknown> {
    const client = this.clients[dataset.service];
    if (!client) throw new Error(`No gRPC DataExport client configured for ${dataset.service}`);

    let cursor = "";
    const seenCursors = new Set<string>();
    let pageNumber = 0;

    while (true) {
      pageNumber += 1;
      if (pageNumber > this.config.exportMaxPagesPerDataset) {
        throw new Error(`Dataset ${dataset.key} exceeded EXPORT_MAX_PAGES_PER_DATASET`);
      }

      const metadata = new grpc.Metadata();
      metadata.set("x-internal-service-token", this.config.internalServiceToken);
      metadata.set("x-export-id", event.exportId);
      metadata.set("x-event-id", event.eventId);
      if (event.correlationId) metadata.set("x-correlation-id", event.correlationId);

      const response = await getDatasetPage(client, {
        role: event.role,
        userId: event.userId,
        datasetKey: dataset.key,
        pageSize: this.config.exportPageSize,
        cursor
      }, metadata, new Date(Date.now() + this.config.exportServiceTimeoutMs));

      const records = parseRecords(response.records);
      if (records.length > this.config.exportPageSize) {
        throw new Error(`Export endpoint ${dataset.service}/${dataset.key} returned more than the requested page size`);
      }
      const pageBytes = response.records.reduce((total, record) => total + Buffer.byteLength(record, "utf8"), 0);
      if (pageBytes > this.config.exportMaxPageBytes) {
        throw new Error(`Export endpoint ${dataset.service}/${dataset.key} exceeded the configured page size limit`);
      }

      this.logger.debug({ service: dataset.service, dataset: dataset.key, pageNumber, itemCount: records.length }, "Received export page");
      for (const record of records) yield record;

      const nextCursor = response.nextCursor;
      if (typeof nextCursor !== "string") {
        throw new Error(`Export endpoint ${dataset.service}/${dataset.key} returned an invalid pagination cursor`);
      }
      if (!nextCursor) break;
      if (nextCursor.length > 4096) throw new Error(`Export endpoint ${dataset.service}/${dataset.key} returned an oversized cursor`);
      if (seenCursors.has(nextCursor) || nextCursor === cursor) {
        throw new Error(`Export endpoint ${dataset.service}/${dataset.key} repeated a pagination cursor`);
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  }

  close(): void {
    for (const client of Object.values(this.clients)) client?.close();
  }
}

function getDatasetPage(
  client: DatasetRpcClient,
  request: DatasetPageRequest,
  metadata: grpc.Metadata,
  deadline: Date
): Promise<DatasetPageResponse> {
  return new Promise((resolve, reject) => {
    client.GetDatasetPage(request, metadata, { deadline }, (error, response) => {
      if (error) {
        reject(new Error(`DataExport gRPC request failed: ${error.message}`));
        return;
      }
      resolve(response);
    });
  });
}

function parseRecords(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("DataExport gRPC response must contain records");
  return value.map((record) => {
    if (typeof record !== "string") throw new Error("DataExport gRPC records must be JSON strings");
    try {
      return JSON.parse(record) as unknown;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`DataExport gRPC record is invalid JSON: ${message}`);
    }
  });
}

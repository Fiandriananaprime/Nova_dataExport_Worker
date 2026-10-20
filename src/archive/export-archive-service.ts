import { createHash, randomUUID } from "node:crypto";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ZipArchive } from "archiver";
import type { AppConfig } from "../config/env.js";
import type { ExportRequestedEvent } from "../domain/export-event.js";
import { getExportPlan } from "../domain/export-plan.js";
import { InternalExportClient } from "../clients/internal-export-client.js";
import { ExportJobClient } from "../clients/export-job-client.js";
import { FirebaseStorageAdapter } from "../storage/firebase-storage.js";
import { createJsonArrayStream } from "./json-array-stream.js";
import { buildManifest, buildReadme } from "./manifest.js";
import type { Logger } from "pino";

export interface ArchiveUploadResult {
  storagePath: string;
  fileSizeBytes: number;
  sha256: string;
  expiresAt: string;
  datasetRecordCounts: Record<string, number>;
}

export class ExportArchiveService {
  constructor(
    private readonly config: AppConfig,
    private readonly storage: FirebaseStorageAdapter,
    private readonly dataClient: InternalExportClient,
    private readonly jobs: ExportJobClient,
    private readonly logger: Logger
  ) {}

  async buildAndUpload(event: ExportRequestedEvent): Promise<ArchiveUploadResult> {
    const datasets = getExportPlan(event.role);
    const generatedAt = new Date();
    const attemptId = randomUUID();
    const storagePath = `${this.config.storagePrefix}/${event.role.toLowerCase()}/${event.userId}/${event.exportId}/attempts/${attemptId}/nova-data-export.zip`;
    const archive = new ZipArchive({ zlib: { level: this.config.zipCompressionLevel }, forceUTC: true, forceZip64: true });
    const hash = createHash("sha256");
    let fileSizeBytes = 0;
    const recordCounts: Record<string, number> = {};
    const digestStream = new Transform({
      transform(chunk: Buffer | string, _encoding, callback) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        hash.update(buffer);
        fileSizeBytes += buffer.byteLength;
        callback(null, buffer);
      }
    });
    const uploadStream = this.storage.createArchiveWriteStream(storagePath, {
      exportId: event.exportId,
      userId: event.userId,
      role: event.role
    }, 8 * 1024 * 1024);

    const uploadPipeline = pipeline(archive, digestStream, uploadStream);
    let uploadFinalized = false;
    void uploadPipeline.catch(() => undefined);
    const pipelineGuard = uploadPipeline.then(
      () => { throw new Error("Archive upload pipeline ended before archive finalization"); },
      (error: unknown) => { throw error; }
    );
    void pipelineGuard.catch(() => undefined);
    try {
      archive.append(buildReadme(event, generatedAt), { name: "README.txt", date: generatedAt });
      archive.append(JSON.stringify(buildManifest(event, datasets, generatedAt), null, 2), { name: "manifest.json", date: generatedAt });

      for (let index = 0; index < datasets.length; index += 1) {
        const dataset = datasets[index]!;
        const progressPercent = Math.min(90, Math.floor(((index + 1) / datasets.length) * 90));
        await this.jobs.update(event, {
          status: "UPLOADING",
          stage: `exporting:${dataset.service}/${dataset.key}`,
          progressPercent
        });

        recordCounts[dataset.entryPath] = 0;
        const stream = createJsonArrayStream(
          this.dataClient.streamDataset(event, dataset),
          () => { recordCounts[dataset.entryPath] = (recordCounts[dataset.entryPath] ?? 0) + 1; }
        );
        stream.once("error", (streamError: Error) => archive.destroy(streamError));
        await Promise.race([appendAndWaitForEntry(archive, stream, dataset.entryPath, generatedAt), pipelineGuard]);
        this.logger.debug({ exportId: event.exportId, role: event.role, service: dataset.service, dataset: dataset.key, recordCount: recordCounts[dataset.entryPath] }, "Export dataset streamed into archive");
      }

      await this.jobs.update(event, { status: "UPLOADING", stage: "finalizing-archive", progressPercent: 95 });
      archive.append(JSON.stringify({
        generatedAt: generatedAt.toISOString(),
        role: event.role,
        totalRecords: Object.values(recordCounts).reduce((sum, count) => sum + count, 0),
        datasets: Object.entries(recordCounts).map(([path, count]) => ({ path, recordCount: count }))
      }, null, 2) + "\n", { name: "dataset-summary.json", date: generatedAt });
      await archive.finalize();
      await uploadPipeline;
      uploadFinalized = true;

      const expiresAt = new Date(Date.now() + this.config.exportTtlHours * 60 * 60 * 1000).toISOString();
      await this.storage.updateCustomMetadata(storagePath, {
        exportId: event.exportId,
        userId: event.userId,
        role: event.role,
        expiresAt
      });
      const sha256 = hash.digest("hex");
      const result: ArchiveUploadResult = { storagePath, fileSizeBytes, sha256, expiresAt, datasetRecordCounts: { ...recordCounts } };
      await this.jobs.update(event, {
        status: "COMPLETED",
        stage: "completed",
        progressPercent: 100,
        storagePath,
        fileSizeBytes,
        sha256,
        expiresAt
      });
      this.logger.info({ exportId: event.exportId, role: event.role, fileSizeBytes, datasetCount: datasets.length, sha256 }, "Data export completed");
      return result;
    } catch (error) {
      if (!uploadFinalized) {
        archive.abort();
        archive.destroy();
        uploadStream.destroy();
        await uploadPipeline.catch(() => undefined);
        await this.storage.delete(storagePath).catch((cleanupError: unknown) => {
          this.logger.warn({ exportId: event.exportId, err: cleanupError }, "Could not clean up failed export object");
        });
      } else {
        // The completion PATCH may have committed even if its response was lost; retain the object for safe retry/reconciliation.
        this.logger.error({ exportId: event.exportId, role: event.role }, "ZIP upload finalized but a post-upload step failed; retaining object instead of risking a completed job pointing to a deleted ZIP");
      }
      throw error;
    }
  }
}

function appendAndWaitForEntry(archive: ZipArchive, source: Readable, name: string, date: Date): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      archive.off("entry", onEntry);
      archive.off("error", onError);
    };
    const onEntry = (entry: { name?: string }) => {
      if (entry.name !== name) return;
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    archive.on("entry", onEntry);
    archive.on("error", onError);
    archive.append(source, { name, date });
  });
}

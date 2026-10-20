import type { ExportRequestedEvent } from "../domain/export-event.js";
import { ExportJobClient } from "../clients/export-job-client.js";
import { ExportArchiveService } from "../archive/export-archive-service.js";
import type { Logger } from "pino";

export class ProcessExportJob {
  constructor(private readonly jobs: ExportJobClient, private readonly archive: ExportArchiveService, private readonly logger: Logger) {}

  async execute(event: ExportRequestedEvent): Promise<"completed" | "skipped" | "deferred"> {
    const claim = await this.jobs.claim(event);
    if (claim === "TERMINAL") {
      this.logger.info({ exportId: event.exportId, role: event.role }, "Export is already completed or terminal; skipping duplicate message");
      return "skipped";
    }
    if (claim === "LEASE_ACTIVE") {
      this.logger.debug({ exportId: event.exportId, role: event.role }, "Another worker currently holds the job lease; deferring this duplicate");
      return "deferred";
    }

    const leaseHeartbeat = setInterval(() => {
      void this.jobs.renewLease(event).catch((error: unknown) => {
        this.logger.warn({ exportId: event.exportId, role: event.role, err: error }, "Could not renew export job lease");
      });
    }, 15_000);
    leaseHeartbeat.unref();

    try {
      await this.jobs.update(event, { status: "PROCESSING", stage: "starting", progressPercent: 0 });
      await this.archive.buildAndUpload(event);
      return "completed";
    } catch (error) {
      this.logger.error({ exportId: event.exportId, role: event.role, err: error }, "Export job failed");
      throw error;
    } finally {
      clearInterval(leaseHeartbeat);
    }
  }
}

import "dotenv/config";
import { loadConfig } from "../config/env.js";
import { createLogger } from "../observability/logger.js";
import { ExportJobClient } from "../clients/export-job-client.js";
import { createFirebaseStorage } from "../storage/firebase-storage.js";

const config = loadConfig();
const logger = createLogger(config.logLevel);
const jobs = new ExportJobClient(config);
const storage = createFirebaseStorage(config);
const storageRoot = `${config.storagePrefix}/`;

const expiredJobs = await jobs.listExpired(new Date(), config.cleanupBatchSize);
let deleted = 0;
let failures = 0;

for (const job of expiredJobs) {
  const expectedOwnerPrefix = `${config.storagePrefix}/${job.role.toLowerCase()}/${job.userId}/${job.exportId}/attempts/`;
  const relativeAttemptPath = job.storagePath.startsWith(expectedOwnerPrefix)
    ? job.storagePath.slice(expectedOwnerPrefix.length).split("/")
    : [];
  const validAttemptPath = relativeAttemptPath.length === 2
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(relativeAttemptPath[0] ?? "")
    && relativeAttemptPath[1] === "nova-data-export.zip";
  if (!job.storagePath.startsWith(storageRoot) || !validAttemptPath || job.storagePath.includes("..") || job.storagePath.includes("\\") || job.storagePath.startsWith("/")) {
    failures += 1;
    logger.error({ exportId: job.exportId }, "Refusing to delete export object outside configured prefix");
    continue;
  }
  if (Date.parse(job.expiresAt) > Date.now()) continue;

  try {
    await storage.delete(job.storagePath);
    await jobs.update({
      eventId: job.exportId,
      eventType: "data.export.requested",
      exportId: job.exportId,
      userId: job.userId,
      role: job.role,
      requestedAt: new Date().toISOString()
    }, { status: "EXPIRED", stage: "expired", progressPercent: 100 });
    deleted += 1;
  } catch (error) {
    failures += 1;
    logger.error({ exportId: job.exportId, err: error }, "Failed to remove expired export");
  }
}

logger.info({ found: expiredJobs.length, deleted, failures }, "Expired export cleanup completed");
if (failures > 0) process.exitCode = 1;

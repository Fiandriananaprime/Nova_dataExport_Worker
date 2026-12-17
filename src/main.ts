import "dotenv/config";
import { loadConfig } from "./config/env.js";
import { createLogger } from "./observability/logger.js";
import { InternalExportClient } from "./clients/internal-export-client.js";
import { ExportJobClient } from "./clients/export-job-client.js";
import { createFirebaseStorage } from "./storage/firebase-storage.js";
import { ExportArchiveService } from "./archive/export-archive-service.js";
import { ProcessExportJob } from "./application/process-export-job.js";
import { RabbitMqExportConsumer } from "./consumers/rabbitmq-export-consumer.js";

const config = loadConfig();
const logger = createLogger(config.logLevel);
const storage = createFirebaseStorage(config);
const jobs = new ExportJobClient(config);
const internalExportClient = new InternalExportClient(config, logger);
const archiveService = new ExportArchiveService(config, storage, internalExportClient, jobs, logger);
const processor = new ProcessExportJob(jobs, archiveService, logger);
const consumer = new RabbitMqExportConsumer(config, processor, jobs, logger);

let shutdownStarted = false;
async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) return;
  shutdownStarted = true;
  logger.info({ signal }, "Shutdown requested");
  try {
    await consumer.stop();
    internalExportClient.close();
    process.exitCode = 0;
  } catch (error) {
    logger.error({ err: error }, "Graceful shutdown failed");
    internalExportClient.close();
    process.exitCode = 1;
  }
}

process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });

try {
  await consumer.start();
} catch (error) {
  logger.fatal({ err: error }, "Worker startup failed");
  internalExportClient.close();
  process.exitCode = 1;
}

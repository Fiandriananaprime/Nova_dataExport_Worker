import { hostname } from "node:os";
import { randomUUID } from "node:crypto";

export interface AppConfig {
  nodeEnv: string;
  logLevel: string;
  workerInstanceId: string;
  rabbitmqUrl: string;
  exchange: string;
  mainQueue: string;
  retryQueue: string;
  deadLetterQueue: string;
  requestedRoutingKey: string;
  retryRoutingKey: string;
  deadRoutingKey: string;
  retryDelayMs: number;
  maxRetries: number;
  prefetch: number;
  heartbeatSeconds: number;
  exportJobsBaseUrl: string;
  internalServiceToken: string;
  exportApiTimeoutMs: number;
  exportServiceTimeoutMs: number;
  exportPageSize: number;
  exportMaxPageBytes: number;
  exportMaxPagesPerDataset: number;
  exportTtlHours: number;
  storagePrefix: string;
  zipCompressionLevel: number;
  firebaseStorageBucket: string;
  firebaseServiceAccountJson?: string;
  cleanupBatchSize: number;
  serviceUrls: Record<"auth" | "user" | "product" | "store" | "order" | "payment" | "delivery" | "admin" | "notification", string>;
}

function nonEmpty(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value.trim() === "") throw new Error(`Missing required environment variable: ${name}`);
  return value.trim();
}

function positiveInteger(name: string, fallback: number, min = 1): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min) throw new Error(`${name} must be an integer >= ${min}`);
  return value;
}

function boundedInteger(name: string, fallback: number, min: number, max: number): number {
  const value = positiveInteger(name, fallback, min);
  if (value > max) throw new Error(`${name} must be <= ${max}`);
  return value;
}

function baseUrl(name: string, fallback: string): string {
  const raw = nonEmpty(name, fallback);
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`${name} must be an absolute URL`); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${name} must use HTTP or HTTPS`);
  return url.toString().replace(/\/$/, "");
}

function storagePrefix(): string {
  const prefix = nonEmpty("EXPORT_STORAGE_PREFIX", "data-exports").replace(/^\/+|\/+$/g, "");
  const segments = prefix.split("/");
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(prefix) || segments.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error("EXPORT_STORAGE_PREFIX must be a safe relative object-key prefix without dot segments");
  }
  return prefix;
}

export function loadConfig(): AppConfig {
  const firebaseServiceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (firebaseServiceAccountJson) {
    try { JSON.parse(firebaseServiceAccountJson); } catch { throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON must be valid JSON"); }
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? "development",
    logLevel: process.env.LOG_LEVEL ?? "info",
    workerInstanceId: process.env.WORKER_INSTANCE_ID?.trim() || `${hostname()}-${randomUUID()}`,
    rabbitmqUrl: nonEmpty("RABBITMQ_URL"),
    exchange: nonEmpty("RABBITMQ_EXCHANGE", "nova.data-export"),
    mainQueue: nonEmpty("RABBITMQ_QUEUE", "nova.data-export.requested"),
    retryQueue: nonEmpty("RABBITMQ_RETRY_QUEUE", "nova.data-export.retry"),
    deadLetterQueue: nonEmpty("RABBITMQ_DLQ", "nova.data-export.dlq"),
    requestedRoutingKey: nonEmpty("RABBITMQ_REQUESTED_ROUTING_KEY", "data.export.requested"),
    retryRoutingKey: nonEmpty("RABBITMQ_RETRY_ROUTING_KEY", "data.export.retry"),
    deadRoutingKey: nonEmpty("RABBITMQ_DEAD_ROUTING_KEY", "data.export.dead"),
    retryDelayMs: positiveInteger("RABBITMQ_RETRY_DELAY_MS", 30_000),
    maxRetries: boundedInteger("RABBITMQ_MAX_RETRIES", 5, 0, 50),
    prefetch: boundedInteger("RABBITMQ_PREFETCH", 1, 1, 100),
    heartbeatSeconds: positiveInteger("RABBITMQ_HEARTBEAT_SECONDS", 30),
    exportJobsBaseUrl: baseUrl("EXPORT_JOBS_BASE_URL", "http://export:3010"),
    internalServiceToken: nonEmpty("INTERNAL_SERVICE_TOKEN"),
    exportApiTimeoutMs: positiveInteger("EXPORT_API_TIMEOUT_MS", 10_000),
    exportServiceTimeoutMs: positiveInteger("EXPORT_SERVICE_TIMEOUT_MS", 30_000),
    exportPageSize: boundedInteger("EXPORT_PAGE_SIZE", 100, 1, 500),
    exportMaxPageBytes: boundedInteger("EXPORT_MAX_PAGE_BYTES", 16 * 1024 * 1024, 1024, 128 * 1024 * 1024),
    exportMaxPagesPerDataset: positiveInteger("EXPORT_MAX_PAGES_PER_DATASET", 100_000),
    exportTtlHours: positiveInteger("EXPORT_TTL_HOURS", 24),
    storagePrefix: storagePrefix(),
    zipCompressionLevel: boundedInteger("EXPORT_ZIP_COMPRESSION_LEVEL", 6, 0, 9),
    firebaseStorageBucket: nonEmpty("FIREBASE_STORAGE_BUCKET"),
    ...(firebaseServiceAccountJson ? { firebaseServiceAccountJson } : {}),
    cleanupBatchSize: boundedInteger("EXPORT_CLEANUP_BATCH_SIZE", 100, 1, 1000),
    serviceUrls: {
      auth: baseUrl("AUTH_SERVICE_URL", "http://auth:3001"),
      user: baseUrl("USER_SERVICE_URL", "http://user:3002"),
      product: baseUrl("PRODUCT_SERVICE_URL", "http://product:3003"),
      store: baseUrl("STORE_SERVICE_URL", "http://store:3004"),
      order: baseUrl("ORDER_SERVICE_URL", "http://order:3005"),
      payment: baseUrl("PAYMENT_SERVICE_URL", "http://payment:3006"),
      delivery: baseUrl("DELIVERY_SERVICE_URL", "http://delivery:3007"),
      admin: baseUrl("ADMIN_SERVICE_URL", "http://admin:3008"),
      notification: baseUrl("NOTIFICATION_SERVICE_URL", "http://notification:3009")
    }
  };
}

import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import { connect, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from "amqplib";
import type { AppConfig } from "../config/env.js";
import { parseExportRequestedEvent, type ExportRequestedEvent } from "../domain/export-event.js";
import { ExportJobClient } from "../clients/export-job-client.js";
import { ProcessExportJob } from "../application/process-export-job.js";
import { assertRabbitTopology } from "./rabbitmq-topology.js";
import type { Logger } from "pino";

interface ErrorEnvelope {
  eventType: "data.export.requested";
  failedAt: string;
  errorCode: string;
  errorMessage: string;
  originalBody: unknown;
}

export class RabbitMqExportConsumer {
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;
  private stopping = false;
  private consumerTag?: string;
  private readonly inFlightHandlers = new Set<Promise<void>>();

  constructor(
    private readonly config: AppConfig,
    private readonly processor: ProcessExportJob,
    private readonly jobs: ExportJobClient,
    private readonly logger: Logger
  ) {}

  async start(): Promise<void> {
    const brokerUrl = new URL(this.config.rabbitmqUrl);
    brokerUrl.searchParams.set("heartbeat", String(this.config.heartbeatSeconds));
    this.connection = await connect(brokerUrl.toString());
    this.channel = await this.connection.createConfirmChannel();
    this.channel.on("error", (error: unknown) => this.logger.error({ err: error }, "RabbitMQ channel error"));
    this.connection.on("error", (error: unknown) => this.logger.error({ err: error }, "RabbitMQ connection error"));
    this.connection.on("close", () => {
      if (!this.stopping) {
        this.logger.fatal("RabbitMQ connection closed unexpectedly; container restart will recover the consumer");
        process.exitCode = 1;
        void this.stop();
      }
    });
    await assertRabbitTopology(this.channel, this.config);
    await this.channel.prefetch(this.config.prefetch);
    const consumer = await this.channel.consume(this.config.mainQueue, (message) => {
      if (!message || !this.channel) return;
      let handler!: Promise<void>;
      handler = this.handleMessage(message)
        .catch((error: unknown) => {
          this.logger.fatal({ err: error }, "Unhandled RabbitMQ message handler failure; closing the consumer so the message can be redelivered");
          process.exitCode = 1;
          void this.stop();
        })
        .finally(() => this.inFlightHandlers.delete(handler));
      this.inFlightHandlers.add(handler);
    }, { noAck: false });
    this.consumerTag = consumer.consumerTag;
    this.logger.info({ queue: this.config.mainQueue, prefetch: this.config.prefetch, workerInstanceId: this.config.workerInstanceId }, "Data-export consumer started");
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.channel && this.consumerTag) await this.channel.cancel(this.consumerTag).catch(() => undefined);
    if (this.inFlightHandlers.size > 0) {
      await Promise.race([
        Promise.allSettled([...this.inFlightHandlers]),
        delay(25_000)
      ]);
    }
    await this.channel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
    this.logger.info("Data-export consumer stopped");
  }

  private async handleMessage(message: ConsumeMessage): Promise<void> {
    const channel = this.channel;
    if (!channel) return;
    let event: ExportRequestedEvent;
    try {
      const parsed: unknown = JSON.parse(message.content.toString("utf8"));
      event = parseExportRequestedEvent(parsed);
    } catch (error) {
      await this.publishDeadLetter(message, undefined, "INVALID_EVENT", errorMessage(error));
      channel.ack(message);
      return;
    }

    const retryAttempt = parseRetryAttempt(message.properties.headers?.["x-export-retry-attempt"]);
    const logger = this.logger.child({ exportId: event.exportId, role: event.role, retryAttempt });
    try {
      const result = await this.processor.execute(event);
      if (result === "deferred") {
        await this.publishDelayed(message, event, retryAttempt, "LEASE_ACTIVE", "Another worker currently holds the export lease");
        channel.ack(message);
        return;
      }
      channel.ack(message);
    } catch (error) {
      const messageText = safeErrorMessage(error);
      const nextAttempt = retryAttempt + 1;
      if (nextAttempt <= this.config.maxRetries) {
        try {
          await this.jobs.update(event, { status: "RETRYING", stage: "retrying", errorCode: errorCode(error), errorMessage: messageText.slice(0, 500) });
        } catch (statusError) {
          logger.warn({ err: statusError }, "Could not update export status to RETRYING");
        }
        await this.publishDelayed(message, event, nextAttempt, errorCode(error), messageText);
        channel.ack(message);
        logger.warn({ nextAttempt, maxRetries: this.config.maxRetries }, "Export will be retried");
      } else {
        try {
          await this.jobs.update(event, { status: "FAILED", stage: "failed", errorCode: errorCode(error), errorMessage: messageText.slice(0, 500) });
        } catch (statusError) {
          logger.error({ err: statusError }, "Could not update final export failure status");
        }
        await this.publishDeadLetter(message, event, errorCode(error), messageText);
        channel.ack(message);
        logger.error({ maxRetries: this.config.maxRetries }, "Export exhausted retries and was sent to the dead-letter queue");
      }
    }
  }

  private async publishDelayed(message: ConsumeMessage, event: ExportRequestedEvent, retryAttempt: number, code: string, reason: string): Promise<void> {
    const payload = Buffer.from(JSON.stringify(event));
    await this.publishConfirmed(this.config.retryRoutingKey, payload, {
      ...copySafeProperties(message.properties),
      persistent: true,
      contentType: "application/json",
      messageId: event.eventId,
      ...(event.correlationId ? { correlationId: event.correlationId } : {}),
      headers: {
        ...(message.properties.headers ?? {}),
        "x-export-retry-attempt": retryAttempt,
        "x-last-error-code": code,
        "x-last-error-message": reason.slice(0, 500)
      }
    });
  }

  private async publishDeadLetter(message: ConsumeMessage, event: ExportRequestedEvent | undefined, code: string, reason: string): Promise<void> {
    const invalidBodySummary = {
      bodySha256: createHash("sha256").update(message.content).digest("hex"),
      bodyBytes: message.content.byteLength
    };
    const envelope: ErrorEnvelope = {
      eventType: "data.export.requested",
      failedAt: new Date().toISOString(),
      errorCode: code,
      errorMessage: reason.slice(0, 1000),
      originalBody: event ? { exportId: event.exportId, userId: event.userId, role: event.role, eventId: event.eventId } : invalidBodySummary
    };
    await this.publishConfirmed(this.config.deadRoutingKey, Buffer.from(JSON.stringify(envelope)), {
      persistent: true,
      contentType: "application/json",
      messageId: event?.eventId ?? message.properties.messageId,
      ...(event?.correlationId ? { correlationId: event.correlationId } : {}),
      headers: { "x-error-code": code, "x-original-routing-key": message.fields.routingKey }
    });
  }

  private async publishConfirmed(routingKey: string, content: Buffer, properties: Record<string, unknown>): Promise<void> {
    const channel = this.channel;
    if (!channel) throw new Error("RabbitMQ channel is not available");
    let drainPromise: Promise<unknown> | undefined;
    await new Promise<void>((resolve, reject) => {
      const canWrite = channel.publish(this.config.exchange, routingKey, content, properties as never, (error: unknown) => {
        if (error) reject(error);
        else resolve();
      });
      if (!canWrite) drainPromise = once(channel, "drain");
    });
    if (drainPromise) await drainPromise;
  }
}

function parseRetryAttempt(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : 0;
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function copySafeProperties(properties: ConsumeMessage["properties"]): Record<string, unknown> {
  return {
    ...(properties.contentEncoding ? { contentEncoding: properties.contentEncoding } : {}),
    ...(properties.priority !== undefined ? { priority: properties.priority } : {}),
    ...(properties.appId ? { appId: properties.appId } : {})
  };
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code.slice(0, 80);
  }
  return error instanceof Error ? error.name.slice(0, 80) : "EXPORT_FAILED";
}

function safeErrorMessage(error: unknown): string {
  const message = errorMessage(error).replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]").replace(/https?:\/\/[^\s]+/g, "[URL]");
  return message.slice(0, 1000);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

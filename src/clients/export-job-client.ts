import type { AppConfig } from "../config/env.js";
import type { ExportRequestedEvent, ExportRole } from "../domain/export-event.js";

export type ExportJobStatus = "PROCESSING" | "UPLOADING" | "RETRYING" | "COMPLETED" | "FAILED" | "EXPIRED";
export type JobClaimResult = "CLAIMED" | "LEASE_ACTIVE" | "TERMINAL";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ExportJobPatch {
  status: ExportJobStatus;
  stage?: string;
  progressPercent?: number;
  storagePath?: string;
  fileSizeBytes?: number;
  sha256?: string;
  expiresAt?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface ExpiredExportJob {
  exportId: string;
  userId: string;
  role: ExportRole;
  storagePath: string;
  expiresAt: string;
}

export class ExportJobClient {
  constructor(private readonly config: AppConfig) {}

  async claim(event: ExportRequestedEvent): Promise<JobClaimResult> {
    const response = await this.request(
      `${this.config.exportJobsBaseUrl}/internal/data-exports/${encodeURIComponent(event.exportId)}/claim`,
      {
        method: "POST",
        body: JSON.stringify({ userId: event.userId, role: event.role, eventId: event.eventId, workerInstanceId: this.config.workerInstanceId })
      },
      [200, 409]
    );
    const payload = await response.json() as { claimed?: unknown; reason?: unknown };
    if (response.status === 200) {
      if (payload.claimed !== true) throw new Error("Export job claim endpoint must return { claimed: true }");
      return "CLAIMED";
    }
    if (payload.claimed !== false) throw new Error("HTTP 409 claim response must return { claimed: false, reason }");
    if (payload.reason === "LEASE_ACTIVE") return "LEASE_ACTIVE";
    if (payload.reason === "COMPLETED" || payload.reason === "TERMINAL") return "TERMINAL";
    throw new Error("Export job claim endpoint returned an unknown conflict reason");
  }

  async renewLease(event: ExportRequestedEvent): Promise<void> {
    await this.request(
      `${this.config.exportJobsBaseUrl}/internal/data-exports/${encodeURIComponent(event.exportId)}/heartbeat`,
      {
        method: "POST",
        body: JSON.stringify({ userId: event.userId, role: event.role, workerInstanceId: this.config.workerInstanceId })
      },
      [200, 204]
    );
  }

  async update(event: ExportRequestedEvent, patch: ExportJobPatch): Promise<void> {
    await this.request(
      `${this.config.exportJobsBaseUrl}/internal/data-exports/${encodeURIComponent(event.exportId)}`,
      { method: "PATCH", body: JSON.stringify({ userId: event.userId, role: event.role, workerInstanceId: this.config.workerInstanceId, ...patch }) },
      [200, 204]
    );
  }

  async listExpired(before: Date, limit: number): Promise<ExpiredExportJob[]> {
    const url = new URL(`${this.config.exportJobsBaseUrl}/internal/data-exports/expired`);
    url.searchParams.set("before", before.toISOString());
    url.searchParams.set("limit", String(limit));
    const response = await this.request(url.toString(), { method: "GET" }, [200]);
    const payload = await response.json() as { items?: unknown };
    if (!Array.isArray(payload.items)) throw new Error("Expired export endpoint must return an items array");
    return payload.items.map((raw: unknown): ExpiredExportJob => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("Invalid expired-export record");
      const item = raw as Record<string, unknown>;
      if (typeof item.exportId !== "string" || !UUID_PATTERN.test(item.exportId)
        || typeof item.userId !== "string" || !UUID_PATTERN.test(item.userId)
        || typeof item.storagePath !== "string" || typeof item.expiresAt !== "string") {
        throw new Error("Expired-export record is missing or has invalid required fields");
      }
      if (item.role !== "BUYER" && item.role !== "SELLER") throw new Error("Invalid role on expired-export record");
      if (!Number.isFinite(Date.parse(item.expiresAt))) throw new Error("Expired-export record has an invalid expiresAt date");
      return { exportId: item.exportId, userId: item.userId, role: item.role, storagePath: item.storagePath, expiresAt: item.expiresAt };
    });
  }

  private async request(url: string, init: RequestInit, allowedStatuses: readonly number[]): Promise<Response> {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${this.config.internalServiceToken}`,
        "content-type": "application/json",
        ...(init.headers ?? {})
      },
      cache: "no-store",
      signal: AbortSignal.timeout(this.config.exportApiTimeoutMs)
    });
    if (!allowedStatuses.includes(response.status)) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Export job API returned HTTP ${response.status}`);
    }
    return response;
  }
}

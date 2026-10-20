export const EXPORT_ROLES = ["BUYER", "SELLER"] as const;
export type ExportRole = (typeof EXPORT_ROLES)[number];

export interface ExportRequestedEvent {
  eventId: string;
  eventType: "data.export.requested";
  exportId: string;
  userId: string;
  role: ExportRole;
  requestedAt: string;
  correlationId?: string;
}

export type UnknownRecord = Record<string, unknown>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function parseExportRequestedEvent(value: unknown): ExportRequestedEvent {
  if (!isRecord(value)) throw new Error("Event body must be a JSON object");
  if (value.eventType !== "data.export.requested") throw new Error("Unsupported eventType");
  if (!isUuid(value.eventId)) throw new Error("eventId must be a UUID");
  if (!isUuid(value.exportId)) throw new Error("exportId must be a UUID");
  if (!isUuid(value.userId)) throw new Error("userId must be a UUID");
  if (value.role !== "BUYER" && value.role !== "SELLER") {
    throw new Error('role must be exactly "BUYER" or "SELLER"');
  }
  if (typeof value.requestedAt !== "string" || Number.isNaN(Date.parse(value.requestedAt))) {
    throw new Error("requestedAt must be a valid ISO date string");
  }
  if (value.correlationId !== undefined && (typeof value.correlationId !== "string" || value.correlationId.length > 200)) {
    throw new Error("correlationId must be a string of at most 200 characters");
  }

  return {
    eventId: value.eventId,
    eventType: "data.export.requested",
    exportId: value.exportId,
    userId: value.userId,
    role: value.role,
    requestedAt: value.requestedAt,
    ...(typeof value.correlationId === "string" ? { correlationId: value.correlationId } : {})
  };
}

import type { UnknownRecord } from "../domain/export-event.js";

const SENSITIVE_KEY_PATTERN = /(^|_)(password|passwd|credential|secret|private_key|api_key|access_token|refresh_token|session_token|csrf_token|verification_token|reset_token|code_hash|recovery_code|card_number|cvv|cvc)(_|$)/i;

function normalizeKey(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[\s-]+/g, "_").toLowerCase();
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SENSITIVE_KEY_PATTERN.test(normalized)) return true;
  return new Set([
    "password", "password_hash", "hashed_password", "secret", "secret_encrypted", "secret_hash",
    "token", "token_hash", "access_token", "refresh_token", "csrf_token", "authorization", "cookie",
    "set_cookie", "verification_code", "reset_code", "one_time_code", "otp_code", "otp", "id_token", "auth_token", "bearer_token", "recovery_code", "code_hash", "api_key",
    "private_key", "card_number", "cvv", "cvc", "stripe_secret_key", "provider_secret", "signed_url", "download_url", "download_token", "firebase_download_token", "secret_access_key", "access_key_id"
  ]).has(normalized);
}

function sanitizeString(value: string): string {
  // Prevent leaking bearer-like Firebase download tokens or GCS signed URLs inside URL fields.
  if (/https?:\/\/[^\s]+[?&](?:token|X-Goog-Signature|X-Goog-Credential|signature|sig)=/i.test(value)) {
    return "[REDACTED_SIGNED_URL]";
  }
  return value;
}

export function sanitizeExportValue(value: unknown): unknown {
  if (typeof value === "string") return sanitizeString(value);
  if (Array.isArray(value)) return value.map(sanitizeExportValue);
  if (typeof value !== "object" || value === null) return value;

  const sanitized: UnknownRecord = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    if (isSensitiveKey(key)) continue;
    sanitized[key] = sanitizeExportValue(nestedValue);
  }
  return sanitized;
}

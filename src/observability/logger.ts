import pino from "pino";

export function createLogger(level = process.env.LOG_LEVEL ?? "info") {
  return pino({
    level,
    redact: {
      paths: [
        "req.headers.authorization", "headers.authorization", "authorization", "password", "*.password",
        "*.secret", "*.token", "*.accessToken", "*.refreshToken", "*.codeHash", "*.privateKey"
      ],
      censor: "[REDACTED]"
    },
    base: { service: "novamarket-data-export-worker" },
    messageKey: "message",
    timestamp: pino.stdTimeFunctions.isoTime
  });
}

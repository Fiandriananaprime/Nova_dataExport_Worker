import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeExportValue, isSensitiveKey } from "../src/security/sanitize-record.js";

test("removes sensitive properties recursively and preserves exportable details", () => {
  const result = sanitizeExportValue({
    id: "abc",
    email: "buyer@example.test",
    password_hash: "never-export",
    nested: { secret_encrypted: "never-export", accessToken: "never-export", city: "Antananarivo" },
    items: [{ card_number: "4111111111111111", title: "Product" }]
  }) as Record<string, unknown>;
  assert.equal(result.id, "abc");
  assert.equal(result.email, "buyer@example.test");
  assert.equal("password_hash" in result, false);
  assert.deepEqual(result.nested, { city: "Antananarivo" });
  assert.deepEqual(result.items, [{ title: "Product" }]);
});

test("recognizes common camelCase and snake_case credentials", () => {
  assert.equal(isSensitiveKey("refreshToken"), true);
  assert.equal(isSensitiveKey("verification_code"), true);
  assert.equal(isSensitiveKey("normalField"), false);
});


test("redacts Firebase token URLs and signed cloud-storage URLs in string values", () => {
  const input = {
    productImage: "https://firebasestorage.googleapis.com/v0/b/bucket/o/file?alt=media&token=private-token",
    invoice: "https://storage.googleapis.com/bucket/file?X-Goog-Signature=private-signature",
    publicUrl: "https://cdn.example.test/product.png"
  };
  assert.deepEqual(sanitizeExportValue(input), {
    productImage: "[REDACTED_SIGNED_URL]",
    invoice: "[REDACTED_SIGNED_URL]",
    publicUrl: "https://cdn.example.test/product.png"
  });
});

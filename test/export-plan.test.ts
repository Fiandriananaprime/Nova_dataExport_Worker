import test from "node:test";
import assert from "node:assert/strict";
import { getExportPlan } from "../src/domain/export-plan.js";

test("buyer plan covers account, favourites, promotion use, transactions, deliveries and notifications", () => {
  const plan = getExportPlan("BUYER");
  const keys = new Set(plan.map((dataset) => `${dataset.service}:${dataset.key}`));
  for (const expected of [
    "user:profile", "user:addresses", "user:favorite-products", "user:followed-stores",
    "product:promotion-usage", "order:orders", "payment:transactions", "delivery:deliveries",
    "notification:notifications", "user:privacy-settings", "user:consent-settings", "user:two-factor-status"
  ]) assert.ok(keys.has(expected), `missing dataset ${expected}`);
});

test("seller plan covers own store catalogue, stock, moderation, promotions, application and seller activity", () => {
  const plan = getExportPlan("SELLER");
  const keys = new Set(plan.map((dataset) => `${dataset.service}:${dataset.key}`));
  for (const expected of [
    "store:store", "store:store-policy", "product:products", "product:product-images", "product:inventory",
    "product:inventory-movements", "product:inventory-audits", "product:moderation-history",
    "product:promotions", "product:promotion-products", "admin:seller-application",
    "admin:seller-application-documents", "admin:seller-application-reviews", "order:sales-orders",
    "payment:seller-payouts", "delivery:seller-deliveries", "user:seller-settings",
    "user:seller-notification-preferences", "notification:notifications"
  ]) assert.ok(keys.has(expected), `missing dataset ${expected}`);
});

test("seller plan does not contain a customer-by-customer promotion-use dataset", () => {
  assert.equal(getExportPlan("SELLER").some((dataset) => dataset.key === "promotion-usage"), false);
});


test("buyer-only preference datasets are not requested for SELLER role", () => {
  const keys = new Set(getExportPlan("SELLER").map((dataset) => dataset.key));
  assert.equal(keys.has("buyer-preferences"), false);
  assert.equal(keys.has("buyer-notification-preferences"), false);
});

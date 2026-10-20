# Internal data-export API contract

## Important: integration status

The worker is implemented, but it cannot read a microservice database by magic. It calls the internal endpoints below. These endpoints must be implemented in the owning service using that service's own database and access rules. The current repositories examined contain the User SQL schema and Product/Store/Admin/Notification Prisma schemas; Auth has no Prisma schema in the checked `main` tree, and Order/Payment/Delivery have Spring Boot application skeletons but no entity/migration models in the checked tree. Do not treat their planned fields as verified database columns.

The worker deliberately fails and retries when a required endpoint is missing or returns a non-2xx response. It must not silently generate a falsely complete export when a service is unavailable.

## Service dataset endpoint

Each service implements:

```http
GET /internal/data-export/v1/{role}/{userId}/{datasetKey}?limit=100&cursor=<opaque-cursor>
Authorization: Bearer <INTERNAL_SERVICE_TOKEN>
X-Export-Id: <export UUID>
X-Event-Id: <event UUID>
X-Correlation-Id: <optional correlation ID>
Accept: application/json
```

`role` is `buyer` or `seller` in this internal URL. The RabbitMQ event must still use the explicit uppercase value `BUYER` or `SELLER`.

Successful response (including an empty result):

```json
{
  "items": [{ "exampleField": "example value" }],
  "nextCursor": null
}
```

The endpoint must return at most `limit` items (worker defaults to 100; configured maximum is 500). `nextCursor` must be an opaque string for the next page or `null`/omitted when finished. Results must be stable for the duration of the export and use deterministic keyset/cursor pagination. Never return a whole table or a complete unbounded array.

### Security responsibilities of each service

1. Authenticate the internal token and allow only the export service identity.
2. The export-job API validates at atomic claim that the persisted job belongs to `userId` and the requested `role`; do not trust an arbitrary user ID from a message alone.
3. Authenticate the export worker and query only the requesting user's records or, for sellers, records owned by the user's `Store.userId -> Store.id -> Product.storeId` relationship.
4. Return a purpose-built DTO, not a raw ORM entity. Never return passwords, password hashes, session/refresh/access tokens, CSRF/verification/reset codes, recovery-code hashes, encrypted 2FA secrets, card credentials, provider secrets, or unrelated users' data.
5. For seller sales, payment and delivery exports, redact buyer information that is not necessary for the seller's own transaction records. Do not export the full list of customers' coupon redemptions to a seller.
6. Return `200` with `items: []` when no records exist. `404` means an unsupported/missing endpoint and causes the worker to retry/fail the export.
7. Do not include signed, public or permanent media access URLs in `fileUrl`. Use a stable opaque storage path/reference, or omit the field until a secure media-copy endpoint exists.

## Dataset keys requested by the worker

The exact keys come from `src/domain/export-plan.ts`. They are part of the API contract and should be implemented with a dedicated projection per key.

| Service | Dataset keys | Filtering rule |
|---|---|---|
| `auth` | `security-metadata` | Safe security metadata for this account only; never return secrets or reusable credentials. |
| `user` | `profile`, `addresses`, `buyer-preferences`, `buyer-notification-preferences`, `privacy-settings`, `consent-settings`, `favorite-products`, `followed-stores`, `two-factor-status`, `seller-settings`, `seller-notification-preferences` | Primary user key `user_id`/`userId`. For 2FA only status/timestamps. |
| `store` | `store`, `store-policy` | Resolve seller store by `Store.userId = userId`, then its policy by `storeId`. Buyer export does not export the global store table. |
| `product` | `promotion-usage`, `products`, `product-images`, `inventory`, `inventory-movements`, `inventory-audits`, `moderation-history`, `promotions`, `promotion-products` | Buyer promotion usage by `PromotionUsage.userId`; seller-owned product data by `Product.storeId`. Seller promotions must be scoped to their store. |
| `order` | `orders`, `sales-orders` | `orders` for buyer purchases; `sales-orders` for seller-owned line items/orders with third-party personal data minimized. |
| `payment` | `transactions`, `seller-payouts` | Buyer-owned payment activity versus seller-owned payouts/settlements. No payment secrets. |
| `delivery` | `deliveries`, `seller-deliveries` | Buyer shipments versus seller's sales-related shipment metadata with buyer details minimized. |
| `admin` | `seller-application`, `seller-application-documents`, `seller-application-reviews` | Only application(s) where `applicantUserId = userId`; remove admin IDs and internal-only notes. |
| `notification` | `notifications` | Only `Notification.userId = userId`; scrub secret values from arbitrary metadata. |

The `key` path is URL-encoded by the worker. Each owning service should route the key to a specific query/DTO handler; do not concatenate it into a SQL query.

## Export-job API contract

`EXPORT_JOBS_BASE_URL` is the base URL of the export API, not Firebase. The worker calls these authenticated endpoints using the same `INTERNAL_SERVICE_TOKEN`:

### Claim a job atomically and use a lease

```http
POST /internal/data-exports/{exportId}/claim
Content-Type: application/json
Authorization: Bearer <INTERNAL_SERVICE_TOKEN>

{"userId":"<UUID>","role":"BUYER","eventId":"<UUID>","workerInstanceId":"<worker-id>"}
```

Return `200 {"claimed":true}` when the worker has atomically claimed an eligible job. Return `409 {"claimed":false,"reason":"LEASE_ACTIVE"}` if another worker owns a live lease, or `409 {"claimed":false,"reason":"COMPLETED"}` / `409 {"claimed":false,"reason":"TERMINAL"}` if the job must not be run again. A retried job in `RETRYING` state must be eligible to claim again.

The claim endpoint must validate that `userId` and `role` match the persisted export job. Create a renewable lease with at least a 60-second expiry. The worker sends a heartbeat every 15 seconds while processing. Every status update must include and validate the same `workerInstanceId` that owns the active lease, except the expiry-cleaner transition to `EXPIRED`, which the export API must separately validate against an already completed and expired job:

```http
POST /internal/data-exports/{exportId}/heartbeat
Authorization: Bearer <INTERNAL_SERVICE_TOKEN>
Content-Type: application/json

{"userId":"<UUID>","role":"BUYER","workerInstanceId":"<worker-id>"}
```

Return `200` or `204` only when the same worker owns the lease. The service should release the lease when the job reaches `RETRYING`, `COMPLETED` or `FAILED`; otherwise it expires naturally after a worker crash. Heartbeats and non-terminal status updates must not revive or mutate a lease that was already replaced by another worker. `EXPIRED` is reserved for the cleanup process and is allowed only for a previously completed job whose stored `expiresAt` is in the past.

### Update status

```http
PATCH /internal/data-exports/{exportId}
Content-Type: application/json
Authorization: Bearer <INTERNAL_SERVICE_TOKEN>

{
  "userId":"<UUID>", "role":"BUYER", "workerInstanceId":"<unique-worker-instance>", "status":"UPLOADING",
  "stage":"exporting:user/profile", "progressPercent":10
}
```

Allowed statuses used by the worker: `PROCESSING`, `UPLOADING`, `RETRYING`, `COMPLETED`, `FAILED`, `EXPIRED`. Completion also sends `storagePath`, `fileSizeBytes`, `sha256` and `expiresAt`. Failure sends a bounded `errorCode` and `errorMessage` with secrets stripped. The API must persist the object path only after validating the owner and must never expose the Firebase object publicly.

### Expired export cleanup

```http
GET /internal/data-exports/expired?before=<ISO date>&limit=100
Authorization: Bearer <INTERNAL_SERVICE_TOKEN>
```

Return `200 {"items":[{"exportId":"...","userId":"...","role":"SELLER","storagePath":"data-exports/seller/.../attempts/<attempt-uuid>/nova-data-export.zip","expiresAt":"..."}]}`. Return only completed exports whose expiry is due and which have not already been marked `EXPIRED`. Each upload attempt uses a unique object path to prevent concurrent/stale workers from overwriting another attempt. The cleanup command deletes only owner-scoped paths under `EXPORT_STORAGE_PREFIX` and only when `expiresAt <= now`, then marks the job `EXPIRED` via the update endpoint. Configure a Cloud Storage lifecycle rule as a safety net for abandoned, non-finalized attempt objects left by abrupt process termination. Schedule `npm run cleanup:expired` through a controlled scheduler.

## Download flow

The worker never creates or saves a permanent/public download URL. The authenticated export API should verify the current caller owns a `COMPLETED` export, then return a short-lived signed download URL (for example 5–15 minutes) generated from the private bucket. Do not put that URL in application logs or in the export-job database.

## Endpoints not present in the inspected schemas

The data export schema review did not find a cart table, individual review model in Product/Store, or per-user view-history table. Those datasets are explicitly listed as omissions in the archive manifest. Order, Payment and Delivery fields above are requirements for their API contract, not verified model names in their current repository trees.

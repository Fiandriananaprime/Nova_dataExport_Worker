# NovaMarket Data Export Worker

A TypeScript worker for buyer and seller data exports using RabbitMQ, streamed ZIP creation and private Firebase Storage uploads. It uses Node.js streams end-to-end for the archive output, paginated service reads, a SHA-256 digest, a retry queue, a dead-letter queue, export-job leases, structured logs and an expiry cleanup command.

## Important integration note

This ZIP contains the worker and the internal API contracts. The worker does **not** bypass microservice ownership by connecting directly to each service database. Every owning service must implement its internal paginated export endpoints in `docs/service-export-contract.md`. That requirement is significant: the inspected `main` trees did not contain a Prisma schema for Auth or entity/migration models for Order, Payment and Delivery. Their dataset entries are planned API contracts, not claims that their models already exist.

The worker intentionally fails/retries if a required dataset endpoint is absent. It will not silently publish an incomplete export.

## Runtime

- Node.js `^22.12.0 || >=24.0.0` (Node 24 is used in the Docker image)
- RabbitMQ with AMQP confirm channels, manual ACKs, retry queue and DLQ
- Firebase Storage bucket and service-account/Application Default Credentials
- Internal export-job API and internal data-export routes on owning microservices

Current package choices target maintained APIs: `archiver` 8 with its `ZipArchive` class and built-in TypeScript declarations, `amqplib`, `firebase-admin` and `pino`. The ZIP uses the modern `new ZipArchive(...)` API rather than the older `archiver("zip", ...)` factory pattern. No deprecated callback-to-promise helpers, deprecated Firebase APIs, Zod, or public shared npm package is used.

## Setup (Windows PowerShell)

```powershell
Copy-Item .env.example .env
notepad .env
npm install
npm test
npm run build
npm run dev
```

Fill at least `RABBITMQ_URL`, `INTERNAL_SERVICE_TOKEN`, `EXPORT_JOBS_BASE_URL` and `FIREBASE_STORAGE_BUCKET`. Configure all microservice URLs for your Docker network. In Docker, configure `NOVAMARKET_DOCKER_NETWORK` to the exact network used by NovaMarket and `GOOGLE_APPLICATION_CREDENTIALS_HOST_PATH` to the host path of the service-account JSON, then run `docker compose -f compose.worker.yml up --build -d`. For local PowerShell runs, `GOOGLE_APPLICATION_CREDENTIALS` points at `./secrets/firebase-service-account.json`. In Compose it is overridden to `/run/secrets/firebase-service-account.json`. The Firebase service account can be mounted as a secret; do not commit it or include it in `.env`. The Compose file intentionally expects the service-account file mount; if you inject `FIREBASE_SERVICE_ACCOUNT_JSON` instead, remove the `volumes` entry from `compose.worker.yml` (or provide a Compose override without that mount).

Firebase Cloud Storage for Firebase requires the Firebase project to be on a plan that supports its current Storage requirements. See [Archiver 8 on npm](https://www.npmjs.com/package/archiver) and [Firebase Admin Storage setup](https://firebase.google.com/docs/storage/admin/start).

## RabbitMQ event

Publish a persistent JSON message to exchange `nova.data-export` using routing key `data.export.requested` (names are configurable):

```json
{
  "eventId": "d1f0d1f0-1111-4111-8111-111111111111",
  "eventType": "data.export.requested",
  "exportId": "d2f0d2f0-2222-4222-8222-222222222222",
  "userId": "d3f0d3f0-3333-4333-8333-333333333333",
  "role": "SELLER",
  "requestedAt": "2026-10-20T10:00:00.000Z",
  "correlationId": "request-123"
}
```

`role` is required and must be exactly `BUYER` or `SELLER`. No value is inferred from user-supplied request data. The persistent export-job record must already exist and its owner and role must match the event.

## Worker flow

1. Validate event shape and exact role.
2. Atomically claim the export job through the export API, using a renewable worker lease.
3. Fetch dataset pages one at a time from each owning microservice. BUYER and SELLER use separate dataset plans; seller-specific data is resolved from the seller's own store.
4. Build a JSON array stream for each dataset (without collecting the complete dataset in RAM).
5. Append entries into `nova-data-export.zip` and pipe the ZIP through a SHA-256 transform directly into the private Firebase Storage write stream.
6. Update the job to `COMPLETED` only after upload and finalization finish. Store the object path, size, checksum and expiry time; do not store a signed URL.
7. ACK the RabbitMQ message only after completion, or after a confirmed publish to the retry/DLQ route. Failures are retried via a TTL queue; exhausted/invalid events go to the DLQ. A duplicate event that encounters another live lease is delayed without consuming a failure retry.

The ZIP includes `README.txt`, `manifest.json`, one JSON file per planned dataset, and `dataset-summary.json` containing row counts. Empty datasets are valid JSON arrays (`[]`). Fields and omissions are documented in `docs/field-inventory.md`.

## Security design

- All service-to-service calls use `Authorization: Bearer ${INTERNAL_SERVICE_TOKEN}` plus export/correlation headers.
- Each service must query only the requesting user's own records. Seller resources are resolved through `Store.userId -> Store.id -> Product.storeId`.
- A recursive safety filter removes common credentials, tokens, hashes and payment secrets as a defense-in-depth measure; owning services still must use field projections.
- The seller export must not include other buyers' private information. Buyer promotion-use rows are never exported to sellers with `userId` identifiers.
- Object paths are private and scoped by role/account/export ID: `data-exports/{buyer|seller}/{userId}/{exportId}/attempts/{attemptUuid}/nova-data-export.zip`. Each attempt has a unique path so a stale worker cannot overwrite a retry's ZIP.
- No permanent Firebase download URL is created or logged. The authenticated export API should return a short-lived signed URL after checking job ownership and `COMPLETED` status.
- ZIPs are stamped with expiry metadata. Run `npm run cleanup:expired` periodically using a scheduler to delete expired final exports and mark jobs `EXPIRED`; use the API contract in `docs/service-export-contract.md`. Configure a Cloud Storage lifecycle rule as a fallback for abandoned attempt objects left after abrupt worker termination. This command requires the export API's expired-jobs endpoint.
- Logs contain export IDs, role, statuses and counts, not exported record contents.

## Firebase configuration

Use either Application Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/firebase-service-account.json`) or `FIREBASE_SERVICE_ACCOUNT_JSON`. The inline variable is included only as an option for secret injection; never commit real credentials. Set the exact bucket name from Firebase/Google Cloud Storage, without `gs://`.

## Configuration reference

See `.env.example`. All timeouts and page limits are configurable. `EXPORT_PAGE_SIZE` is limited to 500, and the archive upload uses an 8 MiB resumable chunk size to balance throughput and memory.

## Running the expiry cleaner

```powershell
npm run cleanup:expired
```

Schedule it with your infrastructure scheduler. It only deletes objects whose `storagePath` starts with the configured prefix and whose expiry is in the past.

## Verification

```powershell
npm test
npm run build
```

The tests cover event validation (including the explicit role), dataset plans and recursive removal of unsafe keys. A full integration test requires a RabbitMQ instance, Firebase Storage credentials, an export-job API and service endpoints conforming to `docs/service-export-contract.md`.

## Shared contracts

- `@Fiandriananaprime/nova_grpc` is pinned to exact version `0.6.1`; canonical protobuf contracts live in `nova_grpc/proto` and no local copy is kept.
- Verify with `npm test` and `npx tsc --noEmit`.

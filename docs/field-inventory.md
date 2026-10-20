# Data export field inventory

This file records the intended fields and sources found during schema review. Each service must project these fields from its own database. Names below are Prisma property names unless stated otherwise.

## Buyer

### User service — `schema.sql`

- `users`: `id`, `first_name`, `last_name`, `email`, `phone`, `role`, `status`, `avatar_url`, `email_verified`, `phone_verified`, `last_login_at`, `last_login_ip`, `created_at`, `updated_at`. `admin_role` is only relevant to admin-type accounts and is not needed for a regular buyer/seller export.
- `user_addresses`: `id`, `label`, `recipient_name`, `phone`, `street`, `district`, `city`, `region`, `postal_code`, `latitude`, `longitude`, `instructions`, `is_default`, `created_at`, `updated_at`.
- `buyer_preferences`: `theme`, `lang`, `preferred_delivery_method`, `personalized_recommendations`, `show_recently_viewed`, `updated_at`.
- `buyer_notification_preferences`: `order_created`, `order_delivered`, `order_pending`, `order_cancelled`, `payment`, `promotions`, `price_drops`, `back_in_stock`, `new_products`, `followed_stores`, `reviews`, `recommendations`, `email`, `push`, `sms`, `frequency`, `updated_at`.
- `privacy_settings`: `profile_visibility`, `activity_personalization`, `analytics_consent`, `marketing_consent`, `data_sharing`, `updated_at`.
- `consent_settings`: `marketing`, `analytics`, `personalization`, `updated_at`.
- `favorite_products`: `product_id`, `created_at`.
- `followed_stores`: `store_id`, `created_at`.
- `two_factor_settings`: only `enabled`, `created_at`, `updated_at`, `verified_at`. Never export `secret_encrypted`.
- `two_factor_recovery_codes`: never export `code_hash`; no raw recovery code should exist after creation.

### Product service — `prisma/schema.prisma`

- `PromotionUsage` by `userId`: `id`, `promotionId`, `orderId`, `discountAmount`, `usedAt`, plus safe public promotion details if available.

### Notification service — `prisma/schema.prisma`

- `Notification` by `userId`: `id`, `type`, `channel`, `title`, `body`, sanitized `metadata`, `status`, `sentAt`, `readAt`, `createdAt`. `failureReason` is internal diagnostic text and excluded by default.

### Expected, not verified in currently inspected repo trees

- Orders/order line-item snapshots; payment transaction history; delivery/tracking history; Auth security metadata. These must come from the Order, Payment, Delivery and Auth owners using safe DTOs. Model fields were not verifiable in the checked default branches.

## Seller

### Shared account-level data

The seller export includes account profile, addresses, privacy/consents, favourites/followed-store records and safe 2FA state. It includes the seller-specific settings below as well.

### User service — `schema.sql`

- `seller_settings`: `theme`, `lang`, `updated_at`.
- `seller_notification_preferences`: `new_order`, `order_cancelled`, `low_stock`, `product_approved`, `product_rejected`, `new_review`, `payout`, `seller_announcements`, `email`, `push`, `sms`, `updated_at`.

### Store service — `prisma/schema.prisma`

- `Store`, filtered by `userId`: `id`, `userId`, `name`, `slug`, `logoUrl`, `coverUrl`, `verified`, `rating`, `reviewsCount`, `productsCount`, `location`, `followersCount`, `description`, `phone`, `email`, `website`, `vacationMode`, `businessHours`, `socialLinks`, `createdAt`, `updatedAt`.
- `StorePolicy` by `storeId`: `storeId`, `returnPolicy`, `refundPolicy`, `cancellationPolicy`, `privacyPolicy`, `updatedAt`.

### Product service — `prisma/schema.prisma`

- `Product` by store: `id`, `name`, `brand`, `description`, `price`, `rating`, `reviewsCount`, `storeId`, `categoryId`, `lowStockThreshold`, `sku`, `tags`, `specs`, `variants`, `status`, `views`, `soldCount`, `wishlistCount`, `createdAt`, `updatedAt`, `deletedAt`.
- `ProductImage`: `id`, `productId`, `url`, `isDefault`, `sortOrder`, `createdAt`.
- `Inventory`: `productId`, `stock`, `reserved`, `threshold`, `updatedAt`.
- `InventoryMovement`: `id`, `productId`, `delta`, `quantityBefore`, `quantityAfter`, `type`, `referenceType`, `referenceId`, `reason`, `createdAt`. Omit `actorId` unless there is a clear need to expose it.
- `InventoryAudit`: `productId`, `expectedStock`, `countedStock`, `difference`, `reason`, `notes`, `createdAt`. Omit `moderatorId`.
- `ProductModerationHistory`: `productId`, `action`, `reason`, `isAdminOverride`, `createdAt`. Omit `actorId`.
- `Promotion` where `storeId` equals the seller's store: `id`, `storeId`, `name`, `type`, `discount`, `startDate`, `endDate`, `status`, `code`, `minimumOrderAmount`, `maximumDiscount`, `usageLimit`, `usedCount`, `isAutomatic`, `createdAt`, `updatedAt`.
- `PromotionProduct`: `promotionId`, `productId` for the seller's own promotions/products.
- Do not export `PromotionUsage.userId` rows to sellers: that would reveal buyer identities. Use aggregate usage counts instead.

### Admin service — `prisma/schema.prisma`

- `SellerApplication` by `applicantUserId`: `id`, `status`, `submittedAt`, `verifiedAt`, applicant-safe `comments`, `storeName`, `location`, `businessType`, `taxId`, `registrationNumber`, `approvedAt`, `rejectionReason`, `createdAt`, `updatedAt`. Omit `approvedByAdminId`.
- `SellerApplicationDocument`: `id`, `applicationId`, `type`, `status`, safe `fileUrl`/opaque storage reference, `uploadedAt`, `rejectionReason`.
- `SellerApplicationReview`: `applicationId`, `action`, applicant-visible `reason`, `createdAt`. Omit `adminId` and internal-only notes.

### Notification service — `prisma/schema.prisma`

- `Notification` by `userId`: `id`, `type`, `channel`, `title`, `body`, sanitized `metadata`, `status`, `sentAt`, `readAt`, `createdAt`. Exclude internal `failureReason` by default.

### Expected, not verified in currently inspected repo trees

- Seller sales orders; seller payout/settlement records; sales-related delivery records; safe Auth security metadata. The existing checked Order/Payment/Delivery repository trees did not expose entity/migration models, so these are endpoint contracts, not verified database fields.

## Deliberate exclusions

- Passwords/hashes, session/access/refresh tokens, CSRF/verification/reset codes, recovery code hashes and encrypted 2FA secrets.
- Full card data, CVV/CVC, provider credentials/secrets.
- Other users' identities/coupon usage/private addresses; private administrator IDs and internal-only audit metadata.
- Global `Category` data and `PlatformSettings`.
- Cart, per-user recently-viewed history and individual Review data were not present in the inspected schemas.
- Binary images and KYC files are not copied by this version; URLs/metadata may be included if the service returns safe references.

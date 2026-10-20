import type { ExportRole } from "./export-event.js";

export type ServiceName =
  | "auth"
  | "user"
  | "product"
  | "store"
  | "order"
  | "payment"
  | "delivery"
  | "admin"
  | "notification";

export interface DatasetDefinition {
  service: ServiceName;
  key: string;
  entryPath: string;
  title: string;
  description: string;
  fields: readonly string[];
}

const COMMON_ACCOUNT_DATASETS: readonly DatasetDefinition[] = [
  {
    service: "auth", key: "security-metadata", entryPath: "account/security-metadata.json", title: "Authentication metadata",
    description: "Safe account-security metadata only; credentials, session tokens, hashes and verification secrets are prohibited.",
    fields: ["authentication methods", "security events where available", "safe timestamps", "2FA status if owned by Auth"]
  },
  {
    service: "user", key: "profile", entryPath: "account/profile.json", title: "Account profile",
    description: "The requesting user's own profile and account metadata.",
    fields: ["id", "first_name", "last_name", "email", "phone", "role", "status", "avatar_url", "email_verified", "phone_verified", "last_login_at", "last_login_ip", "created_at", "updated_at"]
  },
  {
    service: "user", key: "addresses", entryPath: "account/addresses.json", title: "Addresses",
    description: "All saved addresses of the requesting user.",
    fields: ["id", "label", "recipient_name", "phone", "street", "district", "city", "region", "postal_code", "latitude", "longitude", "instructions", "is_default", "created_at", "updated_at"]
  },
  {
    service: "user", key: "privacy-settings", entryPath: "account/privacy-settings.json", title: "Privacy settings",
    description: "Visibility, personalization, analytics, marketing and data-sharing settings.",
    fields: ["profile_visibility", "activity_personalization", "analytics_consent", "marketing_consent", "data_sharing", "updated_at"]
  },
  {
    service: "user", key: "consent-settings", entryPath: "account/consent-settings.json", title: "Consent settings",
    description: "Recorded marketing, analytics and personalization consents.",
    fields: ["marketing", "analytics", "personalization", "updated_at"]
  },
  {
    service: "user", key: "favorite-products", entryPath: "account/favorite-products.json", title: "Favorite products",
    description: "Product IDs favourited by the user and the timestamp of each favourite.",
    fields: ["product_id", "created_at"]
  },
  {
    service: "user", key: "followed-stores", entryPath: "account/followed-stores.json", title: "Followed stores",
    description: "Store IDs followed by the user and the timestamp of each follow.",
    fields: ["store_id", "created_at"]
  },
  {
    service: "user", key: "two-factor-status", entryPath: "account/two-factor-status.json", title: "Two-factor authentication status",
    description: "Status and safe timestamps only. Encrypted secrets and recovery-code hashes must never be returned.",
    fields: ["enabled", "created_at", "updated_at", "verified_at"]
  }
];

const BUYER_SETTINGS_DATASETS: readonly DatasetDefinition[] = [
  {
    service: "user", key: "buyer-preferences", entryPath: "account/buyer-preferences.json", title: "Buyer preferences",
    description: "Stored display and shopping preferences, if present for this account.",
    fields: ["theme", "lang", "preferred_delivery_method", "personalized_recommendations", "show_recently_viewed", "updated_at"]
  },
  {
    service: "user", key: "buyer-notification-preferences", entryPath: "account/buyer-notification-preferences.json", title: "Buyer notification preferences",
    description: "Notification event preferences and selected channels.",
    fields: ["order_created", "order_delivered", "order_pending", "order_cancelled", "payment", "promotions", "price_drops", "back_in_stock", "new_products", "followed_stores", "reviews", "recommendations", "email", "push", "sms", "frequency", "updated_at"]
  }
];

const NOTIFICATIONS: DatasetDefinition = {
  service: "notification", key: "notifications", entryPath: "notifications/notifications.json", title: "Notifications",
  description: "Notifications addressed to this user. Metadata is security-sanitized before being archived.",
  fields: ["id", "type", "channel", "title", "body", "metadata", "status", "sentAt", "readAt", "createdAt"]
};

const BUYER_DATASETS: readonly DatasetDefinition[] = [
  ...COMMON_ACCOUNT_DATASETS,
  ...BUYER_SETTINGS_DATASETS,
  {
    service: "product", key: "promotion-usage", entryPath: "buyer/promotion-usage.json", title: "Promotion usage",
    description: "Promotions used by this buyer, including discount amounts and associated order IDs.",
    fields: ["id", "promotionId", "orderId", "discountAmount", "usedAt", "promotion.name", "promotion.type", "promotion.discount", "promotion.code", "promotion.startDate", "promotion.endDate"]
  },
  {
    service: "order", key: "orders", entryPath: "buyer/orders.json", title: "Orders and line items",
    description: "The buyer's orders, item snapshots, quantities, historical prices, order statuses, totals and dates. The service should include historical shipping details belonging to this buyer.",
    fields: ["order IDs", "product snapshots", "quantities", "unit prices", "discounts", "totals", "order status history", "shipping address snapshot", "created/updated/delivered/cancelled timestamps"]
  },
  {
    service: "payment", key: "transactions", entryPath: "buyer/payments.json", title: "Payment history",
    description: "Buyer-owned payment transaction metadata only. No card number, security code, provider secret, credential or payment token.",
    fields: ["transaction/payment ID", "order ID", "amount", "currency", "status", "method", "provider reference safe for disclosure", "timestamps", "refund metadata"]
  },
  {
    service: "delivery", key: "deliveries", entryPath: "buyer/deliveries.json", title: "Delivery and tracking history",
    description: "Shipments and tracking linked to the buyer's orders, including delivery status, fees and timestamps.",
    fields: ["delivery ID", "order ID", "tracking reference", "carrier", "status history", "delivery fee", "address snapshot", "timestamps"]
  },
  NOTIFICATIONS
];

const SELLER_DATASETS: readonly DatasetDefinition[] = [
  ...COMMON_ACCOUNT_DATASETS,
  {
    service: "user", key: "seller-settings", entryPath: "seller/settings.json", title: "Seller settings",
    description: "Seller-specific language and theme settings.",
    fields: ["theme", "lang", "updated_at"]
  },
  {
    service: "user", key: "seller-notification-preferences", entryPath: "seller/notification-preferences.json", title: "Seller notification preferences",
    description: "Seller alerts for orders, stock, moderation, reviews, payouts and announcements.",
    fields: ["new_order", "order_cancelled", "low_stock", "product_approved", "product_rejected", "new_review", "payout", "seller_announcements", "email", "push", "sms", "updated_at"]
  },
  {
    service: "store", key: "store", entryPath: "seller/store.json", title: "Store profile",
    description: "The seller's own store, found by Store.userId.",
    fields: ["id", "userId", "name", "slug", "logoUrl", "coverUrl", "verified", "rating", "reviewsCount", "productsCount", "location", "followersCount", "description", "phone", "email", "website", "vacationMode", "businessHours", "socialLinks", "createdAt", "updatedAt"]
  },
  {
    service: "store", key: "store-policy", entryPath: "seller/store-policies.json", title: "Store policies",
    description: "Return, refund, cancellation and privacy policy text attached to the seller's store.",
    fields: ["storeId", "returnPolicy", "refundPolicy", "cancellationPolicy", "privacyPolicy", "updatedAt"]
  },
  {
    service: "product", key: "products", entryPath: "seller/products.json", title: "Product catalogue",
    description: "Products owned by the seller's store; JSON specs and variants must retain their structure.",
    fields: ["id", "name", "brand", "description", "price", "rating", "reviewsCount", "storeId", "categoryId", "lowStockThreshold", "sku", "tags", "specs", "variants", "status", "views", "soldCount", "wishlistCount", "createdAt", "updatedAt", "deletedAt"]
  },
  {
    service: "product", key: "product-images", entryPath: "seller/product-images.json", title: "Product images",
    description: "Product image metadata and URLs; this worker does not download remote media files.",
    fields: ["id", "productId", "url", "isDefault", "sortOrder", "createdAt"]
  },
  {
    service: "product", key: "inventory", entryPath: "seller/inventory.json", title: "Inventory snapshot",
    description: "Current stock, reserved stock, threshold and last update for owned products.",
    fields: ["productId", "stock", "reserved", "threshold", "updatedAt"]
  },
  {
    service: "product", key: "inventory-movements", entryPath: "seller/inventory-movements.json", title: "Inventory movement history",
    description: "Movements concerning the seller's own products. The exporting service should not expose third-party actor IDs unnecessarily.",
    fields: ["id", "productId", "delta", "quantityBefore", "quantityAfter", "type", "referenceType", "referenceId", "reason", "createdAt"]
  },
  {
    service: "product", key: "inventory-audits", entryPath: "seller/inventory-audits.json", title: "Inventory audits",
    description: "Expected/counted stock, differences, reasons, notes and dates for products owned by this seller.",
    fields: ["productId", "expectedStock", "countedStock", "difference", "reason", "notes", "createdAt"]
  },
  {
    service: "product", key: "moderation-history", entryPath: "seller/product-moderation-history.json", title: "Product moderation history",
    description: "Actions and reasons concerning this seller's products, without private administrator metadata.",
    fields: ["productId", "action", "reason", "isAdminOverride", "createdAt"]
  },
  {
    service: "product", key: "promotions", entryPath: "seller/promotions.json", title: "Store promotions",
    description: "Promotions owned by the seller's store; platform-wide promotions are excluded.",
    fields: ["id", "storeId", "name", "type", "discount", "startDate", "endDate", "status", "code", "minimumOrderAmount", "maximumDiscount", "usageLimit", "usedCount", "isAutomatic", "createdAt", "updatedAt"]
  },
  {
    service: "product", key: "promotion-products", entryPath: "seller/promotion-products.json", title: "Products attached to promotions",
    description: "Associations between this seller's promotions and their products.",
    fields: ["promotionId", "productId"]
  },
  {
    service: "admin", key: "seller-application", entryPath: "seller/application/application.json", title: "Seller application",
    description: "This seller's application status and the business identity data submitted by the applicant.",
    fields: ["id", "status", "submittedAt", "verifiedAt", "comments", "storeName", "location", "businessType", "taxId", "registrationNumber", "approvedAt", "rejectionReason", "createdAt", "updatedAt"]
  },
  {
    service: "admin", key: "seller-application-documents", entryPath: "seller/application/documents.json", title: "Seller application documents",
    description: "Document metadata and private file references for documents submitted by this seller. The service must not return admin-only data.",
    fields: ["id", "applicationId", "type", "status", "fileUrl", "uploadedAt", "rejectionReason"]
  },
  {
    service: "admin", key: "seller-application-reviews", entryPath: "seller/application/reviews.json", title: "Seller application review decisions",
    description: "Decisions and reasons attached to the seller's application; administrator identifiers are excluded.",
    fields: ["applicationId", "action", "reason", "createdAt"]
  },
  {
    service: "order", key: "sales-orders", entryPath: "seller/sales-orders.json", title: "Seller sales orders",
    description: "Orders for this seller's store. The order service must redact buyer personal details not required for the seller's legal transaction record.",
    fields: ["order ID", "seller-owned line items", "quantities", "unit prices", "discount allocation", "totals", "order status history", "created/updated/cancelled/delivered timestamps"]
  },
  {
    service: "payment", key: "seller-payouts", entryPath: "seller/payouts.json", title: "Seller payouts and seller-owned payment records",
    description: "Only seller-owned payout/settlement records and necessary transaction references. No buyer payment credentials or payment secrets.",
    fields: ["payout/settlement ID", "order ID", "gross amount", "commission", "net amount", "currency", "status", "payout method label", "provider reference safe for disclosure", "timestamps"]
  },
  {
    service: "delivery", key: "seller-deliveries", entryPath: "seller/deliveries.json", title: "Delivery records related to seller's sales",
    description: "Delivery status, shipment reference, fees and timestamps for the seller's orders. Do not disclose a buyer's full address or phone unless the applicable transaction record requires it.",
    fields: ["delivery ID", "order ID", "tracking reference", "carrier", "status", "delivery fee", "timestamps"]
  },
  NOTIFICATIONS
];

export const OMITTED_DATASETS = [
  { name: "cart", reason: "No cart table/model was found in the schemas examined for this export plan." },
  { name: "reviews authored by the user", reason: "No Review model was present in the inspected Product and Store Prisma schemas." },
  { name: "recently viewed products", reason: "A preference controlling display of recent views exists, but no per-user view-history table was found." },
  { name: "binary product images and KYC files", reason: "This worker exports approved metadata/URLs only; remote binary downloads require an authenticated, allowlisted media endpoint." },
  { name: "global categories and platform settings", reason: "These are shared platform data rather than data owned by the requesting buyer/seller." },
  { name: "credentials and authentication secrets", reason: "Passwords, hashes, session tokens, CSRF tokens, verification/reset codes, 2FA secrets and recovery-code hashes must not be included." }
] as const;

export function getExportPlan(role: ExportRole): readonly DatasetDefinition[] {
  return role === "BUYER" ? BUYER_DATASETS : SELLER_DATASETS;
}

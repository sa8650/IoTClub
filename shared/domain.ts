/** Domain rules shared by the API and the browser. The API is always the authority. */

export type OrderStatus =
  | "placed" | "confirmed" | "processing" | "packed" | "ready_for_dispatch" | "shipped"
  | "in_transit" | "out_for_delivery" | "delivered" | "delivery_failed" | "returned" | "cancelled";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  placed: "Order placed",
  confirmed: "Confirmed",
  processing: "Processing",
  packed: "Packed",
  ready_for_dispatch: "Ready for dispatch",
  shipped: "Shipped",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  delivery_failed: "Delivery failed",
  returned: "Returned",
  cancelled: "Cancelled",
};

/** Transitions a seller may request. Cancellation and returns have dedicated flows. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  placed: ["confirmed"],
  confirmed: ["processing", "packed"],
  processing: ["packed", "ready_for_dispatch"],
  packed: ["ready_for_dispatch", "shipped"],
  ready_for_dispatch: ["shipped"],
  shipped: ["in_transit", "out_for_delivery", "delivered", "delivery_failed"],
  in_transit: ["out_for_delivery", "delivered", "delivery_failed"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivery_failed: ["out_for_delivery", "returned"],
  delivered: [],
  returned: [],
  cancelled: [],
};

export const PRE_DISPATCH: OrderStatus[] = ["placed", "confirmed", "processing", "packed", "ready_for_dispatch"];
export const TRACK_STEPS: OrderStatus[] = ["placed", "confirmed", "processing", "packed", "ready_for_dispatch", "shipped", "in_transit", "out_for_delivery", "delivered"];

export type PaymentMethod = "cod" | "bkash" | "nagad" | "rocket";
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cod: "Cash on delivery",
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
};

export type PaymentStatus = "pending" | "awaiting_verification" | "verified" | "failed" | "refunded" | "cod_pending" | "cod_collected";
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: "Pending",
  awaiting_verification: "Awaiting manual verification",
  verified: "Verified",
  failed: "Failed",
  refunded: "Refunded",
  cod_pending: "Cash on delivery pending",
  cod_collected: "Cash collected",
};
export const PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  pending: ["awaiting_verification", "verified", "failed"],
  awaiting_verification: ["verified", "failed"],
  verified: ["refunded"],
  failed: ["awaiting_verification", "verified"],
  refunded: [],
  cod_pending: ["cod_collected", "failed"],
  cod_collected: ["refunded"],
};

export type StoreStatus = "draft" | "submitted" | "under_review" | "info_required" | "approved" | "rejected" | "suspended";
export const STORE_STATUS_LABEL: Record<StoreStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  info_required: "Additional information required",
  approved: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
};

export type ProductStatus = "draft" | "pending_review" | "published" | "rejected" | "archived" | "suspended";
export const PRODUCT_STATUS_LABEL: Record<ProductStatus, string> = {
  draft: "Draft",
  pending_review: "Pending review",
  published: "Published",
  rejected: "Rejected",
  archived: "Archived",
  suspended: "Removed by admin",
};

export type Condition = "new" | "used" | "refurbished" | "open_box";
export const CONDITION_LABEL: Record<Condition, string> = {
  new: "Brand new",
  used: "Used",
  refurbished: "Refurbished",
  open_box: "Open box",
};

export type ReturnStatus = "requested" | "approved" | "rejected" | "received" | "refunded" | "withdrawn" | "escalated";
export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  requested: "Requested",
  approved: "Approved, send item back",
  rejected: "Rejected",
  received: "Item received",
  refunded: "Refunded",
  withdrawn: "Withdrawn",
  escalated: "Escalated to support",
};
export const RETURN_REASONS: Record<string, { label: string; sellerFault: boolean }> = {
  defective: { label: "Item is defective or dead on arrival", sellerFault: true },
  wrong_item: { label: "Wrong item received", sellerFault: true },
  not_as_described: { label: "Not as described", sellerFault: true },
  damaged: { label: "Damaged in delivery", sellerFault: false },
  incompatible: { label: "Not compatible with my project", sellerFault: false },
  changed_mind: { label: "No longer needed", sellerFault: false },
};

/** Who is responsible for a seller-side cancellation. Only `seller` hurts reputation. */
export const SELLER_CANCEL_REASONS: Record<string, { label: string; fault: "seller" | "external" }> = {
  out_of_stock: { label: "Item is out of stock", fault: "seller" },
  pricing_error: { label: "Listing had a pricing error", fault: "seller" },
  cannot_fulfil: { label: "Unable to prepare the order", fault: "seller" },
  customer_unreachable: { label: "Customer could not be reached", fault: "external" },
  payment_not_received: { label: "Payment was not received", fault: "external" },
  delivery_unavailable: { label: "Courier does not serve the address", fault: "external" },
  suspected_fraud: { label: "Order appears fraudulent", fault: "external" },
};
export const CUSTOMER_CANCEL_REASONS: Record<string, string> = {
  changed_mind: "I changed my mind",
  ordered_by_mistake: "I ordered by mistake",
  found_elsewhere: "I found it elsewhere",
  delivery_too_slow: "Delivery is taking too long",
  wrong_details: "I entered the wrong details",
};

export const REPORT_REASONS: Record<string, string> = {
  counterfeit: "Counterfeit or fake item",
  misleading: "Misleading information",
  prohibited: "Prohibited item",
  spam: "Spam",
  abusive: "Abusive or harassing content",
  fraud: "Suspected fraud",
  other: "Something else",
};

export type TicketStatus = "open" | "in_progress" | "waiting_customer" | "waiting_seller" | "escalated" | "resolved" | "closed";
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  waiting_customer: "Waiting for customer",
  waiting_seller: "Waiting for seller",
  escalated: "Escalated",
  resolved: "Resolved",
  closed: "Closed",
};
export const TICKET_CATEGORY_LABEL: Record<string, string> = {
  general: "General question",
  account: "Account",
  order_problem: "Problem with an order",
  payment: "Payment",
  return_dispute: "Return or refund dispute",
  seller_complaint: "Complaint about a seller",
  technical: "Website problem",
};

export const PERMISSIONS: Record<string, string> = {
  "overview.view": "See the admin overview",
  "customers.view": "View customers",
  "customers.manage": "Suspend and reactivate customers",
  "sellers.view": "View sellers and stores",
  "sellers.verify": "Approve, reject and request information",
  "sellers.manage": "Suspend sellers, badges and violations",
  "kyc.view": "Open identity documents and NID data",
  "products.view": "View all listings",
  "products.moderate": "Approve, reject and remove listings",
  "catalog.manage": "Manage categories, brands and synonyms",
  "orders.view": "View orders, payments and shipments",
  "orders.manage": "Cancel orders on behalf of the marketplace",
  "reviews.moderate": "Moderate reviews and questions",
  "reports.manage": "Handle reports and complaints",
  "coupons.moderate": "Disable fraudulent coupons",
  "ranking.manage": "Reset, override and recalculate rankings",
  "support.manage": "Handle support tickets",
  "content.manage": "Manage banners and homepage sections",
  "notifications.manage": "Send announcements and read the email log",
  "settings.manage": "Change website, SEO and policy settings",
  "roles.manage": "Manage admin roles and members",
  "audit.view": "Read the audit log",
};
export type Permission = keyof typeof PERMISSIONS;

export function hasPermission(granted: string[] | null | undefined, needed: string): boolean {
  return Boolean(granted && (granted.includes("*") || granted.includes(needed)));
}

export const KYC_CONSENT_VERSION = "2026-12";
export const MAX_LINE_QUANTITY = 999;

/** Money is stored as integer paisa. */
export function formatMoney(minor: number): string {
  const taka = minor / 100;
  return `৳${taka.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(taka) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export const slugify = (value: string): string =>
  value.normalize("NFKD").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

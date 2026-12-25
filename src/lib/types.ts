import type { Condition, OrderStatus, PaymentMethod, PaymentStatus, ProductStatus, ReturnStatus, StoreStatus, TicketStatus } from "../../shared/domain";

export interface Page<T> { items: T[]; total: number; page: number; pageSize: number; pages: number }
export interface Tab { status: string; n: number }

export interface SessionUser {
  id: string; email: string; fullName: string; phone: string | null; preferredDistrict: string | null; roleName: string | null; permissions: string[] | null;
  store: { id: string; slug: string | null; name: string; status: StoreStatus } | null;
}
export interface Site { siteName: string; tagline: string; supportEmail: string; supportPhone: string; officeAddress: string; allowGuestCheckout: boolean; allowSellerApplications: boolean; maintenanceMessage: string; titleSuffix: string }
export interface Session {
  user: SessionUser | null; csrfToken: string | null; site: Site;
  counts: { cart: number; notifications: number; messages: number; storeMessages: number; wishlist: number };
  policy: { defaultReturnDays: number; kycRetentionDaysAfterRejection: number; kycRetentionDaysAfterClosure: number };
  announcements: {
    bar: { text: string; link: string } | null;
    modal: { type: "promotion" | "warning"; title: string; message: string; image: string; link: string; frequency: "session" | "period"; periodHours: number } | null;
  } | null;
}

export interface ProductCard {
  id: string; slug: string; name: string; modelNumber: string; brand: string | null; condition: Condition; price: number; listPrice: number; discountPercent: number; stock: number; variantCount: number;
  ratingAvg: number; ratingCount: number; image: string | null; storeId: string; storeName: string; storeSlug: string; storeOpen: boolean; specs: string[]; status: ProductStatus;
}
export interface StoreCard {
  id: string; slug: string; name: string; description: string; district: string; logo: string | null; ratingAvg: number; ratingCount: number; followers: number; score: number; tier: string; completedOrders: number;
  productCount: number; isFeatured: boolean; isBusinessVerified: boolean; isOpen: boolean; approvedAt: number;
}
export interface Category { id: string; name: string; slug: string; icon: string; description: string; count: number; children?: Category[] }
export interface Facet { slug: string; name: string; n: number }

export interface Variant { id: string; name: string; sku: string; listPrice: number; price: number; stock: number; image: string | null }
export interface ShippingOption { service: "standard" | "express"; baseFee: number; fee: number; freeOver: number | null; minDays: number; maxDays: number; zone: string }
export interface ProductView {
  id: string; slug: string; name: string; modelNumber: string; summary: string; description: string; condition: Condition; conditionNote: string; warranty: string; shippingNote: string; datasheetUrl: string; documentationUrl: string;
  isReturnable: boolean; status: ProductStatus; price: number; listPrice: number; discountPercent: number; stock: number; ratingAvg: number; ratingCount: number; publishedAt: number;
  brand: { name: string; slug: string } | null; category: { name: string; slug: string }; parentCategory: { name: string; slug: string } | null;
  images: { id: string; url: string; thumb: string; alt: string }[]; variants: Variant[]; specs: { key: string; label: string; value: string; unit: string }[];
  shippingRestriction: { mode: "only" | "except"; districts: string[] } | null; shipping: ShippingOption[] | null;
  store: StoreCard & { returnPolicy: string; returnWindowDays: number; closedMessage: string; handlingDays: number };
  wished: boolean; following: boolean; isOwner: boolean; related: ProductCard[]; moreFromStore: ProductCard[];
}
export interface Review { id: string; rating: number; title: string; body: string; createdAt: number; sellerResponse: string; author: string; images?: { url: string; thumb: string }[]; productName?: string; productSlug?: string }

export interface CartLine {
  variantId: string; productId: string; slug: string; name: string; variantName: string; sku: string; image: string | null; quantity: number; unitPrice: number; listPrice: number; lineTotal: number; available: number; issue: string | null; deliverable: boolean;
}
export interface Quote {
  cartId: string | null; version: number; store: { id: string; name: string; slug: string; logo: string | null; district: string } | null; lines: CartLine[]; itemCount: number; subtotal: number;
  coupon: { code: string; error?: string | null; description?: string } | null; discount: number; shipping: ShippingOption[]; shippingFee: number | null; service: string | null; total: number; issues: string[]; savings: number;
}
export interface PayMethod { method: PaymentMethod; accountType: string; accountName: string; accountNumber: string; instructions: string; requiresReference: number; isEnabled?: number }

export interface OrderRow { id: string; invoiceId: string; status: OrderStatus; total: number; itemCount: number; createdAt: number; storeName: string; storeSlug: string; paymentMethod: PaymentMethod; paymentStatus: PaymentStatus; firstItem: string; image: string | null }
export interface OrderItem { id: string; productId: string; variantId: string; name: string; variantName: string; sku: string; unitPrice: number; quantity: number; lineTotal: number; isReturnable: number; warranty: string; slug: string; reviewId: string | null; rating: number | null; image: string | null }
export interface ReturnRequest { id: string; orderItemId: string; quantity: number; reasonCode: string; details: string; status: ReturnStatus; sellerNote: string; refund: number; hasEvidence: number; createdAt: number; updatedAt: number }
export interface OrderView {
  id: string; invoiceId: string; issuedAt: number; status: OrderStatus; createdAt: number; updatedAt: number; isGuest: boolean;
  customer: { name: string; phone: string; email: string }; address: { line: string; district: string; area: string; postalCode: string; instructions: string };
  store: { id: string; name: string; slug: string; district: string; address: string; returnWindowDays: number; supportPhone: string; supportEmail: string };
  items: OrderItem[]; couponCode: string; subtotal: number; discount: number; shippingFee: number; total: number; itemCount: number; shippingService: string; minDays: number; maxDays: number;
  cancelRequestedAt: number | null; cancelRequestReason: string; cancelledBy: string | null; cancelNote: string; deliveredAt: number | null; shippedAt: number | null;
  payment: { id: string; method: PaymentMethod; status: PaymentStatus; amount: number; refunded: number; reference: string; senderNumber: string; verifiedAt: number | null; account: Record<string, string>; events: { actorType: string; fromStatus: string | null; toStatus: PaymentStatus; note: string; createdAt: number }[]; advance: { minor: number; method: string; status: string; reference: string; senderNumber: string; verifiedAt: number | null } };
  shipment: { courierName: string; trackingNumber: string; trackingUrl: string; dispatchNote: string; dispatchedAt: number | null };
  events: { actorType: string; event: string; fromStatus: string | null; toStatus: string | null; note: string; createdAt: number }[];
  proofs: { id: string; recipientName: string; note: string; deliveredAt: number; createdAt: number; submittedBy: string; hasFile: number }[];
  returns: ReturnRequest[]; nextStatuses: OrderStatus[]; nextPaymentStatuses: PaymentStatus[]; via?: "owner" | "token";
}

export interface Address { id: string; label: string; fullName: string; phone: string; addressLine: string; district: string; area: string; postalCode: string; instructions: string; isDefault: number }
export interface Notice { id: string; audience: string; kind: string; title: string; body: string; link: string; readAt: number | null; createdAt: number }
export interface Ticket {
  id: string; number: string; category: string; subject: string; status: TicketStatus; priority: string; outcome: string; createdAt: number; updatedAt: number; contactName: string; storeName: string | null; invoiceId: string | null; orderId?: string | null; assignee: string | null;
  resolution?: string; messages?: { id: string; role: string; author: string; body: string; isInternal: number; hasEvidence: number; createdAt: number }[];
}
export interface Factor { key: string; label: string; weight: number; value: number; points: number; detail: string }
export interface Breakdown { factors: Factor[]; adjustments: { label: string; points: number }[]; confidence?: number; raw?: number }

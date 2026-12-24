/** Defaults for every administrator-editable setting. Rows in platform_settings override them. */

export interface SiteSettings {
  siteName: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
  officeAddress: string;
  requireProductReview: boolean;
  allowGuestCheckout: boolean;
  allowSellerApplications: boolean;
  maintenanceMessage: string;
}
/** Who emails come from. The API key itself is a Cloudflare secret and never stored here. */
export interface EmailSettings {
  senderEmail: string;
  /** The site name is used when this is empty. */
  senderName: string;
}
export interface SeoSettings {
  titleSuffix: string;
  homeTitle: string;
  homeDescription: string;
  socialImageUrl: string;
  allowIndexing: boolean;
}
export interface PolicySettings {
  defaultReturnDays: number;
  maxReturnDays: number;
  autoApproveReturns: false;
  kycRetentionDaysAfterRejection: number;
  kycRetentionDaysAfterClosure: number;
  notificationRetentionDays: number;
}

/** Ranking weights. Bump RANKING_VERSION in server/services/ranking.ts when the formula itself changes. */
export interface RankingSettings {
  seller: {
    rating: number;
    delivery: number;
    cancellations: number;
    complaints: number;
    fulfilment: number;
    returns: number;
    experience: number;
    ratingPriorMean: number;
    ratingPriorWeight: number;
  };
  product: {
    rating: number;
    seller: number;
    sales: number;
    conversion: number;
    price: number;
    shipping: number;
    listing: number;
    freshness: number;
    discount: number;
    ratingPriorMean: number;
    ratingPriorWeight: number;
  };
  search: { relevance: number; quality: number; outOfStockPenalty: number };
  trending: { view: number; cartAdd: number; order: number; halfLifeDays: number; windowDays: number };
  lowSellerPenaltyBelow: number;
}

export interface AllSettings {
  site: SiteSettings;
  email: EmailSettings;
  seo: SeoSettings;
  policy: PolicySettings;
  ranking: RankingSettings;
}

export const DEFAULT_SETTINGS: AllSettings = {
  site: {
    siteName: "IoTClub",
    tagline: "Electronics marketplace for makers and engineers",
    supportEmail: "",
    supportPhone: "",
    officeAddress: "",
    requireProductReview: false,
    allowGuestCheckout: true,
    allowSellerApplications: true,
    maintenanceMessage: "",
  },
  email: { senderEmail: "", senderName: "" },
  seo: {
    titleSuffix: "IoTClub",
    homeTitle: "IoTClub: microcontrollers, sensors and electronics from verified sellers",
    homeDescription: "Buy ESP32, Raspberry Pi, sensors, displays, batteries and mini PCs in Bangladesh from identity-verified sellers. Cash on delivery available.",
    socialImageUrl: "",
    allowIndexing: true,
  },
  policy: {
    defaultReturnDays: 7,
    maxReturnDays: 30,
    autoApproveReturns: false,
    kycRetentionDaysAfterRejection: 90,
    kycRetentionDaysAfterClosure: 365,
    notificationRetentionDays: 180,
  },
  ranking: {
    seller: { rating: 35, delivery: 20, cancellations: 15, complaints: 12, fulfilment: 8, returns: 5, experience: 5, ratingPriorMean: 3.8, ratingPriorWeight: 6 },
    product: { rating: 24, seller: 22, sales: 16, conversion: 8, price: 7, shipping: 5, listing: 8, freshness: 6, discount: 4, ratingPriorMean: 3.8, ratingPriorWeight: 5 },
    search: { relevance: 65, quality: 35, outOfStockPenalty: 25 },
    trending: { view: 1, cartAdd: 4, order: 10, halfLifeDays: 4, windowDays: 14 },
    lowSellerPenaltyBelow: 45,
  },
};

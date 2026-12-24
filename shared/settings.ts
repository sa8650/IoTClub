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
/** What a new seller must provide before an application can be sent. */
export interface VerificationSettings {
  /** Master switch: off means no identity details, NID or documents are required. */
  requireIdentity: boolean;
  requirePersonal: boolean;
  requireNidNumber: boolean;
  requireNidFront: boolean;
  requireNidBack: boolean;
  requireSelfie: boolean;
  requireTradeLicense: boolean;
  requireExtraDocuments: boolean;
}
/** The narrow scrolling bar above the site header. */
export interface AnnouncementBarSettings {
  enabled: boolean;
  text: string;
  link: string;
}
/** The promotional or warning dialog shown over the site. 0 in the dates means no limit. */
export interface AnnouncementModalSettings {
  enabled: boolean;
  type: "promotion" | "warning";
  title: string;
  message: string;
  /** Set through the admin media picker; the file lives in the public banner folder. */
  imageAssetId: string;
  link: string;
  /** "session" shows it once per browser tab; "period" once per visitor for periodHours. */
  frequency: "session" | "period";
  periodHours: number;
  startsAt: number;
  endsAt: number;
}
export interface AnnouncementsSettings {
  bar: AnnouncementBarSettings;
  modal: AnnouncementModalSettings;
}
/** Editable copy of one public page. An empty published field means "show the built-in default". */
export interface PageSettings {
  title: string;
  content: string;
  publishedTitle: string;
  publishedContent: string;
  updatedAt: number;
}
export type PageKey = "help" | "shipping" | "returns" | "contact" | "company" | "about" | "sell" | "terms" | "privacy";
export type PagesSettings = Record<PageKey, PageSettings>;
/** Every editable public page, in menu order. */
export const PAGE_KEYS: PageKey[] = ["help", "shipping", "returns", "contact", "company", "about", "sell", "terms", "privacy"];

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
  verification: VerificationSettings;
  announcements: AnnouncementsSettings;
  pages: PagesSettings;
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
  verification: {
    requireIdentity: true,
    requirePersonal: true,
    requireNidNumber: true,
    requireNidFront: true,
    requireNidBack: true,
    requireSelfie: false,
    requireTradeLicense: false,
    requireExtraDocuments: false,
  },
  announcements: {
    bar: { enabled: false, text: "", link: "" },
    modal: { enabled: false, type: "promotion", title: "", message: "", imageAssetId: "", link: "", frequency: "session", periodHours: 24, startsAt: 0, endsAt: 0 },
  },
  // The draft starts as the site's current copy; published* stays empty until an admin publishes.
  pages: {
    help: {
      title: "Help", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `## Ordering

**Do I need an account?**
No. You can order as a guest with your name, mobile number and address. An account lets you review products, message sellers and see all your orders in one place.

**Why can my cart only hold one store's items?**
Each seller packs and sends their own parcels, so one order belongs to one store. Finish the first order, then start the next.

**How do I cancel an order?**
Open the order. Before the seller confirms it, you can cancel at once. After that, you can ask the seller to stop it until it is sent.

## Payment

**Which payment methods can I use?**
Every store takes cash on delivery. Many also take bKash, Nagad or Rocket. The store's number is shown at checkout and on the order.

**What do I do with the transaction ID?**
Enter it at checkout or later on the order page. The seller compares it with their account and then confirms the payment. Until then the order says that the payment awaits checking.

**Will anyone ask for my PIN?**
Never. Do not share a PIN or a one-time code with anyone, including a seller or our team.

## Delivery and returns

**Where is my order?**
Open it from your account, or use [Track an order](/track-order) with the invoice number and your mobile number.

**How do I return something?**
Open the delivered order and choose Return next to the item. Say what is wrong and add a photo if you can. The seller answers there.

**The seller refused my return. What now?**
Open the return on the order page and choose Get help from the marketplace. Our team reads both sides and decide.

## Safety

**How do I report a product, store or message?**
Use Report on that page. Reports are private. Our team reads each one.

**Can the marketplace read my messages with sellers?**
Only when one of you reports the conversation, and only while that report is open. Each time is recorded.

Still stuck? [Contact support](/contact).`,
    },
    shipping: {
      title: "Shipping policy", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `Sellers deliver with couriers they choose. Each store sets its own areas, fees and delivery times.

## Fees and times

Choose your district on a product page to see the fee and the expected time. The final fee is shown at checkout before you order. Some stores deliver free above a certain amount.

## Following a parcel

The order page shows each step from confirmation to delivery, with the courier and tracking number when the seller adds them.

## When the parcel arrives

Check the outside of the box before you pay the courier. If it is open or damaged, take a photo and refuse it, or accept it and request a return the same day.

## Failed delivery

If the courier cannot reach you, the seller tries again or takes the parcel back. Keep your phone reachable on the delivery day.`,
    },
    returns: {
      title: "Return policy", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `The return period starts on the delivery day. Most stores accept returns for {{returnDays}} days. The exact period is on the product page and the store page.

## What you can return

- Items that do not work, arrived damaged, or are not what was described.
- Unused items you no longer need, when the store allows it.

Some items cannot be returned. The product page says so before you buy.

## How it works

- Open the order, choose Return next to the item and explain the problem.
- The seller approves the request and tells you where to send the item, or explains why not.
- After checking the item, the seller refunds you by the method you agree on.

## If you disagree

Choose Get help from the marketplace on the return. Our team looks at the photos, the messages you share and the order history, then decides.`,
    },
    contact: {
      title: "Contact support", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `For questions about one product or order, the seller usually answers fastest. Use the form below for anything the marketplace should handle - order problems, account questions and reports.`,
    },
    company: {
      title: "Company", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `{{siteName}} is run from Dhaka for makers, students and engineers across Bangladesh.

## What we do

We connect buyers with independent electronics shops. Sellers list their own stock, set their own prices and send their own parcels; we run the website, the search, the reviews and the support desk.

## How we are paid

The marketplace does not hold customer money. Buyers pay sellers directly, and stores pay nothing to appear in search.

## Contact

Write to us through the [contact page](/contact) and keep the request number we give you.`,
    },
    about: {
      title: "About {{siteName}}", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `{{siteName}} is a marketplace for microcontrollers, sensors, modules, components and tools in Bangladesh. Independent shops list their own stock here, set their own prices and send their own parcels.

## How we choose who can sell

Every seller sends proof of identity before opening a store when identity checks are on. A person on our team reviews it. Sellers who cancel orders, send wrong items or ignore complaints fall in the search results, and we suspend stores that keep doing it.

## How products are ordered

Results depend on how well a product matches your search, on verified reviews, on the seller's delivery record and on whether the item is in stock. Sellers cannot pay to rank higher.

## Reviews

Only a customer who received a product can review it, once per order. We hide a review only when it breaks the rules, and the seller cannot remove it.

Ready to start? [Open a store](/sell) or [contact us](/contact).`,
    },
    sell: {
      title: "Sell your electronics to makers across Bangladesh", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `Your store gets its own page, stock control, coupons, delivery zones and order tracking. Customers pay you directly.

## How it works

1. **Create an account.** Use your own name and email address.
2. **Send your store details.** A person on our team reviews them. When identity checks are on, your documents are encrypted.
3. **Add delivery areas and payment numbers.** You set your own fees. Cash on delivery is always on.
4. **Publish products.** Add photos, specifications and stock, then start taking orders.

## What you need

- A Bangladeshi mobile number
- An address that couriers can collect from
- A trade licence, if you have one
- Identity details and documents, when the marketplace requires them

## How {{siteName}} ranks stores

By verified ratings, on-time delivery, few cancellations and few complaints. New stores start in the middle, so you are visible from the first day. Nobody can pay for a better place.`,
    },
    terms: {
      title: "Terms of use", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `## The marketplace

{{siteName}} connects customers with independent sellers. When you place an order, the sale is between you and that seller. The seller is responsible for the product, the invoice and the delivery.

## Your account

Give correct information and keep your password private. You are responsible for what happens in your account. We may suspend accounts used for fraud, abuse or fake orders.

## Orders and prices

The price and delivery fee shown when you place the order are final. A seller may cancel an order they cannot supply. If you already paid, they must return the full amount.

## Payment

Cash on delivery is paid to the courier. Mobile wallet payments go directly to the seller, who checks them by hand. {{siteName}} does not hold the money.

## Returns

Each store sets its return period, normally {{returnDays}} days from delivery. Your rights under the Consumer Rights Protection Act 2009 are not affected. See the [return policy](/return-policy).

## Reviews and messages

Write honestly and about your own experience. We remove content that is abusive, false or unrelated.

## Sellers

Sellers must pass an identity check when it is required, describe items correctly, own the stock they list and send orders on time. Counterfeit, unsafe and illegal goods are not allowed. We may remove listings or suspend stores that break these rules.

## Problems

Contact the seller first, then [our support team](/contact). These terms follow the laws of Bangladesh.`,
    },
    privacy: {
      title: "Privacy policy", publishedTitle: "", updatedAt: 0, publishedContent: "",
      content: `This page says what {{siteName}} keeps about you, why, who can see it and for how long.

## What we keep

- **Account:** name, email, optional mobile number and district, and a one-way hash of your password. We cannot read your password.
- **Orders:** what you bought, the delivery address, the payment method and, for mobile wallets, the transaction ID and the number you paid from.
- **Messages, reviews, questions and support requests** that you write.
- **Security records:** sign-in times, browser type and a scrambled form of your IP address, used to stop abuse.
- **Sellers only:** legal name, date of birth, addresses, NID number and documents.

## Who can see it

- The seller of an order sees your name, mobile number, address and payment reference for that order.
- Reviews show your first name.
- Our staff see only what their role allows. Opening a seller's identity record is logged every time.
- We use Cloudflare to run the site and store files, and Brevo to send email. We do not sell your data and we show no advertising.

## Seller identity documents

These are encrypted before they are stored and are never public. They are deleted {{retentionRejection}} days after a rejected application and {{retentionClosure}} days after a store closes, unless the law requires us to keep them longer.

## Cookies and storage on your device

We use one cookie to keep you signed in and one to remember a guest cart. Your browser also stores your theme, chosen district, recently viewed products and access to guest orders. None of it follows you to other websites.

## Your choices

You can change your details and addresses in your account at any time. To get a copy of your data or to delete your account, [contact support](/contact). We keep invoices as long as accounting rules require.`,
    },
  },
  ranking: {
    seller: { rating: 35, delivery: 20, cancellations: 15, complaints: 12, fulfilment: 8, returns: 5, experience: 5, ratingPriorMean: 3.8, ratingPriorWeight: 6 },
    product: { rating: 24, seller: 22, sales: 16, conversion: 8, price: 7, shipping: 5, listing: 8, freshness: 6, discount: 4, ratingPriorMean: 3.8, ratingPriorWeight: 5 },
    search: { relevance: 65, quality: 35, outOfStockPenalty: 25 },
    trending: { view: 1, cartAdd: 4, order: 10, halfLifeDays: 4, windowDays: 14 },
    lowSellerPenaltyBelow: 45,
  },
};

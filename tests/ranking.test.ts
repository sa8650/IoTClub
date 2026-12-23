import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { bayesianRating, scoreProduct, scoreSeller, type ProductSignals, type SellerSignals } from "../server/services/ranking";
import { buy, expectCode, listProduct, openShop, ship, signUp, superAdmin, World, type Client, type Listed, type Shop } from "./harness";

const weights = DEFAULT_SETTINGS.ranking;
const seller = (s: Partial<SellerSignals> = {}): SellerSignals => ({ reviewers: 0, ratingSum: 0, negative: 0, completed: 0, undelivered: 0, accepted: 0, sellerCancelled: 0, shipped: 0, onTime: 0, overdue: 0, complaints: 0, faultReturns: 0, violationPoints: 0, overridePoints: 0, ...s });
const orders = (n: number, rating: number, reviewers = n) => seller({ completed: n, accepted: n, shipped: n, onTime: n, reviewers, ratingSum: reviewers * rating });
const scoreOf = (s: SellerSignals) => scoreSeller(s, weights.seller).score;

describe("seller reputation formula", () => {
  it("ranks a proven 4.7 above a single 5-star review", () => {
    expect(scoreOf(orders(200, 4.7))).toBeGreaterThan(scoreOf(orders(1, 5)));
    expect(bayesianRating(5, 1, 4, 8)).toBeLessThan(bayesianRating(4.7 * 200, 200, 4, 8));
  });
  it("does not reward order count alone", () => {
    expect(scoreOf(orders(30, 4.8))).toBeGreaterThan(scoreOf(orders(500, 3)));
  });
  it("starts new sellers at neutral, not at the bottom", () => {
    expect(scoreSeller(seller(), weights.seller)).toMatchObject({ score: 70, tier: "new" });
  });
  it("never lets a failure raise the score of a new seller", () => {
    for (const change of [{ sellerCancelled: 1, accepted: 1 }, { undelivered: 1, accepted: 1 }, { overdue: 1, accepted: 1 }, { complaints: 1, accepted: 1 }]) expect(scoreOf(seller(change))).toBeLessThan(70);
  });
  it("lowers the score for seller cancellations, complaints and late dispatch", () => {
    const good = orders(40, 4.6);
    for (const change of [{ sellerCancelled: 8 }, { complaints: 5 }, { onTime: 10 }, { undelivered: 12 }, { faultReturns: 8 }, { violationPoints: 10 }]) expect(scoreOf({ ...good, ...change })).toBeLessThan(scoreOf(good));
  });
  it("explains itself", () => {
    const { breakdown } = scoreSeller(orders(12, 4.5), weights.seller);
    expect(breakdown.factors.map((f) => f.key)).toEqual(["rating", "delivery", "cancellations", "complaints", "fulfilment", "returns", "experience"]);
    expect(breakdown.factors.every((f) => f.detail.length > 0)).toBe(true);
  });
  it("gives the same answer for the same input", () => {
    expect(scoreSeller(orders(12, 4.5), weights.seller)).toEqual(scoreSeller(orders(12, 4.5), weights.seller));
  });
});

describe("product formula", () => {
  const product = (s: Partial<ProductSignals> = {}): ProductSignals => ({ reviewers: 0, ratingSum: 0, sellerScore: 80, buyers: 0, units: 0, views: 0, orders: 0, peerPrice: null, price: 65_000, coverage: 1, images: 3, descriptionLength: 400, specs: 5, hasBrand: true, hasModel: true, hasDatasheet: true, ageDays: 10, discount: 0, overridePoints: 0, ...s });
  it("penalises unreliable sellers and rewards fair prices", () => {
    const base = scoreProduct(product(), weights).score;
    expect(scoreProduct(product({ sellerScore: 30 }), weights).score).toBeLessThan(base);
    expect(scoreProduct(product({ peerPrice: 80_000 }), weights).score).toBeGreaterThan(base);
    expect(scoreProduct(product({ peerPrice: 50_000 }), weights).score).toBeLessThan(base);
  });
});

describe("ranking in the marketplace", () => {
  let w: World;
  let admin: Client;
  let shop: Shop;
  let board: Listed;
  const score = async () => (await w.one("SELECT score FROM seller_rankings WHERE store_id = ?", shop.storeId)).score as number;
  beforeAll(async () => {
    w = await World.create();
    admin = await superAdmin(w);
    shop = await openShop(w, admin, "Volt House");
    board = await listProduct(w, shop, {}, { stock: 100 });
  });
  afterAll(() => w.close());
  const placed = async (client: Client, phone: string) => {
    w.advance(120);
    const r = await buy(client, { variantId: board.variantId, address: { phone } });
    return { invoiceId: r.body.invoiceId as string, token: r.body.accessToken as string, id: (await w.one("SELECT order_id FROM invoices WHERE id = ?", r.body.invoiceId)).order_id as string };
  };

  it("ignores cancellations caused by customers", async () => {
    const before = await score();
    for (let i = 0; i < 3; i++) {
      const c = w.visitor();
      const o = await placed(c, `0171100000${i}`);
      await c.ok("POST", `/orders/${o.invoiceId}/cancel`, { reasonCode: "changed_mind" }, { "x-order-token": o.token });
    }
    expect(await score()).toBe(before);
    const o = await placed(w.visitor(), "01711000009");
    await shop.client.ok("POST", `/seller/orders/${o.id}/cancel`, { reasonCode: "out_of_stock" });
    expect(await score()).toBeLessThan(before);
  });

  it("counts at most three completed orders from one buyer", async () => {
    const fan = await signUp(w, "fan@shop.test");
    for (let i = 0; i < 5; i++) await ship(shop, (await placed(fan, "01722000001")).id);
    expect((await w.one("SELECT completed_orders FROM seller_rankings WHERE store_id = ?", shop.storeId)).completed_orders).toBe(3);
  });

  it("records history and keeps every order, invoice and review after a reset", async () => {
    const buyer = await signUp(w, "rater@shop.test");
    const o = await placed(buyer, "01722000002");
    await ship(shop, o.id);
    await buyer.ok("POST", "/reviews", { invoiceId: o.invoiceId, productId: board.id, rating: 5, body: "Exactly as described, thank you." });
    const count = () => w.one("SELECT (SELECT COUNT(*) FROM orders) o, (SELECT COUNT(*) FROM invoices) i, (SELECT COUNT(*) FROM product_reviews) r");
    const before = await count();
    const scoreBefore = await score();
    expect((await admin.ok("GET", `/admin/ranking/sellers/${shop.storeId}/history`)).length).toBeGreaterThan(0);
    w.advance(5);
    await admin.ok("POST", `/admin/ranking/sellers/${shop.storeId}/reset`);
    expect(await count()).toEqual(before);
    expect(await score()).toBe(70);
    expect(scoreBefore).not.toBe(70);
    const history = await admin.ok("GET", `/admin/ranking/sellers/${shop.storeId}/history`);
    expect(history[0]).toMatchObject({ reason: "Reset by administrator", actor: "Site Admin", score: 70 });
    expect((await w.visitor().ok("GET", `/products/${board.slug}`)).ratingCount).toBe(1);
  });

  it("applies and removes a visible manual adjustment", async () => {
    await admin.ok("PUT", `/admin/ranking/sellers/${shop.storeId}/override`, { points: -12, reason: "Under investigation" });
    expect(await score()).toBe(58);
    const row = (await admin.ok("GET", "/admin/ranking/sellers")).items[0];
    expect(row).toMatchObject({ overridePoints: -12, overrideReason: "Under investigation" });
    await admin.ok("DELETE", `/admin/ranking/sellers/${shop.storeId}/override`);
    expect(await score()).toBe(70);
  });

  it("recalculates everything, stamps the version and stays admin-only", async () => {
    await admin.ok("PUT", "/admin/ranking/config", { seller: { rating: 50 } });
    expect(await admin.ok("POST", "/admin/ranking/recalculate", {})).toEqual({ processed: 1, next: null });
    const row = await w.one("SELECT version, breakdown FROM seller_rankings WHERE store_id = ?", shop.storeId);
    expect(row.version).toBe((await admin.ok("GET", "/admin/ranking/config")).version);
    expect(JSON.parse(row.breakdown).factors[0].weight).toBe(50);
    expectCode(await shop.client.post("/admin/ranking/recalculate", {}), 403, "ADMIN_FORBIDDEN");
  });

  it("counts one view per visitor and day", async () => {
    const day = async () => (await w.one("SELECT COALESCE(SUM(views), 0) n FROM product_daily_stats WHERE product_id = ?", board.id)).n;
    const before = await day();
    const c = w.visitor();
    for (let i = 0; i < 5; i++) await c.ok("POST", `/products/${board.id}/view`);
    expect(await day()).toBe(before + 1);
  });
});

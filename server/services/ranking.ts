import type { RankingSettings } from "../../shared/settings";
import { newId } from "../lib/crypto";
import type { Db } from "../lib/db";
import { getSettings } from "../lib/settings";

/** Bump when a formula changes. Every stored score and history row records the version that produced it. */
export const RANKING_VERSION = "2026.12-1";

const DAY = 86_400_000;
/** Bangladesh is six hours ahead of UTC all year, so days are counted there and not in UTC. */
const BD_OFFSET = 6 * 3_600_000;
export const dayIndex = (ms = Date.now()): number => Math.floor((ms + BD_OFFSET) / DAY);
export const dayStart = (day: number): number => day * DAY - BD_OFFSET;
const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
const round = (v: number, digits = 2): number => Number(v.toFixed(digits));

export interface Factor { key: string; label: string; weight: number; value: number; points: number; detail: string }
export interface Breakdown { factors: Factor[]; adjustments: { label: string; points: number }[]; confidence?: number; raw?: number }

const factor = (key: string, label: string, weight: number, value: number, detail: string): Factor => ({ key, label, weight, value: round(clamp(value), 3), points: round(weight * clamp(value)), detail });
const total = (factors: Factor[]): number => (factors.reduce((s, f) => s + f.points, 0) / Math.max(1, factors.reduce((s, f) => s + f.weight, 0))) * 100;

/** Bayesian mean: few ratings stay close to the prior, many ratings speak for themselves. */
export const bayesianRating = (sum: number, count: number, priorMean: number, priorWeight: number): number => (priorMean * priorWeight + sum) / (priorWeight + count);
const smoothed = (good: number, all: number, prior: number, weight: number): number => (good + prior * weight) / (all + weight);

export interface SellerSignals {
  reviewers: number; ratingSum: number; negative: number; completed: number; undelivered: number; accepted: number; sellerCancelled: number;
  shipped: number; onTime: number; overdue: number; complaints: number; faultReturns: number; violationPoints: number; overridePoints: number;
}

const NEUTRAL_SELLER = 70;

const NO_SELLER_SIGNALS: SellerSignals = {
  reviewers: 0, ratingSum: 0, negative: 0, completed: 0, undelivered: 0, accepted: 0, sellerCancelled: 0,
  shipped: 0, onTime: 0, overdue: 0, complaints: 0, faultReturns: 0, violationPoints: 0, overridePoints: 0,
};

function sellerFactors(s: SellerSignals, w: RankingSettings["seller"]): Factor[] {
  const rating = bayesianRating(s.ratingSum, s.reviewers, w.ratingPriorMean, w.ratingPriorWeight);
  const dispatched = s.completed + s.undelivered;
  const late = s.shipped + s.overdue;
  return [
    factor("rating", "Verified ratings", w.rating, (rating - 1) / 4, s.reviewers ? `${round(s.ratingSum / s.reviewers, 1)} average from ${s.reviewers} verified ${s.reviewers === 1 ? "buyer" : "buyers"}, ${s.negative} negative` : "No verified ratings yet"),
    factor("delivery", "Successful delivery", w.delivery, smoothed(s.completed, dispatched, 0.9, 5), `${s.completed} delivered, ${s.undelivered} not delivered`),
    factor("cancellations", "Seller cancellations", w.cancellations, 1 - 4 * (s.sellerCancelled / (s.accepted + 5)), `${s.sellerCancelled} caused by the seller`),
    factor("complaints", "Confirmed complaints", w.complaints, 1 - 5 * (s.complaints / (s.accepted + 5)), `${s.complaints} confirmed`),
    factor("fulfilment", "On-time dispatch", w.fulfilment, smoothed(s.onTime, late, 0.85, 5), `${s.onTime} of ${late} dispatched within the promised time`),
    factor("returns", "Returns caused by the seller", w.returns, 1 - 4 * (s.faultReturns / (s.accepted + 5)), `${s.faultReturns} refunded returns`),
    factor("experience", "Completed orders", w.experience, Math.log10(1 + s.completed) / Math.log10(201), `${s.completed} completed`),
  ];
}

/**
 * New stores start at a neutral score. Completed orders earn trust gradually. Failures the
 * seller caused count as evidence at once, so a store cannot hide behind having no history.
 */
export function scoreSeller(s: SellerSignals, w: RankingSettings["seller"]): { score: number; confidence: number; tier: string; breakdown: Breakdown } {
  const factors = sellerFactors(s, w);
  const raw = total(factors);
  const blank = total(sellerFactors(NO_SELLER_SIGNALS, w));
  const share = (n: number): number => n / (n + 4);
  const confidence = share(s.completed);
  const evidence = share(s.completed + s.undelivered + s.sellerCancelled + s.complaints + s.faultReturns + s.overdue);
  const blended = NEUTRAL_SELLER + (blank - NEUTRAL_SELLER) * confidence + (raw - blank) * evidence;
  const violations = Math.min(30, s.violationPoints);
  const adjustments = [
    { label: `Limited history: held near the neutral score of ${NEUTRAL_SELLER}`, points: round(blended - raw) },
    ...(violations ? [{ label: "Policy violations", points: -violations }] : []),
    ...(s.overridePoints ? [{ label: "Manual adjustment by an administrator", points: s.overridePoints }] : []),
  ];
  const score = round(clamp(raw + adjustments.reduce((n, a) => n + a.points, 0), 0, 100));
  const tier = s.completed < 3 ? "new" : score >= 85 ? "excellent" : score >= 72 ? "good" : score >= 55 ? "fair" : "at_risk";
  return { score, confidence: round(confidence, 3), tier, breakdown: { factors, adjustments, confidence: round(confidence, 3), raw: round(raw) } };
}

export interface ProductSignals {
  reviewers: number; ratingSum: number; sellerScore: number; buyers: number; units: number; views: number; orders: number; peerPrice: number | null; price: number;
  coverage: number; images: number; descriptionLength: number; specs: number; hasBrand: boolean; hasModel: boolean; hasDatasheet: boolean; ageDays: number; discount: number; overridePoints: number;
}

export function scoreProduct(s: ProductSignals, cfg: RankingSettings): { score: number; ratingScore: number; breakdown: Breakdown } {
  const w = cfg.product;
  const rating = bayesianRating(s.ratingSum, s.reviewers, w.ratingPriorMean, w.ratingPriorWeight);
  const listing = 0.3 * clamp(s.images / 3) + 0.25 * clamp(s.descriptionLength / 300) + 0.25 * clamp(s.specs / 4) + 0.05 * Number(s.hasBrand) + 0.05 * Number(s.hasModel) + 0.1 * Number(s.hasDatasheet);
  const factors = [
    factor("rating", "Verified ratings", w.rating, (rating - 1) / 4, s.reviewers ? `${round(s.ratingSum / s.reviewers, 1)} average from ${s.reviewers} verified buyers` : "No verified ratings yet"),
    factor("seller", "Seller reputation", w.seller, s.sellerScore / 100, `Seller score ${round(s.sellerScore, 0)}`),
    factor("sales", "Completed sales", w.sales, Math.log10(1 + s.buyers) / Math.log10(101), `${s.buyers} buyers, ${s.units} units delivered`),
    factor("conversion", "Views that become orders", w.conversion, (s.orders + 1) / (s.views + 40) / 0.08, `${s.orders} orders from ${s.views} views`),
    factor("price", "Price against the same model", w.price, s.peerPrice ? 0.5 + (s.peerPrice - s.price) / s.peerPrice : 0.5, s.peerPrice ? "Compared with other sellers of this model" : "No comparable listing"),
    factor("shipping", "Delivery coverage", w.shipping, s.coverage, s.coverage >= 1 ? "Delivers nationwide" : `Delivers to ${Math.round(s.coverage * 64)} districts`),
    factor("listing", "Listing quality", w.listing, listing, `${s.images} images, ${s.specs} specifications`),
    factor("freshness", "Freshness", w.freshness, Math.exp(-s.ageDays / 60), `Listed ${Math.round(s.ageDays)} days ago`),
    factor("discount", "Active discount", w.discount, s.discount / 40, s.discount ? `${s.discount}% off` : "No discount"),
  ];
  const penalty = s.sellerScore < cfg.lowSellerPenaltyBelow ? round((cfg.lowSellerPenaltyBelow - s.sellerScore) * 0.6) : 0;
  const adjustments = [
    ...(penalty ? [{ label: "Unreliable seller penalty", points: -penalty }] : []),
    ...(s.overridePoints ? [{ label: "Manual adjustment by an administrator", points: s.overridePoints }] : []),
  ];
  return { score: round(clamp(total(factors) - penalty + s.overridePoints, 0, 100)), ratingScore: round(rating, 4), breakdown: { factors, adjustments } };
}

interface SellerRow {
  id: string; baseline: number; override_points: number | null; old_score: number | null; reviewers: number; rating_sum: number | null; negative: number; completed: number; undelivered: number;
  accepted: number; seller_cancelled: number; shipped: number; on_time: number; overdue: number; complaints: number; reports: number; fault_returns: number; violations: number | null;
}

/**
 * Gathers reputation signals in one query. Anti-manipulation rules: each buyer has one
 * voice in the rating (their average) and at most three completed orders count per buyer.
 * Customer-caused and external cancellations are never held against the seller.
 */
export async function recomputeSellers(db: Db, storeIds: string[], reason: string, actorId: string | null = null, force = false): Promise<void> {
  if (!storeIds.length) return;
  const { ranking } = await getSettings(db);
  const now = Date.now();
  const rows = await db.all<SellerRow>(
    `WITH t AS (
       SELECT s.id, s.handling_days, COALESCE(r.baseline_at, 0) baseline, r.override_points, r.score old_score
       FROM seller_stores s LEFT JOIN seller_rankings r ON r.store_id = s.id WHERE s.id IN (SELECT value FROM json_each(?1))),
     rv AS (
       SELECT store_id, COUNT(*) reviewers, SUM(avg_rating) rating_sum, SUM(avg_rating <= 2) negative FROM (
         SELECT pr.store_id, pr.user_id, AVG(pr.rating) avg_rating FROM product_reviews pr JOIN t ON t.id = pr.store_id
         WHERE pr.status = 'visible' AND pr.created_at > t.baseline GROUP BY pr.store_id, pr.user_id) GROUP BY store_id),
     done AS (
       SELECT store_id, SUM(MIN(n, 3)) completed FROM (
         SELECT o.store_id, o.buyer_key, COUNT(*) n FROM orders o JOIN t ON t.id = o.store_id
         WHERE o.delivered_at IS NOT NULL AND o.created_at > t.baseline GROUP BY o.store_id, o.buyer_key) GROUP BY store_id),
     od AS (
       SELECT o.store_id,
         SUM(o.status IN ('delivery_failed', 'returned') AND o.delivered_at IS NULL) undelivered,
         SUM(NOT (o.status = 'cancelled' AND o.fault <> 'seller')) accepted,
         SUM(o.status = 'cancelled' AND o.fault = 'seller') seller_cancelled,
         SUM(o.shipped_at IS NOT NULL) shipped,
         SUM(o.shipped_at IS NOT NULL AND o.shipped_at <= o.created_at + (t.handling_days + 1) * ${DAY}) on_time,
         SUM(o.status IN ('placed', 'confirmed', 'processing', 'packed', 'ready_for_dispatch') AND o.created_at < ?2 - (t.handling_days + 2) * ${DAY}) overdue
       FROM orders o JOIN t ON t.id = o.store_id WHERE o.created_at > t.baseline GROUP BY o.store_id)
     SELECT t.id, t.baseline, t.override_points, t.old_score, COALESCE(rv.reviewers, 0) reviewers, rv.rating_sum, COALESCE(rv.negative, 0) negative, COALESCE(done.completed, 0) completed,
       COALESCE(od.undelivered, 0) undelivered, COALESCE(od.accepted, 0) accepted, COALESCE(od.seller_cancelled, 0) seller_cancelled, COALESCE(od.shipped, 0) shipped,
       COALESCE(od.on_time, 0) on_time, COALESCE(od.overdue, 0) overdue,
       (SELECT COUNT(*) FROM support_tickets k WHERE k.store_id = t.id AND k.outcome = 'seller_fault' AND k.created_at > t.baseline) complaints,
       (SELECT COUNT(*) FROM content_reports cr WHERE cr.store_id = t.id AND cr.status = 'actioned' AND cr.created_at > t.baseline) reports,
       (SELECT COUNT(*) FROM return_requests rr WHERE rr.store_id = t.id AND rr.is_seller_fault = 1 AND rr.status = 'refunded' AND rr.created_at > t.baseline) fault_returns,
       (SELECT SUM(points) FROM seller_violations sv WHERE sv.store_id = t.id AND sv.revoked_at IS NULL) violations
     FROM t LEFT JOIN rv ON rv.store_id = t.id LEFT JOIN done ON done.store_id = t.id LEFT JOIN od ON od.store_id = t.id`,
    JSON.stringify(storeIds), now,
  );
  const scored = rows.map((r) => {
    const result = scoreSeller({
      reviewers: r.reviewers, ratingSum: r.rating_sum ?? 0, negative: r.negative, completed: r.completed, undelivered: r.undelivered, accepted: r.accepted, sellerCancelled: r.seller_cancelled,
      shipped: r.shipped, onTime: r.on_time, overdue: r.overdue, complaints: r.complaints + r.reports, faultReturns: r.fault_returns, violationPoints: r.violations ?? 0, overridePoints: r.override_points ?? 0,
    }, ranking.seller);
    return { id: r.id, completed: r.completed, record: force || r.old_score === null || Math.abs(r.old_score - result.score) >= 1, hid: newId("srh"), ...result, breakdown: JSON.stringify(result.breakdown) };
  });
  const payload = JSON.stringify(scored);
  await db.batch([
    db.stmt(
      `INSERT INTO seller_rankings (store_id, version, score, confidence, tier, completed_orders, breakdown, computed_at)
       SELECT value->>'id', ?, value->>'score', value->>'confidence', value->>'tier', value->>'completed', value->>'breakdown', ? FROM json_each(?) WHERE true
       ON CONFLICT (store_id) DO UPDATE SET version = excluded.version, score = excluded.score, confidence = excluded.confidence, tier = excluded.tier,
         completed_orders = excluded.completed_orders, breakdown = excluded.breakdown, computed_at = excluded.computed_at`,
      RANKING_VERSION, now, payload,
    ),
    db.stmt(
      `INSERT INTO seller_ranking_history (id, store_id, version, score, reason, breakdown, actor_id, created_at)
       SELECT value->>'hid', value->>'id', ?, value->>'score', ?, value->>'breakdown', ?, ? FROM json_each(?) WHERE value->>'record' = 1`,
      RANKING_VERSION, reason, actorId, now, payload,
    ),
  ]);
}

interface ProductRow {
  id: string; price_minor: number; discount_percent: number; published_at: number | null; has_brand: number; has_model: number; has_datasheet: number; description_length: number; seller_score: number;
  override_points: number | null; old_score: number | null; reviewers: number; rating_sum: number | null; buyers: number; units: number; views: number; orders: number; trending: number;
  peer_price: number | null; images: number; specs: number; nationwide: number; districts: number;
}

export async function recomputeProducts(db: Db, productIds: string[], reason: string, actorId: string | null = null, force = false): Promise<void> {
  if (!productIds.length) return;
  const { ranking } = await getSettings(db);
  const now = Date.now();
  const today = dayIndex(now);
  const { view, cartAdd, order, halfLifeDays, windowDays } = ranking.trending;
  const rows = await db.all<ProductRow>(
    `WITH t AS (
       SELECT p.*, COALESCE(r.baseline_at, 0) baseline, r.override_points, r.score old_score
       FROM products p LEFT JOIN product_rankings r ON r.product_id = p.id WHERE p.id IN (SELECT value FROM json_each(?1))),
     rv AS (
       SELECT product_id, COUNT(*) reviewers, SUM(avg_rating) rating_sum FROM (
         SELECT pr.product_id, pr.user_id, AVG(pr.rating) avg_rating FROM product_reviews pr JOIN t ON t.id = pr.product_id
         WHERE pr.status = 'visible' AND pr.created_at > t.baseline GROUP BY pr.product_id, pr.user_id) GROUP BY product_id),
     sales AS (
       SELECT product_id, COUNT(*) buyers, SUM(MIN(units, 10)) units FROM (
         SELECT oi.product_id, o.buyer_key, SUM(oi.quantity) units FROM order_items oi JOIN t ON t.id = oi.product_id JOIN orders o ON o.id = oi.order_id
         WHERE o.status = 'delivered' AND o.created_at > t.baseline GROUP BY oi.product_id, o.buyer_key) GROUP BY product_id),
     stats AS (
       SELECT d.product_id, SUM(d.views) views, SUM(d.orders) orders,
         SUM(CASE WHEN d.day > ?2 - ?3 THEN (d.views * ?4 + d.cart_adds * ?5 + d.orders * ?6) * pow(0.5, (?2 - d.day) * 1.0 / ?7) ELSE 0 END) trending
       FROM product_daily_stats d JOIN t ON t.id = d.product_id WHERE d.day * ${DAY} >= t.baseline - ${DAY} AND d.day > ?2 - 90 GROUP BY d.product_id)
     SELECT t.id, t.price_minor, t.discount_percent, t.published_at, t.brand_id IS NOT NULL has_brand, t.model_number <> '' has_model, t.datasheet_url <> '' has_datasheet,
       length(t.description) description_length, COALESCE(sr.score, ${NEUTRAL_SELLER}) seller_score, t.override_points, t.old_score,
       COALESCE(rv.reviewers, 0) reviewers, rv.rating_sum, COALESCE(sales.buyers, 0) buyers, COALESCE(sales.units, 0) units,
       COALESCE(stats.views, 0) views, COALESCE(stats.orders, 0) orders, COALESCE(stats.trending, 0) trending,
       (SELECT AVG(q.price_minor) FROM products q WHERE t.model_key <> '' AND q.model_key = t.model_key AND q.status = 'published' AND q.condition = t.condition AND q.store_id <> t.store_id) peer_price,
       (SELECT COUNT(*) FROM product_images i WHERE i.product_id = t.id) images,
       (SELECT COUNT(*) FROM product_specs i WHERE i.product_id = t.id) specs,
       EXISTS (SELECT 1 FROM seller_shipping_zone_areas za JOIN seller_shipping_zones z ON z.id = za.zone_id AND z.is_active = 1 WHERE za.store_id = t.store_id AND za.district = '') AND t.shipping_mode = 'all' nationwide,
       (SELECT COUNT(DISTINCT za.district) FROM seller_shipping_zone_areas za JOIN seller_shipping_zones z ON z.id = za.zone_id AND z.is_active = 1 WHERE za.store_id = t.store_id) districts
     FROM t LEFT JOIN seller_rankings sr ON sr.store_id = t.store_id LEFT JOIN rv ON rv.product_id = t.id LEFT JOIN sales ON sales.product_id = t.id LEFT JOIN stats ON stats.product_id = t.id`,
    JSON.stringify(productIds), today, windowDays, view, cartAdd, order, halfLifeDays,
  );
  const scored = rows.map((r) => {
    const result = scoreProduct({
      reviewers: r.reviewers, ratingSum: r.rating_sum ?? 0, sellerScore: r.seller_score, buyers: r.buyers, units: r.units, views: r.views, orders: r.orders, peerPrice: r.peer_price, price: r.price_minor,
      coverage: r.nationwide ? 1 : r.districts / 64, images: r.images, descriptionLength: r.description_length, specs: r.specs, hasBrand: Boolean(r.has_brand), hasModel: Boolean(r.has_model),
      hasDatasheet: Boolean(r.has_datasheet), ageDays: r.published_at ? (now - r.published_at) / DAY : 0, discount: r.discount_percent, overridePoints: r.override_points ?? 0,
    }, ranking);
    // Unreliable sellers cannot buy their way into Trending with engagement alone.
    const trending = round(r.trending * (0.4 + 0.6 * (r.seller_score / 100)), 4);
    return { id: r.id, buyers: r.buyers, units: r.units, trending, record: force || r.old_score === null || Math.abs(r.old_score - result.score) >= 2, hid: newId("prh"), ...result, breakdown: JSON.stringify(result.breakdown) };
  });
  const payload = JSON.stringify(scored);
  await db.batch([
    db.stmt(
      `INSERT INTO product_rankings (product_id, version, score, trending_score, rating_score, completed_units, completed_buyers, breakdown, computed_at)
       SELECT value->>'id', ?, value->>'score', value->>'trending', value->>'ratingScore', value->>'units', value->>'buyers', value->>'breakdown', ? FROM json_each(?) WHERE true
       ON CONFLICT (product_id) DO UPDATE SET version = excluded.version, score = excluded.score, trending_score = excluded.trending_score, rating_score = excluded.rating_score,
         completed_units = excluded.completed_units, completed_buyers = excluded.completed_buyers, breakdown = excluded.breakdown, computed_at = excluded.computed_at`,
      RANKING_VERSION, now, payload,
    ),
    db.stmt(
      `INSERT INTO product_ranking_history (id, product_id, version, score, reason, breakdown, actor_id, created_at)
       SELECT value->>'hid', value->>'id', ?, value->>'score', ?, value->>'breakdown', ?, ? FROM json_each(?) WHERE value->>'record' = 1`,
      RANKING_VERSION, reason, actorId, now, payload,
    ),
  ]);
}

/** Recomputes a store, then the listings that depend on its score. */
export async function recomputeStore(db: Db, storeId: string, reason: string, actorId: string | null = null, force = false): Promise<void> {
  await recomputeSellers(db, [storeId], reason, actorId, force);
  const products = await db.all<{ id: string }>("SELECT id FROM products WHERE store_id = ? AND status = 'published' ORDER BY updated_at DESC LIMIT 300", storeId);
  await recomputeProducts(db, products.map((p) => p.id), reason, actorId);
}

/** Moves the baseline forward. Orders, invoices and reviews stay untouched; older ones simply stop counting. */
export async function resetRanking(db: Db, kind: "seller" | "product", id: string, actorId: string): Promise<void> {
  const [table, key] = kind === "seller" ? (["seller_rankings", "store_id"] as const) : (["product_rankings", "product_id"] as const);
  await db.run(`UPDATE ${table} SET baseline_at = ?, override_points = NULL, override_reason = '' WHERE ${key} = ?`, Date.now(), id);
  if (kind === "seller") await recomputeStore(db, id, "Reset by administrator", actorId, true);
  else await recomputeProducts(db, [id], "Reset by administrator", actorId, true);
}
export async function setOverride(db: Db, kind: "seller" | "product", id: string, points: number | null, reason: string, actorId: string): Promise<void> {
  const [table, key] = kind === "seller" ? (["seller_rankings", "store_id"] as const) : (["product_rankings", "product_id"] as const);
  await db.run(`UPDATE ${table} SET override_points = ?, override_reason = ? WHERE ${key} = ?`, points, reason, id);
  const label = points === null ? "Manual adjustment removed" : `Manual adjustment ${points > 0 ? "+" : ""}${points}: ${reason}`;
  if (kind === "seller") await recomputeStore(db, id, label, actorId, true);
  else await recomputeProducts(db, [id], label, actorId, true);
}

/** Displayed averages: every visible verified review, unweighted. */
export const ratingStatements = (db: Db, productId: string, storeId: string): D1PreparedStatement[] => [
  db.stmt(
    `UPDATE products SET rating_count = (SELECT COUNT(*) FROM product_reviews WHERE product_id = ?1 AND status = 'visible'),
       rating_avg = COALESCE((SELECT ROUND(AVG(rating), 2) FROM product_reviews WHERE product_id = ?1 AND status = 'visible'), 0) WHERE id = ?1`, productId),
  db.stmt(
    `UPDATE seller_stores SET rating_count = (SELECT COUNT(*) FROM product_reviews WHERE store_id = ?1 AND status = 'visible'),
       rating_avg = COALESCE((SELECT ROUND(AVG(rating), 2) FROM product_reviews WHERE store_id = ?1 AND status = 'visible'), 0) WHERE id = ?1`, storeId),
];

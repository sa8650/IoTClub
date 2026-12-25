import { Hono } from "hono";
import { isArea, isDistrict } from "../../../shared/locations";
import type { AppEnv, Ctx } from "../../env";
import { newId } from "../../lib/crypto";
import { paged, readPage } from "../../lib/db";
import { background } from "../../lib/email";
import { badRequest, conflict, isConstraintError, notFound } from "../../lib/errors";
import { assertOwnAssets, deleteUnusedAssets, mediaUrl } from "../../lib/media";
import { notifyStmt } from "../../lib/notify";
import { requireApprovedStore, requireStore } from "../../lib/session";
import { getSettings } from "../../lib/settings";
import { dateMs, id, minor, optionalEmail, optionalPhone, optionalText, phone, readBody, text, z } from "../../lib/validate";
import { dayIndex, dayStart, recomputeStore } from "../../services/ranking";
import { ORDER_GROUPS } from "./orders";

export const store = new Hono<AppEnv>();

store.get("/overview", async (c) => {
  const user = requireStore(c);
  const monthAgo = Date.now() - 30 * 86_400_000;
  const { db } = c.var;
  const [totals, setup, recent, rank] = await db.many<[Record<string, number>, Record<string, number>, Record<string, unknown>, { score: number; tier: string; confidence: number; completed_orders: number; breakdown: string }]>(
    db.stmt(
      `SELECT COUNT(*) orders, COALESCE(SUM(${ORDER_GROUPS.new}), 0) newOrders, COALESCE(SUM(${ORDER_GROUPS.preparing} OR ${ORDER_GROUPS.dispatch}), 0) toShip, COALESCE(SUM(${ORDER_GROUPS.transit}), 0) inTransit, COALESCE(SUM(${ORDER_GROUPS.payment}), 0) paymentsToCheck,
              COALESCE(SUM(${ORDER_GROUPS.returns}), 0) openReturns, COALESCE(SUM(${ORDER_GROUPS.cancel_requests}), 0) cancelRequests,
              COALESCE(SUM(CASE WHEN o.status = 'delivered' AND o.delivered_at >= ?1 THEN o.total_minor END), 0) deliveredRevenue, COALESCE(SUM(o.created_at >= ?1), 0) ordersThisMonth
       FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.store_id = ?2`, monthAgo, user.storeId),
    db.stmt(
      `SELECT (SELECT COUNT(*) FROM products WHERE store_id = ?1 AND status = 'published') published, (SELECT COUNT(*) FROM products WHERE store_id = ?1 AND status IN ('draft', 'rejected')) drafts,
              (SELECT COUNT(*) FROM seller_shipping_zones WHERE store_id = ?1 AND is_active = 1) zones, (SELECT COUNT(*) FROM seller_payment_methods WHERE store_id = ?1 AND is_enabled = 1) paymentMethods,
              (SELECT COUNT(*) FROM product_variants v JOIN product_inventory i ON i.variant_id = v.id JOIN products p ON p.id = v.product_id WHERE v.store_id = ?1 AND v.is_active = 1 AND p.status = 'published' AND i.on_hand - i.reserved <= i.low_stock_threshold) lowStock,
              (SELECT COALESCE(SUM(seller_unread), 0) FROM conversations WHERE store_id = ?1) unreadMessages, (SELECT follower_count FROM seller_stores WHERE id = ?1) followers, (SELECT logo_asset_id IS NOT NULL FROM seller_stores WHERE id = ?1) hasLogo, (SELECT return_policy <> '' FROM seller_stores WHERE id = ?1) hasReturnPolicy,
              (SELECT COUNT(*) FROM product_questions q JOIN products p ON p.id = q.product_id WHERE p.store_id = ?1 AND q.parent_id IS NULL AND q.kind = 'question' AND q.status = 'visible' AND NOT EXISTS (SELECT 1 FROM product_questions r WHERE r.parent_id = q.id AND r.is_seller = 1)) unansweredQuestions`, user.storeId),
    db.stmt("SELECT o.id, i.id invoiceId, o.status, o.customer_name customerName, o.total_minor total, o.created_at createdAt, p.method paymentMethod FROM orders o JOIN invoices i ON i.order_id = o.id JOIN payments p ON p.order_id = o.id WHERE o.store_id = ? ORDER BY o.created_at DESC LIMIT 6", user.storeId),
    db.stmt("SELECT score, tier, confidence, completed_orders, breakdown FROM seller_rankings WHERE store_id = ?", user.storeId),
  );
  const r = rank[0];
  return c.json({ status: user.storeStatus, orders: totals[0], setup: setup[0], recent, reputation: r ? { score: r.score, tier: r.tier, confidence: r.confidence, completedOrders: r.completed_orders, breakdown: JSON.parse(r.breakdown) as unknown } : null });
});

// ----------------------------------------------------------- customization

store.get("/store", async (c) => {
  const user = requireStore(c);
  const [rows, collections] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown> & { items: string }]>(
    c.var.db.stmt(
      `SELECT s.id, s.name, s.slug, s.description, s.status, s.status_reason statusReason, s.district, s.area, s.business_address businessAddress, s.support_phone supportPhone, s.support_email supportEmail, s.show_support_contact showSupportContact, s.announcement, s.is_open isOpen, s.closed_message closedMessage,
              s.return_policy returnPolicy, s.return_window_days returnWindowDays, s.shipping_policy shippingPolicy, s.handling_days handlingDays, s.logo_asset_id logoAssetId, s.banner_asset_id bannerAssetId, l.object_key logo_key, b.object_key banner_key, s.is_business_verified isBusinessVerified, s.approved_at approvedAt, s.follower_count followers
       FROM seller_stores s LEFT JOIN media_assets l ON l.id = s.logo_asset_id LEFT JOIN media_assets b ON b.id = s.banner_asset_id WHERE s.id = ?`, user.storeId),
    c.var.db.stmt("SELECT c.id, c.name, (SELECT json_group_array(product_id) FROM (SELECT product_id FROM store_collection_items WHERE collection_id = c.id ORDER BY position)) items FROM store_collections c WHERE c.store_id = ? ORDER BY c.position, c.created_at", user.storeId),
  );
  const { logo_key, banner_key, ...row } = rows[0]!;
  return c.json({ ...row, logo: mediaUrl(logo_key as string | null), banner: mediaUrl(banner_key as string | null), collections: collections.map((x) => ({ ...x, items: JSON.parse(x.items) as string[] })), maxReturnDays: (await getSettings(c.var.db)).policy.maxReturnDays });
});

store.patch("/store", async (c) => {
  const user = requireApprovedStore(c);
  const { policy } = await getSettings(c.var.db);
  const body = await readBody(c, z.object({
    description: text("Description", 20, 1500), announcement: optionalText(280), isOpen: z.boolean(), closedMessage: optionalText(200), returnPolicy: optionalText(3000), shippingPolicy: optionalText(3000),
    returnWindowDays: z.number().int().min(0).max(policy.maxReturnDays, `The marketplace allows at most ${policy.maxReturnDays} days.`), handlingDays: z.number().int().min(0).max(30), supportPhone: optionalPhone, supportEmail: optionalEmail, showSupportContact: z.boolean(), logoAssetId: id.nullish(), bannerAssetId: id.nullish(),
  }));
  await assertOwnAssets(c, [body.logoAssetId, body.bannerAssetId], ["store"]);
  const replaced = await c.var.db.one<{ logo_asset_id: string | null; banner_asset_id: string | null }>("SELECT logo_asset_id, banner_asset_id FROM seller_stores WHERE id = ?", user.storeId);
  await c.var.db.run(
    "UPDATE seller_stores SET description = ?, announcement = ?, is_open = ?, closed_message = ?, return_policy = ?, shipping_policy = ?, return_window_days = ?, handling_days = ?, support_phone = ?, support_email = ?, show_support_contact = ?, logo_asset_id = ?, banner_asset_id = ?, updated_at = ? WHERE id = ?",
    body.description, body.announcement, body.isOpen, body.closedMessage, body.returnPolicy, body.shippingPolicy, body.returnWindowDays, body.handlingDays, body.supportPhone, body.supportEmail, body.showSupportContact, body.logoAssetId ?? null, body.bannerAssetId ?? null, Date.now(), user.storeId);
  await deleteUnusedAssets(c, [replaced?.logo_asset_id, replaced?.banner_asset_id]);
  return c.json({ ok: true });
});

const collectionBody = z.object({ name: text("Collection name", 2, 60), items: z.array(id).max(60) });
async function saveCollection(c: Ctx, collectionId: string | null) {
  const user = requireApprovedStore(c);
  const body = await readBody(c, collectionBody);
  const { db } = c.var;
  const target = collectionId ?? newId("col");
  if (collectionId && !(await db.one("SELECT 1 FROM store_collections WHERE id = ? AND store_id = ?", collectionId, user.storeId))) throw notFound("Collection");
  if (!collectionId && (await db.one<{ n: number }>("SELECT COUNT(*) n FROM store_collections WHERE store_id = ?", user.storeId))!.n >= 12) throw badRequest("You can create up to 12 collections.");
  const now = Date.now();
  await db.batch([
    db.stmt("INSERT INTO store_collections (id, store_id, name, position, created_at) VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(position), 0) + 1 FROM store_collections WHERE store_id = ?2), ?4) ON CONFLICT (id) DO UPDATE SET name = excluded.name", target, user.storeId, body.name, now),
    db.stmt("DELETE FROM store_collection_items WHERE collection_id = ?", target),
    db.stmt("INSERT INTO store_collection_items (collection_id, product_id, position) SELECT ?, p.id, j.key FROM json_each(?) j JOIN products p ON p.id = j.value AND p.store_id = ? WHERE true ON CONFLICT DO NOTHING", target, JSON.stringify(body.items), user.storeId),
  ]);
  return target;
}
store.post("/collections", async (c) => c.json({ id: await saveCollection(c, null) }, 201));
store.put("/collections/:id", async (c) => c.json({ id: await saveCollection(c, c.req.param("id")) }));
store.delete("/collections/:id", async (c) => {
  if (!(await c.var.db.run("DELETE FROM store_collections WHERE id = ? AND store_id = ?", c.req.param("id"), requireApprovedStore(c).storeId))) throw notFound("Collection");
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- shipping

store.get("/shipping", async (c) => {
  const user = requireApprovedStore(c);
  const rows = await c.var.db.all<{ id: string; areas: string; rates: string }>(
    `SELECT z.id, z.name, z.is_active isActive, (SELECT json_group_array(json_object('district', district, 'area', area)) FROM seller_shipping_zone_areas WHERE zone_id = z.id) areas,
            (SELECT json_group_array(json_object('service', service, 'fee', fee_minor, 'freeOver', free_over_minor, 'minDays', min_days, 'maxDays', max_days)) FROM seller_shipping_rates WHERE zone_id = z.id) rates
     FROM seller_shipping_zones z WHERE z.store_id = ? ORDER BY z.created_at`, user.storeId);
  return c.json(rows.map((r) => ({ ...r, areas: JSON.parse(r.areas) as unknown[], rates: JSON.parse(r.rates) as unknown[] })));
});

const zoneBody = z.object({
  name: text("Zone name", 2, 60), isActive: z.boolean().default(true),
  areas: z.array(z.object({ district: z.string().max(60), area: z.string().max(60).default("") })).min(1, "Choose where this zone delivers.").max(400),
  rates: z.array(z.object({ service: z.enum(["standard", "express"]), fee: minor, freeOver: minor.nullish(), minDays: z.number().int().min(0).max(60), maxDays: z.number().int().min(0).max(60) }).refine((r) => r.maxDays >= r.minDays, { path: ["maxDays"], message: "The longest delivery time must not be shorter than the fastest." })).min(1, "Add a delivery rate.").max(2),
});
async function saveZone(c: Ctx, zoneId: string | null) {
  const user = requireApprovedStore(c);
  const body = await readBody(c, zoneBody);
  const { db } = c.var;
  for (const a of body.areas) if (a.district ? !isDistrict(a.district) || (a.area && !isArea(a.district, a.area)) : a.area) throw badRequest("Choose districts and upazilas from the list.");
  if (new Set(body.rates.map((r) => r.service)).size !== body.rates.length) throw badRequest("Each delivery speed can only have one rate.");
  if (zoneId && !(await db.one("SELECT 1 FROM seller_shipping_zones WHERE id = ? AND store_id = ?", zoneId, user.storeId))) throw notFound("Delivery zone");
  const target = zoneId ?? newId("zon");
  const now = Date.now();
  try {
    await db.batch([
      db.stmt("INSERT INTO seller_shipping_zones (id, store_id, name, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, is_active = excluded.is_active, updated_at = excluded.updated_at", target, user.storeId, body.name, body.isActive, now, now),
      db.stmt("DELETE FROM seller_shipping_zone_areas WHERE zone_id = ?", target),
      db.stmt("INSERT INTO seller_shipping_zone_areas (zone_id, store_id, district, area) SELECT DISTINCT ?, ?, value->>'district', value->>'area' FROM json_each(?)", target, user.storeId, JSON.stringify(body.areas)),
      db.stmt("DELETE FROM seller_shipping_rates WHERE zone_id = ?", target),
      ...body.rates.map((r) => db.stmt("INSERT INTO seller_shipping_rates (id, zone_id, service, fee_minor, free_over_minor, min_days, max_days) VALUES (?,?,?,?,?,?,?)", newId("rat"), target, r.service, r.fee, r.freeOver || null, r.minDays, r.maxDays)),
    ]);
  } catch (err) {
    if (isConstraintError(err, "zone_areas")) throw conflict("One of these areas already belongs to another of your zones.", "ZONE_OVERLAP");
    throw err;
  }
  background(c, () => recomputeStore(db, user.storeId, "Delivery coverage changed"));
  return target;
}
store.post("/shipping", async (c) => c.json({ id: await saveZone(c, null) }, 201));
store.put("/shipping/:id", async (c) => c.json({ id: await saveZone(c, c.req.param("id")) }));
store.delete("/shipping/:id", async (c) => {
  const { storeId } = requireApprovedStore(c);
  if (!(await c.var.db.run("DELETE FROM seller_shipping_zones WHERE id = ? AND store_id = ?", c.req.param("id"), storeId))) throw notFound("Delivery zone");
  background(c, () => recomputeStore(c.var.db, storeId, "Delivery settings changed"));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- payments

store.get("/payment-methods", async (c) => {
  const { storeId } = requireApprovedStore(c);
  const [methods, cod] = await c.var.db.many<[{ method: string; accountType: string; accountName: string; accountNumber: string; instructions: string; requiresReference: number; isEnabled: number }, { mode: string; minor: number }]>(
    c.var.db.stmt("SELECT method, account_type accountType, account_name accountName, account_number accountNumber, instructions, requires_reference requiresReference, is_enabled isEnabled FROM seller_payment_methods WHERE store_id = ?", storeId),
    c.var.db.stmt("SELECT cod_advance_mode mode, cod_advance_minor minor FROM seller_stores WHERE id = ?", storeId),
  );
  return c.json({ methods, codAdvance: { mode: cod[0]!.mode, minor: cod[0]!.minor } });
});
store.put("/payment-methods/:method", async (c) => {
  const user = requireApprovedStore(c);
  const method = z.enum(["cod", "bkash", "nagad", "rocket"]).safeParse(c.req.param("method"));
  if (!method.success) throw notFound("Payment method");
  const cod = method.data === "cod";
  const base = { instructions: optionalText(600), isEnabled: z.boolean() };
  // Cash on delivery is available at every store; its instructions and the optional advance are what change.
  const body = cod
    ? { ...(await readBody(c, z.object({ ...base, advanceMode: z.enum(["none", "delivery", "custom"]).default("none"), advanceMinor: minor.default(0) }))), accountType: "none", accountName: "", accountNumber: "", requiresReference: false, isEnabled: true }
    : await readBody(c, z.object({ ...base, accountType: z.enum(["personal", "merchant", "agent"]), accountName: text("Account name", 2, 80), accountNumber: phone, requiresReference: z.boolean().default(true) }));
  const advance = body as { advanceMode: "none" | "delivery" | "custom"; advanceMinor: number };
  if (cod) {
    // "none" and "delivery" store no fixed amount; a custom advance starts at ৳1 and is capped at 50% of each order at checkout.
    if (advance.advanceMode === "none" || advance.advanceMode === "delivery") advance.advanceMinor = 0;
    else if (advance.advanceMinor < 100) throw badRequest("Enter an advance of at least ৳1, or switch the advance off.", "ADVANCE_TOO_SMALL");
  }
  const now = Date.now();
  const statements = [
    c.var.db.stmt(
      `INSERT INTO seller_payment_methods (id, store_id, method, account_type, account_name, account_number, instructions, requires_reference, is_enabled, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (store_id, method) DO UPDATE SET account_type = excluded.account_type, account_name = excluded.account_name, account_number = excluded.account_number, instructions = excluded.instructions, requires_reference = excluded.requires_reference, is_enabled = excluded.is_enabled, updated_at = excluded.updated_at`,
      newId("spm"), user.storeId, method.data, body.accountType, body.accountName, body.accountNumber, body.instructions, body.requiresReference, body.isEnabled, now, now),
    ...(cod ? [c.var.db.stmt("UPDATE seller_stores SET cod_advance_mode = ?, cod_advance_minor = ?, updated_at = ? WHERE id = ?", advance.advanceMode, advance.advanceMinor, now, user.storeId)] : []),
  ];
  await c.var.db.batch(statements);
  return c.json({ ok: true });
});

// ----------------------------------------------------------------- coupons

const COUPON = `SELECT k.id, k.code, k.description, k.kind, k.percent_off percentOff, k.amount_off_minor amountOff, k.min_order_minor minOrder, k.max_discount_minor maxDiscount, k.starts_at startsAt, k.ends_at endsAt, k.usage_limit usageLimit, k.per_customer_limit perCustomerLimit, k.used_count usedCount, k.is_active isActive, k.disabled_by_admin disabledByAdmin, k.disabled_reason disabledReason, k.created_at createdAt,
  (SELECT json_group_array(json_object('productId', cp.product_id, 'mode', cp.mode, 'name', p.name)) FROM coupon_products cp JOIN products p ON p.id = cp.product_id WHERE cp.coupon_id = k.id) products,
  (SELECT COALESCE(SUM(discount_minor), 0) FROM coupon_redemptions r WHERE r.coupon_id = k.id AND r.released_at IS NULL) totalDiscount FROM coupons k`;
store.get("/coupons", async (c) => c.json((await c.var.db.all<{ products: string }>(`${COUPON} WHERE k.store_id = ? ORDER BY k.created_at DESC`, requireApprovedStore(c).storeId)).map((k) => ({ ...k, products: JSON.parse(k.products) as unknown[] }))));

const couponBody = z.object({
  code: z.string({ error: "Enter a code." }).trim().toUpperCase().regex(/^[A-Z0-9-]{3,24}$/, "Use 3 to 24 letters, numbers or dashes."), description: optionalText(200), kind: z.enum(["percent", "fixed"]), percentOff: z.number().int().min(1).max(90, "Discounts can be at most 90%.").nullish(), amountOff: minor.nullish(),
  minOrder: minor.default(0), maxDiscount: minor.nullish(), startsAt: dateMs, endsAt: dateMs, usageLimit: z.number().int().min(1).max(1_000_000).nullish(), perCustomerLimit: z.number().int().min(1).max(1000).nullish(), isActive: z.boolean().default(true),
  productMode: z.enum(["all", "include", "exclude"]).default("all"), productIds: z.array(id).max(200).default([]),
}).refine((k) => (k.kind === "percent" ? k.percentOff : k.amountOff), { path: ["percentOff"], message: "Enter the discount." })
  .refine((k) => !k.startsAt || !k.endsAt || k.endsAt > k.startsAt, { path: ["endsAt"], message: "The end date must be after the start date." })
  .refine((k) => k.productMode === "all" || k.productIds.length, { path: ["productIds"], message: "Choose at least one product." })
  .refine((k) => k.kind === "percent" || !k.amountOff || k.minOrder >= k.amountOff, { path: ["minOrder"], message: "The minimum order must be at least the discount amount." });
async function saveCoupon(c: Ctx, couponId: string | null) {
  const user = requireApprovedStore(c);
  const b = await readBody(c, couponBody);
  const { db } = c.var;
  const old = couponId ? await db.one<{ used_count: number }>("SELECT used_count FROM coupons WHERE id = ? AND store_id = ?", couponId, user.storeId) : null;
  if (couponId && !old) throw notFound("Coupon");
  if (old && b.usageLimit && b.usageLimit < old.used_count) throw badRequest(`This coupon was already used ${old.used_count} times.`);
  const target = couponId ?? newId("cpn");
  const now = Date.now();
  const values = [b.code, b.description, b.kind, b.kind === "percent" ? b.percentOff! : null, b.kind === "fixed" ? b.amountOff! : null, b.minOrder, b.kind === "percent" ? b.maxDiscount || null : null, b.startsAt, b.endsAt, b.usageLimit ?? null, b.perCustomerLimit ?? null, b.isActive, now];
  try {
    await db.batch([
      couponId
        ? db.stmt("UPDATE coupons SET code = ?, description = ?, kind = ?, percent_off = ?, amount_off_minor = ?, min_order_minor = ?, max_discount_minor = ?, starts_at = ?, ends_at = ?, usage_limit = ?, per_customer_limit = ?, is_active = ?, updated_at = ? WHERE id = ?", ...values, target)
        : db.stmt("INSERT INTO coupons (code, description, kind, percent_off, amount_off_minor, min_order_minor, max_discount_minor, starts_at, ends_at, usage_limit, per_customer_limit, is_active, updated_at, id, store_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", ...values, target, user.storeId, now),
      db.stmt("DELETE FROM coupon_products WHERE coupon_id = ?", target),
      ...(b.productMode === "all" ? [] : [db.stmt("INSERT INTO coupon_products (coupon_id, product_id, mode) SELECT DISTINCT ?, p.id, ? FROM products p WHERE p.store_id = ? AND p.id IN (SELECT value FROM json_each(?))", target, b.productMode, user.storeId, JSON.stringify(b.productIds))]),
    ]);
  } catch (err) {
    if (isConstraintError(err, "coupons.")) throw conflict("You already have a coupon with this code.", "COUPON_EXISTS");
    throw err;
  }
  return target;
}
store.post("/coupons", async (c) => c.json({ id: await saveCoupon(c, null) }, 201));
store.put("/coupons/:id", async (c) => c.json({ id: await saveCoupon(c, c.req.param("id")) }));
store.delete("/coupons/:id", async (c) => {
  const user = requireApprovedStore(c);
  const row = await c.var.db.one<{ used: number }>("SELECT EXISTS (SELECT 1 FROM coupon_redemptions WHERE coupon_id = coupons.id) OR EXISTS (SELECT 1 FROM orders WHERE coupon_id = coupons.id) used FROM coupons WHERE id = ? AND store_id = ?", c.req.param("id"), user.storeId);
  if (!row) throw notFound("Coupon");
  if (row.used) throw conflict("This coupon was already used, so its records must be kept. Turn it off instead.", "COUPON_USED");
  await c.var.db.batch([c.var.db.stmt("UPDATE carts SET coupon_id = NULL WHERE coupon_id = ?", c.req.param("id")), c.var.db.stmt("DELETE FROM coupons WHERE id = ?", c.req.param("id"))]);
  return c.json({ ok: true });
});
store.get("/coupons/:id/redemptions", async (c) => c.json(await c.var.db.all(
  "SELECT r.id, r.discount_minor discount, r.released_at releasedAt, r.created_at createdAt, i.id invoiceId, o.id orderId, o.customer_name customerName FROM coupon_redemptions r JOIN coupons k ON k.id = r.coupon_id JOIN orders o ON o.id = r.order_id JOIN invoices i ON i.order_id = o.id WHERE r.coupon_id = ? AND k.store_id = ? ORDER BY r.created_at DESC LIMIT 100", c.req.param("id"), requireApprovedStore(c).storeId)));

// --------------------------------------------------- reviews and questions

store.get("/reviews", async (c) => {
  const user = requireStore(c);
  const q = c.req.query();
  const p = readPage(q, 15, 50);
  const extra = q.filter === "unanswered" ? "AND r.seller_response = ''" : q.filter === "negative" ? "AND r.rating <= 2" : "";
  const [rows, count, histogram] = await c.var.db.many<[Record<string, unknown>, { n: number }, { rating: number; n: number }]>(
    c.var.db.stmt(`SELECT r.id, r.rating, r.title, r.body, r.created_at createdAt, r.seller_response sellerResponse, p.name productName, p.slug productSlug, r.invoice_id invoiceId, r.order_id orderId, u.full_name author FROM product_reviews r JOIN products p ON p.id = r.product_id JOIN users u ON u.id = r.user_id WHERE r.store_id = ? AND r.status = 'visible' ${extra} ORDER BY r.created_at DESC LIMIT ? OFFSET ?`, user.storeId, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM product_reviews r WHERE r.store_id = ? AND r.status = 'visible' ${extra}`, user.storeId),
    c.var.db.stmt("SELECT rating, COUNT(*) n FROM product_reviews WHERE store_id = ? AND status = 'visible' GROUP BY rating", user.storeId),
  );
  return c.json({ ...paged(rows, count[0]?.n ?? 0, p), histogram });
});
/** Sellers can reply. Nothing here touches the rating or the review text. */
store.put("/reviews/:id/response", async (c) => {
  const user = requireStore(c);
  const { body } = await readBody(c, z.object({ body: text("Reply", 2, 1500) }));
  const review = await c.var.db.one<{ user_id: string; slug: string; name: string; seller_response: string }>("SELECT r.user_id, r.seller_response, p.slug, p.name FROM product_reviews r JOIN products p ON p.id = r.product_id WHERE r.id = ? AND r.store_id = ? AND r.status = 'visible'", c.req.param("id"), user.storeId);
  if (!review) throw notFound("Review");
  await c.var.db.batch([
    c.var.db.stmt("UPDATE product_reviews SET seller_response = ?, seller_responded_at = ? WHERE id = ?", body, Date.now(), c.req.param("id")),
    ...(review.seller_response ? [] : [notifyStmt(c.var.db, review.user_id, "customer", { kind: "review_reply", title: `${user.storeName} replied to your review`, body, link: `/product/${review.slug}#reviews` })]),
  ]);
  return c.json({ ok: true });
});
store.get("/questions", async (c) => {
  const user = requireStore(c);
  const p = readPage(c.req.query(), 15, 50);
  const open = c.req.query("filter") === "all" ? "" : "AND NOT EXISTS (SELECT 1 FROM product_questions r WHERE r.parent_id = q.id AND r.is_seller = 1)";
  const [rows, count] = await c.var.db.many<[Record<string, unknown>, { n: number }]>(
    c.var.db.stmt(`SELECT q.id, q.kind, q.body, q.created_at createdAt, u.full_name author, p.id productId, p.name productName, p.slug productSlug, (SELECT r.body FROM product_questions r WHERE r.parent_id = q.id AND r.is_seller = 1 ORDER BY r.created_at LIMIT 1) answer FROM product_questions q JOIN products p ON p.id = q.product_id JOIN users u ON u.id = q.user_id WHERE p.store_id = ? AND q.parent_id IS NULL AND q.status = 'visible' ${open} ORDER BY q.created_at DESC LIMIT ? OFFSET ?`, user.storeId, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM product_questions q JOIN products p ON p.id = q.product_id WHERE p.store_id = ? AND q.parent_id IS NULL AND q.status = 'visible' ${open}`, user.storeId),
  );
  return c.json(paged(rows, count[0]?.n ?? 0, p));
});

// --------------------------------------------------------------- analytics

store.get("/analytics", async (c) => {
  const user = requireStore(c);
  const { db } = c.var;
  const days = [7, 30, 90].includes(Number(c.req.query("days"))) ? Number(c.req.query("days")) : 30;
  const today = dayIndex();
  const first = today - days + 1;
  const since = dayStart(first);
  const local = "CAST((o.created_at + 21600000) / 86400000 AS INTEGER)";
  const [summary, previous, series, top, statuses, traffic, districts, methods] = await db.many<[Record<string, number>, Record<string, number>, { day: number; orders: number; revenue: number }, Record<string, unknown>, { status: string; n: number }, Record<string, number>, { district: string; n: number; revenue: number }, { method: string; n: number }]>(
    db.stmt("SELECT COUNT(*) orders, COALESCE(SUM(CASE WHEN status NOT IN ('cancelled', 'returned') THEN total_minor END), 0) sales, COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_minor END), 0) delivered, COALESCE(SUM(status = 'cancelled'), 0) cancelled, COUNT(DISTINCT buyer_key) customers, COALESCE(SUM(discount_minor), 0) discounts FROM orders WHERE store_id = ? AND created_at >= ?", user.storeId, since),
    db.stmt("SELECT COUNT(*) orders, COALESCE(SUM(CASE WHEN status NOT IN ('cancelled', 'returned') THEN total_minor END), 0) sales FROM orders WHERE store_id = ? AND created_at >= ? AND created_at < ?", user.storeId, since - days * 86_400_000, since),
    db.stmt(`SELECT ${local} day, COUNT(*) orders, COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled', 'returned') THEN o.total_minor END), 0) revenue FROM orders o WHERE o.store_id = ? AND o.created_at >= ? GROUP BY day ORDER BY day`, user.storeId, since),
    db.stmt(
      `SELECT p.id, p.name, p.slug, COALESCE(s.units, 0) units, COALESCE(s.revenue, 0) revenue, COALESCE(d.views, 0) views, COALESCE(d.carts, 0) cartAdds FROM products p
       LEFT JOIN (SELECT oi.product_id, SUM(oi.quantity) units, SUM(oi.line_total_minor) revenue FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.store_id = ?1 AND o.created_at >= ?2 AND o.status NOT IN ('cancelled', 'returned') GROUP BY oi.product_id) s ON s.product_id = p.id
       LEFT JOIN (SELECT product_id, SUM(views) views, SUM(cart_adds) carts FROM product_daily_stats WHERE day >= ?3 GROUP BY product_id) d ON d.product_id = p.id
       WHERE p.store_id = ?1 AND (s.units > 0 OR d.views > 0) ORDER BY revenue DESC, views DESC LIMIT 10`, user.storeId, since, first),
    db.stmt("SELECT status, COUNT(*) n FROM orders WHERE store_id = ? AND created_at >= ? GROUP BY status", user.storeId, since),
    db.stmt("SELECT COALESCE(SUM(d.views), 0) views, COALESCE(SUM(d.cart_adds), 0) cartAdds, COALESCE(SUM(d.orders), 0) orders FROM product_daily_stats d JOIN products p ON p.id = d.product_id WHERE p.store_id = ? AND d.day >= ?", user.storeId, first),
    db.stmt("SELECT district, COUNT(*) n, SUM(total_minor) revenue FROM orders WHERE store_id = ? AND created_at >= ? AND status <> 'cancelled' GROUP BY district ORDER BY n DESC, district LIMIT 8", user.storeId, since),
    db.stmt("SELECT p.method, COUNT(*) n FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.store_id = ? AND o.created_at >= ? GROUP BY p.method ORDER BY n DESC", user.storeId, since),
  );
  const byDay = new Map(series.map((s) => [s.day, s]));
  return c.json({ days, summary: summary[0], previous: previous[0], series: Array.from({ length: days }, (_, i) => ({ day: (first + i) * 86_400_000, orders: byDay.get(first + i)?.orders ?? 0, revenue: byDay.get(first + i)?.revenue ?? 0 })), top, statuses, traffic: traffic[0], districts, methods });
});

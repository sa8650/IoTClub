import { Hono } from "hono";
import { hasPermission } from "../../shared/domain";
import { isDistrict } from "../../shared/locations";
import { DEFAULT_SETTINGS, PAGE_KEYS, type PageKey } from "../../shared/settings";
import type { AppEnv, Ctx } from "../env";
import { likeTerm, paged, readPage } from "../lib/db";
import { background } from "../lib/email";
import { conflict, notFound } from "../lib/errors";
import { mediaUrl } from "../lib/media";
import { notifyStmt } from "../lib/notify";
import { limit } from "../lib/ratelimit";
import { csrfToken, requireUser } from "../lib/session";
import { getSettings } from "../lib/settings";
import { id, readBody, text, z } from "../lib/validate";
import { cardsByIds, PUBLIC_SQL, STORE_CARD_SQL, toStoreCard, type StoreCardRow } from "../services/cards";
import { findCart } from "../services/cart";
import { homepage } from "../services/home";
import { shippingOptions } from "../services/pricing";
import { listProducts, recordQuery, relatedSearches, suggest } from "../services/search";
import { bumpStat } from "../services/stats";

export const storefront = new Hono<AppEnv>();

storefront.get("/session", async (c) => {
  const { user, db } = c.var;
  const [settings, cart] = await Promise.all([getSettings(db), findCart(c)]);
  const [cartCount, unread] = await Promise.all([
    cart ? db.one<{ n: number }>("SELECT COALESCE(SUM(quantity), 0) n FROM cart_items WHERE cart_id = ?", cart.id) : null,
    user ? db.one<{ notifications: number; messages: number; store_messages: number; wishlist: number }>(
      `SELECT (SELECT COUNT(*) FROM notifications WHERE user_id = ?1 AND read_at IS NULL) notifications, (SELECT COALESCE(SUM(buyer_unread), 0) FROM conversations WHERE buyer_id = ?1) messages,
              (SELECT COALESCE(SUM(seller_unread), 0) FROM conversations WHERE store_id = ?2) store_messages, (SELECT COUNT(*) FROM wishlists WHERE user_id = ?1) wishlist`, user.id, user.storeId) : null,
  ]);
  const { siteName, tagline, supportEmail, supportPhone, officeAddress, allowGuestCheckout, allowSellerApplications, maintenanceMessage } = settings.site;
  return c.json({
    user: user && {
      id: user.id, email: user.email, fullName: user.fullName, phone: user.phone, preferredDistrict: user.preferredDistrict, roleName: user.roleName, permissions: user.permissions,
      store: user.storeId ? { id: user.storeId, slug: user.storeSlug, name: user.storeName, status: user.storeStatus } : null,
    },
    csrfToken: user ? await csrfToken(c, user.sessionId) : "guest",
    counts: { cart: cartCount?.n ?? 0, notifications: unread?.notifications ?? 0, messages: unread?.messages ?? 0, storeMessages: unread?.store_messages ?? 0, wishlist: unread?.wishlist ?? 0 },
    site: { siteName, tagline, supportEmail, supportPhone, officeAddress, allowGuestCheckout, allowSellerApplications, maintenanceMessage, titleSuffix: settings.seo.titleSuffix },
    policy: { defaultReturnDays: settings.policy.defaultReturnDays, kycRetentionDaysAfterRejection: settings.policy.kycRetentionDaysAfterRejection, kycRetentionDaysAfterClosure: settings.policy.kycRetentionDaysAfterClosure },
    announcements: await siteAnnouncements(c),
  });
});

/** Announcements bar + modal for this visitor: resolved, window-checked, image turned into a URL. */
async function siteAnnouncements(c: Ctx): Promise<{ bar: { text: string; link: string } | null; modal: { type: "promotion" | "warning"; title: string; message: string; image: string; link: string; frequency: "session" | "period"; periodHours: number } | null }> {
  const { announcements } = await getSettings(c.var.db, true);
  const now = Date.now();
  const bar = announcements.bar.enabled && announcements.bar.text.trim() ? { text: announcements.bar.text, link: announcements.bar.link } : null;
  const m = announcements.modal;
  if (!m.enabled || !m.title || !m.message || (m.startsAt !== 0 && m.startsAt > now) || (m.endsAt !== 0 && m.endsAt < now)) return { bar, modal: null };
  let image = "";
  if (m.imageAssetId) {
    const asset = await c.var.db.one<{ object_key: string } | null>("SELECT object_key FROM media_assets WHERE id = ?", m.imageAssetId);
    image = asset ? mediaUrl(asset.object_key) ?? "" : "";
  }
  return { bar, modal: { type: m.type, title: m.title, message: m.message, image, link: m.link, frequency: m.frequency, periodHours: m.periodHours } };
}

/** One editable public page: the published copy, or the built-in default until an admin publishes. */
storefront.get("/pages/:slug", async (c) => {
  const slug = c.req.param("slug");
  if (!PAGE_KEYS.includes(slug as PageKey)) throw notFound("Page");
  const { pages, site, policy } = await getSettings(c.var.db, true);
  const key = slug as PageKey;
  const stored = pages[key];
  const fallback = DEFAULT_SETTINGS.pages[key];
  const tokens: Record<string, string> = {
    siteName: site.siteName,
    returnDays: String(policy.defaultReturnDays),
    retentionRejection: String(policy.kycRetentionDaysAfterRejection),
    retentionClosure: String(policy.kycRetentionDaysAfterClosure),
  };
  const fill = (value: string): string => value.replace(/\{\{(\w+)\}\}/g, (match, name: string) => tokens[name] ?? match);
  return c.json({
    slug: key,
    title: fill(stored.publishedTitle || fallback.title),
    content: fill(stored.publishedContent || fallback.content),
    updatedAt: stored.updatedAt || 0,
  });
});

storefront.get("/home", async (c) => c.json(await homepage(c, c.req.query("district") ?? c.var.user?.preferredDistrict ?? "", (c.req.query("recent") ?? "").split(",").filter(Boolean))));

storefront.get("/categories", async (c) => {
  const rows = await c.var.db.all<{ id: string; parent_id: string | null; name: string; slug: string; icon: string; description: string; count: number }>(
    `SELECT c.id, c.parent_id, c.name, c.slug, c.icon, c.description, COALESCE(n.count, 0) count FROM categories c
     LEFT JOIN (SELECT p.category_id, COUNT(*) count FROM products p JOIN seller_stores s ON s.id = p.store_id WHERE ${PUBLIC_SQL} GROUP BY p.category_id) n ON n.category_id = c.id
     WHERE c.is_active = 1 ORDER BY c.position, c.name`,
  );
  const children = (parent: string) => rows.filter((r) => r.parent_id === parent).map(({ parent_id: _, ...r }) => r);
  return c.json(rows.filter((r) => !r.parent_id).map(({ parent_id: _, ...r }) => { const kids = children(r.id); return { ...r, count: r.count + kids.reduce((s, k) => s + k.count, 0), children: kids }; }));
});

storefront.get("/brands", async (c) => c.json((await c.var.db.all<{ logoKey: string | null }>(
  `SELECT b.id, b.name, b.slug, b.description, b.website, b.is_featured isFeatured, COALESCE(m.thumb_key, m.object_key) logoKey,
          (SELECT COUNT(*) FROM products p JOIN seller_stores s ON s.id = p.store_id WHERE p.brand_id = b.id AND ${PUBLIC_SQL}) count
   FROM brands b LEFT JOIN media_assets m ON m.id = b.logo_asset_id WHERE b.is_active = 1 ORDER BY b.name`)).map(({ logoKey, ...b }) => ({ ...b, logo: mediaUrl(logoKey) }))));

storefront.get("/products", async (c) => {
  const query = c.req.query();
  if (query.q) await limit(c, "search");
  const result = await listProducts(c, query);
  if (result.query && result.page === 1 && query.track === "1") background(c, () => recordQuery(c.var.db, result.query, result.total));
  return c.json({ ...result, related: result.query ? await relatedSearches(c.var.db, result.query) : [] });
});

storefront.get("/products/by-ids", async (c) => c.json(await cardsByIds(c.var.db, (c.req.query("ids") ?? "").split(",").filter(Boolean).slice(0, 24))));
storefront.get("/search/suggest", async (c) => {
  await limit(c, "search");
  return c.json(await suggest(c, c.req.query("q") ?? ""));
});

interface ProductRow extends Record<string, unknown> { id: string; store_id: string; owner_id: string; status: string; store_status: string; category_id: string; category_parent: string | null }

storefront.get("/products/:slug", async (c) => {
  const { db, user } = c.var;
  const p = await db.one<ProductRow>(
    `SELECT p.*, b.name brand, b.slug brand_slug, c.name category, c.slug category_slug, c.parent_id category_parent, pc.name parent_name, pc.slug parent_slug, s.owner_id, s.status store_status
     FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN categories pc ON pc.id = c.parent_id LEFT JOIN brands b ON b.id = p.brand_id JOIN seller_stores s ON s.id = p.store_id WHERE p.slug = ?`, c.req.param("slug"),
  );
  const visible = p && ((p.status === "published" && p.store_status === "approved") || p.owner_id === user?.id || hasPermission(user?.permissions, "products.view"));
  if (!p || !visible) throw notFound("Product");
  const district = c.req.query("district") ?? "";
  const [images, variants, specs, stores, areas, flags, related, moreFromStore] = await db.many<[{ key: string; thumb: string | null; alt: string; id: string }, Record<string, unknown>, Record<string, unknown>, StoreCardRow & { return_policy: string; return_window_days: number; closed_message: string; handling_days: number }, { district: string }, { wished: number; following: number }, { id: string }, { id: string }]>(
    db.stmt("SELECT m.id, m.object_key key, m.thumb_key thumb, i.alt FROM product_images i JOIN media_assets m ON m.id = i.asset_id WHERE i.product_id = ? ORDER BY i.position", p.id),
    db.stmt("SELECT v.id, v.name, v.sku, v.price_minor listPrice, COALESCE(v.sale_price_minor, v.price_minor) price, MAX(i.on_hand - i.reserved, 0) stock, m.object_key image_key FROM product_variants v JOIN product_inventory i ON i.variant_id = v.id LEFT JOIN media_assets m ON m.id = v.image_asset_id WHERE v.product_id = ? AND v.is_active = 1 ORDER BY v.position, v.id", p.id),
    db.stmt("SELECT spec_key key, label, value, unit FROM product_specs WHERE product_id = ? ORDER BY position, label", p.id),
    db.stmt(STORE_CARD_SQL.replace("s.approved_at,", "s.approved_at, s.return_policy, s.return_window_days, s.closed_message, s.handling_days,") + " WHERE s.id = ?", p.store_id),
    db.stmt("SELECT district FROM product_shipping_areas WHERE product_id = ? ORDER BY district", p.id),
    db.stmt("SELECT EXISTS (SELECT 1 FROM wishlists WHERE user_id = ?1 AND product_id = ?2) wished, EXISTS (SELECT 1 FROM store_followers WHERE user_id = ?1 AND store_id = ?3) following", user?.id ?? "", p.id, p.store_id),
    db.stmt(
      `SELECT p.id FROM products p JOIN seller_stores s ON s.id = p.store_id JOIN categories k ON k.id = p.category_id LEFT JOIN product_rankings pr ON pr.product_id = p.id
       WHERE ${PUBLIC_SQL} AND p.id <> ? AND p.available_stock > 0 AND (p.category_id = ? OR COALESCE(k.parent_id, k.id) = ?) ORDER BY p.category_id = ? DESC, pr.score DESC, p.seq DESC LIMIT 8`, p.id, p.category_id, p.category_parent ?? p.category_id, p.category_id),
    db.stmt(`SELECT p.id FROM products p JOIN seller_stores s ON s.id = p.store_id LEFT JOIN product_rankings pr ON pr.product_id = p.id WHERE ${PUBLIC_SQL} AND p.store_id = ? AND p.id <> ? AND p.available_stock > 0 ORDER BY pr.score DESC, p.seq DESC LIMIT 6`, p.store_id, p.id),
  );
  const cards = new Map((await cardsByIds(db, [...new Set([...related, ...moreFromStore].map((r) => r.id))])).map((x) => [x.id, x]));
  const store = stores[0]!;
  return c.json({
    id: p.id, slug: p.slug, name: p.name, modelNumber: p.model_number, summary: p.summary, description: p.description, condition: p.condition, conditionNote: p.condition_note, warranty: p.warranty, shippingNote: p.shipping_note,
    datasheetUrl: p.datasheet_url, documentationUrl: p.documentation_url, isReturnable: Boolean(p.is_returnable), status: p.status, price: p.price_minor, listPrice: p.list_price_minor, discountPercent: p.discount_percent, stock: p.available_stock,
    ratingAvg: p.rating_avg, ratingCount: p.rating_count, publishedAt: p.published_at, brand: p.brand ? { name: p.brand, slug: p.brand_slug } : null,
    category: { name: p.category, slug: p.category_slug }, parentCategory: p.parent_name ? { name: p.parent_name, slug: p.parent_slug } : null,
    images: images.map((i) => ({ id: i.id, url: mediaUrl(i.key), thumb: mediaUrl(i.thumb ?? i.key), alt: i.alt })),
    variants: variants.map(({ image_key, ...v }) => ({ ...v, image: mediaUrl(image_key as string | null) })), specs,
    shippingRestriction: p.shipping_mode === "all" ? null : { mode: p.shipping_mode, districts: areas.map((a) => a.district) },
    shipping: isDistrict(district) ? await shippingOptions(db, p.store_id, district, "", p.price_minor as number) : null,
    store: { ...toStoreCard(store), returnPolicy: store.return_policy, returnWindowDays: store.return_window_days, closedMessage: store.closed_message, handlingDays: store.handling_days },
    wished: Boolean(flags[0]?.wished), following: Boolean(flags[0]?.following), isOwner: p.owner_id === user?.id,
    related: related.map((r) => cards.get(r.id)).filter(Boolean), moreFromStore: moreFromStore.map((r) => cards.get(r.id)).filter(Boolean),
  });
});

/** One view per visitor, product and day. Repeats never reach the ranking inputs. */
storefront.post("/products/:id/view", async (c) => {
  const productId = c.req.param("id");
  const day = 86_400_000;
  background(c, async () => {
    const exists = await c.var.db.one("SELECT 1 FROM products WHERE id = ? AND status = 'published'", productId);
    if (!exists) return;
    const first = await c.var.db.run("INSERT INTO rate_limits (bucket, hits, window_ends_at) VALUES (?, 1, ?) ON CONFLICT (bucket) DO NOTHING", `view:${productId}:${c.var.ipHash}:${Math.floor(Date.now() / day)}`, Date.now() + day);
    if (first) await c.var.db.batch([bumpStat(c.var.db, productId, "views")]);
  });
  return c.json({ ok: true });
});

storefront.get("/products/:id/reviews", async (c) => {
  const { db } = c.var;
  const p = readPage(c.req.query(), 8, 20);
  const productId = c.req.param("id");
  const sort = c.req.query("sort") === "critical" ? "r.rating ASC, r.created_at DESC" : c.req.query("sort") === "positive" ? "r.rating DESC, r.created_at DESC" : "r.created_at DESC";
  const [rows, histogram] = await db.many<[Record<string, unknown> & { images: string }, { rating: number; n: number }]>(
    db.stmt(
      `SELECT r.id, r.rating, r.title, r.body, r.created_at createdAt, r.seller_response sellerResponse, r.seller_responded_at sellerRespondedAt, substr(u.full_name, 1, instr(u.full_name || ' ', ' ') - 1) author,
              (SELECT json_group_array(json_object('url', '/media/' || m.object_key, 'thumb', '/media/' || COALESCE(m.thumb_key, m.object_key))) FROM review_images ri JOIN media_assets m ON m.id = ri.asset_id WHERE ri.review_id = r.id) images
       FROM product_reviews r JOIN users u ON u.id = r.user_id WHERE r.product_id = ? AND r.status = 'visible' ORDER BY ${sort}, r.id LIMIT ? OFFSET ?`, productId, p.pageSize, p.offset),
    db.stmt("SELECT rating, COUNT(*) n FROM product_reviews WHERE product_id = ? AND status = 'visible' GROUP BY rating", productId),
  );
  return c.json({ ...paged(rows.map((r) => ({ ...r, verifiedPurchase: true, images: JSON.parse(r.images) as unknown[] })), histogram.reduce((s, h) => s + h.n, 0), p), histogram });
});

storefront.get("/products/:id/questions", async (c) => {
  const { db } = c.var;
  const p = readPage(c.req.query(), 10, 20);
  const productId = c.req.param("id");
  const author = "substr(u.full_name, 1, instr(u.full_name || ' ', ' ') - 1) author";
  const [rows, count] = await db.many<[Record<string, unknown> & { id: string }, { n: number }]>(
    db.stmt(`SELECT q.id, q.kind, q.body, q.is_seller isSeller, q.created_at createdAt, ${author} FROM product_questions q JOIN users u ON u.id = q.user_id WHERE q.product_id = ? AND q.parent_id IS NULL AND q.status = 'visible' ORDER BY q.created_at DESC LIMIT ? OFFSET ?`, productId, p.pageSize, p.offset),
    db.stmt("SELECT COUNT(*) n FROM product_questions WHERE product_id = ? AND parent_id IS NULL AND status = 'visible'", productId),
  );
  const replies = await db.all<Record<string, unknown> & { parentId: string }>(
    `SELECT q.id, q.parent_id parentId, q.body, q.is_seller isSeller, q.created_at createdAt, ${author} FROM product_questions q JOIN users u ON u.id = q.user_id WHERE q.parent_id IN (SELECT value FROM json_each(?)) AND q.status = 'visible' ORDER BY q.created_at`, JSON.stringify(rows.map((r) => r.id)));
  return c.json(paged(rows.map((r) => ({ ...r, replies: replies.filter((x) => x.parentId === r.id) })), count[0]?.n ?? 0, p));
});

storefront.post("/products/:id/questions", async (c) => {
  const user = requireUser(c);
  await limit(c, "post", user.id);
  const body = await readBody(c, z.object({ body: text("Message", 5, 1000), kind: z.enum(["question", "comment"]).default("question"), parentId: id.nullish() }));
  const { db } = c.var;
  const product = await db.one<{ id: string; slug: string; name: string; owner_id: string }>(`SELECT p.id, p.slug, p.name, s.owner_id FROM products p JOIN seller_stores s ON s.id = p.store_id WHERE p.id = ? AND ${PUBLIC_SQL}`, c.req.param("id"));
  if (!product) throw notFound("Product");
  const parent = body.parentId ? await db.one<{ id: string; user_id: string }>("SELECT id, user_id FROM product_questions WHERE id = ? AND product_id = ? AND parent_id IS NULL AND status = 'visible'", body.parentId, product.id) : null;
  if (body.parentId && !parent) throw notFound("Question");
  const isSeller = product.owner_id === user.id;
  const target = parent ? (isSeller ? parent.user_id : product.owner_id) : product.owner_id;
  await db.batch([
    db.stmt("INSERT INTO product_questions (id, product_id, user_id, parent_id, kind, body, is_seller, created_at) VALUES (?,?,?,?,?,?,?,?)", `qst_${crypto.randomUUID()}`, product.id, user.id, parent?.id ?? null, parent ? "reply" : body.kind, body.body, isSeller, Date.now()),
    ...(target === user.id ? [] : [notifyStmt(db, target, isSeller ? "customer" : "seller", { kind: "question", title: isSeller ? `The seller replied about ${product.name}` : `New ${parent ? "reply" : body.kind} about ${product.name}`, body: body.body, link: `/product/${product.slug}#questions` })]),
  ]);
  return c.json({ ok: true }, 201);
});

const STORE_SORTS: Record<string, string> = { reputation: "score DESC", rating: "s.rating_avg DESC, s.rating_count DESC", newest: "s.approved_at DESC", followers: "s.follower_count DESC", name: "s.name ASC" };
storefront.get("/stores", async (c) => {
  const { db } = c.var;
  const q = c.req.query();
  const p = readPage(q, 24, 48);
  const where = ["s.status = 'approved'"];
  const params: string[] = [];
  if (q.q) { where.push("s.name LIKE ? ESCAPE '\\'"); params.push(likeTerm(q.q)); }
  if (q.district) { where.push("s.district = ?"); params.push(q.district); }
  if (q.category) { where.push("(s.primary_category_id = (SELECT id FROM categories WHERE slug = ?) OR EXISTS (SELECT 1 FROM products p JOIN categories k ON k.id = p.category_id WHERE p.store_id = s.id AND p.status = 'published' AND (k.slug = ? OR k.parent_id = (SELECT id FROM categories WHERE slug = ?))))"); params.push(q.category, q.category, q.category); }
  const [rows, count] = await db.many<[StoreCardRow, { n: number }]>(
    db.stmt(`${STORE_CARD_SQL} WHERE ${where.join(" AND ")} ORDER BY ${STORE_SORTS[q.sort ?? ""] ?? STORE_SORTS.reputation}, s.id LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    db.stmt(`SELECT COUNT(*) n FROM seller_stores s WHERE ${where.join(" AND ")}`, ...params),
  );
  return c.json(paged(rows.map(toStoreCard), count[0]?.n ?? 0, p));
});

storefront.get("/stores/:slug", async (c) => {
  const { db, user } = c.var;
  const row = await db.one<StoreCardRow & Record<string, unknown> & { owner_id: string }>(
    STORE_CARD_SQL.replace("s.approved_at,", "s.approved_at, s.owner_id, s.announcement, s.closed_message, s.return_policy, s.return_window_days, s.shipping_policy, s.handling_days, s.area, s.show_support_contact, s.support_phone, s.support_email, s.business_type, r.breakdown, bm.object_key banner_key, pc.name primary_category, pc.slug primary_category_slug,")
      .replace("LEFT JOIN media_assets m ON", "LEFT JOIN media_assets bm ON bm.id = s.banner_asset_id LEFT JOIN categories pc ON pc.id = s.primary_category_id LEFT JOIN media_assets m ON") + " WHERE s.slug = ? AND s.status = 'approved'", c.req.param("slug"));
  if (!row) throw notFound("Store");
  const [collections, zones, histogram, following, featured, categories] = await db.many<[{ id: string; name: string; count: number }, Record<string, unknown>, { rating: number; n: number }, { yes: number }, { id: string }, { slug: string; name: string; n: number }]>(
    db.stmt("SELECT k.id, k.name, COUNT(i.product_id) count FROM store_collections k JOIN store_collection_items i ON i.collection_id = k.id JOIN products p ON p.id = i.product_id AND p.status = 'published' WHERE k.store_id = ? GROUP BY k.id ORDER BY k.position", row.id),
    db.stmt("SELECT z.name, r.service, r.fee_minor fee, r.free_over_minor freeOver, r.min_days minDays, r.max_days maxDays, (SELECT group_concat(CASE WHEN district = '' THEN 'All Bangladesh' WHEN area = '' THEN district ELSE area || ' (' || district || ')' END, ', ') FROM seller_shipping_zone_areas WHERE zone_id = z.id) areas FROM seller_shipping_zones z JOIN seller_shipping_rates r ON r.zone_id = z.id WHERE z.store_id = ? AND z.is_active = 1 ORDER BY z.created_at, r.service DESC", row.id),
    db.stmt("SELECT rating, COUNT(*) n FROM product_reviews WHERE store_id = ? AND status = 'visible' GROUP BY rating", row.id),
    db.stmt("SELECT EXISTS (SELECT 1 FROM store_followers WHERE user_id = ? AND store_id = ?) yes", user?.id ?? "", row.id),
    db.stmt("SELECT p.id FROM products p LEFT JOIN product_rankings pr ON pr.product_id = p.id WHERE p.store_id = ? AND p.status = 'published' AND p.is_store_featured = 1 ORDER BY pr.score DESC, p.seq LIMIT 8", row.id),
    db.stmt("SELECT k.slug, k.name, COUNT(*) n FROM products p JOIN categories k ON k.id = p.category_id WHERE p.store_id = ? AND p.status = 'published' GROUP BY k.id ORDER BY n DESC LIMIT 12", row.id),
  );
  const breakdown = JSON.parse((row.breakdown as string | null) ?? "{}") as { factors?: { key: string; label: string; value: number; detail: string }[] };
  return c.json({
    ...toStoreCard(row), area: row.area, banner: mediaUrl(row.banner_key as string | null), announcement: row.announcement, closedMessage: row.closed_message, returnPolicy: row.return_policy, returnWindowDays: row.return_window_days,
    shippingPolicy: row.shipping_policy, handlingDays: row.handling_days, supportPhone: row.show_support_contact ? row.support_phone : "", supportEmail: row.show_support_contact ? row.support_email : "",
    primaryCategory: row.primary_category ? { name: row.primary_category, slug: row.primary_category_slug } : null,
    reputation: (breakdown.factors ?? []).filter((f) => ["rating", "delivery", "fulfilment", "cancellations"].includes(f.key)).map((f) => ({ key: f.key, label: f.label, value: f.value, detail: f.detail })),
    collections, zones, histogram, following: Boolean(following[0]?.yes), featured: await cardsByIds(db, featured.map((f) => f.id)), categories, isOwner: row.owner_id === user?.id,
  });
});

storefront.get("/stores/:slug/reviews", async (c) => {
  const p = readPage(c.req.query(), 10, 20);
  const [rows, count] = await c.var.db.many<[Record<string, unknown>, { n: number }]>(
    c.var.db.stmt(
      `SELECT r.id, r.rating, r.title, r.body, r.created_at createdAt, r.seller_response sellerResponse, p.name productName, p.slug productSlug, substr(u.full_name, 1, instr(u.full_name || ' ', ' ') - 1) author
       FROM product_reviews r JOIN products p ON p.id = r.product_id JOIN seller_stores s ON s.id = r.store_id JOIN users u ON u.id = r.user_id WHERE s.slug = ? AND r.status = 'visible' ORDER BY r.created_at DESC, r.id LIMIT ? OFFSET ?`, c.req.param("slug"), p.pageSize, p.offset),
    c.var.db.stmt("SELECT COUNT(*) n FROM product_reviews r JOIN seller_stores s ON s.id = r.store_id WHERE s.slug = ? AND r.status = 'visible'", c.req.param("slug")),
  );
  return c.json(paged(rows, count[0]?.n ?? 0, p));
});

const followCount = "UPDATE seller_stores SET follower_count = (SELECT COUNT(*) FROM store_followers WHERE store_id = ?1) WHERE id = ?1";
storefront.put("/stores/:id/follow", async (c) => {
  const user = requireUser(c);
  const storeId = c.req.param("id");
  if (storeId === user.storeId) throw conflict("You cannot follow your own store.");
  if (!(await c.var.db.one("SELECT 1 FROM seller_stores WHERE id = ? AND status = 'approved'", storeId))) throw notFound("Store");
  await c.var.db.batch([c.var.db.stmt("INSERT INTO store_followers (store_id, user_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING", storeId, user.id, Date.now()), c.var.db.stmt(followCount, storeId)]);
  return c.json({ following: true });
});
storefront.delete("/stores/:id/follow", async (c) => {
  const storeId = c.req.param("id");
  await c.var.db.batch([c.var.db.stmt("DELETE FROM store_followers WHERE store_id = ? AND user_id = ?", storeId, requireUser(c).id), c.var.db.stmt(followCount, storeId)]);
  return c.json({ following: false });
});

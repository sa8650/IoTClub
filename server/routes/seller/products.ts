import { Hono } from "hono";
import { slugify } from "../../../shared/domain";
import { DISTRICTS } from "../../../shared/locations";
import type { AppEnv, Ctx } from "../../env";
import { newId, randomCode } from "../../lib/crypto";
import { likeTerm, paged, readPage } from "../../lib/db";
import { background } from "../../lib/email";
import { AppError, badRequest, conflict, isConstraintError, notFound } from "../../lib/errors";
import { assertOwnAssets, deleteUnusedAssets, mediaUrl } from "../../lib/media";
import { notifyAdminsStmt } from "../../lib/notify";
import { requireApprovedStore } from "../../lib/session";
import { getSettings } from "../../lib/settings";
import { id, optionalText, optionalUrl, readBody, text, z } from "../../lib/validate";
import { syncStockStatement } from "../../services/orders";
import { recomputeProducts } from "../../services/ranking";
import { compact, indexProducts, specValueKey } from "../../services/search";

export const products = new Hono<AppEnv>();

interface SpecDef { key: string; label: string; unit: string; value_type: string; choices: string; position: number }
const specsFor = (c: Ctx, categoryId: string) => c.var.db.all<SpecDef>(
  "SELECT d.key, d.label, d.unit, d.value_type, d.choices, cs.position FROM categories k JOIN category_specs cs ON cs.category_id = COALESCE(k.parent_id, k.id) JOIN spec_definitions d ON d.key = cs.spec_key WHERE k.id = ? ORDER BY cs.position", categoryId);

products.get("/products/spec-fields", async (c) => {
  requireApprovedStore(c);
  return c.json((await specsFor(c, c.req.query("category") ?? "")).map((d) => ({ key: d.key, label: d.label, unit: d.unit, type: d.value_type, choices: JSON.parse(d.choices) as string[] })));
});

products.get("/products", async (c) => {
  const user = requireApprovedStore(c);
  const q = c.req.query();
  const p = readPage(q, 20, 50);
  const where = ["p.store_id = ?"];
  const params: string[] = [user.storeId];
  if (q.status) { where.push("p.status = ?"); params.push(q.status); }
  else where.push("p.status <> 'archived'");
  if (q.q) { where.push("(p.name LIKE ? ESCAPE '\\' OR p.model_number LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.sku LIKE ? ESCAPE '\\'))"); params.push(likeTerm(q.q), likeTerm(q.q), likeTerm(q.q)); }
  if (q.stock === "out") where.push("p.available_stock = 0");
  const [rows, count, tabs] = await c.var.db.many<[Record<string, unknown>, { n: number }, { status: string; n: number }]>(
    c.var.db.stmt(
      `SELECT p.id, p.slug, p.name, p.model_number modelNumber, p.status, p.status_reason statusReason, p.price_minor price, p.list_price_minor listPrice, p.available_stock stock, p.variant_count variantCount, p.is_store_featured isFeatured, p.rating_avg ratingAvg, p.rating_count ratingCount,
              p.updated_at updatedAt, k.name category, COALESCE(m.thumb_key, m.object_key) image_key, COALESCE(r.score, 0) score, COALESCE((SELECT SUM(views) FROM product_daily_stats d WHERE d.product_id = p.id), 0) views, COALESCE((SELECT SUM(units) FROM product_daily_stats d WHERE d.product_id = p.id), 0) ordered
       FROM products p JOIN categories k ON k.id = p.category_id LEFT JOIN media_assets m ON m.id = p.primary_image_id LEFT JOIN product_rankings r ON r.product_id = p.id WHERE ${where.join(" AND ")} ORDER BY p.updated_at DESC, p.seq DESC LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM products p WHERE ${where.join(" AND ")}`, ...params),
    c.var.db.stmt("SELECT status, COUNT(*) n FROM products WHERE store_id = ? GROUP BY status", user.storeId),
  );
  return c.json({ ...paged(rows.map(({ image_key, ...r }) => ({ ...r, image: mediaUrl(image_key as string | null) })), count[0]?.n ?? 0, p), tabs });
});

products.get("/products/:id", async (c) => {
  const user = requireApprovedStore(c);
  const [rows, variants, images, specs, areas] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, { key: string; value: string }, { district: string }]>(
    c.var.db.stmt("SELECT p.id, p.slug, p.name, p.category_id categoryId, b.name brand, p.model_number modelNumber, p.summary, p.description, p.condition, p.condition_note conditionNote, p.warranty, p.shipping_note shippingNote, p.datasheet_url datasheetUrl, p.documentation_url documentationUrl, p.is_returnable isReturnable, p.shipping_mode shippingMode, p.status, p.status_reason statusReason, p.is_store_featured isFeatured FROM products p LEFT JOIN brands b ON b.id = p.brand_id WHERE p.id = ? AND p.store_id = ?", c.req.param("id"), user.storeId),
    c.var.db.stmt("SELECT v.id, v.name, v.sku, v.price_minor price, v.sale_price_minor salePrice, v.image_asset_id imageId, i.on_hand onHand, i.reserved, i.low_stock_threshold lowStock FROM product_variants v JOIN product_inventory i ON i.variant_id = v.id WHERE v.product_id = ? AND v.store_id = ? AND v.is_active = 1 ORDER BY v.position, v.id", c.req.param("id"), user.storeId),
    c.var.db.stmt("SELECT m.id, m.object_key key, m.thumb_key thumb, i.alt FROM product_images i JOIN media_assets m ON m.id = i.asset_id WHERE i.product_id = ? ORDER BY i.position", c.req.param("id")),
    c.var.db.stmt("SELECT spec_key key, value FROM product_specs WHERE product_id = ?", c.req.param("id")),
    c.var.db.stmt("SELECT district FROM product_shipping_areas WHERE product_id = ?", c.req.param("id")),
  );
  if (!rows[0]) throw notFound("Product");
  return c.json({ ...rows[0], variants, images: images.map((i) => ({ id: i.id, alt: i.alt, url: mediaUrl(i.key as string), thumb: mediaUrl((i.thumb ?? i.key) as string) })), specs: Object.fromEntries(specs.map((s) => [s.key, s.value])), shippingDistricts: areas.map((a) => a.district) });
});

const price = z.number({ error: "Enter a price." }).int("Enter a valid price.").min(100, "Enter a price of at least ৳1.").max(10_000_000_00);
const productBody = z.object({
  name: text("Product name", 4, 160), categoryId: id, brand: optionalText(60), modelNumber: optionalText(60), summary: optionalText(240), description: z.string().trim().max(12_000).default(""),
  condition: z.enum(["new", "used", "refurbished", "open_box"]), conditionNote: optionalText(500), warranty: optionalText(200), shippingNote: optionalText(300), datasheetUrl: optionalUrl, documentationUrl: optionalUrl,
  isReturnable: z.boolean().default(true), isFeatured: z.boolean().default(false), shippingMode: z.enum(["all", "only", "except"]).default("all"), shippingDistricts: z.array(z.enum(DISTRICTS as [string, ...string[]])).max(64).default([]),
  images: z.array(z.object({ id, alt: optionalText(160) })).max(10, "Add up to 10 images.").default([]), specs: z.record(z.string().max(40), z.string().trim().max(120)).default({}),
  variants: z.array(z.object({
    id: id.nullish(), name: optionalText(80), sku: z.string({ error: "SKU is required." }).trim().min(2, "SKU must be at least 2 characters.").max(60).regex(/^[\w./+-]+$/, "Use letters, numbers, dots, dashes or slashes for the SKU."),
    price, salePrice: price.nullish(), stock: z.number().int().min(0).max(1_000_000).default(0), lowStock: z.number().int().min(0).max(100_000).default(3), imageId: id.nullish(),
  }).refine((v) => !v.salePrice || v.salePrice < v.price, { path: ["salePrice"], message: "The sale price must be lower than the regular price." })).min(1, "Add at least one variant.").max(40),
  publish: z.boolean().default(false),
}).refine((b) => b.shippingMode === "all" || b.shippingDistricts.length > 0, { path: ["shippingDistricts"], message: "Choose at least one district." })
  .refine((b) => b.condition === "new" || b.conditionNote.length >= 5, { path: ["conditionNote"], message: "Describe the condition of the item." });
type ProductInput = z.output<typeof productBody>;

async function publishProblems(c: Ctx, storeId: string, body: Pick<ProductInput, "description"> & { images: unknown[] }): Promise<void> {
  if (!body.images.length) throw badRequest("Add at least one image before publishing.", "PRODUCT_INCOMPLETE");
  if (body.description.length < 30) throw badRequest("Write a description of at least 30 characters before publishing.", "PRODUCT_INCOMPLETE");
  const ships = await c.var.db.one("SELECT 1 FROM seller_shipping_zones z WHERE z.store_id = ? AND z.is_active = 1 AND EXISTS (SELECT 1 FROM seller_shipping_rates r WHERE r.zone_id = z.id) LIMIT 1", storeId);
  if (!ships) throw conflict("Add a delivery zone in Shipping Settings before publishing. Customers cannot check out without one.", "SHIPPING_REQUIRED");
}

async function resolveBrand(c: Ctx, name: string): Promise<string | null> {
  if (!name) return null;
  const found = await c.var.db.one<{ id: string }>("SELECT id FROM brands WHERE name = ? COLLATE NOCASE OR slug = ?", name, slugify(name));
  if (found) return found.id;
  const brandId = newId("brd");
  const now = Date.now();
  await c.var.db.run("INSERT INTO brands (id, name, slug, created_at, updated_at) VALUES (?,?,?,?,?)", brandId, name, slugify(name) || brandId, now, now);
  return brandId;
}

async function saveProduct(c: Ctx, existing: { id: string; status: string; published_at: number | null } | null): Promise<{ id: string; status: string }> {
  const user = requireApprovedStore(c);
  const { db } = c.var;
  const body = await readBody(c, productBody);
  const category = await db.one<{ id: string; children: number }>("SELECT k.id, (SELECT COUNT(*) FROM categories x WHERE x.parent_id = k.id AND x.is_active = 1) children FROM categories k WHERE k.id = ? AND k.is_active = 1", body.categoryId);
  if (!category) throw badRequest("Choose a category from the list.");
  const skus = body.variants.map((v) => v.sku.toLowerCase());
  if (new Set(skus).size !== skus.length) throw badRequest("Each variant needs its own SKU.");
  if (body.variants.length > 1 && body.variants.some((v) => !v.name)) throw badRequest("Name every variant so customers can tell them apart.");
  await assertOwnAssets(c, [...body.images.map((i) => i.id), ...body.variants.map((v) => v.imageId)], ["product"]);
  if (body.publish || existing?.status === "published") await publishProblems(c, user.storeId, body);

  const now = Date.now();
  const productId = existing?.id ?? newId("prd");
  const review = (await getSettings(db)).site.requireProductReview;
  const wasPublished = existing?.status === "published";
  const status = !body.publish && !wasPublished ? (existing?.status === "suspended" || existing?.status === "pending_review" ? existing.status : existing?.status === "archived" ? "archived" : "draft")
    : wasPublished ? "published" : review || existing?.status === "suspended" || existing?.status === "rejected" ? "pending_review" : "published";

  const defs = await specsFor(c, body.categoryId);
  const specs = defs.flatMap((d) => {
    const value = body.specs[d.key]?.trim();
    if (!value) return [];
    if (d.value_type === "number" && !/^\d+(\.\d+)?$/.test(value)) throw new AppError(422, "VALIDATION", `${d.label} must be a number.`, { fields: { [`specs.${d.key}`]: "Enter a number." } });
    if (d.value_type === "choice" && !(JSON.parse(d.choices) as string[]).includes(value)) throw new AppError(422, "VALIDATION", `Choose a listed option for ${d.label}.`, { fields: { [`specs.${d.key}`]: "Choose a listed option." } });
    return [{ k: d.key, l: d.label, v: value, vk: specValueKey(value), u: d.unit, p: d.position }];
  });

  const current = existing ? await db.all<{ id: string; sku: string; is_active: number; ordered: number }>("SELECT v.id, v.sku, v.is_active, EXISTS (SELECT 1 FROM order_items oi WHERE oi.variant_id = v.id) ordered FROM product_variants v WHERE v.product_id = ? AND v.store_id = ?", productId, user.storeId) : [];
  const variants = body.variants.map((v, position) => {
    // Matching by SKU revives a variant that was removed earlier, so its order history stays attached.
    const match = current.find((x) => x.id === v.id) ?? current.find((x) => x.sku.toLowerCase() === v.sku.toLowerCase());
    if (v.id && !current.some((x) => x.id === v.id)) throw badRequest("One of the variants no longer exists. Refresh and try again.");
    return { ...v, position, variantId: match?.id ?? newId("var"), isNew: !match };
  });
  const kept = new Set(variants.map((v) => v.variantId));
  const removed = current.filter((x) => !kept.has(x.id));
  // Images this save is about to replace. They are cleaned up only after the batch below succeeds,
  // and only when nothing (a variant, an old order) still references them.
  const replacedImages = existing ? (await db.all<{ id: string | null }>(
    "SELECT asset_id id FROM product_images WHERE product_id = ? UNION SELECT image_asset_id FROM product_variants WHERE product_id = ? UNION SELECT primary_image_id FROM products WHERE id = ?",
    productId, productId, productId)).map((r) => r.id) : [];
  const cheapest = [...variants].sort((a, b) => (a.salePrice ?? a.price) - (b.salePrice ?? b.price))[0]!;
  const sellPrice = cheapest.salePrice ?? cheapest.price;
  const discount = Math.floor(((cheapest.price - sellPrice) / cheapest.price) * 100);
  const brandId = await resolveBrand(c, body.brand);
  const shared = [body.categoryId, brandId, body.name, body.modelNumber, compact(body.modelNumber), body.summary, body.description, body.condition, body.conditionNote, body.warranty, body.shippingNote, body.datasheetUrl, body.documentationUrl, body.isReturnable, body.shippingMode, status, body.isFeatured, sellPrice, cheapest.price, discount, variants.length, body.images[0]?.id ?? null, status === "published" ? existing?.published_at ?? now : existing?.published_at ?? null, now];

  try {
    await db.batch([
      existing
        ? db.stmt("UPDATE products SET category_id = ?, brand_id = ?, name = ?, model_number = ?, model_key = ?, summary = ?, description = ?, condition = ?, condition_note = ?, warranty = ?, shipping_note = ?, datasheet_url = ?, documentation_url = ?, is_returnable = ?, shipping_mode = ?, status = ?, is_store_featured = ?, price_minor = ?, list_price_minor = ?, discount_percent = ?, variant_count = ?, primary_image_id = ?, published_at = ?, updated_at = ? WHERE id = ? AND store_id = ?", ...shared, productId, user.storeId)
        : db.stmt("INSERT INTO products (category_id, brand_id, name, model_number, model_key, summary, description, condition, condition_note, warranty, shipping_note, datasheet_url, documentation_url, is_returnable, shipping_mode, status, is_store_featured, price_minor, list_price_minor, discount_percent, variant_count, primary_image_id, published_at, updated_at, id, store_id, slug, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", ...shared, productId, user.storeId, `${slugify(body.name) || "item"}-${randomCode(5).toLowerCase()}`, now),
      ...removed.map((v) => (v.ordered ? db.stmt("UPDATE product_variants SET is_active = 0, updated_at = ? WHERE id = ?", now, v.id) : db.stmt("DELETE FROM product_variants WHERE id = ? AND store_id = ?", v.id, user.storeId))),
      ...variants.flatMap((v) => v.isNew ? [
        db.stmt("INSERT INTO product_variants (id, product_id, store_id, name, sku, price_minor, sale_price_minor, image_asset_id, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", v.variantId, productId, user.storeId, v.name || "Standard", v.sku, v.price, v.salePrice ?? null, v.imageId ?? null, v.position, now, now),
        db.stmt("INSERT INTO product_inventory (variant_id, on_hand, low_stock_threshold, updated_at) VALUES (?,?,?,?)", v.variantId, v.stock, v.lowStock, now),
        db.stmt("INSERT INTO inventory_movements (id, variant_id, store_id, kind, on_hand_delta, actor_id, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("mov"), v.variantId, user.storeId, "initial", v.stock, user.id, "Opening stock", now),
      ] : [
        db.stmt("UPDATE product_variants SET name = ?, sku = ?, price_minor = ?, sale_price_minor = ?, image_asset_id = ?, position = ?, is_active = 1, updated_at = ? WHERE id = ? AND store_id = ?", v.name || "Standard", v.sku, v.price, v.salePrice ?? null, v.imageId ?? null, v.position, now, v.variantId, user.storeId),
        db.stmt("UPDATE product_inventory SET low_stock_threshold = ? WHERE variant_id = ?", v.lowStock, v.variantId),
      ]),
      db.stmt("DELETE FROM product_images WHERE product_id = ?", productId),
      db.stmt("INSERT INTO product_images (product_id, asset_id, alt, position) SELECT ?, value->>'id', value->>'alt', key FROM json_each(?) WHERE true ON CONFLICT DO NOTHING", productId, JSON.stringify(body.images)),
      db.stmt("DELETE FROM product_specs WHERE product_id = ?", productId),
      db.stmt("INSERT INTO product_specs (product_id, spec_key, label, value, value_key, unit, position) SELECT ?, value->>'k', value->>'l', value->>'v', value->>'vk', value->>'u', value->>'p' FROM json_each(?)", productId, JSON.stringify(specs)),
      db.stmt("DELETE FROM product_shipping_areas WHERE product_id = ?", productId),
      db.stmt("INSERT INTO product_shipping_areas (product_id, district) SELECT DISTINCT ?, value FROM json_each(?)", productId, JSON.stringify(body.shippingMode === "all" ? [] : body.shippingDistricts)),
      syncStockStatement(db, "id = ?", productId),
      ...(status === "pending_review" && existing?.status !== "pending_review" ? [notifyAdminsStmt(db, "products.moderate", { kind: "product_review", title: `Listing to review: ${body.name}`, body: user.storeName, link: "/admin/products?status=pending_review" })] : []),
    ]);
  } catch (err) {
    if (isConstraintError(err, "sku")) throw new AppError(422, "VALIDATION", "Another product in your store already uses one of these SKUs.", { fields: { sku: "This SKU is already used in your store." } });
    throw err;
  }
  await deleteUnusedAssets(c, replacedImages);
  await indexProducts(db, [productId]);
  background(c, () => recomputeProducts(db, [productId], existing ? "Listing updated" : "Listing created"));
  return { id: productId, status };
}

const ownProduct = async (c: Ctx) => {
  const user = requireApprovedStore(c);
  const row = await c.var.db.one<{ id: string; status: string; published_at: number | null; description: string; images: number }>("SELECT id, status, published_at, description, (SELECT COUNT(*) FROM product_images WHERE product_id = products.id) images FROM products WHERE id = ? AND store_id = ?", c.req.param("id")!, user.storeId);
  if (!row) throw notFound("Product");
  return row;
};
products.post("/products", async (c) => c.json(await saveProduct(c, null), 201));
products.put("/products/:id", async (c) => c.json(await saveProduct(c, await ownProduct(c))));

products.post("/products/:id/status", async (c) => {
  const user = requireApprovedStore(c);
  const row = await ownProduct(c);
  const { action } = await readBody(c, z.object({ action: z.enum(["publish", "unpublish", "archive"]) }));
  const { db } = c.var;
  let status = action === "archive" ? "archived" : "draft";
  if (action === "publish") {
    if (row.status === "published") return c.json({ status: "published" });
    await publishProblems(c, user.storeId, { description: row.description, images: Array(row.images).fill(0) });
    status = (await getSettings(db)).site.requireProductReview || ["suspended", "rejected"].includes(row.status) ? "pending_review" : "published";
  } else if (row.status === "suspended") throw conflict("This listing was removed by an administrator. Edit it and submit it for review again.", "LISTING_SUSPENDED");
  const now = Date.now();
  await db.batch([
    db.stmt("UPDATE products SET status = ?, published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END, updated_at = ? WHERE id = ?", status, status, now, now, row.id),
    ...(status === "pending_review" ? [notifyAdminsStmt(db, "products.moderate", { kind: "product_review", title: "A listing is waiting for review", body: user.storeName, link: "/admin/products?status=pending_review" })] : []),
  ]);
  await indexProducts(db, [row.id]);
  background(c, () => recomputeProducts(db, [row.id], "Listing status changed"));
  return c.json({ status });
});

/** Listings that were ever ordered are archived instead, so invoices keep their products. */
products.delete("/products/:id", async (c) => {
  const row = await ownProduct(c);
  const { db } = c.var;
  if (await db.one("SELECT 1 FROM order_items WHERE product_id = ? LIMIT 1", row.id)) throw conflict("This product appears in past orders, so it can only be archived.", "PRODUCT_ORDERED");
  const images = (await db.all<{ id: string | null }>(
    "SELECT asset_id id FROM product_images WHERE product_id = ? UNION SELECT image_asset_id FROM product_variants WHERE product_id = ? UNION SELECT primary_image_id FROM products WHERE id = ?",
    row.id, row.id, row.id)).map((r) => r.id);
  await db.run("UPDATE products SET status = 'archived' WHERE id = ?", row.id);
  await indexProducts(db, [row.id]);
  await db.run("DELETE FROM products WHERE id = ?", row.id);
  await deleteUnusedAssets(c, images);
  return c.json({ ok: true });
});

// --------------------------------------------------------------- inventory

products.get("/inventory", async (c) => {
  const user = requireApprovedStore(c);
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const where = ["v.store_id = ?", "v.is_active = 1", "p.status <> 'archived'"];
  const params: string[] = [user.storeId];
  if (q.q) { where.push("(p.name LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\')"); params.push(likeTerm(q.q), likeTerm(q.q)); }
  if (q.level === "low") where.push("i.on_hand - i.reserved <= i.low_stock_threshold AND i.on_hand - i.reserved > 0");
  if (q.level === "out") where.push("i.on_hand - i.reserved <= 0");
  const from = `FROM product_variants v JOIN products p ON p.id = v.product_id JOIN product_inventory i ON i.variant_id = v.id LEFT JOIN media_assets m ON m.id = COALESCE(v.image_asset_id, p.primary_image_id) WHERE ${where.join(" AND ")}`;
  const [rows, count, summary] = await c.var.db.many<[Record<string, unknown>, { n: number }, Record<string, number>]>(
    c.var.db.stmt(`SELECT v.id, v.sku, v.name variantName, p.id productId, p.name, p.status, p.variant_count variantCount, i.on_hand onHand, i.reserved, i.on_hand - i.reserved available, i.low_stock_threshold lowStock, i.updated_at updatedAt, COALESCE(m.thumb_key, m.object_key) image_key ${from} ORDER BY i.on_hand - i.reserved, p.name, v.position LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params),
    c.var.db.stmt("SELECT COUNT(*) variants, COALESCE(SUM(i.on_hand), 0) units, COALESCE(SUM(i.reserved), 0) reserved, COALESCE(SUM(i.on_hand - i.reserved <= 0), 0) outOfStock, COALESCE(SUM(i.on_hand - i.reserved > 0 AND i.on_hand - i.reserved <= i.low_stock_threshold), 0) low FROM product_variants v JOIN product_inventory i ON i.variant_id = v.id JOIN products p ON p.id = v.product_id WHERE v.store_id = ? AND v.is_active = 1 AND p.status <> 'archived'", user.storeId),
  );
  return c.json({ ...paged(rows.map(({ image_key, ...r }) => ({ ...r, image: mediaUrl(image_key as string | null) })), count[0]?.n ?? 0, p), summary: summary[0] });
});

products.post("/inventory/:variantId", async (c) => {
  const user = requireApprovedStore(c);
  const variantId = c.req.param("variantId");
  const body = await readBody(c, z.object({ delta: z.number().int().min(-1_000_000).max(1_000_000).optional(), onHand: z.number().int().min(0).max(1_000_000).optional(), lowStock: z.number().int().min(0).max(100_000).optional(), note: optionalText(200) }));
  const { db } = c.var;
  const row = await db.one<{ on_hand: number; reserved: number; product_id: string }>("SELECT i.on_hand, i.reserved, v.product_id FROM product_variants v JOIN product_inventory i ON i.variant_id = v.id WHERE v.id = ? AND v.store_id = ?", variantId, user.storeId);
  if (!row) throw notFound("Variant");
  const delta = body.delta ?? (body.onHand !== undefined ? body.onHand - row.on_hand : 0);
  if (row.on_hand + delta < row.reserved) throw conflict(`${row.reserved} units are reserved for open orders, so stock cannot go below that.`, "STOCK_RESERVED", { reserved: row.reserved });
  const now = Date.now();
  try {
    await db.batch([
      // The delta form keeps parallel orders and edits correct.
      db.stmt("UPDATE product_inventory SET on_hand = on_hand + ?, low_stock_threshold = COALESCE(?, low_stock_threshold), updated_at = ? WHERE variant_id = ?", delta, body.lowStock ?? null, now, variantId),
      ...(delta ? [db.stmt("INSERT INTO inventory_movements (id, variant_id, store_id, kind, on_hand_delta, actor_id, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("mov"), variantId, user.storeId, "adjustment", delta, user.id, body.note, now)] : []),
      syncStockStatement(db, "id = ?", row.product_id),
    ]);
  } catch (err) {
    if (isConstraintError(err)) throw conflict("Stock changed while you were editing. Refresh and try again.", "STOCK_CHANGED");
    throw err;
  }
  return c.json(await db.one("SELECT on_hand onHand, reserved, on_hand - reserved available, low_stock_threshold lowStock FROM product_inventory WHERE variant_id = ?", variantId));
});

products.get("/inventory/:variantId/history", async (c) => {
  const user = requireApprovedStore(c);
  return c.json(await c.var.db.all(
    "SELECT m.id, m.kind, m.on_hand_delta onHandDelta, m.reserved_delta reservedDelta, m.note, m.created_at createdAt, u.full_name actor, i.id invoiceId, m.order_id orderId FROM inventory_movements m LEFT JOIN users u ON u.id = m.actor_id AND m.kind = 'adjustment' LEFT JOIN invoices i ON i.order_id = m.order_id WHERE m.variant_id = ? AND m.store_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT 60", c.req.param("variantId"), user.storeId));
});


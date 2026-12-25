import { Hono } from "hono";
import { slugify } from "../../../shared/domain";
import type { AppEnv, Ctx } from "../../env";
import { newId, randomCode } from "../../lib/crypto";
import { likeTerm, paged, readPage } from "../../lib/db";
import { background } from "../../lib/email";
import { badRequest, conflict, isConstraintError, notFound } from "../../lib/errors";
import { assertOwnAssets, deleteUnusedAssets, mediaUrl } from "../../lib/media";
import { auditStmt, notifyStmt } from "../../lib/notify";
import { requirePermission } from "../../lib/session";
import { id, optionalText, optionalUrl, readBody, text, z } from "../../lib/validate";
import { ratingStatements, recomputeProducts, recomputeSellers } from "../../services/ranking";
import { indexProducts, reindexChunk } from "../../services/search";

export const catalog = new Hono<AppEnv>();

// ---------------------------------------------------------------- products

catalog.get("/products", async (c) => {
  requirePermission(c, "products.view");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const where = ["1 = 1"];
  const params: string[] = [];
  if (q.status) { where.push("p.status = ?"); params.push(q.status); }
  if (q.q) { where.push("(p.name LIKE ? ESCAPE '\\' OR p.model_number LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')"); params.push(likeTerm(q.q), likeTerm(q.q), likeTerm(q.q)); }
  if (q.reported === "1") where.push("EXISTS (SELECT 1 FROM content_reports r WHERE r.target_type = 'product' AND r.target_id = p.id AND r.status IN ('open', 'reviewing'))");
  const from = `FROM products p JOIN seller_stores s ON s.id = p.store_id JOIN categories k ON k.id = p.category_id LEFT JOIN product_rankings r ON r.product_id = p.id LEFT JOIN media_assets m ON m.id = p.primary_image_id WHERE ${where.join(" AND ")}`;
  const [rows, count, tabs] = await c.var.db.many<[Record<string, unknown>, { n: number }, { status: string; n: number }]>(
    c.var.db.stmt(`SELECT p.id, p.slug, p.name, p.status, p.status_reason statusReason, p.price_minor price, p.available_stock stock, p.condition, p.rating_avg ratingAvg, p.rating_count ratingCount, p.created_at createdAt, k.name category, s.name storeName, s.slug storeSlug, r.score, COALESCE(m.thumb_key, m.object_key) image_key,
      (SELECT COUNT(*) FROM content_reports x WHERE x.target_type = 'product' AND x.target_id = p.id AND x.status IN ('open', 'reviewing')) reports ${from} ORDER BY p.updated_at DESC, p.seq DESC LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params), c.var.db.stmt("SELECT status, COUNT(*) n FROM products GROUP BY status"),
  );
  return c.json({ ...paged(rows.map(({ image_key, ...r }) => ({ ...r, image: mediaUrl(image_key as string | null) })), count[0]?.n ?? 0, p), tabs });
});
const MODERATION = { approve: { from: ["pending_review", "suspended"], to: "published" }, reject: { from: ["pending_review"], to: "rejected" }, remove: { from: ["published", "pending_review", "draft"], to: "suspended" } } as const;
catalog.post("/products/:id/moderate", async (c) => {
  requirePermission(c, "products.moderate");
  const body = await readBody(c, z.object({ action: z.enum(["approve", "reject", "remove"]), reason: optionalText(500) }));
  if (body.action !== "approve" && body.reason.length < 5) throw badRequest("Explain the decision to the seller.");
  const { db } = c.var;
  const row = await db.one<{ id: string; name: string; status: string; owner_id: string }>("SELECT p.id, p.name, p.status, s.owner_id FROM products p JOIN seller_stores s ON s.id = p.store_id WHERE p.id = ?", c.req.param("id"));
  if (!row) throw notFound("Product");
  const step = MODERATION[body.action];
  if (!(step.from as readonly string[]).includes(row.status)) throw conflict("This listing already has another status. Refresh to see it.", "STALE_STATUS");
  const now = Date.now();
  await db.batch([
    db.stmt("UPDATE products SET status = ?, status_reason = ?, published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END, updated_at = ? WHERE id = ?", step.to, body.reason, step.to, now, now, row.id),
    notifyStmt(db, row.owner_id, "seller", { kind: "product_status", title: `${body.action === "approve" ? "Listing approved" : body.action === "reject" ? "Listing rejected" : "Listing removed"}: ${row.name}`, body: body.reason, link: `/seller/products/${row.id}` }),
    auditStmt(c, `product.${body.action}`, "product", row.id, `${row.name}${body.reason ? `: ${body.reason}` : ""}`),
  ]);
  await indexProducts(db, [row.id]);
  if (step.to === "published") background(c, () => recomputeProducts(db, [row.id], "Listing approved"));
  return c.json({ status: step.to });
});

// --------------------------------------------------- categories and specs

catalog.get("/categories", async (c) => {
  requirePermission(c, "catalog.manage");
  const [rows, specs, links] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown> & { choices: string }, Record<string, unknown>]>(
    c.var.db.stmt("SELECT c.id, c.parent_id parentId, c.name, c.slug, c.description, c.icon, c.position, c.is_active isActive, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) products FROM categories c ORDER BY c.parent_id IS NOT NULL, c.position, c.name"),
    c.var.db.stmt("SELECT key, label, unit, value_type type, choices FROM spec_definitions ORDER BY position, label"),
    c.var.db.stmt("SELECT category_id categoryId, spec_key key, is_filterable isFilterable, is_highlight isHighlight FROM category_specs ORDER BY position"),
  );
  return c.json({ categories: rows, specs: specs.map((s) => ({ ...s, choices: JSON.parse(s.choices) as string[] })), links });
});
const categoryBody = z.object({
  name: text("Name", 2, 60), parentId: id.nullish(), description: optionalText(300), icon: z.string().regex(/^[a-z0-9-]{2,40}$/).default("cpu"), position: z.number().int().min(0).max(999).default(0), isActive: z.boolean().default(true),
  specs: z.array(z.object({ key: z.string().max(40), isFilterable: z.boolean(), isHighlight: z.boolean() })).max(30).optional(),
});
async function saveCategory(c: Ctx, categoryId: string | null) {
  requirePermission(c, "catalog.manage");
  const b = await readBody(c, categoryBody);
  const { db } = c.var;
  if (b.parentId) {
    const parent = await db.one<{ parent_id: string | null }>("SELECT parent_id FROM categories WHERE id = ?", b.parentId);
    if (!parent || parent.parent_id || b.parentId === categoryId) throw badRequest("Choose a top-level category as the parent.");
    if (categoryId && (await db.one("SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1", categoryId))) throw badRequest("Move the subcategories first.");
  }
  if (categoryId && !(await db.one("SELECT 1 FROM categories WHERE id = ?", categoryId))) throw notFound("Category");
  const target = categoryId ?? newId("cat");
  const now = Date.now();
  const slug = slugify(b.name) || target;
  try {
    await db.batch([
      categoryId
        ? db.stmt("UPDATE categories SET name = ?, parent_id = ?, description = ?, icon = ?, position = ?, is_active = ?, updated_at = ? WHERE id = ?", b.name, b.parentId ?? null, b.description, b.icon, b.position, b.isActive, now, target)
        : db.stmt("INSERT INTO categories (id, parent_id, name, slug, description, icon, position, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", target, b.parentId ?? null, b.name, slug, b.description, b.icon, b.position, b.isActive, now, now),
      ...(b.specs && !b.parentId ? [
        db.stmt("DELETE FROM category_specs WHERE category_id = ?", target),
        db.stmt("INSERT INTO category_specs (category_id, spec_key, position, is_filterable, is_highlight) SELECT ?, value->>'key', key, value->>'isFilterable', value->>'isHighlight' FROM json_each(?)", target, JSON.stringify(b.specs.map((s) => ({ key: s.key, isFilterable: Number(s.isFilterable), isHighlight: Number(s.isHighlight) })))),
      ] : []),
      auditStmt(c, categoryId ? "category.updated" : "category.created", "category", target, b.name),
    ]);
  } catch (err) {
    if (isConstraintError(err, "slug")) throw conflict("A category with this name already exists.");
    throw err;
  }
  return target;
}
catalog.post("/categories", async (c) => c.json({ id: await saveCategory(c, null) }, 201));
catalog.put("/categories/:id", async (c) => c.json({ id: await saveCategory(c, c.req.param("id")) }));
catalog.delete("/categories/:id", async (c) => {
  requirePermission(c, "catalog.manage");
  const target = c.req.param("id");
  try {
    if (!(await c.var.db.run("DELETE FROM categories WHERE id = ?", target))) throw notFound("Category");
  } catch (err) {
    if (isConstraintError(err)) throw conflict("This category still has products or subcategories. Move them or turn the category off.", "CATEGORY_IN_USE");
    throw err;
  }
  await c.var.db.batch([auditStmt(c, "category.deleted", "category", target, target)]);
  return c.json({ ok: true });
});
catalog.post("/specs", async (c) => {
  requirePermission(c, "catalog.manage");
  const b = await readBody(c, z.object({ label: text("Label", 2, 60), unit: optionalText(12), type: z.enum(["text", "number", "choice"]), choices: z.array(z.string().trim().min(1).max(60)).max(40).default([]) }).refine((x) => x.type !== "choice" || x.choices.length >= 2, { path: ["choices"], message: "Add at least two options." }));
  const key = slugify(b.label).replace(/-/g, "_").slice(0, 40);
  if (!key) throw badRequest("Use letters or numbers in the label.");
  try {
    await c.var.db.batch([
      c.var.db.stmt("INSERT INTO spec_definitions (key, label, unit, value_type, choices, position) VALUES (?,?,?,?,?,(SELECT COALESCE(MAX(position), 0) + 1 FROM spec_definitions))", key, b.label, b.unit, b.type, JSON.stringify(b.choices)),
      auditStmt(c, "spec.created", "spec", key, b.label),
    ]);
  } catch (err) {
    if (isConstraintError(err)) throw conflict("A specification with this name already exists.");
    throw err;
  }
  return c.json({ key }, 201);
});

// ------------------------------------------------------ brands and synonyms

catalog.get("/brands", async (c) => {
  requirePermission(c, "catalog.manage");
  const q = c.req.query("q") ?? "";
  return c.json((await c.var.db.all<{ logo_key: string | null }>("SELECT b.id, b.name, b.slug, b.description, b.website, b.is_active isActive, b.is_featured isFeatured, b.logo_asset_id logoAssetId, m.object_key logo_key, (SELECT COUNT(*) FROM products p WHERE p.brand_id = b.id) products FROM brands b LEFT JOIN media_assets m ON m.id = b.logo_asset_id WHERE b.name LIKE ? ESCAPE '\\' ORDER BY b.name LIMIT 300", likeTerm(q))).map(({ logo_key, ...b }) => ({ ...b, logo: mediaUrl(logo_key) })));
});
async function saveBrand(c: Ctx, brandId: string | null) {
  requirePermission(c, "catalog.manage");
  const b = await readBody(c, z.object({ name: text("Name", 1, 60), description: optionalText(400), website: optionalUrl, logoAssetId: id.nullish(), isActive: z.boolean().default(true), isFeatured: z.boolean().default(false) }));
  const { db } = c.var;
  const old = brandId ? await db.one<{ logo_asset_id: string | null }>("SELECT logo_asset_id FROM brands WHERE id = ?", brandId) : null;
  if (brandId && !old) throw notFound("Brand");
  if (b.logoAssetId && b.logoAssetId !== old?.logo_asset_id) await assertOwnAssets(c, [b.logoAssetId], ["brand"]);
  const target = brandId ?? newId("brd");
  const now = Date.now();
  try {
    await db.batch([
      brandId
        ? db.stmt("UPDATE brands SET name = ?, description = ?, website = ?, logo_asset_id = ?, is_active = ?, is_featured = ?, updated_at = ? WHERE id = ?", b.name, b.description, b.website, b.logoAssetId ?? null, b.isActive, b.isFeatured, now, target)
        : db.stmt("INSERT INTO brands (id, name, slug, description, website, logo_asset_id, is_active, is_featured, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", target, b.name, slugify(b.name) || `brand-${randomCode(5).toLowerCase()}`, b.description, b.website, b.logoAssetId ?? null, b.isActive, b.isFeatured, now, now),
      auditStmt(c, brandId ? "brand.updated" : "brand.created", "brand", target, b.name),
    ]);
  } catch (err) {
    if (isConstraintError(err)) throw conflict("A brand with this name already exists.");
    throw err;
  }
  await deleteUnusedAssets(c, [old?.logo_asset_id]);
  return target;
}
catalog.post("/brands", async (c) => c.json({ id: await saveBrand(c, null) }, 201));
catalog.put("/brands/:id", async (c) => c.json({ id: await saveBrand(c, c.req.param("id")) }));
/** Merging keeps every product and removes the duplicate name. */
catalog.post("/brands/:id/merge", async (c) => {
  requirePermission(c, "catalog.manage");
  const { intoId } = await readBody(c, z.object({ intoId: id }));
  const from = c.req.param("id");
  if (from === intoId || !(await c.var.db.one("SELECT 1 FROM brands WHERE id = ?", intoId))) throw badRequest("Choose another brand to merge into.");
  const affected = await c.var.db.all<{ id: string }>("SELECT id FROM products WHERE brand_id = ?", from);
  const mergedLogo = (await c.var.db.one<{ logo_asset_id: string | null }>("SELECT logo_asset_id FROM brands WHERE id = ?", from))?.logo_asset_id ?? null;
  await c.var.db.batch([
    c.var.db.stmt("UPDATE products SET brand_id = ? WHERE brand_id = ?", intoId, from), c.var.db.stmt("DELETE FROM brands WHERE id = ?", from), auditStmt(c, "brand.merged", "brand", intoId, `Merged ${from}`),
  ]);
  await deleteUnusedAssets(c, [mergedLogo]);
  for (let i = 0; i < affected.length; i += 100) await indexProducts(c.var.db, affected.slice(i, i + 100).map((p) => p.id));
  return c.json({ ok: true });
});

catalog.get("/synonyms", async (c) => {
  requirePermission(c, "catalog.manage");
  const [synonyms, misses] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt("SELECT term, expansion FROM search_synonyms ORDER BY term, expansion"), c.var.db.stmt("SELECT query, hits, last_searched_at lastSearchedAt FROM search_queries WHERE result_count = 0 ORDER BY hits DESC, query LIMIT 30"));
  return c.json({ synonyms, misses });
});
const synonymBody = z.object({ term: text("Search word", 2, 60).toLowerCase(), expansion: text("Also search for", 2, 60).toLowerCase() });
catalog.post("/synonyms", async (c) => {
  requirePermission(c, "catalog.manage");
  const b = await readBody(c, synonymBody);
  await c.var.db.batch([c.var.db.stmt("INSERT INTO search_synonyms (term, expansion, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING", b.term, b.expansion, Date.now()), auditStmt(c, "synonym.created", "synonym", b.term, `${b.term} = ${b.expansion}`)]);
  return c.json({ ok: true }, 201);
});
catalog.post("/synonyms/delete", async (c) => {
  requirePermission(c, "catalog.manage");
  const b = await readBody(c, synonymBody);
  await c.var.db.batch([c.var.db.stmt("DELETE FROM search_synonyms WHERE term = ? AND expansion = ?", b.term, b.expansion), auditStmt(c, "synonym.deleted", "synonym", b.term, `${b.term} = ${b.expansion}`)]);
  return c.json({ ok: true });
});
catalog.post("/reindex", async (c) => {
  requirePermission(c, "catalog.manage");
  const { after } = await readBody(c, z.object({ after: z.number().int().min(0).default(0) }));
  return c.json(await reindexChunk(c.var.db, after));
});

// --------------------------------------------- reviews, questions, reports

catalog.get("/reviews", async (c) => {
  requirePermission(c, "reviews.moderate");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const comments = q.type === "questions";
  const alias = comments ? "q" : "r";
  const where = [q.status ? `${alias}.status = ?` : "1 = 1", q.q ? `(${alias}.body LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')` : "1 = 1"].join(" AND ");
  const params = [...(q.status ? [q.status] : []), ...(q.q ? [likeTerm(q.q), likeTerm(q.q)] : [])];
  const from = `FROM ${comments ? "product_questions" : "product_reviews"} ${alias} JOIN products p ON p.id = ${alias}.product_id JOIN seller_stores s ON s.id = p.store_id JOIN users u ON u.id = ${alias}.user_id WHERE ${where}`;
  const [rows, count] = await c.var.db.many<[Record<string, unknown>, { n: number }]>(
    c.var.db.stmt(`SELECT ${alias}.id, ${alias}.body, ${alias}.status, ${alias}.moderation_note moderationNote, ${alias}.created_at createdAt, ${comments ? "q.kind, NULL rating, '' title" : "'review' kind, r.rating, r.title, r.invoice_id invoiceId"}, p.name productName, p.slug productSlug, s.name storeName, u.full_name author, u.email authorEmail,
      (SELECT COUNT(*) FROM content_reports x WHERE x.target_type = '${comments ? "question" : "review"}' AND x.target_id = ${alias}.id AND x.status IN ('open', 'reviewing')) reports ${from} ORDER BY reports DESC, ${alias}.created_at DESC LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params),
  );
  return c.json(paged(rows, count[0]?.n ?? 0, p));
});
/** Moderation hides or shows content. It never edits a rating or its text. */
catalog.post("/reviews/:type/:id/visibility", async (c) => {
  const admin = requirePermission(c, "reviews.moderate");
  const { db } = c.var;
  const comments = c.req.param("type") === "questions";
  const body = await readBody(c, z.object({ status: z.enum(["visible", "hidden"]), note: optionalText(300) }));
  if (body.status === "hidden" && body.note.length < 5) throw badRequest("Write why this is being hidden.");
  const table = comments ? "product_questions" : "product_reviews";
  const row = await db.one<{ product_id: string; store_id: string }>(`SELECT x.product_id, p.store_id FROM ${table} x JOIN products p ON p.id = x.product_id WHERE x.id = ?`, c.req.param("id"));
  if (!row) throw notFound(comments ? "Comment" : "Review");
  await db.batch([
    db.stmt(`UPDATE ${table} SET status = ?, moderation_note = ? WHERE id = ?`, body.status, body.note, c.req.param("id")),
    ...(comments ? [] : ratingStatements(db, row.product_id, row.store_id)),
    auditStmt(c, `${comments ? "comment" : "review"}.${body.status}`, comments ? "question" : "review", c.req.param("id"), body.note || "Made visible"),
  ]);
  if (!comments) background(c, async () => { await recomputeSellers(db, [row.store_id], "Review moderated", admin.id); await recomputeProducts(db, [row.product_id], "Review moderated", admin.id); });
  return c.json({ ok: true });
});

catalog.get("/reports", async (c) => {
  requirePermission(c, "reports.manage");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const status = q.status || "open";
  const params = status === "all" ? [] : [status];
  const where = status === "all" ? "1 = 1" : "r.status = ?";
  const [rows, count, tabs] = await c.var.db.many<[Record<string, unknown>, { n: number }, { status: string; n: number }]>(
    c.var.db.stmt(`SELECT r.id, r.target_type targetType, r.target_id targetId, r.reason, r.details, r.status, r.resolution, r.created_at createdAt, r.handled_at handledAt, u.full_name reporter, h.full_name handler, s.name storeName, s.slug storeSlug, s.id storeId,
      CASE r.target_type WHEN 'product' THEN (SELECT name FROM products WHERE id = r.target_id) WHEN 'store' THEN s.name WHEN 'review' THEN (SELECT body FROM product_reviews WHERE id = r.target_id) WHEN 'question' THEN (SELECT body FROM product_questions WHERE id = r.target_id) ELSE 'Private conversation' END targetLabel,
      CASE r.target_type WHEN 'product' THEN (SELECT slug FROM products WHERE id = r.target_id) WHEN 'review' THEN (SELECT p.slug FROM product_reviews x JOIN products p ON p.id = x.product_id WHERE x.id = r.target_id) WHEN 'question' THEN (SELECT p.slug FROM product_questions x JOIN products p ON p.id = x.product_id WHERE x.id = r.target_id) END productSlug,
      (SELECT COUNT(*) FROM content_reports x WHERE x.target_type = r.target_type AND x.target_id = r.target_id) totalReports
      FROM content_reports r JOIN users u ON u.id = r.reporter_id LEFT JOIN users h ON h.id = r.handled_by LEFT JOIN seller_stores s ON s.id = r.store_id WHERE ${where} ORDER BY r.created_at DESC LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM content_reports r WHERE ${where}`, ...params), c.var.db.stmt("SELECT status, COUNT(*) n FROM content_reports GROUP BY status"),
  );
  return c.json({ ...paged(rows, count[0]?.n ?? 0, p), tabs });
});
/** A reported conversation is only readable while its report is open, and each read is logged. */
catalog.post("/reports/:id/conversation", async (c) => {
  requirePermission(c, "reports.manage");
  const report = await c.var.db.one<{ target_id: string }>("SELECT target_id FROM content_reports WHERE id = ? AND target_type = 'conversation' AND status IN ('open', 'reviewing')", c.req.param("id"));
  if (!report) throw notFound("Reported conversation");
  await c.var.db.batch([auditStmt(c, "conversation.viewed", "conversation", report.target_id, `Opened for report ${c.req.param("id")}`)]);
  return c.json(await c.var.db.all("SELECT m.id, m.sender_side side, m.body, m.created_at createdAt FROM conversation_messages m WHERE m.conversation_id = ? ORDER BY m.seq DESC LIMIT 60", report.target_id));
});
catalog.post("/reports/:id/resolve", async (c) => {
  const admin = requirePermission(c, "reports.manage");
  const body = await readBody(c, z.object({ status: z.enum(["reviewing", "actioned", "dismissed"]), resolution: optionalText(500), blockConversation: z.boolean().default(false) }));
  if (body.status !== "reviewing" && body.resolution.length < 5) throw badRequest("Write a short note about the outcome.");
  const { db } = c.var;
  const row = await db.one<{ reporter_id: string; target_type: string; target_id: string; status: string }>("SELECT reporter_id, target_type, target_id, status FROM content_reports WHERE id = ?", c.req.param("id"));
  if (!row) throw notFound("Report");
  if (!["open", "reviewing"].includes(row.status)) throw conflict("This report was already handled.", "STALE_STATUS");
  await db.batch([
    db.stmt("UPDATE content_reports SET status = ?, resolution = ?, handled_by = ?, handled_at = ? WHERE id = ?", body.status, body.resolution, admin.id, Date.now(), c.req.param("id")),
    ...(body.blockConversation && row.target_type === "conversation" ? [db.stmt("UPDATE conversations SET blocked_by = 'admin' WHERE id = ?", row.target_id)] : []),
    ...(body.status === "reviewing" ? [] : [notifyStmt(db, row.reporter_id, "customer", { kind: "report", title: "We reviewed your report", body: body.status === "actioned" ? "We took action. Thank you for helping keep the marketplace safe." : "We did not find a policy violation this time.", link: "/account/notifications" })]),
    auditStmt(c, `report.${body.status}`, "report", c.req.param("id"), body.resolution || "Marked as reviewing"),
  ]);
  return c.json({ ok: true });
});

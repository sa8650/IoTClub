import { Hono } from "hono";
import { TICKET_STATUS_LABEL, type TicketStatus } from "../../../shared/domain";
import type { AppEnv, Ctx } from "../../env";
import { newId } from "../../lib/crypto";
import { likeTerm, paged, readPage } from "../../lib/db";
import { AppError, badRequest, notFound } from "../../lib/errors";
import { assertOwnAssets, deleteUnusedAssets, mediaUrl, servePrivateAsset } from "../../lib/media";
import { auditStmt, notifyStmt } from "../../lib/notify";
import { requirePermission } from "../../lib/session";
import { dateMs, id, optionalText, readBody, text, z } from "../../lib/validate";
import { cancelOrder, eventStatement, orderCore, orderView } from "../../services/orders";
import { recomputeStore } from "../../services/ranking";
import { loadTicket, tellTicketOwner, TICKET_LIST, ticketMessages, ticketView } from "../interaction";

export const operations = new Hono<AppEnv>();

// ------------------------------------------- orders, payments, shipments

operations.get("/orders", async (c) => {
  requirePermission(c, "orders.view");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const where = ["1 = 1"];
  const params: string[] = [];
  if (q.status) { where.push("o.status = ?"); params.push(q.status); }
  if (q.paymentStatus) { where.push("p.status = ?"); params.push(q.paymentStatus); }
  if (q.method) { where.push("p.method = ?"); params.push(q.method); }
  if (q.q) { where.push("(i.id LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' OR o.customer_name LIKE ? ESCAPE '\\' OR p.transaction_reference LIKE ? ESCAPE '\\')"); params.push(...Array<string>(4).fill(likeTerm(q.q))); }
  const from = `FROM orders o JOIN invoices i ON i.order_id = o.id JOIN payments p ON p.order_id = o.id JOIN shipments sh ON sh.order_id = o.id JOIN seller_stores s ON s.id = o.store_id WHERE ${where.join(" AND ")}`;
  const [rows, count, totals] = await c.var.db.many<[Record<string, unknown>, { n: number }, Record<string, number>]>(
    c.var.db.stmt(`SELECT o.id, i.id invoiceId, o.status, o.customer_name customerName, o.user_id IS NULL isGuest, o.district, o.total_minor total, o.item_count itemCount, o.created_at createdAt, o.shipping_service service, s.name storeName, s.id storeId, p.method paymentMethod, p.status paymentStatus, p.transaction_reference reference, p.verified_at verifiedAt, p.refunded_minor refunded,
      sh.courier_name courierName, sh.tracking_number trackingNumber, sh.dispatched_at dispatchedAt, o.shipping_max_days maxDays ${from} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params),
    c.var.db.stmt("SELECT COUNT(*) orders, COALESCE(SUM(p.status = 'awaiting_verification' AND o.status <> 'cancelled'), 0) awaiting, COALESCE(SUM(p.status IN ('verified', 'cod_collected')), 0) settled, COALESCE(SUM(p.status = 'refunded'), 0) refunded, COALESCE(SUM(o.status IN ('shipped', 'in_transit', 'out_for_delivery')), 0) inTransit, COALESCE(SUM(o.status = 'delivery_failed'), 0) failed, COALESCE(SUM(o.status IN ('placed', 'confirmed', 'processing', 'packed', 'ready_for_dispatch') AND o.created_at < ?), 0) late FROM orders o JOIN payments p ON p.order_id = o.id", Date.now() - 5 * 86_400_000),
  );
  return c.json({ ...paged(rows, count[0]?.n ?? 0, p), totals: totals[0] });
});
operations.get("/orders/:id", async (c) => {
  requirePermission(c, "orders.view");
  return c.json(await orderView(c.var.db, c.req.param("id"), "admin"));
});
/** Staff need the files of both sides to judge a dispute. Each one that is opened is logged. */
operations.get("/orders/:id/files/:kind/:fileId", async (c) => {
  requirePermission(c, "orders.view");
  const proof = c.req.param("kind") === "proof";
  const row = await c.var.db.one<{ asset_id: string | null }>(proof ? "SELECT d.asset_id FROM delivery_proofs d JOIN shipments sh ON sh.id = d.shipment_id WHERE d.id = ? AND sh.order_id = ?" : "SELECT evidence_asset_id asset_id FROM return_requests WHERE id = ? AND order_id = ?", c.req.param("fileId"), c.req.param("id"));
  if (!row?.asset_id) throw notFound("File");
  await c.var.db.batch([auditStmt(c, "order.file_viewed", "order", c.req.param("id"), proof ? "Opened proof of delivery" : "Opened return evidence")]);
  return servePrivateAsset(c, row.asset_id);
});
operations.post("/orders/:id/cancel", async (c) => {
  requirePermission(c, "orders.manage");
  const body = await readBody(c, z.object({ note: text("Reason", 5, 300) }));
  const o = await orderCore(c.var.db, "o.id = ?", c.req.param("id"));
  await cancelOrder(c, o, { by: "admin", reasonCode: "marketplace", note: body.note });
  await c.var.db.batch([auditStmt(c, "order.cancelled", "order", o.id, `${o.invoice_id}: ${body.note}`)]);
  return c.json(await orderView(c.var.db, o.id, "admin"));
});
operations.get("/shipping/coverage", async (c) => {
  requirePermission(c, "orders.view");
  return c.json(await c.var.db.all("SELECT s.id, s.name, s.slug, (SELECT COUNT(*) FROM seller_shipping_zones z WHERE z.store_id = s.id AND z.is_active = 1) zones, EXISTS (SELECT 1 FROM seller_shipping_zone_areas a JOIN seller_shipping_zones z ON z.id = a.zone_id AND z.is_active = 1 WHERE a.store_id = s.id AND a.district = '') nationwide, (SELECT COUNT(DISTINCT a.district) FROM seller_shipping_zone_areas a JOIN seller_shipping_zones z ON z.id = a.zone_id AND z.is_active = 1 WHERE a.store_id = s.id AND a.district <> '') districts, (SELECT MIN(r.fee_minor) FROM seller_shipping_rates r JOIN seller_shipping_zones z ON z.id = r.zone_id WHERE z.store_id = s.id) minFee, (SELECT MAX(r.fee_minor) FROM seller_shipping_rates r JOIN seller_shipping_zones z ON z.id = r.zone_id WHERE z.store_id = s.id) maxFee FROM seller_stores s WHERE s.status = 'approved' ORDER BY zones, s.name LIMIT 200"));
});

// ----------------------------------------------------------------- coupons

operations.get("/coupons", async (c) => {
  requirePermission(c, "coupons.moderate");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const where = [q.q ? "(k.code LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')" : "1 = 1", q.status === "disabled" ? "k.disabled_by_admin = 1" : q.status === "active" ? "k.is_active = 1 AND k.disabled_by_admin = 0" : "1 = 1"].join(" AND ");
  const params = q.q ? [likeTerm(q.q), likeTerm(q.q)] : [];
  const [rows, count] = await c.var.db.many<[Record<string, unknown>, { n: number }]>(
    c.var.db.stmt(`SELECT k.id, k.code, k.description, k.kind, k.percent_off percentOff, k.amount_off_minor amountOff, k.min_order_minor minOrder, k.max_discount_minor maxDiscount, k.starts_at startsAt, k.ends_at endsAt, k.usage_limit usageLimit, k.used_count usedCount, k.is_active isActive, k.disabled_by_admin disabledByAdmin, k.disabled_reason disabledReason, s.name storeName, (SELECT COALESCE(SUM(discount_minor), 0) FROM coupon_redemptions r WHERE r.coupon_id = k.id AND r.released_at IS NULL) totalDiscount FROM coupons k JOIN seller_stores s ON s.id = k.store_id WHERE ${where} ORDER BY k.created_at DESC LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM coupons k JOIN seller_stores s ON s.id = k.store_id WHERE ${where}`, ...params),
  );
  return c.json(paged(rows, count[0]?.n ?? 0, p));
});
operations.post("/coupons/:id/status", async (c) => {
  requirePermission(c, "coupons.moderate");
  const body = await readBody(c, z.object({ disabled: z.boolean(), reason: optionalText(300) }));
  if (body.disabled && body.reason.length < 5) throw badRequest("Write why this coupon is being disabled.");
  const row = await c.var.db.one<{ code: string; owner_id: string }>("SELECT k.code, s.owner_id FROM coupons k JOIN seller_stores s ON s.id = k.store_id WHERE k.id = ?", c.req.param("id"));
  if (!row) throw notFound("Coupon");
  await c.var.db.batch([
    c.var.db.stmt("UPDATE coupons SET disabled_by_admin = ?, disabled_reason = ?, updated_at = ? WHERE id = ?", body.disabled, body.disabled ? body.reason : "", Date.now(), c.req.param("id")),
    notifyStmt(c.var.db, row.owner_id, "seller", { kind: "coupon", title: `Coupon ${row.code} was ${body.disabled ? "disabled" : "enabled"} by the marketplace`, body: body.reason, link: "/seller/coupons" }),
    auditStmt(c, `coupon.${body.disabled ? "disabled" : "enabled"}`, "coupon", c.req.param("id"), `${row.code}: ${body.reason}`),
  ]);
  return c.json({ ok: true });
});

// ----------------------------------------------------------------- support

operations.get("/support", async (c) => {
  requirePermission(c, "support.manage");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const where: string[] = [];
  const params: string[] = [];
  if (q.status === "active" || !q.status) where.push("t.status NOT IN ('resolved', 'closed')");
  else if (q.status !== "all") { where.push("t.status = ?"); params.push(q.status); }
  if (q.category) { where.push("t.category = ?"); params.push(q.category); }
  if (q.mine === "1") { where.push("t.assigned_to = ?"); params.push(c.var.user!.id); }
  if (q.q) { where.push("(t.number LIKE ? ESCAPE '\\' OR t.subject LIKE ? ESCAPE '\\' OR t.contact_email LIKE ? ESCAPE '\\')"); params.push(...Array<string>(3).fill(likeTerm(q.q))); }
  const sql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, count, tabs] = await c.var.db.many<[Record<string, unknown>, { n: number }, { status: string; n: number }]>(
    c.var.db.stmt(`${TICKET_LIST} ${sql} ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.updated_at LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM support_tickets t ${sql}`, ...params), c.var.db.stmt("SELECT status, COUNT(*) n FROM support_tickets GROUP BY status"),
  );
  return c.json({ ...paged(rows, count[0]?.n ?? 0, p), tabs });
});
const ticketOf = async (c: Ctx) => {
  requirePermission(c, "support.manage");
  const ticket = await loadTicket(c, c.req.param("id")!);
  if (!ticket) throw notFound("Support request");
  return ticket;
};
operations.get("/support/:id", async (c) => {
  const t = await ticketOf(c);
  const staff = await c.var.db.all("SELECT u.id, u.full_name name FROM admin_members m JOIN users u ON u.id = m.user_id JOIN admin_roles r ON r.id = m.role_id WHERE EXISTS (SELECT 1 FROM json_each(r.permissions) WHERE value IN ('*', 'support.manage')) ORDER BY u.full_name");
  return c.json({ ...ticketView(t), contactEmail: t.contact_email, storeId: t.store_id, userId: t.user_id, messages: await ticketMessages(c, t.id, true), staff });
});
operations.post("/support/:id/messages", async (c) => {
  const t = await ticketOf(c);
  const body = await readBody(c, z.object({ body: text("Message", 2, 4000), isInternal: z.boolean().default(false), nextStatus: z.enum(["in_progress", "waiting_customer", "waiting_seller"]).default("waiting_customer") }));
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO support_messages (id, ticket_id, author_id, author_role, body, is_internal, created_at) VALUES (?,?,?,?,?,?,?)", newId("smg"), t.id, c.var.user!.id, "admin", body.body, body.isInternal, now),
    c.var.db.stmt("UPDATE support_tickets SET status = CASE WHEN ? THEN status ELSE ? END, assigned_to = COALESCE(assigned_to, ?), updated_at = ? WHERE id = ?", body.isInternal, body.nextStatus, c.var.user!.id, now, t.id),
    ...(body.nextStatus === "waiting_seller" && t.owner_id && !body.isInternal ? [notifyStmt(c.var.db, t.owner_id, "seller", { kind: "ticket", title: `Support needs your reply: ${t.number}`, body: t.subject, link: `/account/support/${t.id}` })] : []),
  ]);
  if (!body.isInternal) tellTicketOwner(c, t, body.body);
  return c.json({ ok: true }, 201);
});
operations.patch("/support/:id", async (c) => {
  const t = await ticketOf(c);
  const body = await readBody(c, z.object({
    status: z.enum(Object.keys(TICKET_STATUS_LABEL) as [TicketStatus, ...TicketStatus[]]).optional(), priority: z.enum(["low", "normal", "high", "urgent"]).optional(), assignedTo: id.nullable().optional(), outcome: z.enum(["none", "seller_fault", "customer_fault", "no_fault"]).optional(), resolution: optionalText(1000),
  }));
  const closing = body.status === "resolved" || body.status === "closed";
  if (body.status === "resolved" && !body.resolution && !t.resolution) throw badRequest("Write the resolution before closing the request.");
  if (body.assignedTo && !(await c.var.db.one("SELECT 1 FROM admin_members WHERE user_id = ?", body.assignedTo))) throw badRequest("Choose a member of the support team.");
  // Closing a return dispute decides the return, so it cannot stay escalated.
  const returnId = closing && t.return_id ? (t.return_id as string) : null;
  const outcome = body.outcome ?? t.outcome;
  if (returnId && outcome === "none") throw badRequest("Choose the outcome of the return dispute before closing the request.", "OUTCOME_REQUIRED");
  const decided = outcome === "seller_fault" ? "approved" : "rejected";
  const now = Date.now();
  await c.var.db.batch([
    ...(returnId && t.order_id ? [
      eventStatement(c.var.db, t.order_id, "admin", c.var.user!.id, `Return dispute decided: ${decided === "approved" ? "return accepted" : "return refused"}`, null, null, body.resolution),
      ...(t.owner_id ? [notifyStmt(c.var.db, t.owner_id as string, "seller", { kind: "return", title: `Return dispute decided: ${decided === "approved" ? "accept the return" : "no return needed"}`, body: body.resolution, link: `/seller/orders/${t.order_id}` })] : []),
      c.var.db.stmt("UPDATE return_requests SET status = ?, updated_at = ? WHERE id = ? AND status = 'escalated'", decided, now, returnId),
    ] : []),
    c.var.db.stmt("UPDATE support_tickets SET status = COALESCE(?, status), priority = COALESCE(?, priority), assigned_to = CASE WHEN ? THEN ? ELSE assigned_to END, outcome = COALESCE(?, outcome), resolution = CASE WHEN ? = '' THEN resolution ELSE ? END, resolved_at = CASE WHEN ? THEN ? ELSE resolved_at END, updated_at = ? WHERE id = ?",
      body.status ?? null, body.priority ?? null, body.assignedTo !== undefined, body.assignedTo ?? null, body.outcome ?? null, body.resolution, body.resolution, closing, now, now, t.id),
    ...(body.resolution && closing ? [c.var.db.stmt("INSERT INTO support_messages (id, ticket_id, author_id, author_role, body, created_at) VALUES (?,?,?,?,?,?)", newId("smg"), t.id, c.var.user!.id, "admin", `Resolution: ${body.resolution}`, now)] : []),
    auditStmt(c, "ticket.updated", "ticket", t.id, `${t.number}: ${[body.status, body.priority, body.outcome].filter(Boolean).join(", ") || "assignment"}`),
  ]);
  if (body.status && body.status !== t.status) tellTicketOwner(c, t, closing && body.resolution ? body.resolution : `Status: ${TICKET_STATUS_LABEL[body.status]}`);
  // A confirmed seller fault feeds the reputation score.
  if (body.outcome && t.store_id && body.outcome !== t.outcome) await recomputeStore(c.var.db, t.store_id, `Support outcome on ${t.number}`, c.var.user!.id);
  return c.json({ ok: true });
});

// -------------------------------------------------------- homepage content

operations.get("/banners", async (c) => {
  requirePermission(c, "content.manage");
  return c.json((await c.var.db.all<{ image_key: string | null }>("SELECT b.id, b.title, b.subtitle, b.cta_label ctaLabel, b.link, b.image_asset_id imageAssetId, m.object_key image_key, b.position, b.is_active isActive, b.starts_at startsAt, b.ends_at endsAt FROM homepage_banners b LEFT JOIN media_assets m ON m.id = b.image_asset_id ORDER BY b.position, b.created_at")).map(({ image_key, ...b }) => ({ ...b, image: mediaUrl(image_key) })));
});
const internalLink = z.string().trim().max(300).regex(/^\/(?!\/)[^\s]*$/, "Use a link on this site that starts with /.");
async function saveBanner(c: Ctx, bannerId: string | null) {
  requirePermission(c, "content.manage");
  const b = await readBody(c, z.object({ title: optionalText(90), subtitle: optionalText(200), ctaLabel: optionalText(30), showTitle: z.boolean().optional(), showSubtitle: z.boolean().optional(), showCta: z.boolean().optional(), link: internalLink.default("/products"), imageAssetId: id.nullish(), position: z.number().int().min(0).max(99).default(0), isActive: z.boolean().default(true), startsAt: dateMs, endsAt: dateMs }));
  const showTitle = b.showTitle ?? b.title.trim().length > 0;
  const showSubtitle = b.showSubtitle ?? b.subtitle.trim().length > 0;
  const showCta = b.showCta ?? b.ctaLabel.trim().length > 0;
  if (showTitle && b.title.trim().length < 3) throw new AppError(422, "VALIDATION", "Write a title, or turn the title off to use the photo on its own.", { fields: { title: "Write a title of at least 3 characters, or turn the title off." } });
  if (showSubtitle && !b.subtitle.trim()) throw new AppError(422, "VALIDATION", "Write the text, or turn the text off.", { fields: { subtitle: "Write the text, or turn the text off." } });
  if (showCta && !b.ctaLabel.trim()) throw new AppError(422, "VALIDATION", "Write the button words, or turn the button off.", { fields: { ctaLabel: "Write the button words, or turn the button off." } });
  const { db } = c.var;
  const old = bannerId ? await db.one<{ image_asset_id: string | null }>("SELECT image_asset_id FROM homepage_banners WHERE id = ?", bannerId) : null;
  if (bannerId && !old) throw notFound("Banner");
  if (b.imageAssetId && b.imageAssetId !== old?.image_asset_id) await assertOwnAssets(c, [b.imageAssetId], ["banner"]);
  const target = bannerId ?? newId("bnr");
  const now = Date.now();
  await db.batch([
    db.stmt("INSERT INTO homepage_banners (id, title, subtitle, cta_label, show_title, show_subtitle, show_cta, link, image_asset_id, position, is_active, starts_at, ends_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET title = excluded.title, subtitle = excluded.subtitle, cta_label = excluded.cta_label, show_title = excluded.show_title, show_subtitle = excluded.show_subtitle, show_cta = excluded.show_cta, link = excluded.link, image_asset_id = excluded.image_asset_id, position = excluded.position, is_active = excluded.is_active, starts_at = excluded.starts_at, ends_at = excluded.ends_at, updated_at = excluded.updated_at",
      target, b.title, b.subtitle, b.ctaLabel, showTitle ? 1 : 0, showSubtitle ? 1 : 0, showCta ? 1 : 0, b.link, b.imageAssetId ?? null, b.position, b.isActive, b.startsAt, b.endsAt, now, now),
    auditStmt(c, bannerId ? "banner.updated" : "banner.created", "banner", target, b.title || "Image-only banner"),
  ]);
  await deleteUnusedAssets(c, [old?.image_asset_id]);
  return target;
}
operations.post("/banners", async (c) => c.json({ id: await saveBanner(c, null) }, 201));
operations.put("/banners/:id", async (c) => c.json({ id: await saveBanner(c, c.req.param("id")) }));
operations.delete("/banners/:id", async (c) => {
  requirePermission(c, "content.manage");
  const old = await c.var.db.one<{ image_asset_id: string | null }>("SELECT image_asset_id FROM homepage_banners WHERE id = ?", c.req.param("id"));
  if (!old) throw notFound("Banner");
  if (!(await c.var.db.run("DELETE FROM homepage_banners WHERE id = ?", c.req.param("id")))) throw notFound("Banner");
  await c.var.db.batch([auditStmt(c, "banner.deleted", "banner", c.req.param("id"), "Banner deleted")]);
  await deleteUnusedAssets(c, [old.image_asset_id]);
  return c.json({ ok: true });
});

operations.get("/sections", async (c) => {
  requirePermission(c, "content.manage");
  const [sections, items] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt("SELECT key, title, subtitle, position, is_enabled isEnabled, item_limit itemLimit FROM homepage_sections ORDER BY position"),
    c.var.db.stmt("SELECT h.section_key sectionKey, h.item_type type, h.item_id id, COALESCE(p.name, s.name) name, COALESCE(p.status, s.status) status FROM homepage_section_items h LEFT JOIN products p ON h.item_type = 'product' AND p.id = h.item_id LEFT JOIN seller_stores s ON h.item_type = 'store' AND s.id = h.item_id ORDER BY h.position"),
  );
  return c.json(sections.map((s) => ({ ...s, items: items.filter((i) => i.sectionKey === s.key) })));
});
operations.put("/sections", async (c) => {
  requirePermission(c, "content.manage");
  const body = await readBody(c, z.object({ sections: z.array(z.object({ key: z.string().max(40), title: text("Title", 2, 60), subtitle: optionalText(120), isEnabled: z.boolean(), itemLimit: z.number().int().min(2).max(24), items: z.array(id).max(40).optional() })).min(1).max(20) }));
  const now = Date.now();
  await c.var.db.batch([
    ...body.sections.flatMap((s, i) => {
      const type = s.key === "featured_stores" ? "store" : "product";
      return [
        c.var.db.stmt("UPDATE homepage_sections SET title = ?, subtitle = ?, is_enabled = ?, item_limit = ?, position = ?, updated_at = ? WHERE key = ?", s.title, s.subtitle, s.isEnabled, s.itemLimit, i + 1, now, s.key),
        ...(s.items && ["featured", "featured_stores"].includes(s.key) ? [
          c.var.db.stmt("DELETE FROM homepage_section_items WHERE section_key = ?", s.key),
          c.var.db.stmt(`INSERT INTO homepage_section_items (section_key, item_type, item_id, position, created_at) SELECT ?, ?, t.id, j.key, ? FROM json_each(?) j JOIN ${type === "store" ? "seller_stores" : "products"} t ON t.id = j.value WHERE true ON CONFLICT DO NOTHING`, s.key, type, now, JSON.stringify(s.items)),
        ] : []),
      ];
    }),
    auditStmt(c, "homepage.sections", "homepage", "sections", "Homepage sections changed"),
  ]);
  return c.json({ ok: true });
});


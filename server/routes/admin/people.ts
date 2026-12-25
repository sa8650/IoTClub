import { Hono } from "hono";
import { isArea, isDistrict } from "../../../shared/locations";
import type { RankingSettings } from "../../../shared/settings";
import { DEFAULT_SETTINGS } from "../../../shared/settings";
import type { AppEnv, Ctx } from "../../env";
import { decryptBytes, decryptText, newId } from "../../lib/crypto";
import { likeTerm, paged, readPage } from "../../lib/db";
import { background, sendEmail, templates } from "../../lib/email";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { mediaUrl, privateFileHeaders } from "../../lib/media";
import { auditStmt, notifyStmt } from "../../lib/notify";
import { requirePermission } from "../../lib/session";
import { getSettings, saveSettings } from "../../lib/settings";
import { hasPermission } from "../../../shared/domain";
import { optionalEmail, optionalPhone, optionalText, readBody, text, z } from "../../lib/validate";
import { purgeIdentity } from "../../services/maintenance";
import { RANKING_VERSION, recomputeProducts, recomputeSellers, recomputeStore, resetRanking, setOverride } from "../../services/ranking";
import { kycContext } from "../seller/application";

export const people = new Hono<AppEnv>();

// --------------------------------------------------------------- customers

people.get("/customers", async (c) => {
  requirePermission(c, "customers.view");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const where = ["1 = 1"];
  const params: string[] = [];
  if (q.q) { where.push("(u.email LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\')"); params.push(likeTerm(q.q), likeTerm(q.q), likeTerm(q.q)); }
  if (q.status === "unverified") where.push("u.email_verified_at IS NULL");
  else if (q.status) { where.push("u.status = ?"); params.push(q.status); }
  const [rows, count] = await c.var.db.many<[Record<string, unknown>, { n: number }]>(
    c.var.db.stmt(`SELECT u.id, u.full_name fullName, u.email, u.phone, u.status, u.email_verified_at verifiedAt, u.created_at createdAt, u.last_login_at lastLoginAt, s.name storeName, s.id storeId, r.name role, (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) orders
      FROM users u LEFT JOIN seller_stores s ON s.owner_id = u.id LEFT JOIN admin_members m ON m.user_id = u.id LEFT JOIN admin_roles r ON r.id = m.role_id WHERE ${where.join(" AND ")} ORDER BY u.created_at DESC, u.id LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM users u WHERE ${where.join(" AND ")}`, ...params),
  );
  return c.json(paged(rows, count[0]?.n ?? 0, p));
});
people.get("/customers/:id", async (c) => {
  requirePermission(c, "customers.view");
  const userId = c.req.param("id");
  const [rows, orders, tickets] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt("SELECT u.id, u.full_name fullName, u.email, u.phone, u.status, u.status_reason statusReason, u.email_verified_at verifiedAt, u.preferred_district preferredDistrict, u.created_at createdAt, u.last_login_at lastLoginAt, s.id storeId, s.name storeName, (SELECT COUNT(*) FROM product_reviews WHERE user_id = u.id) reviews, (SELECT COUNT(*) FROM user_sessions x WHERE x.user_id = u.id AND x.revoked_at IS NULL AND x.expires_at > ?) sessions FROM users u LEFT JOIN seller_stores s ON s.owner_id = u.id WHERE u.id = ?", Date.now(), userId),
    c.var.db.stmt("SELECT o.id, i.id invoiceId, o.status, o.total_minor total, o.created_at createdAt, s.name storeName FROM orders o JOIN invoices i ON i.order_id = o.id JOIN seller_stores s ON s.id = o.store_id WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 20", userId),
    c.var.db.stmt("SELECT id, number, subject, status, created_at createdAt FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 10", userId),
  );
  if (!rows[0]) throw notFound("Customer");
  return c.json({ ...rows[0], orders, tickets });
});
people.post("/customers/:id/status", async (c) => {
  const admin = requirePermission(c, "customers.manage");
  const userId = c.req.param("id");
  const body = await readBody(c, z.object({ status: z.enum(["active", "suspended"]), reason: optionalText(300) }));
  if (userId === admin.id) throw badRequest("You cannot suspend your own account.");
  if (body.status === "suspended" && body.reason.length < 5) throw badRequest("Write the reason for the suspension.");
  const target = await c.var.db.one<{ email: string; is_admin: number }>("SELECT email, EXISTS (SELECT 1 FROM admin_members WHERE user_id = users.id) is_admin FROM users WHERE id = ?", userId);
  if (!target) throw notFound("Customer");
  if (target.is_admin) throw conflict("Remove this person's admin role before suspending the account.");
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("UPDATE users SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?", body.status, body.reason, now, userId),
    ...(body.status === "suspended" ? [c.var.db.stmt("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", now, userId)] : []),
    auditStmt(c, `customer.${body.status === "active" ? "reactivated" : "suspended"}`, "user", userId, body.reason || "Account reactivated"),
  ]);
  return c.json({ ok: true });
});

// ----------------------------------------------------- sellers and stores

people.get("/stores", async (c) => {
  requirePermission(c, "sellers.view");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const where = ["1 = 1"];
  const params: string[] = [];
  if (q.q) { where.push("(s.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')"); params.push(likeTerm(q.q), likeTerm(q.q), likeTerm(q.q)); }
  if (q.status) { where.push("s.status = ?"); params.push(q.status); }
  if (q.featured === "1") where.push("s.is_featured = 1");
  const from = `FROM seller_stores s JOIN users u ON u.id = s.owner_id LEFT JOIN seller_rankings r ON r.store_id = s.id LEFT JOIN media_assets m ON m.id = s.logo_asset_id WHERE ${where.join(" AND ")}`;
  const [rows, count, tabs] = await c.var.db.many<[Record<string, unknown>, { n: number }, { status: string; n: number }]>(
    c.var.db.stmt(`SELECT s.id, s.name, s.slug, s.status, s.district, s.is_open isOpen, s.is_featured isFeatured, s.is_business_verified isBusinessVerified, s.follower_count followers, s.rating_avg ratingAvg, s.rating_count ratingCount, s.created_at createdAt, s.approved_at approvedAt, u.id ownerId, u.full_name ownerName, u.email ownerEmail, r.score, r.tier,
      (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id AND p.status = 'published') products, (SELECT COUNT(*) FROM orders o WHERE o.store_id = s.id) orders, COALESCE(m.thumb_key, m.object_key) logo_key ${from} ORDER BY s.updated_at DESC, s.id LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params),
    c.var.db.stmt("SELECT status, COUNT(*) n FROM seller_stores GROUP BY status"),
  );
  return c.json({ ...paged(rows.map(({ logo_key, ...r }) => ({ ...r, logo: mediaUrl(logo_key as string | null) })), count[0]?.n ?? 0, p), tabs });
});
people.get("/stores/:id", async (c) => {
  requirePermission(c, "sellers.view");
  const storeId = c.req.param("id");
  const [rows, ranks, violations, orders, events] = await c.var.db.many<[Record<string, unknown>, { score: number; tier: string; breakdown: string; override_points: number | null; override_reason: string }, Record<string, unknown>, Record<string, number>, Record<string, unknown>]>(
    c.var.db.stmt("SELECT s.id, s.name, s.slug, s.description, s.status, s.status_reason statusReason, s.business_type businessType, s.business_address businessAddress, s.business_phone businessPhone, s.business_email businessEmail, s.support_phone supportPhone, s.support_email supportEmail, s.show_support_contact showSupportContact, s.announcement, s.closed_message closedMessage, s.return_policy returnPolicy, s.return_window_days returnWindowDays, s.shipping_policy shippingPolicy, s.handling_days handlingDays, s.district, s.area, s.is_open isOpen, s.is_featured isFeatured, s.is_business_verified isBusinessVerified, s.follower_count followers, s.rating_avg ratingAvg, s.rating_count ratingCount, s.created_at createdAt, s.approved_at approvedAt, u.id ownerId, u.full_name ownerName, u.email ownerEmail, u.status ownerStatus FROM seller_stores s JOIN users u ON u.id = s.owner_id WHERE s.id = ?", storeId),
    c.var.db.stmt("SELECT score, tier, breakdown, override_points, override_reason FROM seller_rankings WHERE store_id = ?", storeId),
    c.var.db.stmt("SELECT v.id, v.kind, v.points, v.note, v.created_at createdAt, v.revoked_at revokedAt, u.full_name createdBy FROM seller_violations v LEFT JOIN users u ON u.id = v.created_by WHERE v.store_id = ? ORDER BY v.created_at DESC", storeId),
    c.var.db.stmt("SELECT COUNT(*) total, COALESCE(SUM(status = 'delivered'), 0) delivered, COALESCE(SUM(status = 'cancelled' AND fault = 'seller'), 0) sellerCancelled, COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_minor END), 0) revenue FROM orders WHERE store_id = ?", storeId),
    c.var.db.stmt("SELECT e.event, e.note, e.created_at createdAt, u.full_name actor FROM verification_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.store_id = ? ORDER BY e.created_at DESC, e.rowid DESC LIMIT 30", storeId),
  );
  if (!rows[0]) throw notFound("Store");
  const r = ranks[0];
  return c.json({ ...rows[0], violations, orders: orders[0], events, ranking: r ? { score: r.score, tier: r.tier, breakdown: JSON.parse(r.breakdown) as unknown, overridePoints: r.override_points, overrideReason: r.override_reason } : null });
});
/**
 * An administrator editing a store's public profile on the seller's behalf. The fields and limits
 * mirror the seller's own store settings (PATCH /seller/store) plus the name and address, which
 * sellers cannot change themselves. The owner and the store's web address never change here, and
 * every save that actually changes something is written to the audit log with the fields named.
 */
people.put("/stores/:id/profile", async (c) => {
  const admin = requirePermission(c, "sellers.manage");
  const storeId = c.req.param("id");
  const { policy } = await getSettings(c.var.db);
  const body = await readBody(c, z.object({
    name: text("Store name", 2, 80),
    district: z.string({ error: "Choose a district." }).refine(isDistrict, "Choose a district from the list."),
    area: optionalText(60),
    businessAddress: optionalText(300), businessPhone: optionalPhone, businessEmail: optionalEmail,
    supportPhone: optionalPhone, supportEmail: optionalEmail, showSupportContact: z.boolean(),
    description: text("Description", 20, 1500), announcement: optionalText(280), isOpen: z.boolean(), closedMessage: optionalText(200),
    returnPolicy: optionalText(3000), shippingPolicy: optionalText(3000),
    returnWindowDays: z.number().int().min(0).max(policy.maxReturnDays, `The marketplace allows at most ${policy.maxReturnDays} days.`), handlingDays: z.number().int().min(0).max(30),
  }));
  if (body.area && !isArea(body.district, body.area)) throw badRequest("Choose an area from the district list.");
  const current = await c.var.db.one<Record<string, unknown>>(
    "SELECT name, district, area, business_address, business_phone, business_email, support_phone, support_email, show_support_contact, description, announcement, is_open, closed_message, return_policy, shipping_policy, return_window_days, handling_days, status, owner_id FROM seller_stores WHERE id = ?", storeId);
  if (!current) throw notFound("Store");
  const next: Record<string, string | number> = {
    name: body.name, district: body.district, area: body.area,
    business_address: body.businessAddress, business_phone: body.businessPhone, business_email: body.businessEmail,
    support_phone: body.supportPhone, support_email: body.supportEmail, show_support_contact: body.showSupportContact ? 1 : 0,
    description: body.description, announcement: body.announcement, is_open: body.isOpen ? 1 : 0, closed_message: body.closedMessage,
    return_policy: body.returnPolicy, shipping_policy: body.shippingPolicy, return_window_days: body.returnWindowDays, handling_days: body.handlingDays,
  };
  const labels: Record<string, string> = {
    name: "store name", district: "district", area: "area", business_address: "business address", business_phone: "business phone", business_email: "business email",
    support_phone: "support phone", support_email: "support email", show_support_contact: "show support contact", description: "description",
    announcement: "announcement", is_open: "open/closed", closed_message: "closed message", return_policy: "return policy",
    shipping_policy: "shipping policy", return_window_days: "return period", handling_days: "packing time",
  };
  const changed = Object.keys(next).filter((k) => String(current[k] ?? "") !== String(next[k] ?? ""));
  const now = Date.now();
  await c.var.db.run(
    `UPDATE seller_stores SET ${Object.keys(next).map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
    ...Object.values(next), now, storeId);
  if (changed.length) {
    const summary = changed.map((k) => labels[k] ?? k).join(", ");
    await c.var.db.batch([
      auditStmt(c, "store.profile_updated", "store", storeId, `${current.name as string}: ${summary}`, { fields: changed }),
      c.var.db.stmt("INSERT INTO verification_events (id, store_id, actor_id, event, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)",
        newId("vev"), storeId, admin.id, "Store details edited by an administrator", current.status as string, current.status as string, summary, now),
      notifyStmt(c.var.db, current.owner_id as string, "seller", { kind: "store_profile", title: "Your store details were updated", body: "An administrator updated your public store profile. Open Store page in the seller centre to review the changes.", link: "/seller/store" }),
    ]);
  }
  return c.json({ ok: true, changed });
});
people.post("/stores/:id/flags", async (c) => {
  requirePermission(c, "sellers.manage");
  const storeId = c.req.param("id");
  const body = await readBody(c, z.object({ isFeatured: z.boolean().optional(), isBusinessVerified: z.boolean().optional() }));
  const changed = await c.var.db.run("UPDATE seller_stores SET is_featured = COALESCE(?, is_featured), is_business_verified = COALESCE(?, is_business_verified), updated_at = ? WHERE id = ?", body.isFeatured ?? null, body.isBusinessVerified ?? null, Date.now(), storeId);
  if (!changed) throw notFound("Store");
  await c.var.db.batch([auditStmt(c, "store.flags", "store", storeId, Object.entries(body).map(([k, v]) => `${k}: ${v ? "on" : "off"}`).join(", "))]);
  return c.json({ ok: true });
});
people.post("/stores/:id/status", async (c) => {
  requirePermission(c, "sellers.manage");
  const storeId = c.req.param("id");
  const body = await readBody(c, z.object({ status: z.enum(["suspended", "approved"]), reason: text("Reason", 5, 500) }));
  const store = await c.var.db.one<{ status: string; owner_id: string; name: string }>("SELECT status, owner_id, name FROM seller_stores WHERE id = ?", storeId);
  if (!store) throw notFound("Store");
  if (store.status !== (body.status === "suspended" ? "approved" : "suspended")) throw conflict(body.status === "suspended" ? "Only an approved store can be suspended." : "Only a suspended store can be reinstated.");
  const { policy } = await getSettings(c.var.db);
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("UPDATE seller_stores SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?", body.status, body.status === "suspended" ? body.reason : "", now, storeId),
    c.var.db.stmt("UPDATE seller_verifications SET purge_after = ? WHERE store_id = ? AND purged_at IS NULL", body.status === "suspended" ? now + policy.kycRetentionDaysAfterClosure * 86_400_000 : null, storeId),
    c.var.db.stmt("INSERT INTO verification_events (id, store_id, actor_id, event, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("vev"), storeId, c.var.user!.id, body.status === "suspended" ? "Store suspended" : "Store reinstated", store.status, body.status, body.reason, now),
    notifyStmt(c.var.db, store.owner_id, "seller", { kind: "store_status", title: body.status === "suspended" ? "Your store was suspended" : "Your store is active again", body: body.reason, link: "/seller/verification" }),
    auditStmt(c, `store.${body.status === "suspended" ? "suspended" : "reinstated"}`, "store", storeId, `${store.name}: ${body.reason}`),
  ]);
  return c.json({ ok: true });
});
people.post("/stores/:id/violations", async (c) => {
  const admin = requirePermission(c, "sellers.manage");
  const storeId = c.req.param("id");
  const body = await readBody(c, z.object({ kind: text("What was broken", 3, 80), points: z.number().int().min(1).max(20), note: text("Details", 5, 500) }));
  const store = await c.var.db.one<{ owner_id: string }>("SELECT owner_id FROM seller_stores WHERE id = ?", storeId);
  if (!store) throw notFound("Store");
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO seller_violations (id, store_id, kind, points, note, created_by, created_at) VALUES (?,?,?,?,?,?,?)", newId("vio"), storeId, body.kind, body.points, body.note, admin.id, Date.now()),
    notifyStmt(c.var.db, store.owner_id, "seller", { kind: "violation", title: `Policy violation recorded: ${body.kind}`, body: body.note, link: "/seller" }),
    auditStmt(c, "store.violation_added", "store", storeId, `${body.kind} (${body.points} points): ${body.note}`),
  ]);
  await recomputeStore(c.var.db, storeId, `Violation: ${body.kind}`, admin.id);
  return c.json({ ok: true }, 201);
});
people.delete("/stores/:id/violations/:violationId", async (c) => {
  const admin = requirePermission(c, "sellers.manage");
  if (!(await c.var.db.run("UPDATE seller_violations SET revoked_at = ? WHERE id = ? AND store_id = ? AND revoked_at IS NULL", Date.now(), c.req.param("violationId"), c.req.param("id")))) throw notFound("Violation");
  await c.var.db.batch([auditStmt(c, "store.violation_revoked", "store", c.req.param("id"), c.req.param("violationId"))]);
  await recomputeStore(c.var.db, c.req.param("id"), "Violation revoked", admin.id);
  return c.json({ ok: true });
});

// ------------------------------------------------------------ verification

people.get("/verification", async (c) => {
  requirePermission(c, "sellers.verify");
  const q = c.req.query();
  const p = readPage(q, 25, 100);
  const status = q.status || "queue";
  const filter = status === "queue" ? "s.status IN ('submitted', 'under_review')" : "s.status = ?";
  const params = status === "queue" ? [] : [status];
  const [rows, count, tabs] = await c.var.db.many<[Record<string, unknown>, { n: number }, { status: string; n: number }]>(
    c.var.db.stmt(`SELECT s.id, s.name, s.status, s.business_type businessType, s.district, k.name category, u.full_name ownerName, u.email ownerEmail, v.submitted_at submittedAt, v.nid_last4 nidLast4, (SELECT COUNT(*) FROM verification_documents d WHERE d.store_id = s.id) documents,
      (SELECT COUNT(*) FROM seller_verifications x WHERE x.nid_fingerprint = v.nid_fingerprint AND x.store_id <> s.id) duplicateNid FROM seller_stores s JOIN users u ON u.id = s.owner_id JOIN seller_verifications v ON v.store_id = s.id LEFT JOIN categories k ON k.id = s.primary_category_id WHERE ${filter} ORDER BY v.submitted_at IS NULL, v.submitted_at, s.id LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM seller_stores s WHERE ${filter}`, ...params),
    c.var.db.stmt("SELECT status, COUNT(*) n FROM seller_stores GROUP BY status"),
  );
  return c.json({ ...paged(rows, count[0]?.n ?? 0, p), tabs });
});

people.get("/verification/:id", async (c) => {
  const admin = requirePermission(c, "sellers.verify");
  const storeId = c.req.param("id");
  const [rows, documents, events, access, twins] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt("SELECT s.id, s.name, s.slug, s.description, s.status, s.status_reason statusReason, s.business_type businessType, s.business_address businessAddress, s.district, s.area, s.business_phone businessPhone, s.business_email businessEmail, k.name category, u.full_name ownerName, u.email ownerEmail, u.created_at accountCreatedAt, v.nid_last4 nidLast4, v.submitted_at submittedAt, v.consent_at consentAt, v.consent_version consentVersion, v.reviewed_at reviewedAt, v.purge_after purgeAfter, v.purged_at purgedAt, m.object_key logo_key FROM seller_stores s JOIN users u ON u.id = s.owner_id JOIN seller_verifications v ON v.store_id = s.id LEFT JOIN categories k ON k.id = s.primary_category_id LEFT JOIN media_assets m ON m.id = s.logo_asset_id WHERE s.id = ?", storeId),
    c.var.db.stmt("SELECT id, kind, mime, byte_size size, created_at createdAt FROM verification_documents WHERE store_id = ? ORDER BY kind", storeId),
    c.var.db.stmt("SELECT e.event, e.from_status fromStatus, e.to_status toStatus, e.note, e.created_at createdAt, u.full_name actor FROM verification_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.store_id = ? ORDER BY e.created_at DESC, e.rowid DESC LIMIT 60", storeId),
    c.var.db.stmt("SELECT a.action, a.summary, a.created_at createdAt, u.full_name actor FROM admin_audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE a.target_type = 'verification' AND a.target_id = ? AND a.action LIKE 'kyc.%' ORDER BY a.created_at DESC LIMIT 30", storeId),
    c.var.db.stmt("SELECT s.id, s.name, s.status FROM seller_verifications v JOIN seller_verifications x ON x.nid_fingerprint = v.nid_fingerprint AND x.store_id <> v.store_id JOIN seller_stores s ON s.id = x.store_id WHERE v.store_id = ?", storeId),
  );
  if (!rows[0]) throw notFound("Application");
  const { logo_key, ...row } = rows[0];
  return c.json({ ...row, logo: mediaUrl(logo_key as string | null), documents, events, access, duplicates: twins, canViewIdentity: hasPermission(admin.permissions, "kyc.view") });
});

/** Decrypts identity details on explicit request. Every read is written to the audit log first. */
people.post("/verification/:id/identity", async (c) => {
  requirePermission(c, "kyc.view");
  const storeId = c.req.param("id");
  const v = await c.var.db.one<Record<string, string | null>>("SELECT * FROM seller_verifications WHERE store_id = ?", storeId);
  if (!v) throw notFound("Application");
  await c.var.db.batch([auditStmt(c, "kyc.identity_viewed", "verification", storeId, "Opened identity details")]);
  const open = (field: string) => decryptText(c.env, v[`${field}_enc`] ?? null, kycContext(storeId, field));
  const [legalName, dateOfBirth, contactPhone, contactEmail, presentAddress, permanentAddress, nidNumber, extraInfo] = await Promise.all(["legal_name", "date_of_birth", "contact_phone", "contact_email", "present_address", "permanent_address", "nid_number", "extra_info"].map(open));
  c.header("cache-control", "private, no-store");
  return c.json({ legalName, dateOfBirth, contactPhone, contactEmail, presentAddress, permanentAddress, nidNumber, extraInfo });
});
people.get("/verification/:id/documents/:documentId", async (c) => {
  requirePermission(c, "kyc.view");
  const storeId = c.req.param("id");
  const doc = await c.var.db.one<{ id: string; kind: string; object_key: string; mime: string }>("SELECT id, kind, object_key, mime FROM verification_documents WHERE id = ? AND store_id = ?", c.req.param("documentId"), storeId);
  if (!doc) throw notFound("Document");
  await c.var.db.batch([auditStmt(c, "kyc.document_viewed", "verification", storeId, `Opened ${doc.kind.replace("_", " ")}`, { documentId: doc.id })]);
  const object = await c.env.STORAGE.get(doc.object_key);
  if (!object) throw notFound("Document");
  return new Response(await decryptBytes(c.env, new Uint8Array(await object.arrayBuffer()), kycContext(storeId, doc.id)), { headers: privateFileHeaders(doc.mime) });
});

const DECISIONS = {
  start_review: { from: ["submitted"], to: "under_review", event: "Review started" },
  request_info: { from: ["submitted", "under_review"], to: "info_required", event: "More information requested" },
  approve: { from: ["submitted", "under_review"], to: "approved", event: "Store approved" },
  reject: { from: ["submitted", "under_review", "info_required"], to: "rejected", event: "Application rejected" },
} as const;
people.post("/verification/:id/decision", async (c) => {
  const admin = requirePermission(c, "sellers.verify");
  const storeId = c.req.param("id");
  const { db } = c.var;
  const body = await readBody(c, z.object({ decision: z.enum(["start_review", "request_info", "approve", "reject"]), note: optionalText(1000) }));
  const step = DECISIONS[body.decision];
  if (["request_info", "reject"].includes(body.decision) && body.note.length < 10) throw badRequest("Explain the decision so the seller knows what to do (at least 10 characters).");
  const store = await db.one<{ status: string; name: string; owner_id: string; email: string }>("SELECT s.status, s.name, s.owner_id, u.email FROM seller_stores s JOIN users u ON u.id = s.owner_id WHERE s.id = ?", storeId);
  if (!store) throw notFound("Application");
  if (store.owner_id === admin.id) throw conflict("Another administrator must review your own application.", "SELF_REVIEW");
  if (!(step.from as readonly string[]).includes(store.status)) throw conflict("This application already moved to another status. Refresh to see it.", "STALE_STATUS");
  const { policy } = await getSettings(db);
  const now = Date.now();
  const changed = await db.run("UPDATE seller_stores SET status = ?, status_reason = ?, approved_at = CASE WHEN ? = 'approved' THEN COALESCE(approved_at, ?) ELSE approved_at END, updated_at = ? WHERE id = ? AND status = ?", step.to, body.note, step.to, now, now, storeId, store.status);
  if (!changed) throw conflict("This application was just updated by someone else.", "STALE_STATUS");
  await db.batch([
    db.stmt("UPDATE seller_verifications SET reviewed_at = ?, reviewed_by = ?, purge_after = ?, updated_at = ? WHERE store_id = ?", now, admin.id, step.to === "rejected" ? now + policy.kycRetentionDaysAfterRejection * 86_400_000 : null, now, storeId),
    db.stmt("INSERT INTO verification_events (id, store_id, actor_id, event, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("vev"), storeId, admin.id, step.event, store.status, step.to, body.note, now),
    ...(step.to === "approved" ? [db.stmt("INSERT INTO seller_payment_methods (id, store_id, method, account_type, requires_reference, is_enabled, created_at, updated_at) VALUES (?, ?, 'cod', 'none', 0, 1, ?, ?) ON CONFLICT DO NOTHING", newId("spm"), storeId, now, now)] : []),
    ...(step.to === "under_review" ? [] : [notifyStmt(db, store.owner_id, "seller", { kind: "verification", title: step.event, body: body.note || "You can now add delivery zones and list products.", link: "/seller/verification" })]),
    auditStmt(c, `verification.${body.decision}`, "verification", storeId, `${store.name}: ${step.event}${body.note ? `. ${body.note}` : ""}`),
  ]);
  if (step.to === "approved") await recomputeSellers(db, [storeId], "Store approved", admin.id);
  if (step.to !== "under_review") background(c, () => sendEmail(c, store.email, store.name, "verificationUpdate", templates.verificationUpdate(store.name, step.event, body.note || "Your store is approved. Add a delivery zone, then publish your first product.")));
  return c.json({ status: step.to });
});
people.post("/verification/:id/purge", async (c) => {
  const admin = requirePermission(c, "kyc.view");
  const storeId = c.req.param("id");
  const store = await c.var.db.one<{ status: string }>("SELECT status FROM seller_stores WHERE id = ?", storeId);
  if (!store) throw notFound("Application");
  if (!["rejected", "suspended", "draft"].includes(store.status)) throw conflict("Identity data can only be deleted for rejected, suspended or abandoned applications.");
  await purgeIdentity(c, storeId, "Deleted by an administrator", admin.id);
  await c.var.db.batch([auditStmt(c, "kyc.purged", "verification", storeId, "Identity data deleted")]);
  return c.json({ ok: true });
});

// ----------------------------------------------------------------- ranking

people.get("/ranking/config", async (c) => {
  requirePermission(c, "ranking.manage");
  return c.json({ version: RANKING_VERSION, settings: (await getSettings(c.var.db)).ranking, defaults: DEFAULT_SETTINGS.ranking });
});
const weight = z.number().min(0).max(100);
people.put("/ranking/config", async (c) => {
  const admin = requirePermission(c, "ranking.manage");
  const body = await readBody(c, z.object({
    seller: z.record(z.string(), weight).optional(), product: z.record(z.string(), weight).optional(), search: z.record(z.string(), weight).optional(), trending: z.object({ view: weight, cartAdd: weight, order: weight, halfLifeDays: z.number().min(1).max(60), windowDays: z.number().int().min(1).max(60) }).partial().optional(), lowSellerPenaltyBelow: weight.optional(),
  }));
  const current = (await getSettings(c.var.db)).ranking;
  await saveSettings(c.var.db, "ranking", { ...body, seller: { ...current.seller, ...body.seller }, product: { ...current.product, ...body.product }, search: { ...current.search, ...body.search }, trending: { ...current.trending, ...body.trending } } as Partial<RankingSettings>, admin.id);
  await c.var.db.batch([auditStmt(c, "ranking.config", "settings", "ranking", "Ranking weights changed", body)]);
  return c.json({ ok: true });
});
people.get("/ranking/:kind", async (c) => {
  requirePermission(c, "ranking.manage");
  const q = c.req.query();
  const p = readPage(q, 20, 50);
  const seller = c.req.param("kind") === "sellers";
  const params = q.q ? [likeTerm(q.q)] : [];
  const from = seller ? `FROM seller_rankings r JOIN seller_stores s ON s.id = r.store_id WHERE s.status = 'approved' ${q.q ? "AND s.name LIKE ? ESCAPE '\\'" : ""}` : `FROM product_rankings r JOIN products p ON p.id = r.product_id JOIN seller_stores s ON s.id = p.store_id WHERE p.status = 'published' ${q.q ? "AND p.name LIKE ? ESCAPE '\\'" : ""}`;
  const [rows, count] = await c.var.db.many<[{ breakdown: string }, { n: number }]>(
    c.var.db.stmt(`SELECT ${seller ? "s.id, s.name, s.slug, r.tier, r.confidence, r.completed_orders completed" : "p.id, p.name, p.slug, s.name storeName, r.trending_score trending, r.completed_units completed"}, r.score, r.version, r.breakdown, r.override_points overridePoints, r.override_reason overrideReason, r.baseline_at baselineAt, r.computed_at computedAt ${from} ORDER BY r.score DESC, 1 LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params),
  );
  return c.json(paged(rows.map((r) => ({ ...r, breakdown: JSON.parse(r.breakdown) as unknown })), count[0]?.n ?? 0, p));
});
people.get("/ranking/:kind/:id/history", async (c) => {
  requirePermission(c, "ranking.manage");
  const seller = c.req.param("kind") === "sellers";
  return c.json(await c.var.db.all(`SELECT h.id, h.version, h.score, h.reason, h.created_at createdAt, u.full_name actor FROM ${seller ? "seller_ranking_history" : "product_ranking_history"} h LEFT JOIN users u ON u.id = h.actor_id WHERE h.${seller ? "store_id" : "product_id"} = ? ORDER BY h.created_at DESC, h.rowid DESC LIMIT 60`, c.req.param("id")));
});
people.post("/ranking/recalculate", async (c) => {
  const admin = requirePermission(c, "ranking.manage");
  const { after } = await readBody(c, z.object({ after: z.number().int().min(0).default(0) }));
  const { db } = c.var;
  // Sellers first, because product scores depend on them. The client repeats the call until `next` is null.
  if (after === 0) {
    const stores = await db.all<{ id: string }>("SELECT id FROM seller_stores WHERE status = 'approved'");
    for (let i = 0; i < stores.length; i += 100) await recomputeSellers(db, stores.slice(i, i + 100).map((s) => s.id), "Recalculated by administrator", admin.id);
    await db.batch([auditStmt(c, "ranking.recalculated", "ranking", "all", "Recalculated every score")]);
  }
  const rows = await db.all<{ id: string; seq: number }>("SELECT id, seq FROM products WHERE status = 'published' AND seq > ? ORDER BY seq LIMIT 200", after);
  await recomputeProducts(db, rows.map((r) => r.id), "Recalculated by administrator", admin.id);
  return c.json({ processed: rows.length, next: rows.length === 200 ? rows.at(-1)!.seq : null });
});
const rankTarget = async (c: Ctx): Promise<{ kind: "seller" | "product"; id: string; name: string }> => {
  const kind = c.req.param("kind") === "sellers" ? "seller" : "product";
  const row = await c.var.db.one<{ name: string }>(kind === "seller" ? "SELECT name FROM seller_stores WHERE id = ?" : "SELECT name FROM products WHERE id = ?", c.req.param("id")!);
  if (!row) throw notFound(kind === "seller" ? "Seller" : "Product");
  return { kind, id: c.req.param("id")!, name: row.name };
};
people.post("/ranking/:kind/:id/reset", async (c) => {
  const admin = requirePermission(c, "ranking.manage");
  const t = await rankTarget(c);
  await resetRanking(c.var.db, t.kind, t.id, admin.id);
  await c.var.db.batch([auditStmt(c, "ranking.reset", t.kind, t.id, `Ranking reset for ${t.name}`)]);
  return c.json({ ok: true });
});
people.put("/ranking/:kind/:id/override", async (c) => {
  const admin = requirePermission(c, "ranking.manage");
  const t = await rankTarget(c);
  const body = await readBody(c, z.object({ points: z.number().min(-50).max(50).refine((v) => v !== 0, "Enter a value other than zero."), reason: text("Reason", 5, 300) }));
  await setOverride(c.var.db, t.kind, t.id, body.points, body.reason, admin.id);
  await c.var.db.batch([auditStmt(c, "ranking.override", t.kind, t.id, `${t.name}: ${body.points > 0 ? "+" : ""}${body.points}. ${body.reason}`)]);
  return c.json({ ok: true });
});
people.delete("/ranking/:kind/:id/override", async (c) => {
  const admin = requirePermission(c, "ranking.manage");
  const t = await rankTarget(c);
  await setOverride(c.var.db, t.kind, t.id, null, "", admin.id);
  await c.var.db.batch([auditStmt(c, "ranking.override_removed", t.kind, t.id, `Manual adjustment removed for ${t.name}`)]);
  return c.json({ ok: true });
});

import { Hono } from "hono";
import { REPORT_REASONS, TICKET_CATEGORY_LABEL, TICKET_STATUS_LABEL, type TicketStatus } from "../../shared/domain";
import type { AppEnv, Ctx } from "../env";
import { newId, randomCode } from "../lib/crypto";
import { background, sendEmail, templates } from "../lib/email";
import { badRequest, conflict, forbidden, isConstraintError, notFound } from "../lib/errors";
import { assertOwnAssets, authorizeUpload, mediaUrl, servePrivateAsset, storeAsset, type UploadPurpose } from "../lib/media";
import { notifyAdminsStmt, notifyStmt } from "../lib/notify";
import { limit } from "../lib/ratelimit";
import { requireUser } from "../lib/session";
import { email, id, optionalText, readBody, text, z } from "../lib/validate";

export const interaction = new Hono<AppEnv>();

interaction.post("/uploads", async (c) => {
  const user = requireUser(c);
  await limit(c, "upload", user.id);
  const form = await c.req.parseBody();
  const purpose = z.enum(["product", "store", "review", "banner", "brand", "delivery_proof", "evidence"]).safeParse(form.purpose);
  if (!purpose.success) throw badRequest("Unknown upload type.");
  authorizeUpload(c, purpose.data as UploadPurpose);
  return c.json(await storeAsset(c, purpose.data as UploadPurpose, form.file, form.thumb), 201);
});

// ---------------------------------------------------------------- messages

interface Conversation { id: string; buyer_id: string; store_id: string; blocked_by: string | null; owner_id: string; store_name: string; buyer_name: string; store_status: string }
type Side = "buyer" | "seller";

/** Resolves the conversation only for its two participants. */
async function participant(c: Ctx): Promise<{ conv: Conversation; side: Side }> {
  const user = requireUser(c);
  const conv = await c.var.db.one<Conversation>(
    "SELECT k.id, k.buyer_id, k.store_id, k.blocked_by, s.owner_id, s.name store_name, s.status store_status, u.full_name buyer_name FROM conversations k JOIN seller_stores s ON s.id = k.store_id JOIN users u ON u.id = k.buyer_id WHERE k.id = ? AND (k.buyer_id = ? OR s.owner_id = ?)",
    c.req.param("id")!, user.id, user.id);
  if (!conv) throw notFound("Conversation");
  return { conv, side: conv.buyer_id === user.id ? "buyer" : "seller" };
}

interaction.get("/conversations", async (c) => {
  const user = requireUser(c);
  const seller = c.req.query("side") === "seller";
  if (seller && !user.storeId) throw forbidden("Create a store first.");
  return c.json(await c.var.db.all(
    `SELECT k.id, ${seller ? "u.full_name" : "s.name"} title, ${seller ? "''" : "s.slug"} storeSlug, ${seller ? "k.seller_unread" : "k.buyer_unread"} unread, k.last_message lastMessage, k.last_message_at lastMessageAt, k.blocked_by blockedBy
     FROM conversations k JOIN seller_stores s ON s.id = k.store_id JOIN users u ON u.id = k.buyer_id WHERE ${seller ? "k.store_id = ?" : "k.buyer_id = ?"} ORDER BY k.last_message_at DESC LIMIT 100`, seller ? user.storeId : user.id));
});

const messageBody = z.object({ body: text("Message", 1, 2000), productId: id.nullish(), invoiceId: z.string().max(30).nullish() });

async function sendMessage(c: Ctx, conv: Conversation, side: Side, input: z.output<typeof messageBody>): Promise<void> {
  const { db } = c.var;
  const user = requireUser(c);
  if (conv.blocked_by) throw forbidden("This conversation is blocked, so new messages cannot be sent.", "BLOCKED");
  if (side === "buyer" && conv.store_status !== "approved") throw forbidden("This store is not available right now.");
  // References must belong to this pair of participants.
  const product = input.productId ? await db.one<{ id: string }>("SELECT id FROM products WHERE id = ? AND store_id = ?", input.productId, conv.store_id) : null;
  const order = input.invoiceId ? await db.one<{ id: string }>("SELECT o.id FROM orders o JOIN invoices i ON i.order_id = o.id WHERE i.id = ? AND o.store_id = ? AND o.user_id = ?", input.invoiceId.toUpperCase(), conv.store_id, conv.buyer_id) : null;
  const now = Date.now();
  const other = side === "buyer" ? conv.owner_id : conv.buyer_id;
  const link = side === "buyer" ? `/seller/messages/${conv.id}` : `/account/messages/${conv.id}`;
  await db.batch([
    db.stmt("INSERT INTO conversation_messages (id, conversation_id, sender_id, sender_side, body, product_id, order_id, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("msg"), conv.id, user.id, side, input.body, product?.id ?? null, order?.id ?? null, now),
    db.stmt(`UPDATE conversations SET last_message = ?, last_message_at = ?, ${side === "buyer" ? "seller_unread = seller_unread + 1" : "buyer_unread = buyer_unread + 1"} WHERE id = ?`, input.body.slice(0, 140), now, conv.id),
    // One unread notification per conversation is enough.
    db.stmt("DELETE FROM notifications WHERE user_id = ? AND kind = 'message' AND link = ? AND read_at IS NULL", other, link),
    notifyStmt(db, other, side === "buyer" ? "seller" : "customer", { kind: "message", title: `New message from ${side === "buyer" ? conv.buyer_name : conv.store_name}`, body: input.body.slice(0, 160), link }),
  ]);
}

interaction.post("/conversations", async (c) => {
  const user = requireUser(c);
  await limit(c, "message", user.id);
  const body = await readBody(c, messageBody.extend({ storeId: id }));
  const store = await c.var.db.one<{ owner_id: string }>("SELECT owner_id FROM seller_stores WHERE id = ? AND status = 'approved'", body.storeId);
  if (!store) throw notFound("Store");
  if (store.owner_id === user.id) throw badRequest("You cannot message your own store.");
  const now = Date.now();
  await c.var.db.run("INSERT INTO conversations (id, buyer_id, store_id, last_message_at, created_at) VALUES (?,?,?,?,?) ON CONFLICT (buyer_id, store_id) DO NOTHING", newId("cnv"), user.id, body.storeId, now, now);
  const conv = (await c.var.db.one<Conversation>("SELECT k.id, k.buyer_id, k.store_id, k.blocked_by, s.owner_id, s.name store_name, s.status store_status, u.full_name buyer_name FROM conversations k JOIN seller_stores s ON s.id = k.store_id JOIN users u ON u.id = k.buyer_id WHERE k.buyer_id = ? AND k.store_id = ?", user.id, body.storeId))!;
  await sendMessage(c, conv, "buyer", body);
  return c.json({ id: conv.id }, 201);
});

interaction.get("/conversations/:id", async (c) => {
  const { conv, side } = await participant(c);
  const before = Number(c.req.query("before")) || Number.MAX_SAFE_INTEGER;
  const messages = await c.var.db.all<Record<string, unknown> & { image_key: string | null }>(
    `SELECT m.seq, m.id, m.sender_side side, m.body, m.created_at createdAt, p.name productName, p.slug productSlug, p.price_minor productPrice, COALESCE(a.thumb_key, a.object_key) image_key, i.id invoiceId, m.order_id orderId
     FROM conversation_messages m LEFT JOIN products p ON p.id = m.product_id LEFT JOIN media_assets a ON a.id = p.primary_image_id LEFT JOIN invoices i ON i.order_id = m.order_id
     WHERE m.conversation_id = ? AND m.seq < ? ORDER BY m.seq DESC LIMIT 50`, conv.id, before);
  await c.var.db.batch([
    c.var.db.stmt(`UPDATE conversations SET ${side}_unread = 0 WHERE id = ? AND ${side}_unread > 0`, conv.id),
    c.var.db.stmt("UPDATE notifications SET read_at = ? WHERE user_id = ? AND kind = 'message' AND link LIKE ? AND read_at IS NULL", Date.now(), requireUser(c).id, `%/messages/${conv.id}`),
  ]);
  return c.json({ id: conv.id, side, title: side === "buyer" ? conv.store_name : conv.buyer_name, blockedBy: conv.blocked_by, hasMore: messages.length === 50, messages: messages.reverse().map(({ image_key, ...m }) => ({ ...m, productImage: mediaUrl(image_key) })) });
});
interaction.post("/conversations/:id/messages", async (c) => {
  await limit(c, "message", requireUser(c).id);
  const { conv, side } = await participant(c);
  await sendMessage(c, conv, side, await readBody(c, messageBody));
  return c.json({ ok: true }, 201);
});
interaction.post("/conversations/:id/block", async (c) => {
  const { conv, side } = await participant(c);
  const { blocked } = await readBody(c, z.object({ blocked: z.boolean() }));
  if (!blocked && conv.blocked_by !== side) throw forbidden("Only the person who blocked this conversation can unblock it.");
  if (blocked && conv.blocked_by) throw conflict("This conversation is already blocked.");
  await c.var.db.run("UPDATE conversations SET blocked_by = ? WHERE id = ?", blocked ? side : null, conv.id);
  return c.json({ ok: true });
});

// ----------------------------------------------------------------- reports

const REPORT_TARGETS: Record<string, string> = {
  product: "SELECT id, store_id, name label FROM products WHERE id = ?1",
  store: "SELECT id, id store_id, name label FROM seller_stores WHERE id = ?1",
  review: "SELECT id, NULL store_id, 'Review' label FROM product_reviews WHERE id = ?1",
  question: "SELECT id, NULL store_id, 'Comment' label FROM product_questions WHERE id = ?1",
  conversation: "SELECT k.id, CASE WHEN k.buyer_id = ?2 THEN k.store_id END store_id, 'Conversation' label FROM conversations k JOIN seller_stores s ON s.id = k.store_id WHERE k.id = ?1 AND (k.buyer_id = ?2 OR s.owner_id = ?2)",
};
interaction.post("/reports", async (c) => {
  const user = requireUser(c);
  await limit(c, "post", user.id);
  const body = await readBody(c, z.object({ targetType: z.enum(["product", "store", "review", "question", "conversation"]), targetId: id, reason: z.enum(Object.keys(REPORT_REASONS) as [string, ...string[]]), details: optionalText(1000) }));
  const params = body.targetType === "conversation" ? [body.targetId, user.id] : [body.targetId];
  const target = await c.var.db.one<{ id: string; store_id: string | null; label: string }>(REPORT_TARGETS[body.targetType]!, ...params);
  if (!target) throw notFound("Reported item");
  try {
    await c.var.db.batch([
      c.var.db.stmt("INSERT INTO content_reports (id, reporter_id, target_type, target_id, store_id, reason, details, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("rpt"), user.id, body.targetType, body.targetId, target.store_id, body.reason, body.details, Date.now()),
      notifyAdminsStmt(c.var.db, "reports.manage", { kind: "report", title: `Reported ${body.targetType}: ${target.label}`, body: REPORT_REASONS[body.reason], link: "/admin/reports" }),
    ]);
  } catch (err) {
    if (isConstraintError(err, "content_reports")) throw conflict("You already reported this. Our team is reviewing it.");
    throw err;
  }
  return c.json({ ok: true }, 201);
});

// ----------------------------------------------------------------- support

export const TICKET_LIST = `SELECT t.id, t.number, t.category, t.subject, t.status, t.priority, t.outcome, t.created_at createdAt, t.updated_at updatedAt, t.contact_name contactName, s.name storeName, i.id invoiceId, a.full_name assignee
  FROM support_tickets t LEFT JOIN seller_stores s ON s.id = t.store_id LEFT JOIN invoices i ON i.order_id = t.order_id LEFT JOIN users a ON a.id = t.assigned_to`;

/** Anyone can ask for help. Order links are only kept when the caller owns that order. */
interaction.post("/support/tickets", async (c) => {
  const { user, db } = c.var;
  const body = await readBody(c, z.object({ category: z.enum(Object.keys(TICKET_CATEGORY_LABEL) as [string, ...string[]]), subject: text("Subject", 5, 140), message: text("Message", 15, 4000), name: optionalText(100), email: email.optional(), invoiceId: z.string().trim().toUpperCase().max(30).nullish(), storeSlug: z.string().max(100).nullish(), returnId: id.nullish(), evidenceAssetId: id.nullish() }));
  const address = user?.email ?? body.email;
  const name = user?.fullName ?? body.name;
  if (!address || !name) throw badRequest("Enter your name and email so we can reply.", "VALIDATION");
  await limit(c, "ticket", address);
  const order = body.invoiceId && user ? await db.one<{ id: string; store_id: string }>("SELECT o.id, o.store_id FROM orders o JOIN invoices i ON i.order_id = o.id WHERE i.id = ? AND o.user_id = ?", body.invoiceId, user.id) : null;
  if (body.invoiceId && user && !order) throw badRequest("That invoice is not one of your orders.");
  const store = order ? { id: order.store_id } : body.storeSlug ? await db.one<{ id: string }>("SELECT id FROM seller_stores WHERE slug = ?", body.storeSlug) : null;
  const ret = body.returnId && order ? await db.one<{ id: string }>("SELECT id FROM return_requests WHERE id = ? AND order_id = ?", body.returnId, order.id) : null;
  if (body.evidenceAssetId) await assertOwnAssets(c, [body.evidenceAssetId], ["evidence"]);
  const now = Date.now();
  const ticketId = newId("tkt");
  const number = `SUP-${randomCode(7)}`;
  await db.batch([
    db.stmt("INSERT INTO support_tickets (id, number, user_id, contact_name, contact_email, category, subject, store_id, order_id, return_id, priority, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", ticketId, number, user?.id ?? null, name, address, body.category, body.subject, store?.id ?? null, order?.id ?? null, ret?.id ?? null, ["order_problem", "return_dispute", "payment"].includes(body.category) ? "high" : "normal", now, now),
    db.stmt("INSERT INTO support_messages (id, ticket_id, author_id, author_role, body, evidence_asset_id, created_at) VALUES (?,?,?,?,?,?,?)", newId("smg"), ticketId, user?.id ?? null, "customer", body.message, body.evidenceAssetId ?? null, now),
    ...(ret ? [db.stmt("UPDATE return_requests SET status = 'escalated', updated_at = ? WHERE id = ? AND status IN ('requested', 'approved', 'rejected')", now, ret.id)] : []),
    notifyAdminsStmt(db, "support.manage", { kind: "ticket", title: `New support request ${number}`, body: body.subject, link: `/admin/support/${ticketId}` }),
  ]);
  return c.json({ id: ticketId, number }, 201);
});

interaction.get("/support/tickets", async (c) => {
  const user = requireUser(c);
  const seller = c.req.query("side") === "seller";
  if (seller && !user.storeId) throw forbidden("Create a store first.");
  return c.json(await c.var.db.all(`${TICKET_LIST} WHERE ${seller ? "t.store_id = ? AND t.category IN ('order_problem', 'return_dispute', 'payment') AND t.order_id IS NOT NULL" : "t.user_id = ?"} ORDER BY t.updated_at DESC LIMIT 100`, seller ? user.storeId : user.id));
});

export interface TicketRow extends Record<string, unknown> { id: string; number: string; user_id: string | null; store_id: string | null; order_id: string | null; category: string; status: TicketStatus; contact_email: string; contact_name: string; subject: string; owner_id: string | null }
export const loadTicket = (c: Ctx, ticketId: string) => c.var.db.one<TicketRow>("SELECT t.*, s.name store_name, s.owner_id, i.id invoice_id, a.full_name assignee FROM support_tickets t LEFT JOIN seller_stores s ON s.id = t.store_id LEFT JOIN invoices i ON i.order_id = t.order_id LEFT JOIN users a ON a.id = t.assigned_to WHERE t.id = ?", ticketId);

/** Customers see their own tickets; sellers see order-related tickets about their store. */
async function ticketFor(c: Ctx): Promise<{ ticket: TicketRow; role: "customer" | "seller" }> {
  const user = requireUser(c);
  const ticket = await loadTicket(c, c.req.param("id")!);
  if (ticket?.user_id === user.id) return { ticket, role: "customer" };
  if (ticket?.owner_id === user.id && ticket.order_id && ["order_problem", "return_dispute", "payment"].includes(ticket.category)) return { ticket, role: "seller" };
  throw notFound("Support request");
}
export const ticketView = (t: TicketRow) => ({ id: t.id, number: t.number, category: t.category, subject: t.subject, status: t.status, priority: t.priority, outcome: t.outcome, resolution: t.resolution, storeName: t.store_name, invoiceId: t.invoice_id, orderId: t.order_id, contactName: t.contact_name, assignee: t.assignee, assignedTo: t.assigned_to, createdAt: t.created_at, updatedAt: t.updated_at });

export async function ticketMessages(c: Ctx, ticketId: string, withInternal: boolean) {
  return c.var.db.all(`SELECT m.id, m.author_role role, u.full_name author, m.body, m.is_internal isInternal, m.evidence_asset_id IS NOT NULL hasEvidence, m.created_at createdAt FROM support_messages m LEFT JOIN users u ON u.id = m.author_id WHERE m.ticket_id = ? ${withInternal ? "" : "AND m.is_internal = 0"} ORDER BY m.created_at, m.rowid`, ticketId);
}

interaction.get("/support/tickets/:id", async (c) => {
  const { ticket, role } = await ticketFor(c);
  return c.json({ ...ticketView(ticket), role, messages: await ticketMessages(c, ticket.id, false) });
});
interaction.post("/support/tickets/:id/messages", async (c) => {
  const user = requireUser(c);
  await limit(c, "message", user.id);
  const { ticket, role } = await ticketFor(c);
  if (ticket.status === "closed") throw conflict("This request is closed. Open a new one if you still need help.");
  const body = await readBody(c, z.object({ body: text("Message", 2, 4000), evidenceAssetId: id.nullish() }));
  if (body.evidenceAssetId) await assertOwnAssets(c, [body.evidenceAssetId], ["evidence"]);
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO support_messages (id, ticket_id, author_id, author_role, body, evidence_asset_id, created_at) VALUES (?,?,?,?,?,?,?)", newId("smg"), ticket.id, user.id, role, body.body, body.evidenceAssetId ?? null, now),
    c.var.db.stmt("UPDATE support_tickets SET status = CASE WHEN status IN ('waiting_customer', 'waiting_seller', 'resolved') THEN 'in_progress' ELSE status END, updated_at = ? WHERE id = ?", now, ticket.id),
    notifyAdminsStmt(c.var.db, "support.manage", { kind: "ticket", title: `Reply on ${ticket.number}`, body: body.body.slice(0, 160), link: `/admin/support/${ticket.id}` }),
  ]);
  return c.json({ ok: true }, 201);
});
interaction.get("/support/evidence/:messageId", async (c) => {
  const user = requireUser(c);
  const row = await c.var.db.one<{ evidence_asset_id: string | null }>(
    `SELECT m.evidence_asset_id FROM support_messages m JOIN support_tickets t ON t.id = m.ticket_id LEFT JOIN seller_stores s ON s.id = t.store_id
     WHERE m.id = ?1 AND m.is_internal = 0 AND (t.user_id = ?2 OR (s.owner_id = ?2 AND t.order_id IS NOT NULL) OR EXISTS (SELECT 1 FROM admin_members a JOIN admin_roles r ON r.id = a.role_id WHERE a.user_id = ?2 AND EXISTS (SELECT 1 FROM json_each(r.permissions) WHERE value IN ('*', 'support.manage'))))`,
    c.req.param("messageId"), user.id);
  return servePrivateAsset(c, row?.evidence_asset_id ?? null);
});

/** Staff-side updates tell the requester in-app and by email. */
export function tellTicketOwner(c: Ctx, t: TicketRow, line: string): void {
  background(c, async () => {
    const path = t.user_id ? `/account/support/${t.id}` : "/contact";
    if (t.user_id) await c.var.db.batch([notifyStmt(c.var.db, t.user_id, "customer", { kind: "ticket", title: `Update on ${t.number}`, body: line, link: path })]);
    await sendEmail(c, t.contact_email, t.contact_name, "ticketReply", templates.ticketReply(t.number, line, path));
  });
}
export const ticketStatusLabel = (s: TicketStatus): string => TICKET_STATUS_LABEL[s];

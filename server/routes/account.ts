import { Hono } from "hono";
import { DISTRICTS } from "../../shared/locations";
import type { AppEnv } from "../env";
import { hashPassword, newId, verifyPassword } from "../lib/crypto";
import { paged, readPage } from "../lib/db";
import { background, sendEmail, templates } from "../lib/email";
import { badRequest, notFound } from "../lib/errors";
import { mediaUrl } from "../lib/media";
import { limit } from "../lib/ratelimit";
import { requireUser } from "../lib/session";
import { deliveryAddress, optionalPhone, password, readBody, text, z } from "../lib/validate";
import { cardsByIds, STORE_CARD_SQL, toStoreCard, type StoreCardRow } from "../services/cards";

export const account = new Hono<AppEnv>();
account.use("*", async (c, next) => { requireUser(c); await next(); });

account.get("/overview", async (c) => {
  const user = requireUser(c);
  const [counts, recent, toReview] = await c.var.db.many<[Record<string, number>, Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt(
      `SELECT (SELECT COUNT(*) FROM orders WHERE user_id = ?1) orders, (SELECT COUNT(*) FROM orders WHERE user_id = ?1 AND status NOT IN ('delivered', 'cancelled', 'returned')) activeOrders,
              (SELECT COUNT(*) FROM wishlists WHERE user_id = ?1) wishlist, (SELECT COUNT(*) FROM store_followers WHERE user_id = ?1) following,
              (SELECT COUNT(*) FROM support_tickets WHERE user_id = ?1 AND status NOT IN ('resolved', 'closed')) openTickets, (SELECT COUNT(*) FROM user_addresses WHERE user_id = ?1) addresses`, user.id),
    c.var.db.stmt(`${ORDER_LIST} WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 4`, user.id),
    c.var.db.stmt(`${TO_REVIEW} LIMIT 4`, user.id),
  );
  return c.json({ counts: counts[0], recentOrders: recent.map(withImage), toReview: toReview.map(withImage) });
});

const withImage = ({ image_key, ...row }: Record<string, unknown>) => ({ ...row, image: mediaUrl(image_key as string | null) });
const ORDER_LIST = `SELECT o.id, i.id invoiceId, o.status, o.total_minor total, o.item_count itemCount, o.created_at createdAt, s.name storeName, s.slug storeSlug, p.method paymentMethod, p.status paymentStatus,
  (SELECT oi.product_name FROM order_items oi WHERE oi.order_id = o.id ORDER BY oi.id LIMIT 1) firstItem,
  (SELECT COALESCE(m.thumb_key, m.object_key) FROM order_items oi JOIN media_assets m ON m.id = oi.image_asset_id WHERE oi.order_id = o.id ORDER BY oi.id LIMIT 1) image_key
  FROM orders o JOIN invoices i ON i.order_id = o.id JOIN seller_stores s ON s.id = o.store_id JOIN payments p ON p.order_id = o.id`;
const TO_REVIEW = `SELECT i.id invoiceId, oi.product_id productId, oi.product_name name, p.slug, o.delivered_at deliveredAt, s.name storeName, (SELECT COALESCE(m.thumb_key, m.object_key) FROM media_assets m WHERE m.id = oi.image_asset_id) image_key
  FROM orders o JOIN invoices i ON i.order_id = o.id JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id JOIN seller_stores s ON s.id = o.store_id
  WHERE o.user_id = ? AND o.status = 'delivered' AND NOT EXISTS (SELECT 1 FROM product_reviews r WHERE r.order_id = o.id AND r.product_id = oi.product_id) GROUP BY o.id, oi.product_id ORDER BY o.delivered_at DESC`;

account.get("/orders", async (c) => {
  const user = requireUser(c);
  const p = readPage(c.req.query(), 10, 30);
  const group = c.req.query("status");
  const filter = group === "active" ? "AND o.status NOT IN ('delivered', 'cancelled', 'returned')" : group === "delivered" ? "AND o.status = 'delivered'" : group === "cancelled" ? "AND o.status IN ('cancelled', 'returned')" : "";
  const [rows, count] = await c.var.db.many<[Record<string, unknown>, { n: number }]>(
    c.var.db.stmt(`${ORDER_LIST} WHERE o.user_id = ? ${filter} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, user.id, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n FROM orders o WHERE o.user_id = ? ${filter}`, user.id),
  );
  return c.json(paged(rows.map(withImage), count[0]?.n ?? 0, p));
});

account.patch("/profile", async (c) => {
  const user = requireUser(c);
  const body = await readBody(c, z.object({ fullName: text("Full name", 2, 100), phone: optionalPhone, preferredDistrict: z.union([z.literal(""), z.enum(DISTRICTS as [string, ...string[]])]).default("") }));
  await c.var.db.run("UPDATE users SET full_name = ?, phone = ?, preferred_district = ?, updated_at = ? WHERE id = ?", body.fullName, body.phone || null, body.preferredDistrict || null, Date.now(), user.id);
  return c.json({ ok: true });
});

account.post("/password", async (c) => {
  const user = requireUser(c);
  await limit(c, "login", user.email);
  const body = await readBody(c, z.object({ currentPassword: z.string().min(1, "Enter your current password.").max(128), newPassword: password }));
  const row = await c.var.db.one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", user.id);
  if (!(await verifyPassword(row!.password_hash, body.currentPassword))) throw badRequest("Your current password is not correct.", "WRONG_PASSWORD");
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?", await hashPassword(c.env, body.newPassword), now, now, user.id),
    c.var.db.stmt("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL", now, user.id, user.sessionId),
  ]);
  background(c, () => sendEmail(c, user.email, user.fullName, "passwordChanged", templates.passwordChanged(user.fullName)));
  return c.json({ ok: true });
});

account.get("/sessions", async (c) => {
  const user = requireUser(c);
  const rows = await c.var.db.all<{ id: string }>("SELECT id, user_agent userAgent, created_at createdAt, last_seen_at lastSeenAt FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC LIMIT 30", user.id, Date.now());
  return c.json(rows.map((r) => ({ ...r, current: r.id === user.sessionId })));
});
account.delete("/sessions/:id", async (c) => {
  const user = requireUser(c);
  const target = c.req.param("id");
  const now = Date.now();
  if (target === "others") await c.var.db.run("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL", now, user.id, user.sessionId);
  else if (!(await c.var.db.run("UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL", now, target, user.id))) throw notFound("Session");
  return c.json({ ok: true });
});

// --------------------------------------------------------------- addresses

const ADDRESS = "id, label, full_name fullName, phone, address_line addressLine, district, area, postal_code postalCode, instructions, is_default isDefault";
const addressBody = z.object({ label: text("Label", 1, 40), isDefault: z.boolean().default(false), address: deliveryAddress });
account.get("/addresses", async (c) => c.json(await c.var.db.all(`SELECT ${ADDRESS} FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC`, requireUser(c).id)));
account.post("/addresses", async (c) => {
  const user = requireUser(c);
  const { label, isDefault, address: a } = await readBody(c, addressBody);
  const count = await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM user_addresses WHERE user_id = ?", user.id);
  if ((count?.n ?? 0) >= 15) throw badRequest("You can save up to 15 addresses.");
  const makeDefault = isDefault || !count?.n;
  const now = Date.now();
  await c.var.db.batch([
    ...(makeDefault ? [c.var.db.stmt("UPDATE user_addresses SET is_default = 0 WHERE user_id = ?", user.id)] : []),
    c.var.db.stmt("INSERT INTO user_addresses (id, user_id, label, full_name, phone, address_line, district, area, postal_code, instructions, is_default, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", newId("adr"), user.id, label, a.fullName, a.phone, a.addressLine, a.district, a.area, a.postalCode, a.instructions, makeDefault, now, now),
  ]);
  return c.json({ ok: true }, 201);
});
account.put("/addresses/:id", async (c) => {
  const user = requireUser(c);
  const { label, isDefault, address: a } = await readBody(c, addressBody);
  const changed = await c.var.db.run("UPDATE user_addresses SET label = ?, full_name = ?, phone = ?, address_line = ?, district = ?, area = ?, postal_code = ?, instructions = ?, updated_at = ? WHERE id = ? AND user_id = ?", label, a.fullName, a.phone, a.addressLine, a.district, a.area, a.postalCode, a.instructions, Date.now(), c.req.param("id"), user.id);
  if (!changed) throw notFound("Address");
  if (isDefault) await c.var.db.run("UPDATE user_addresses SET is_default = (id = ?) WHERE user_id = ?", c.req.param("id"), user.id);
  return c.json({ ok: true });
});
account.delete("/addresses/:id", async (c) => {
  if (!(await c.var.db.run("DELETE FROM user_addresses WHERE id = ? AND user_id = ?", c.req.param("id"), requireUser(c).id))) throw notFound("Address");
  return c.json({ ok: true });
});

// ------------------------------------------- wishlist, stores and reviews

account.get("/wishlist", async (c) => {
  const p = readPage(c.req.query(), 24, 48);
  const user = requireUser(c);
  const [rows, count] = await c.var.db.many<[{ product_id: string }, { n: number }]>(
    c.var.db.stmt("SELECT product_id FROM wishlists WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?", user.id, p.pageSize, p.offset), c.var.db.stmt("SELECT COUNT(*) n FROM wishlists WHERE user_id = ?", user.id));
  return c.json(paged(await cardsByIds(c.var.db, rows.map((r) => r.product_id)), count[0]?.n ?? 0, p));
});
account.put("/wishlist/:productId", async (c) => {
  if (!(await c.var.db.one("SELECT 1 FROM products WHERE id = ? AND status = 'published'", c.req.param("productId")))) throw notFound("Product");
  await c.var.db.run("INSERT INTO wishlists (user_id, product_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING", requireUser(c).id, c.req.param("productId"), Date.now());
  return c.json({ wished: true });
});
account.delete("/wishlist/:productId", async (c) => {
  await c.var.db.run("DELETE FROM wishlists WHERE user_id = ? AND product_id = ?", requireUser(c).id, c.req.param("productId"));
  return c.json({ wished: false });
});
account.get("/following", async (c) => c.json((await c.var.db.all<StoreCardRow>(`${STORE_CARD_SQL} JOIN store_followers f ON f.store_id = s.id WHERE f.user_id = ? AND s.status = 'approved' ORDER BY f.created_at DESC LIMIT 100`, requireUser(c).id)).map(toStoreCard)));
account.get("/reviews", async (c) => {
  const user = requireUser(c);
  const [written, pending] = await c.var.db.many<[Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt("SELECT r.id, r.rating, r.title, r.body, r.status, r.moderation_note moderationNote, r.seller_response sellerResponse, r.invoice_id invoiceId, r.created_at createdAt, p.name productName, p.slug productSlug FROM product_reviews r JOIN products p ON p.id = r.product_id WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 100", user.id),
    c.var.db.stmt(`${TO_REVIEW} LIMIT 50`, user.id),
  );
  return c.json({ written, pending: pending.map(withImage) });
});

// ----------------------------------------------------------- notifications

account.get("/notifications", async (c) => {
  const user = requireUser(c);
  const p = readPage(c.req.query(), 20, 50);
  const audience = c.req.query("audience") ?? "";
  const [rows, count] = await c.var.db.many<[Record<string, unknown>, { n: number }]>(
    c.var.db.stmt("SELECT id, audience, kind, title, body, link, read_at readAt, created_at createdAt FROM notifications WHERE user_id = ?1 AND (?2 = '' OR audience = ?2) ORDER BY created_at DESC, rowid DESC LIMIT ?3 OFFSET ?4", user.id, audience, p.pageSize, p.offset),
    c.var.db.stmt("SELECT COUNT(*) n FROM notifications WHERE user_id = ?1 AND (?2 = '' OR audience = ?2)", user.id, audience),
  );
  return c.json(paged(rows, count[0]?.n ?? 0, p));
});
account.post("/notifications/read", async (c) => {
  const body = await readBody(c, z.object({ ids: z.array(z.string().max(60)).max(100).optional(), audience: z.enum(["customer", "seller", "admin"]).optional() }));
  const user = requireUser(c);
  const now = Date.now();
  if (body.ids) await c.var.db.run("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (SELECT value FROM json_each(?))", now, user.id, JSON.stringify(body.ids));
  else await c.var.db.run("UPDATE notifications SET read_at = ?1 WHERE user_id = ?2 AND read_at IS NULL AND (?3 = '' OR audience = ?3)", now, user.id, body.audience ?? "");
  return c.json({ ok: true });
});

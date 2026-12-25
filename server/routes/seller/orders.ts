import { Hono } from "hono";
import { ORDER_STATUS_LABEL, RETURN_REASONS, RETURN_STATUS_LABEL, SELLER_CANCEL_REASONS, formatMoney, type OrderStatus, type PaymentStatus, type ReturnStatus } from "../../../shared/domain";
import type { AppEnv, Ctx } from "../../env";
import { newId } from "../../lib/crypto";
import { likeTerm, paged, readPage } from "../../lib/db";
import { background } from "../../lib/email";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { assertOwnAssets, mediaUrl, servePrivateAsset } from "../../lib/media";
import { requireStore } from "../../lib/session";
import { id, minor, optionalText, optionalUrl, readBody, text, z } from "../../lib/validate";
import { advanceOrder, cancelOrder, changePayment, eventStatement, orderCore, orderView, refreshAfterOrder, syncStockStatement, tellBuyer, type OrderCore } from "../../services/orders";

export const orders = new Hono<AppEnv>();

/** Suspended sellers keep access to the orders they already owe, but never to another store's. */
const ownOrder = (c: Ctx): Promise<OrderCore> => orderCore(c.var.db, "o.id = ? AND o.store_id = ?", c.req.param("id")!, requireStore(c).storeId);

export const ORDER_GROUPS: Record<string, string> = {
  new: "o.status = 'placed'", preparing: "o.status IN ('confirmed', 'processing', 'packed')", dispatch: "o.status = 'ready_for_dispatch'", transit: "o.status IN ('shipped', 'in_transit', 'out_for_delivery')", failed: "o.status = 'delivery_failed'",
  delivered: "o.status = 'delivered'", closed: "o.status IN ('cancelled', 'returned')", payment: "(p.status = 'awaiting_verification' OR (p.advance_minor > 0 AND p.advance_status IN ('pending', 'awaiting_verification'))) AND o.status <> 'cancelled'", returns: "EXISTS (SELECT 1 FROM return_requests r WHERE r.order_id = o.id AND r.status IN ('requested', 'approved', 'received', 'escalated'))", cancel_requests: "o.cancel_requested_at IS NOT NULL AND o.status <> 'cancelled'",
  delivery: "o.status IN ('packed', 'ready_for_dispatch', 'shipped', 'in_transit', 'out_for_delivery', 'delivery_failed')",
};

orders.get("/orders", async (c) => {
  const user = requireStore(c);
  const q = c.req.query();
  const p = readPage(q, 20, 50);
  const where = ["o.store_id = ?"];
  const params: (string | number)[] = [user.storeId];
  if (q.group && ORDER_GROUPS[q.group]) where.push(ORDER_GROUPS[q.group]!);
  if (q.method) { where.push("p.method = ?"); params.push(q.method); }
  if (q.district) { where.push("o.district = ?"); params.push(q.district); }
  if (Number(q.from)) { where.push("o.created_at >= ?"); params.push(Number(q.from)); }
  if (q.q) { where.push("(i.id LIKE ? ESCAPE '\\' OR o.customer_name LIKE ? ESCAPE '\\' OR o.customer_phone LIKE ? ESCAPE '\\')"); params.push(likeTerm(q.q), likeTerm(q.q), likeTerm(q.q)); }
  const from = `FROM orders o JOIN invoices i ON i.order_id = o.id JOIN payments p ON p.order_id = o.id JOIN shipments sh ON sh.order_id = o.id WHERE ${where.join(" AND ")}`;
  const counts = Object.entries(ORDER_GROUPS).map(([key, sql]) => `COALESCE(SUM(${sql}), 0) ${key}`).join(", ");
  const [rows, count, tabs] = await c.var.db.many<[Record<string, unknown>, { n: number }, Record<string, number>]>(
    c.var.db.stmt(
      `SELECT o.id, i.id invoiceId, o.status, o.is_new isNew, o.customer_name customerName, o.district, o.area, o.total_minor total, o.item_count itemCount, o.shipping_service service, o.created_at createdAt, o.cancel_requested_at cancelRequestedAt, p.method paymentMethod, p.status paymentStatus,
              sh.courier_name courierName, sh.tracking_number trackingNumber, (SELECT oi.product_name FROM order_items oi WHERE oi.order_id = o.id ORDER BY oi.id LIMIT 1) firstItem,
              (SELECT COALESCE(m.thumb_key, m.object_key) FROM order_items oi JOIN media_assets m ON m.id = oi.image_asset_id WHERE oi.order_id = o.id ORDER BY oi.id LIMIT 1) image_key ${from} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params),
    c.var.db.stmt(`SELECT COUNT(*) total, ${counts} FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.store_id = ?`, user.storeId),
  );
  return c.json({ ...paged(rows.map(({ image_key, ...r }) => ({ ...r, image: mediaUrl(image_key as string | null) })), count[0]?.n ?? 0, p), counts: tabs[0] });
});

orders.get("/orders/:id", async (c) => {
  const o = await ownOrder(c);
  await c.var.db.run("UPDATE orders SET is_new = 0 WHERE id = ? AND is_new = 1", o.id);
  return c.json(await orderView(c.var.db, o.id, "seller"));
});

orders.post("/orders/:id/status", async (c) => {
  const o = await ownOrder(c);
  const body = await readBody(c, z.object({ status: z.enum(Object.keys(ORDER_STATUS_LABEL) as [OrderStatus, ...OrderStatus[]]), note: optionalText(400), location: optionalText(120) }));
  await advanceOrder(c, o, body);
  return c.json(await orderView(c.var.db, o.id, "seller"));
});

/** The seller checks the buyer's cash-on-delivery advance: confirm it, or fail it for a corrected reference. */
orders.post("/orders/:id/advance", async (c) => {
  const o = await ownOrder(c);
  const body = await readBody(c, z.object({ decision: z.enum(["verified", "failed"]), note: optionalText(300) }));
  if ((o.advance_minor ?? 0) <= 0) throw conflict("This order has no advance payment.", "NO_ADVANCE");
  if (!["pending", "awaiting_verification"].includes(o.advance_status)) throw conflict("This advance payment was already decided.", "INVALID_TRANSITION");
  const now = Date.now();
  const heading = body.decision === "verified" ? "Advance payment confirmed" : "Advance payment needs attention";
  const changed = await c.var.db.run(
    "UPDATE payments SET advance_status = ?, advance_verified_by = ?, advance_verified_at = ?, updated_at = ? WHERE id = ? AND advance_minor > 0 AND advance_status IN ('pending', 'awaiting_verification')",
    body.decision, c.var.user!.id, body.decision === "verified" ? now : null, now, o.payment_id,
  );
  if (!changed) throw conflict("This order was just updated by someone else. Refresh to see the latest status.", "STALE_STATUS");
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO payment_events (id, payment_id, actor_type, actor_id, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("pev"), o.payment_id, "seller", c.var.user!.id, o.advance_status, body.decision, body.note || heading, now),
    eventStatement(c.var.db, o.id, "seller", c.var.user!.id, heading, o.advance_status, body.decision, body.note),
  ]);
  await tellBuyer(c, o, heading,
    body.decision === "verified" ? `The seller confirmed your advance of ${formatMoney(o.advance_minor)}. The order will be accepted next.`
      : `The advance of ${formatMoney(o.advance_minor)} could not be matched. Open the order page and submit the correct transaction ID.`,
    [["Advance", formatMoney(o.advance_minor)]]);
  return c.json(await orderView(c.var.db, o.id, "seller"));
});

orders.put("/orders/:id/shipment", async (c) => {
  const o = await ownOrder(c);
  if (["cancelled", "returned"].includes(o.status)) throw conflict("This order is closed.");
  const body = await readBody(c, z.object({ courierName: optionalText(80), trackingNumber: optionalText(80), trackingUrl: optionalUrl, dispatchNote: optionalText(400) }));
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("UPDATE shipments SET courier_name = ?, tracking_number = ?, tracking_url = ?, dispatch_note = ?, updated_at = ? WHERE id = ?", body.courierName, body.trackingNumber, body.trackingUrl, body.dispatchNote, now, o.shipment_id),
    eventStatement(c.var.db, o.id, "seller", c.var.user!.id, body.trackingNumber ? `Tracking number ${body.trackingNumber} added` : "Delivery details updated", null, null, body.courierName),
  ]);
  if (body.trackingNumber) background(c, () => tellBuyer(c, o, "Tracking details added", `${body.courierName || "The courier"} tracking number: ${body.trackingNumber}.`, [], false));
  return c.json(await orderView(c.var.db, o.id, "seller"));
});

orders.post("/orders/:id/payment", async (c) => {
  const o = await ownOrder(c);
  const body = await readBody(c, z.object({ status: z.enum(["verified", "failed", "refunded", "cod_collected"]), note: optionalText(300) }));
  await changePayment(c, o, body.status as PaymentStatus, body.note);
  return c.json(await orderView(c.var.db, o.id, "seller"));
});

orders.post("/orders/:id/cancel", async (c) => {
  const o = await ownOrder(c);
  const body = await readBody(c, z.object({ reasonCode: z.enum(["customer_request", ...Object.keys(SELLER_CANCEL_REASONS)]), note: optionalText(300) }));
  if (body.reasonCode === "customer_request" && !o.cancel_requested_at) throw badRequest("The customer has not asked to cancel this order.");
  await cancelOrder(c, o, { by: "seller", ...body });
  return c.json(await orderView(c.var.db, o.id, "seller"));
});
orders.post("/orders/:id/decline-cancellation", async (c) => {
  const o = await ownOrder(c);
  if (!o.cancel_requested_at) throw conflict("There is no cancellation request to decline.");
  const body = await readBody(c, z.object({ note: text("Reason", 5, 300) }));
  await c.var.db.batch([
    c.var.db.stmt("UPDATE orders SET cancel_requested_at = NULL, updated_at = ? WHERE id = ?", Date.now(), o.id),
    eventStatement(c.var.db, o.id, "seller", c.var.user!.id, "Cancellation declined", null, null, body.note),
  ]);
  background(c, () => tellBuyer(c, o, "Cancellation declined", body.note));
  return c.json(await orderView(c.var.db, o.id, "seller"));
});

orders.post("/orders/:id/proofs", async (c) => {
  const o = await ownOrder(c);
  if (!["shipped", "in_transit", "out_for_delivery", "delivered"].includes(o.status)) throw conflict("Proof of delivery can be added once the order is dispatched.", "INVALID_TRANSITION");
  const body = await readBody(c, z.object({ assetId: id.nullish(), recipientName: optionalText(100), note: optionalText(500), deliveredAt: z.number().int().positive().max(Date.now() + 60_000, "The delivery time cannot be in the future."), markDelivered: z.boolean().default(false) }));
  if (!body.assetId && !body.note) throw badRequest("Upload an image or document, or write a short delivery note.");
  await assertOwnAssets(c, [body.assetId], ["delivery_proof"]);
  const insert = c.var.db.stmt("INSERT INTO delivery_proofs (id, shipment_id, asset_id, recipient_name, note, delivered_at, submitted_by, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("prf"), o.shipment_id, body.assetId ?? null, body.recipientName, body.note, body.deliveredAt, c.var.user!.id, Date.now());
  if (body.markDelivered && o.status !== "delivered") await advanceOrder(c, o, { status: "delivered", note: "", location: "" }, [insert]);
  else await c.var.db.batch([insert, eventStatement(c.var.db, o.id, "seller", c.var.user!.id, "Proof of delivery added", null, null)]);
  return c.json(await orderView(c.var.db, o.id, "seller"));
});
orders.get("/orders/:id/proofs/:proofId", async (c) => {
  const o = await ownOrder(c);
  const row = await c.var.db.one<{ asset_id: string | null }>("SELECT asset_id FROM delivery_proofs WHERE id = ? AND shipment_id = ?", c.req.param("proofId"), o.shipment_id);
  return servePrivateAsset(c, row?.asset_id ?? null);
});

// ----------------------------------------------------------------- returns

interface ReturnRow { id: string; status: ReturnStatus; quantity: number; reason_code: string; variant_id: string; product_id: string; unit_price_minor: number; line_total_minor: number; evidence_asset_id: string | null }
const RETURN_STEPS: Record<string, ReturnStatus[]> = { approved: ["requested", "escalated"], rejected: ["requested"], received: ["approved"], refunded: ["received", "approved", "escalated"] };

/** Refunds never exceed what was paid for the item after the coupon was spread over the order. */
orders.post("/orders/:id/returns/:returnId", async (c) => {
  const o = await ownOrder(c);
  const { db } = c.var;
  const body = await readBody(c, z.object({ status: z.enum(["approved", "rejected", "received", "refunded"]), note: optionalText(500), refund: minor.optional(), restock: z.boolean().default(false) }));
  const r = await db.one<ReturnRow>("SELECT r.id, r.status, r.quantity, r.reason_code, r.evidence_asset_id, oi.variant_id, oi.product_id, oi.unit_price_minor, oi.line_total_minor FROM return_requests r JOIN order_items oi ON oi.id = r.order_item_id WHERE r.id = ? AND r.order_id = ?", c.req.param("returnId"), o.id);
  if (!r) throw notFound("Return request");
  if (!RETURN_STEPS[body.status]!.includes(r.status)) throw conflict(`A return that is "${RETURN_STATUS_LABEL[r.status]}" cannot become "${RETURN_STATUS_LABEL[body.status]}".`, "INVALID_TRANSITION");
  if (body.status === "rejected" && body.note.length < 5) throw badRequest("Explain why the return is rejected.");
  const money = (await db.one<{ subtotal_minor: number; discount_minor: number }>("SELECT subtotal_minor, discount_minor FROM orders WHERE id = ?", o.id))!;
  const paidForItem = Math.floor((r.unit_price_minor * r.quantity * (money.subtotal_minor - money.discount_minor)) / money.subtotal_minor);
  const refund = body.status === "refunded" ? body.refund ?? paidForItem : 0;
  if (refund > paidForItem) throw badRequest(`The refund cannot be more than ${formatMoney(paidForItem)} for this item.`);
  const settled = o.payment_status === "verified" || o.payment_status === "cod_collected";
  const now = Date.now();
  const fault = RETURN_REASONS[r.reason_code]?.sellerFault ?? false;
  const fullRefund = refund > 0 && o.refunded_minor + refund >= o.total_minor;
  await db.batch([
    db.stmt("UPDATE return_requests SET status = ?, seller_note = CASE WHEN ? = '' THEN seller_note ELSE ? END, refund_minor = ?, is_seller_fault = ?, updated_at = ? WHERE id = ? AND status = ?", body.status, body.note, body.note, refund, body.status === "refunded" ? fault : 0, now, r.id, r.status),
    eventStatement(db, o.id, "seller", c.var.user!.id, `Return: ${RETURN_STATUS_LABEL[body.status]}`, null, null, refund ? `Refund ${formatMoney(refund)}${body.note ? `. ${body.note}` : ""}` : body.note),
    ...(refund && settled ? [
      db.stmt("UPDATE payments SET refunded_minor = refunded_minor + ?, status = CASE WHEN ? THEN 'refunded' ELSE status END, updated_at = ? WHERE id = ?", refund, fullRefund, now, o.payment_id),
      db.stmt("INSERT INTO payment_events (id, payment_id, actor_type, actor_id, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("pev"), o.payment_id, "seller", c.var.user!.id, o.payment_status, fullRefund ? "refunded" : o.payment_status, `Refund recorded: ${formatMoney(refund)}`, now),
    ] : []),
    ...(body.status === "received" && body.restock ? [
      db.stmt("UPDATE product_inventory SET on_hand = on_hand + ?, updated_at = ? WHERE variant_id = ?", r.quantity, now, r.variant_id),
      db.stmt("INSERT INTO inventory_movements (id, variant_id, store_id, kind, on_hand_delta, order_id, actor_id, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("mov"), r.variant_id, o.store_id, "return_restocked", r.quantity, o.id, c.var.user!.id, now),
      syncStockStatement(db, "id = ?", r.product_id),
    ] : []),
  ]);
  background(c, async () => {
    await tellBuyer(c, o, `Return ${RETURN_STATUS_LABEL[body.status].toLowerCase()}`, refund ? `The seller recorded a refund of ${formatMoney(refund)}.${body.note ? ` ${body.note}` : ""}` : body.note || "Open your order for the next step.");
    if (body.status === "refunded") await refreshAfterOrder(db, o, `Return refunded on ${o.invoice_id}`);
  });
  return c.json(await orderView(db, o.id, "seller"));
});
orders.get("/orders/:id/returns/:returnId/evidence", async (c) => {
  const o = await ownOrder(c);
  const row = await c.var.db.one<{ evidence_asset_id: string | null }>("SELECT evidence_asset_id FROM return_requests WHERE id = ? AND order_id = ?", c.req.param("returnId"), o.id);
  return servePrivateAsset(c, row?.evidence_asset_id ?? null);
});

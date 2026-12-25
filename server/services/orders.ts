import { CUSTOMER_CANCEL_REASONS, ORDER_STATUS_LABEL, ORDER_TRANSITIONS, PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL, PAYMENT_TRANSITIONS, PRE_DISPATCH, SELLER_CANCEL_REASONS, formatMoney, type OrderStatus, type PaymentMethod, type PaymentStatus } from "../../shared/domain";
import type { Ctx } from "../env";
import { keyedHash, newId, randomCode } from "../lib/crypto";
import type { Db } from "../lib/db";
import { background, sendEmail, templates } from "../lib/email";
import { AppError, badRequest, conflict, isConstraintError, notFound } from "../lib/errors";
import { mediaUrl } from "../lib/media";
import { notifyStmt } from "../lib/notify";
import { emptyCartStatements, findCart, quoteCart } from "./cart";
import { CUSTOMER_USES_SQL } from "./pricing";
import { dayIndex, recomputeProducts, recomputeSellers } from "./ranking";

type ActorType = "customer" | "seller" | "admin" | "system";

export interface CheckoutInput {
  idempotencyKey: string; fullName: string; phone: string; email: string; addressLine: string; district: string; area: string; postalCode: string; instructions: string;
  service: "standard" | "express"; paymentMethod: PaymentMethod; transactionReference: string; senderNumber: string; expectedTotal: number;
  /** Cash-on-delivery advance: which of the seller's wallets pays it, and its transaction details. */
  advanceMethod: string; advanceReference: string; advanceSenderNumber: string;
}

/** Keeps the denormalised stock figure on the product in step with its variants. */
export const syncStockStatement = (db: Db, where: string, ...params: string[]): D1PreparedStatement =>
  db.stmt(
    `UPDATE products SET available_stock = COALESCE((SELECT SUM(MAX(i.on_hand - i.reserved, 0)) FROM product_variants v JOIN product_inventory i ON i.variant_id = v.id WHERE v.product_id = products.id AND v.is_active = 1), 0) WHERE ${where}`,
    ...params,
  );

const movementStatement = (db: Db, orderId: string, kind: string, onHand: -1 | 0 | 1, reserved: -1 | 0 | 1, actorId: string | null) =>
  db.stmt(
    `INSERT INTO inventory_movements (id, variant_id, store_id, kind, on_hand_delta, reserved_delta, order_id, actor_id, created_at)
     SELECT 'mov_' || lower(hex(randomblob(11))), variant_id, store_id, ?, quantity * ?, quantity * ?, order_id, ?, ? FROM order_items WHERE order_id = ?`,
    kind, onHand, reserved, actorId, Date.now(), orderId,
  );

const orderAccess = (c: Ctx, checkoutKey: string) => keyedHash(c.env, "order-access", checkoutKey);

export async function placeOrder(c: Ctx, input: CheckoutInput): Promise<{ invoiceId: string; accessToken: string | null; duplicate: boolean }> {
  const { db } = c.var;
  const user = c.var.user;
  const cart = await findCart(c);
  if (!cart) throw badRequest("Your cart is empty.", "CART_EMPTY");
  const checkoutKey = `${cart.id}:${input.idempotencyKey}`;
  const accessToken = user ? null : await orderAccess(c, checkoutKey);
  const findExisting = () => db.one<{ id: string }>("SELECT i.id FROM orders o JOIN invoices i ON i.order_id = o.id WHERE o.checkout_key = ?", checkoutKey);

  const earlier = await findExisting();
  if (earlier) return { invoiceId: earlier.id, accessToken, duplicate: true };

  const quote = await quoteCart(c, cart, { district: input.district, area: input.area, service: input.service, phone: input.phone });
  if (!quote.store || !quote.lines.length) throw badRequest("Your cart is empty.", "CART_EMPTY");
  if (quote.issues.length) throw conflict(quote.issues[0]!, "CART_ISSUES", { issues: quote.issues });
  if (quote.coupon?.error) throw conflict(quote.coupon.error, "COUPON_UNAVAILABLE");
  const shipping = quote.shipping.find((s) => s.service === input.service);
  if (!shipping) throw conflict("That delivery option is not available for this address.", "SHIPPING_UNAVAILABLE");
  if (input.expectedTotal !== quote.total) throw conflict("Prices or delivery charges changed. Review the updated total before ordering.", "TOTAL_CHANGED", { total: quote.total });

  const method = await db.one<{ account_type: string; account_name: string; account_number: string; instructions: string; requires_reference: number }>(
    "SELECT account_type, account_name, account_number, instructions, requires_reference FROM seller_payment_methods WHERE store_id = ? AND method = ? AND is_enabled = 1", quote.store.id, input.paymentMethod,
  );
  const isCod = input.paymentMethod === "cod";
  if (!method && !isCod) throw conflict("The seller does not accept this payment method right now.", "PAYMENT_METHOD_UNAVAILABLE");
  const reference = isCod ? "" : input.transactionReference;
  if (!isCod && method!.requires_reference && !reference) throw new AppError(422, "VALIDATION", "Enter the transaction ID from your payment app.", { fields: { transactionReference: "Enter the transaction ID from your payment app." } });
  if (reference) {
    const used = await db.one("SELECT 1 FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.transaction_reference = ? AND p.method = ? AND o.store_id = ? AND p.status <> 'failed'", reference, input.paymentMethod, quote.store.id);
    if (used) throw conflict("This transaction ID was already used for another order.", "REFERENCE_USED");
  }

  // The seller's cash-on-delivery advance: the delivery fee, or a custom amount capped at half the total.
  let advanceMinor = 0;
  let advanceMethod = "";
  let advanceReference = "";
  let advanceSenderNumber = "";
  let advanceStatus = "none";
  if (isCod) {
    const cfg = (await db.one<{ mode: string; minor: number }>("SELECT cod_advance_mode mode, cod_advance_minor minor FROM seller_stores WHERE id = ?", quote.store.id))!;
    const charged = cfg.mode === "delivery" ? shipping.fee : cfg.mode === "custom" ? Math.min(cfg.minor, Math.floor(quote.total / 2)) : 0;
    if (charged > 0) {
      if (!input.advanceMethod) throw new AppError(422, "VALIDATION", "Choose how to pay the advance.", { fields: { advanceMethod: "Choose one of the seller's payment methods." } });
      const advanceAccount = await db.one<{ requires_reference: number }>("SELECT requires_reference FROM seller_payment_methods WHERE store_id = ? AND method = ? AND is_enabled = 1", quote.store.id, input.advanceMethod);
      if (!advanceAccount) throw conflict("The seller does not accept this payment method for the advance.", "ADVANCE_METHOD_UNAVAILABLE");
      advanceReference = input.advanceReference.toUpperCase();
      if (advanceAccount.requires_reference && !advanceReference) throw new AppError(422, "VALIDATION", "Enter the transaction ID from your payment app.", { fields: { advanceReference: "Enter the transaction ID from your payment app." } });
      if (advanceReference) {
        const used = await db.one<{ n: number }>("SELECT COUNT(*) n FROM payments p JOIN orders o ON o.id = p.order_id WHERE (p.transaction_reference = ?1 OR p.advance_reference = ?1) AND o.store_id = ?2 AND p.status <> 'failed'", advanceReference, quote.store.id);
        if (used!.n) throw conflict("This transaction ID was already used for another order.", "REFERENCE_USED");
      }
      advanceMinor = charged;
      advanceMethod = input.advanceMethod;
      advanceSenderNumber = input.advanceSenderNumber;
      advanceStatus = advanceReference ? "awaiting_verification" : "pending";
    }
  }

  const now = Date.now();
  const orderId = newId("ord");
  const invoiceId = `INV-${new Date(now).toISOString().slice(2, 7).replace("-", "")}-${randomCode(8)}`;
  const paymentId = newId("pay");
  const paymentStatus: PaymentStatus = isCod ? "cod_pending" : reference ? "awaiting_verification" : "pending";
  const buyerKey = quote.buyerKey!;
  const seller = (await db.one<{ owner_id: string; email: string }>("SELECT s.owner_id, u.email FROM seller_stores s JOIN users u ON u.id = s.owner_id WHERE s.id = ?", quote.store.id))!;
  const itemsJson = JSON.stringify(quote.lines.map((l) => ({ id: newId("itm"), v: l.variantId, q: l.quantity, u: l.unitPrice, img: l.imageAssetId, n: l.variantName })));
  const accessHash = accessToken ? await keyedHash(c.env, "order-token", accessToken) : null;

  try {
    await db.batch([
      db.stmt(
        `INSERT INTO orders (id, store_id, user_id, buyer_key, guest_access_hash, cart_id, cart_version, checkout_key, customer_name, customer_phone, customer_email, address_line, district, area, postal_code,
           delivery_instructions, coupon_id, coupon_code, shipping_service, shipping_min_days, shipping_max_days, subtotal_minor, discount_minor, shipping_minor, total_minor, item_count, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        orderId, quote.store.id, user?.id ?? null, buyerKey, accessHash, cart.id, cart.version, checkoutKey, input.fullName, input.phone, input.email || user?.email || "", input.addressLine, input.district, input.area,
        input.postalCode, input.instructions, quote.coupon?.id ?? null, quote.coupon?.code ?? "", input.service, shipping.minDays, shipping.maxDays, quote.subtotal, quote.discount, shipping.fee, quote.total, quote.itemCount, now, now,
      ),
      // Re-reads price, status and ownership inside the transaction. A changed listing yields fewer rows.
      db.stmt(
        `INSERT INTO order_items (id, order_id, store_id, product_id, variant_id, product_name, variant_name, sku, image_asset_id, unit_price_minor, quantity, line_total_minor, is_returnable, warranty)
         SELECT j.value->>'id', ?, v.store_id, p.id, v.id, p.name, j.value->>'n', v.sku, j.value->>'img', COALESCE(v.sale_price_minor, v.price_minor), j.value->>'q', COALESCE(v.sale_price_minor, v.price_minor) * (j.value->>'q'), p.is_returnable, p.warranty
         FROM json_each(?) j JOIN product_variants v ON v.id = j.value->>'v' JOIN products p ON p.id = v.product_id JOIN seller_stores s ON s.id = v.store_id
         WHERE v.store_id = ? AND v.is_active = 1 AND p.status = 'published' AND s.status = 'approved' AND s.is_open = 1 AND COALESCE(v.sale_price_minor, v.price_minor) = j.value->>'u'`,
        orderId, itemsJson, quote.store.id,
      ),
      db.stmt("UPDATE orders SET items_verified = CASE WHEN subtotal_minor = (SELECT SUM(line_total_minor) FROM order_items WHERE order_id = orders.id) THEN 1 END WHERE id = ?", orderId),
      // CHECK (reserved <= on_hand) rejects the whole transaction when stock ran out.
      db.stmt("UPDATE product_inventory SET reserved = reserved + oi.quantity, updated_at = ? FROM order_items oi WHERE oi.order_id = ? AND product_inventory.variant_id = oi.variant_id", now, orderId),
      movementStatement(db, orderId, "order_reserved", 0, 1, user?.id ?? null),
      syncStockStatement(db, "id IN (SELECT product_id FROM order_items WHERE order_id = ?)", orderId),
      db.stmt("INSERT INTO invoices (id, order_id, store_id, user_id, total_minor, issued_at) VALUES (?,?,?,?,?,?)", invoiceId, orderId, quote.store.id, user?.id ?? null, quote.total, now),
      db.stmt(
        "INSERT INTO payments (id, order_id, method, status, amount_minor, account_snapshot, transaction_reference, sender_number, advance_minor, advance_method, advance_status, advance_reference, advance_sender_number, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        paymentId, orderId, input.paymentMethod, paymentStatus, quote.total,
        JSON.stringify(method && !isCod ? { accountType: method.account_type, accountName: method.account_name, accountNumber: method.account_number, instructions: method.instructions } : { instructions: method?.instructions ?? "" }),
        reference, isCod ? "" : input.senderNumber, advanceMinor, advanceMethod, advanceStatus, advanceReference, advanceSenderNumber, now, now,
      ),
      db.stmt("INSERT INTO payment_events (id, payment_id, actor_type, actor_id, to_status, note, created_at) VALUES (?,?,?,?,?,?,?)", newId("pev"), paymentId, "customer", user?.id ?? null, paymentStatus,
        advanceMinor > 0 ? `Cash on delivery selected, ${formatMoney(advanceMinor)} advance due` : isCod ? "Cash on delivery selected" : reference ? "Transaction ID submitted by the customer" : "Awaiting payment", now),
      db.stmt("INSERT INTO shipments (id, order_id, created_at, updated_at) VALUES (?,?,?,?)", newId("shp"), orderId, now, now),
      eventStatement(db, orderId, "customer", user?.id ?? null, "Order placed", null, "placed"),
      ...(quote.coupon ? [
        db.stmt(
          `INSERT INTO coupon_redemptions (id, coupon_id, order_id, buyer_key, use_number, discount_minor, created_at)
           SELECT ?, k.id, ?, ?, CASE WHEN k.is_active = 1 AND k.disabled_by_admin = 0 AND (k.per_customer_limit IS NULL OR ${CUSTOMER_USES_SQL} < k.per_customer_limit)
             THEN COALESCE((SELECT MAX(use_number) FROM coupon_redemptions x WHERE x.coupon_id = k.id AND x.buyer_key = ?), 0) + 1 END, ?, ?
           FROM coupons k WHERE k.id = ?`,
          newId("rdm"), orderId, buyerKey, buyerKey, input.phone, buyerKey, quote.discount, now, quote.coupon.id,
        ),
        db.stmt("UPDATE coupons SET used_count = used_count + 1, updated_at = ? WHERE id = ?", now, quote.coupon.id),
      ] : []),
      ...emptyCartStatements(c, cart.id),
      db.stmt(
        `INSERT INTO product_daily_stats (product_id, day, orders, units) SELECT product_id, ?, 1, SUM(quantity) FROM order_items WHERE order_id = ? GROUP BY product_id
         ON CONFLICT (product_id, day) DO UPDATE SET orders = orders + 1, units = units + excluded.units`, dayIndex(now), orderId),
      notifyStmt(db, seller.owner_id, "seller", { kind: "order_new", title: `New order ${invoiceId}`, body: `${quote.itemCount} item(s), ${formatMoney(quote.total)}, ${PAYMENT_METHOD_LABEL[input.paymentMethod]}${advanceMinor > 0 ? `, ${formatMoney(advanceMinor)} advance to verify` : ""}`, link: `/seller/orders/${orderId}` }),
      ...(user ? [notifyStmt(db, user.id, "customer", { kind: "order_placed", title: `Order ${invoiceId} received`, body: `${quote.store.name} will confirm it soon.`, link: `/orders/${invoiceId}` })] : []),
    ]);
  } catch (err) {
    if (isConstraintError(err, "orders.checkout_key") || isConstraintError(err, "orders.cart_id")) {
      const duplicate = await findExisting();
      if (duplicate) return { invoiceId: duplicate.id, accessToken, duplicate: true };
      throw conflict("This cart was already ordered. Check your orders before trying again.", "ALREADY_ORDERED");
    }
    if (isConstraintError(err, "reserved")) throw conflict("Another customer just bought the last of an item in your cart. Review your cart and try again.", "INSUFFICIENT_STOCK");
    if (isConstraintError(err, "items_verified")) throw conflict("An item in your cart just changed. Review your cart and try again.", "CART_CHANGED");
    if (isConstraintError(err, "use_number") || isConstraintError(err, "coupon") || isConstraintError(err, "used_count")) throw conflict("This coupon has reached its usage limit.", "COUPON_UNAVAILABLE");
    throw err;
  }

  const rows: [string, string][] = [["Store", quote.store.name], ["Items", String(quote.itemCount)], ["Subtotal", formatMoney(quote.subtotal)], ...(quote.discount ? [["Coupon", `- ${formatMoney(quote.discount)}`] as [string, string]] : []), ["Delivery", formatMoney(shipping.fee)], ...(advanceMinor ? [["Advance now", formatMoney(advanceMinor)] as [string, string]] : []), ["Total", formatMoney(quote.total)], ["Payment", PAYMENT_METHOD_LABEL[input.paymentMethod]]];
  background(c, async () => {
    const to = input.email || user?.email;
    if (to) await sendEmail(c, to, input.fullName, "orderPlaced", templates.orderPlaced(input.fullName, invoiceId, rows, orderPath(invoiceId, accessToken)), { email: seller.email, name: quote.store!.name });
    await sendEmail(c, seller.email, quote.store!.name, "newOrder", templates.newOrder(quote.store!.name, invoiceId, rows, `/seller/orders/${orderId}`), to ? { email: to, name: input.fullName } : undefined);
    await alertLowStock(db, orderId, seller.owner_id);
  });
  return { invoiceId, accessToken, duplicate: false };
}

const orderPath = (invoiceId: string, token: string | null): string => `/orders/${invoiceId}${token ? `?token=${token}` : ""}`;

async function alertLowStock(db: Db, orderId: string, ownerId: string): Promise<void> {
  const low = await db.all<{ name: string; remaining: number }>(
    "SELECT p.name || CASE WHEN p.variant_count > 1 THEN ' (' || v.name || ')' ELSE '' END name, i.on_hand - i.reserved remaining FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id JOIN products p ON p.id = v.product_id JOIN product_inventory i ON i.variant_id = v.id WHERE oi.order_id = ? AND i.on_hand - i.reserved <= i.low_stock_threshold", orderId,
  );
  await db.batch(low.map((l) => notifyStmt(db, ownerId, "seller", { kind: "stock_low", title: l.remaining > 0 ? `Low stock: ${l.name}` : `Out of stock: ${l.name}`, body: l.remaining > 0 ? `${l.remaining} left.` : "Customers cannot order it until you add stock.", link: "/seller/inventory" })));
}

export const eventStatement = (db: Db, orderId: string, actorType: ActorType, actorId: string | null, event: string, from: string | null, to: string | null, note = "", isPublic = true): D1PreparedStatement =>
  db.stmt("INSERT INTO order_events (id, order_id, actor_type, actor_id, event, from_status, to_status, note, is_public, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", newId("oev"), orderId, actorType, actorId, event, from, to, note, isPublic, Date.now());

/** Fails the transaction when the row is no longer in the expected state. */
const guardStatus = (db: Db, table: "orders" | "payments", id: string, from: string, to: string): D1PreparedStatement =>
  db.stmt(`UPDATE ${table} SET status = CASE WHEN status = ? THEN ? END, updated_at = ? WHERE id = ?`, from, to, Date.now(), id);

async function guarded(db: Db, statements: D1PreparedStatement[]): Promise<void> {
  try {
    await db.batch(statements);
  } catch (err) {
    if (isConstraintError(err, ".status")) throw conflict("This order was just updated by someone else. Refresh to see the latest status.", "STALE_STATUS");
    throw err;
  }
}

export interface OrderCore {
  id: string; store_id: string; user_id: string | null; status: OrderStatus; customer_name: string; customer_email: string; checkout_key: string; total_minor: number; cancel_requested_at: number | null;
  delivered_at: number | null; invoice_id: string; payment_id: string; payment_method: PaymentMethod; payment_status: PaymentStatus; refunded_minor: number; shipment_id: string; store_name: string; owner_id: string; seller_email: string; return_window_days: number;
  advance_minor: number; advance_status: string;
}
export async function orderCore(db: Db, where: string, ...params: string[]): Promise<OrderCore> {
  const row = await db.one<OrderCore>(
    `SELECT o.id, o.store_id, o.user_id, o.status, o.customer_name, o.customer_email, o.checkout_key, o.total_minor, o.cancel_requested_at, o.delivered_at, i.id invoice_id, p.id payment_id, p.method payment_method,
            p.status payment_status, p.refunded_minor, p.advance_minor, p.advance_status, sh.id shipment_id, s.name store_name, s.owner_id, u.email seller_email, s.return_window_days
     FROM orders o JOIN invoices i ON i.order_id = o.id JOIN payments p ON p.order_id = o.id JOIN shipments sh ON sh.order_id = o.id JOIN seller_stores s ON s.id = o.store_id JOIN users u ON u.id = s.owner_id WHERE ${where}`, ...params,
  );
  if (!row) throw notFound("Order");
  return row;
}

/** Tells the buyer in-app when they have an account, and by email when an address is known. */
export async function tellBuyer(c: Ctx, o: OrderCore, heading: string, line: string, rows: [string, string][] = [], emailToo = true): Promise<void> {
  const token = o.user_id ? null : await orderAccess(c, o.checkout_key);
  if (o.user_id) await c.var.db.batch([notifyStmt(c.var.db, o.user_id, "customer", { kind: "order_update", title: `${heading}: ${o.invoice_id}`, body: line, link: `/orders/${o.invoice_id}` })]);
  if (emailToo && o.customer_email) await sendEmail(c, o.customer_email, o.customer_name, "orderUpdate", templates.orderUpdate(o.customer_name, o.invoice_id, heading, line, rows, orderPath(o.invoice_id, token)), { email: o.seller_email, name: o.store_name });
}

export async function refreshAfterOrder(db: Db, o: { id: string; store_id: string }, reason: string): Promise<void> {
  await recomputeSellers(db, [o.store_id], reason);
  const items = await db.all<{ product_id: string }>("SELECT DISTINCT product_id FROM order_items WHERE order_id = ?", o.id);
  await recomputeProducts(db, items.map((i) => i.product_id), reason);
}

const STATUS_MESSAGE: Partial<Record<OrderStatus, string>> = {
  confirmed: "The seller accepted your order.", processing: "The seller is preparing your order.", packed: "Your order is packed.", ready_for_dispatch: "Your order is ready to be handed to the courier.", shipped: "Your order is on its way.",
  in_transit: "Your order is in transit.", out_for_delivery: "Your order will reach you today.", delivered: "Your order was delivered.", delivery_failed: "The delivery attempt failed. The seller will contact you.", returned: "Your order was returned to the seller.",
};
const EMAIL_STATUSES: OrderStatus[] = ["confirmed", "shipped", "out_for_delivery", "delivered", "delivery_failed", "returned"];

export interface StatusInput { status: OrderStatus; note: string; location: string }

export async function advanceOrder(c: Ctx, o: OrderCore, input: StatusInput, extra: D1PreparedStatement[] = []): Promise<void> {
  const { db } = c.var;
  const actor = c.var.user!.id;
  const to = input.status;
  if (!ORDER_TRANSITIONS[o.status].includes(to)) throw conflict(`An order that is "${ORDER_STATUS_LABEL[o.status]}" cannot move to "${ORDER_STATUS_LABEL[to]}".`, "INVALID_TRANSITION", { allowed: ORDER_TRANSITIONS[o.status] });
  const shipping = to === "shipped";
  if (shipping && o.payment_method !== "cod" && o.payment_status !== "verified") throw conflict("Verify the customer's payment before dispatching this order.", "PAYMENT_NOT_VERIFIED");
  // A cash-on-delivery order with an unpaid advance cannot be accepted or sent.
  const advanceDue = (o.advance_minor ?? 0) > 0 && o.advance_status !== "verified";
  if (to === "confirmed" && advanceDue) throw conflict("Confirm the advance payment before accepting this order.", "ADVANCE_NOT_VERIFIED");
  if (shipping && advanceDue) throw conflict("Confirm the advance payment before dispatching this order.", "ADVANCE_NOT_VERIFIED");
  const now = Date.now();
  const stamp = to === "confirmed" ? "confirmed_at" : shipping ? "shipped_at" : to === "delivered" ? "delivered_at" : null;
  await guarded(db, [
    guardStatus(db, "orders", o.id, o.status, to),
    db.stmt(`UPDATE orders SET is_new = 0, cancel_requested_at = CASE WHEN ? THEN NULL ELSE cancel_requested_at END${stamp ? `, ${stamp} = ${now}` : ""} WHERE id = ?`, shipping, o.id),
    eventStatement(db, o.id, "seller", actor, ORDER_STATUS_LABEL[to], o.status, to, input.note),
    db.stmt("INSERT INTO shipment_events (id, shipment_id, status, location, note, actor_id, created_at) VALUES (?,?,?,?,?,?,?)", newId("sev"), o.shipment_id, to, input.location, input.note, actor, now),
    ...(shipping ? [
      db.stmt("UPDATE product_inventory SET on_hand = on_hand - oi.quantity, reserved = reserved - oi.quantity, updated_at = ? FROM order_items oi WHERE oi.order_id = ? AND product_inventory.variant_id = oi.variant_id", now, o.id),
      movementStatement(db, o.id, "order_shipped", -1, -1, actor),
      db.stmt("UPDATE shipments SET dispatched_at = COALESCE(dispatched_at, ?), updated_at = ? WHERE id = ?", now, now, o.shipment_id),
    ] : []),
    // An undelivered parcel that came back goes on the shelf again.
    ...(to === "returned" ? [
      db.stmt("UPDATE product_inventory SET on_hand = on_hand + oi.quantity, updated_at = ? FROM order_items oi WHERE oi.order_id = ? AND product_inventory.variant_id = oi.variant_id", now, o.id),
      movementStatement(db, o.id, "return_restocked", 1, 0, actor),
      syncStockStatement(db, "id IN (SELECT product_id FROM order_items WHERE order_id = ?)", o.id),
      ...(o.payment_status === "cod_pending" ? paymentStatements(db, o, "failed", "seller", actor, "Parcel returned without payment") : []),
    ] : []),
    ...extra,
  ]);
  background(c, async () => {
    const shipment = await db.one<{ courier_name: string; tracking_number: string }>("SELECT courier_name, tracking_number FROM shipments WHERE id = ?", o.shipment_id);
    const rows: [string, string][] = shipment?.tracking_number ? [["Courier", shipment.courier_name || "Seller delivery"], ["Tracking number", shipment.tracking_number]] : [];
    await tellBuyer(c, o, ORDER_STATUS_LABEL[to], input.note ? `${STATUS_MESSAGE[to]} ${input.note}` : STATUS_MESSAGE[to] ?? "", rows, EMAIL_STATUSES.includes(to));
    if (["delivered", "returned", "delivery_failed", "shipped"].includes(to)) await refreshAfterOrder(db, o, `Order ${o.invoice_id} ${ORDER_STATUS_LABEL[to].toLowerCase()}`);
  });
}

export function paymentStatements(db: Db, o: OrderCore, to: PaymentStatus, actorType: ActorType, actorId: string | null, note: string, refund = 0): D1PreparedStatement[] {
  const now = Date.now();
  const settled = to === "verified" || to === "cod_collected";
  return [
    guardStatus(db, "payments", o.payment_id, o.payment_status, to),
    ...(settled ? [db.stmt("UPDATE payments SET verified_by = ?, verified_at = ? WHERE id = ?", actorId, now, o.payment_id)] : []),
    ...(refund ? [db.stmt("UPDATE payments SET refunded_minor = refunded_minor + ? WHERE id = ?", refund, o.payment_id)] : []),
    db.stmt("INSERT INTO payment_events (id, payment_id, actor_type, actor_id, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("pev"), o.payment_id, actorType, actorId, o.payment_status, to, note, now),
  ];
}

export async function changePayment(c: Ctx, o: OrderCore, to: PaymentStatus, note: string): Promise<void> {
  if (!PAYMENT_TRANSITIONS[o.payment_status].includes(to)) throw conflict(`A payment that is "${PAYMENT_STATUS_LABEL[o.payment_status]}" cannot become "${PAYMENT_STATUS_LABEL[to]}".`, "INVALID_TRANSITION", { allowed: PAYMENT_TRANSITIONS[o.payment_status] });
  if (to === "awaiting_verification") throw badRequest("Only the customer can submit a transaction ID.");
  if (to === "cod_collected" && !["shipped", "in_transit", "out_for_delivery", "delivered"].includes(o.status)) throw conflict("Cash can only be marked as collected after the order is dispatched.", "INVALID_TRANSITION");
  const refund = to === "refunded" ? o.total_minor - o.refunded_minor : 0;
  await guarded(c.var.db, [
    ...paymentStatements(c.var.db, o, to, "seller", c.var.user!.id, note, refund),
    eventStatement(c.var.db, o.id, "seller", c.var.user!.id, `Payment: ${PAYMENT_STATUS_LABEL[to]}`, null, null, note),
  ]);
  const line = to === "verified" ? "The seller confirmed your payment." : to === "failed" ? `The seller could not confirm your payment.${note ? ` ${note}` : ""}` : to === "refunded" ? "The seller recorded your refund." : "";
  if (line) background(c, () => tellBuyer(c, o, `Payment ${PAYMENT_STATUS_LABEL[to].toLowerCase()}`, line));
}

export interface CancelInput { by: "customer" | "seller" | "admin"; reasonCode: string; note: string }

/** Releases stock and coupon use. `fault` decides whether the seller's reputation is affected. */
export async function cancelOrder(c: Ctx, o: OrderCore, input: CancelInput): Promise<void> {
  const { db } = c.var;
  if (!PRE_DISPATCH.includes(o.status)) throw conflict("This order was already dispatched and can no longer be cancelled.", "INVALID_TRANSITION");
  const sellerReason = SELLER_CANCEL_REASONS[input.reasonCode];
  const customerReason = CUSTOMER_CANCEL_REASONS[input.reasonCode];
  const agreed = o.cancel_requested_at !== null;
  const fault = input.by === "customer" || agreed ? "customer" : input.by === "admin" ? "external" : sellerReason?.fault ?? "seller";
  const label = sellerReason?.label ?? customerReason ?? "Cancelled";
  const now = Date.now();
  const actorId = c.var.user?.id ?? null;
  const paid = o.payment_status === "verified";
  await guarded(db, [
    guardStatus(db, "orders", o.id, o.status, "cancelled"),
    db.stmt("UPDATE orders SET is_new = 0, cancelled_by = ?, cancel_reason_code = ?, cancel_note = ?, fault = ?, cancelled_at = ? WHERE id = ?", input.by, input.reasonCode, input.note, fault, now, o.id),
    db.stmt("UPDATE product_inventory SET reserved = reserved - oi.quantity, updated_at = ? FROM order_items oi WHERE oi.order_id = ? AND product_inventory.variant_id = oi.variant_id", now, o.id),
    movementStatement(db, o.id, "order_released", 0, -1, actorId),
    syncStockStatement(db, "id IN (SELECT product_id FROM order_items WHERE order_id = ?)", o.id),
    db.stmt("UPDATE coupons SET used_count = used_count - 1 WHERE id = (SELECT coupon_id FROM coupon_redemptions WHERE order_id = ? AND released_at IS NULL)", o.id),
    db.stmt("UPDATE coupon_redemptions SET released_at = ? WHERE order_id = ? AND released_at IS NULL", now, o.id),
    ...(paid || o.payment_status === "failed" ? [] : paymentStatements(db, o, "failed", input.by, actorId, "Order cancelled")),
    eventStatement(db, o.id, input.by, actorId, "Order cancelled", o.status, "cancelled", input.note ? `${label}. ${input.note}` : label),
    ...(input.by === "seller" ? [] : [notifyStmt(db, o.owner_id, "seller", { kind: "order_cancelled", title: `Order ${o.invoice_id} cancelled`, body: `${label}.${paid ? " The payment was verified, so record the refund once you send it." : ""}`, link: `/seller/orders/${o.id}` })]),
  ]);
  background(c, async () => {
    if (input.by !== "customer") await tellBuyer(c, o, "Order cancelled", `${label}.${paid ? " The seller must return your payment." : ""}`);
    await refreshAfterOrder(db, o, `Order ${o.invoice_id} cancelled`);
  });
}

// -------------------------------------------------------------- order view

interface OrderRow extends Record<string, unknown> { id: string; store_id: string; status: OrderStatus }
/** Everything a participant may see. Contact details of the buyer are included because only participants reach this. */
export async function orderView(db: Db, orderId: string, audience: "customer" | "seller" | "admin") {
  const [orders, items, events, payments, paymentEvents, shipments, proofs, returns] = await db.many<[OrderRow, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]>(
    db.stmt(
      `SELECT o.*, i.id invoice_id, i.issued_at, s.name store_name, s.slug store_slug, s.district store_district, s.business_address, s.return_window_days, s.show_support_contact, s.support_phone, s.support_email, r.discount_minor redeemed_minor
       FROM orders o JOIN invoices i ON i.order_id = o.id JOIN seller_stores s ON s.id = o.store_id LEFT JOIN coupon_redemptions r ON r.order_id = o.id WHERE o.id = ?`, orderId),
    db.stmt(
      `SELECT oi.id, oi.product_id productId, oi.variant_id variantId, oi.product_name name, oi.variant_name variantName, oi.sku, oi.unit_price_minor unitPrice, oi.quantity, oi.line_total_minor lineTotal, oi.is_returnable isReturnable, oi.warranty,
              p.slug, COALESCE(m.thumb_key, m.object_key) image_key, rv.id reviewId, rv.rating
       FROM order_items oi JOIN products p ON p.id = oi.product_id LEFT JOIN media_assets m ON m.id = oi.image_asset_id LEFT JOIN product_reviews rv ON rv.order_id = oi.order_id AND rv.product_id = oi.product_id WHERE oi.order_id = ?`, orderId),
    db.stmt(`SELECT actor_type actorType, event, from_status fromStatus, to_status toStatus, note, created_at createdAt FROM order_events WHERE order_id = ? ${audience === "customer" ? "AND is_public = 1" : ""} ORDER BY created_at, rowid`, orderId),
    db.stmt("SELECT id, method, status, amount_minor amount, refunded_minor refunded, account_snapshot, transaction_reference reference, sender_number senderNumber, verified_at verifiedAt,\n            advance_minor advanceMinor, advance_method advanceMethod, advance_status advanceStatus, advance_reference advanceReference, advance_sender_number advanceSenderNumber, advance_verified_at advanceVerifiedAt FROM payments WHERE order_id = ?", orderId),
    db.stmt("SELECT e.actor_type actorType, e.from_status fromStatus, e.to_status toStatus, e.note, e.created_at createdAt FROM payment_events e JOIN payments p ON p.id = e.payment_id WHERE p.order_id = ? ORDER BY e.created_at, e.rowid", orderId),
    db.stmt("SELECT id, courier_name courierName, tracking_number trackingNumber, tracking_url trackingUrl, dispatch_note dispatchNote, dispatched_at dispatchedAt FROM shipments WHERE order_id = ?", orderId),
    db.stmt("SELECT d.id, d.recipient_name recipientName, d.note, d.delivered_at deliveredAt, d.created_at createdAt, u.full_name submittedBy, d.asset_id IS NOT NULL hasFile FROM delivery_proofs d JOIN shipments s ON s.id = d.shipment_id LEFT JOIN users u ON u.id = d.submitted_by WHERE s.order_id = ? ORDER BY d.created_at", orderId),
    db.stmt("SELECT r.id, r.order_item_id orderItemId, r.quantity, r.reason_code reasonCode, r.details, r.status, r.seller_note sellerNote, r.refund_minor refund, r.evidence_asset_id IS NOT NULL hasEvidence, r.created_at createdAt, r.updated_at updatedAt FROM return_requests r WHERE r.order_id = ? ORDER BY r.created_at", orderId),
  );
  const o = orders[0];
  if (!o) throw notFound("Order");
  const payment = payments[0]!;
  const { account_snapshot, advanceMinor, advanceMethod, advanceStatus, advanceReference, advanceSenderNumber, advanceVerifiedAt, ...paymentFields } = payment;
  return {
    id: o.id, invoiceId: o.invoice_id as string, issuedAt: o.issued_at as number, status: o.status, createdAt: o.created_at as number, updatedAt: o.updated_at as number, isGuest: !o.user_id,
    customer: { name: o.customer_name, phone: o.customer_phone, email: o.customer_email },
    address: { line: o.address_line, district: o.district, area: o.area, postalCode: o.postal_code, instructions: o.delivery_instructions },
    store: { id: o.store_id, name: o.store_name, slug: o.store_slug, district: o.store_district, address: o.business_address, returnWindowDays: o.return_window_days, supportPhone: o.show_support_contact ? o.support_phone : "", supportEmail: o.show_support_contact ? o.support_email : "" },
    items: items.map(({ image_key, ...i }) => ({ ...i, image: mediaUrl(image_key as string | null) })),
    couponCode: o.coupon_code, subtotal: o.subtotal_minor, discount: o.discount_minor, shippingFee: o.shipping_minor, total: o.total_minor, itemCount: o.item_count,
    shippingService: o.shipping_service, minDays: o.shipping_min_days, maxDays: o.shipping_max_days,
    cancelRequestedAt: o.cancel_requested_at, cancelRequestReason: o.cancel_request_reason, cancelledBy: o.cancelled_by, cancelNote: o.cancel_note, deliveredAt: o.delivered_at as number | null, shippedAt: o.shipped_at,
    payment: {
      ...paymentFields,
      account: JSON.parse(account_snapshot as string) as Record<string, string>, events: paymentEvents,
      advance: {
        minor: Number(advanceMinor ?? 0), method: String(advanceMethod ?? ""), status: String(advanceStatus ?? "none"),
        reference: String(advanceReference ?? ""), senderNumber: String(advanceSenderNumber ?? ""), verifiedAt: (advanceVerifiedAt as number | null) ?? null,
      },
    }, shipment: shipments[0], events, proofs, returns,
    nextStatuses: audience === "seller" ? ORDER_TRANSITIONS[o.status] : [], nextPaymentStatuses: audience === "seller" ? PAYMENT_TRANSITIONS[payment.status as PaymentStatus].filter((s) => s !== "awaiting_verification") : [],
  };
}

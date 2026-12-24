import { Hono } from "hono";
import { CUSTOMER_CANCEL_REASONS, MAX_LINE_QUANTITY, PRE_DISPATCH, RETURN_REASONS } from "../../shared/domain";
import { LOCATIONS } from "../../shared/locations";
import type { AppEnv, Ctx } from "../env";
import { keyedHash, newId, safeEqualText } from "../lib/crypto";
import { background } from "../lib/email";
import { AppError, badRequest, conflict, forbidden, isConstraintError, notFound } from "../lib/errors";
import { assertOwnAssets, servePrivateAsset } from "../lib/media";
import { notifyStmt } from "../lib/notify";
import { limit } from "../lib/ratelimit";
import { requireUser } from "../lib/session";
import { getSettings } from "../lib/settings";
import { deliveryAddress, id, optionalEmail, optionalPhone, optionalText, phone, readBody, text, z } from "../lib/validate";
import { addToCart, emptyCartStatements, findCart, NO_DESTINATION, quoteCart, setQuantity, type Destination } from "../services/cart";
import { cancelOrder, eventStatement, orderCore, orderView, placeOrder, type OrderCore } from "../services/orders";
import { ratingStatements, recomputeProducts, recomputeSellers } from "../services/ranking";

export const checkout = new Hono<AppEnv>();

const destination = (c: Ctx): Destination => {
  const q = c.req.query();
  const district = q.district && LOCATIONS[q.district] ? q.district : "";
  return { district, area: district && LOCATIONS[district]!.includes(q.area ?? "") ? q.area! : "", service: q.service === "express" ? "express" : "standard", phone: phone.safeParse(q.phone ?? "").data ?? "" };
};
const cartReply = async (c: Ctx, to: Destination = NO_DESTINATION) => {
  const { buyerKey: _, ...quote } = { buyerKey: "", ...(await quoteCart(c, await findCart(c), to)) };
  return c.json(quote);
};

checkout.get("/cart", (c) => cartReply(c, destination(c)));
checkout.post("/cart/items", async (c) => {
  const body = await readBody(c, z.object({ variantId: id, quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY).default(1), replaceCart: z.boolean().default(false) }));
  await addToCart(c, body.variantId, body.quantity, body.replaceCart);
  return c.json({ ok: true }, 201);
});
checkout.patch("/cart/items/:variantId", async (c) => {
  const body = await readBody(c, z.object({ quantity: z.number().int().min(0).max(MAX_LINE_QUANTITY) }));
  await setQuantity(c, c.req.param("variantId"), body.quantity);
  return cartReply(c, destination(c));
});
checkout.delete("/cart", async (c) => {
  const cart = await findCart(c);
  if (cart) await c.var.db.batch(emptyCartStatements(c, cart.id));
  return cartReply(c);
});
checkout.put("/cart/coupon", async (c) => {
  const body = await readBody(c, z.object({ code: text("Coupon code", 2, 40).toUpperCase() }));
  const cart = await findCart(c);
  if (!cart?.store_id) throw badRequest("Add an item to your cart first.", "CART_EMPTY");
  await limit(c, "coupon", cart.id);
  const quote = await quoteCart(c, cart, destination(c), body.code);
  if (!quote.coupon) throw badRequest("This code is not valid for this store. Coupons only work with the seller who issued them.", "COUPON_INVALID");
  if (quote.coupon.error) throw badRequest(quote.coupon.error, "COUPON_UNAVAILABLE");
  await c.var.db.run("UPDATE carts SET coupon_id = ? WHERE id = ?", quote.coupon.id, cart.id);
  return cartReply(c, destination(c));
});
checkout.delete("/cart/coupon", async (c) => {
  const cart = await findCart(c);
  if (cart) await c.var.db.run("UPDATE carts SET coupon_id = NULL WHERE id = ?", cart.id);
  return cartReply(c, destination(c));
});

checkout.get("/checkout", async (c) => {
  const quote = await quoteCart(c, await findCart(c), destination(c));
  const methods = quote.store ? await c.var.db.all<{ method: string }>(
    "SELECT method, account_type accountType, account_name accountName, account_number accountNumber, instructions, requires_reference requiresReference FROM seller_payment_methods WHERE store_id = ? AND is_enabled = 1 ORDER BY method <> 'cod', method", quote.store.id) : [];
  if (quote.store && !methods.some((m) => m.method === "cod")) methods.unshift({ method: "cod", accountType: "none", accountName: "", accountNumber: "", instructions: "", requiresReference: 0 } as { method: string });
  // What the seller requires up front on a cash-on-delivery order, capped at half the total.
  let codAdvance = { mode: "none", amount: 0 };
  if (quote.store) {
    const cfg = (await c.var.db.one<{ mode: string; minor: number }>("SELECT cod_advance_mode mode, cod_advance_minor minor FROM seller_stores WHERE id = ?", quote.store.id))!;
    const shippingFee = (quote.shipping.find((s) => s.service === destination(c).service) ?? quote.shipping[0])?.fee ?? 0;
    const charged = cfg.mode === "delivery" ? shippingFee : cfg.mode === "custom" ? Math.min(cfg.minor, Math.floor(quote.total / 2)) : 0;
    codAdvance = { mode: cfg.mode, amount: charged };
  }
  const { buyerKey: _, ...rest } = { buyerKey: "", ...quote };
  return c.json({ quote: rest, methods, codAdvance });
});

checkout.post("/checkout", async (c) => {
  const body = await readBody(c, z.object({
    idempotencyKey: z.string().regex(/^[\w-]{16,64}$/), address: deliveryAddress, email: optionalEmail, service: z.enum(["standard", "express"]), paymentMethod: z.enum(["cod", "bkash", "nagad", "rocket"]),
    transactionReference: z.string().trim().max(40).regex(/^[\w-]*$/, "Transaction IDs contain only letters and numbers.").optional().default(""), senderNumber: optionalPhone, expectedTotal: z.number().int().nonnegative(),
    advanceMethod: z.enum(["", "bkash", "nagad", "rocket"]).default(""),
    advanceReference: z.string().trim().max(40).regex(/^[\w-]*$/, "Transaction IDs contain only letters and numbers.").optional().default(""),
    advanceSenderNumber: optionalPhone,
  }));
  if (!c.var.user && !(await getSettings(c.var.db)).site.allowGuestCheckout) throw forbidden("Sign in to place an order.", "GUEST_CHECKOUT_DISABLED");
  await limit(c, "checkout", c.var.user?.id ?? body.address.phone);
  const { address, ...rest } = body;
  const result = await placeOrder(c, { ...rest, ...address, transactionReference: rest.transactionReference.toUpperCase() });
  return c.json(result, result.duplicate ? 200 : 201);
});

// ------------------------------------------------------------ order access

/** Account orders need their owner. Guest orders need the secret token issued at checkout or by lookup. */
async function buyerOrder(c: Ctx): Promise<OrderCore & { via: "owner" | "token" }> {
  const invoice = (c.req.param("invoiceId") ?? "").toUpperCase();
  const core = await orderCore(c.var.db, "i.id = ?", invoice);
  if (core.user_id) {
    if (core.user_id !== c.var.user?.id) throw notFound("Order");
    return { ...core, via: "owner" };
  }
  const token = c.req.header("x-order-token") ?? c.req.query("token") ?? "";
  const stored = await c.var.db.one<{ guest_access_hash: string | null }>("SELECT guest_access_hash FROM orders WHERE id = ?", core.id);
  if (!token || !stored?.guest_access_hash || !safeEqualText(stored.guest_access_hash, await keyedHash(c.env, "order-token", token))) throw notFound("Order");
  return { ...core, via: "token" };
}

checkout.post("/orders/lookup", async (c) => {
  const body = await readBody(c, z.object({ invoiceId: text("Invoice number", 6, 30).toUpperCase(), phone }));
  await limit(c, "order_lookup", body.invoiceId);
  const row = await c.var.db.one<{ user_id: string | null; checkout_key: string }>("SELECT o.user_id, o.checkout_key FROM orders o JOIN invoices i ON i.order_id = o.id WHERE i.id = ? AND o.customer_phone = ?", body.invoiceId, body.phone);
  if (!row) throw new AppError(404, "NOT_FOUND", "No order matches that invoice and mobile number.");
  if (row.user_id) throw new AppError(403, "ACCOUNT_ORDER", "This order was placed from an account. Sign in to view it.");
  return c.json({ invoiceId: body.invoiceId, accessToken: await keyedHash(c.env, "order-access", row.checkout_key) });
});

checkout.get("/orders/:invoiceId", async (c) => {
  const o = await buyerOrder(c);
  return c.json({ ...(await orderView(c.var.db, o.id, "customer")), via: o.via });
});
checkout.get("/orders/:invoiceId/proofs/:proofId", async (c) => {
  const o = await buyerOrder(c);
  const proof = await c.var.db.one<{ asset_id: string | null }>("SELECT asset_id FROM delivery_proofs WHERE id = ? AND shipment_id = ?", c.req.param("proofId"), o.shipment_id);
  return servePrivateAsset(c, proof?.asset_id ?? null);
});

/** Before confirmation the order is cancelled at once; afterwards the seller decides. */
checkout.post("/orders/:invoiceId/cancel", async (c) => {
  const o = await buyerOrder(c);
  const body = await readBody(c, z.object({ reasonCode: z.enum(Object.keys(CUSTOMER_CANCEL_REASONS) as [string, ...string[]]), note: optionalText(300) }));
  if (o.status === "placed") {
    await cancelOrder(c, o, { by: "customer", ...body });
    return c.json({ result: "cancelled" });
  }
  if (!PRE_DISPATCH.includes(o.status)) throw conflict("This order was already dispatched. Request a return after delivery instead.", "INVALID_TRANSITION");
  if (o.cancel_requested_at) throw conflict("You already asked the seller to cancel this order.");
  const reason = `${CUSTOMER_CANCEL_REASONS[body.reasonCode]}${body.note ? `. ${body.note}` : ""}`;
  await c.var.db.batch([
    c.var.db.stmt("UPDATE orders SET cancel_requested_at = ?, cancel_request_reason = ?, updated_at = ? WHERE id = ?", Date.now(), reason, Date.now(), o.id),
    eventStatement(c.var.db, o.id, "customer", c.var.user?.id ?? null, "Cancellation requested", null, null, reason),
    notifyStmt(c.var.db, o.owner_id, "seller", { kind: "cancel_request", title: `Cancellation requested: ${o.invoice_id}`, body: reason, link: `/seller/orders/${o.id}` }),
  ]);
  return c.json({ result: "requested" });
});

checkout.post("/orders/:invoiceId/payment-reference", async (c) => {
  const o = await buyerOrder(c);
  const body = await readBody(c, z.object({ transactionReference: text("Transaction ID", 4, 40).regex(/^[\w-]+$/, "Transaction IDs contain only letters and numbers.").toUpperCase(), senderNumber: optionalPhone }));
  const { db } = c.var;
  const referenceTaken = (reference: string) =>
    db.one<{ n: number }>("SELECT COUNT(*) n FROM payments p JOIN orders x ON x.id = p.order_id WHERE (p.transaction_reference = ?1 OR p.advance_reference = ?1) AND x.store_id = ?2 AND p.id <> ?3 AND p.status <> 'failed'", reference, o.store_id, o.payment_id);
  // Cash on delivery: this submits the advance the seller requires before dispatch.
  if (o.payment_method === "cod") {
    if ((o.advance_minor ?? 0) <= 0 || !["pending", "failed"].includes(o.advance_status ?? "none") || o.status === "cancelled") throw conflict("This payment does not need a transaction ID right now.", "INVALID_TRANSITION");
    if ((await referenceTaken(body.transactionReference))!.n) throw conflict("This transaction ID was already used for another order.", "REFERENCE_USED");
    const now = Date.now();
    await db.batch([
      db.stmt("UPDATE payments SET advance_status = 'awaiting_verification', advance_reference = ?, advance_sender_number = ?, updated_at = ? WHERE id = ? AND advance_minor > 0 AND advance_status IN ('pending', 'failed')", body.transactionReference, body.senderNumber, now, o.payment_id),
      db.stmt("INSERT INTO payment_events (id, payment_id, actor_type, actor_id, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("pev"), o.payment_id, "customer", c.var.user?.id ?? null, o.advance_status, "awaiting_verification", "Advance payment submitted by the customer", now),
      notifyStmt(db, o.owner_id, "seller", { kind: "payment_submitted", title: `Check the advance for ${o.invoice_id}`, body: "The customer submitted a transaction ID for the advance payment.", link: `/seller/orders/${o.id}` }),
    ]);
    return c.json({ ok: true });
  }
  if (!["pending", "failed"].includes(o.payment_status) || o.status === "cancelled") throw conflict("This payment does not need a transaction ID right now.", "INVALID_TRANSITION");
  if ((await referenceTaken(body.transactionReference))!.n) throw conflict("This transaction ID was already used for another order.", "REFERENCE_USED");
  const now = Date.now();
  await db.batch([
    db.stmt("UPDATE payments SET status = CASE WHEN status = ? THEN 'awaiting_verification' END, transaction_reference = ?, sender_number = ?, updated_at = ? WHERE id = ?", o.payment_status, body.transactionReference, body.senderNumber, now, o.payment_id),
    db.stmt("INSERT INTO payment_events (id, payment_id, actor_type, actor_id, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("pev"), o.payment_id, "customer", c.var.user?.id ?? null, o.payment_status, "awaiting_verification", "Transaction ID submitted by the customer", now),
    notifyStmt(db, o.owner_id, "seller", { kind: "payment_submitted", title: `Check payment for ${o.invoice_id}`, body: "The customer submitted a transaction ID.", link: `/seller/orders/${o.id}` }),
  ]);
  return c.json({ ok: true });
});

checkout.post("/orders/:invoiceId/returns", async (c) => {
  const o = await buyerOrder(c);
  const { db } = c.var;
  const body = await readBody(c, z.object({ orderItemId: id, quantity: z.number().int().min(1), reasonCode: z.enum(Object.keys(RETURN_REASONS) as [string, ...string[]]), details: text("Description", 10, 1500), evidenceAssetId: id.nullish() }));
  if (o.status !== "delivered" || !o.delivered_at) throw conflict("Returns can be requested after delivery.", "NOT_DELIVERED");
  if (Date.now() > o.delivered_at + o.return_window_days * 86_400_000) throw conflict(`The ${o.return_window_days}-day return window for this order has closed.`, "RETURN_WINDOW_CLOSED");
  const item = await db.one<{ quantity: number; is_returnable: number; product_name: string }>("SELECT quantity, is_returnable, product_name FROM order_items WHERE id = ? AND order_id = ?", body.orderItemId, o.id);
  if (!item) throw notFound("Order item");
  if (!item.is_returnable) throw conflict("The seller does not accept returns for this item. Open a support request if it arrived faulty.", "NOT_RETURNABLE");
  if (body.quantity > item.quantity) throw badRequest(`You bought ${item.quantity} of this item.`);
  if (body.evidenceAssetId) await assertOwnAssets(c, [body.evidenceAssetId], ["evidence"]);
  const now = Date.now();
  try {
    await db.batch([
      db.stmt("INSERT INTO return_requests (id, order_id, order_item_id, store_id, quantity, reason_code, details, evidence_asset_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", newId("ret"), o.id, body.orderItemId, o.store_id, body.quantity, body.reasonCode, body.details, body.evidenceAssetId ?? null, now, now),
      eventStatement(db, o.id, "customer", c.var.user?.id ?? null, "Return requested", null, null, `${item.product_name}: ${RETURN_REASONS[body.reasonCode]!.label}`),
      notifyStmt(db, o.owner_id, "seller", { kind: "return_request", title: `Return requested: ${o.invoice_id}`, body: RETURN_REASONS[body.reasonCode]!.label, link: `/seller/orders/${o.id}` }),
    ]);
  } catch (err) {
    if (isConstraintError(err, "order_item_id")) throw conflict("A return for this item is already open.", "RETURN_EXISTS");
    throw err;
  }
  return c.json({ ok: true }, 201);
});
checkout.post("/orders/:invoiceId/returns/:returnId/withdraw", async (c) => {
  const o = await buyerOrder(c);
  const changed = await c.var.db.run("UPDATE return_requests SET status = 'withdrawn', updated_at = ? WHERE id = ? AND order_id = ? AND status IN ('requested', 'approved')", Date.now(), c.req.param("returnId"), o.id);
  if (!changed) throw conflict("This return can no longer be withdrawn.");
  await c.var.db.batch([eventStatement(c.var.db, o.id, "customer", c.var.user?.id ?? null, "Return withdrawn", null, null)]);
  return c.json({ ok: true });
});

/** Moves a guest order into the signed-in account. Holding the secret token proves ownership. */
checkout.post("/orders/:invoiceId/claim", async (c) => {
  const user = requireUser(c);
  const o = await buyerOrder(c);
  if (o.via !== "token") return c.json({ ok: true });
  if (o.owner_id === user.id) throw conflict("You cannot claim an order from your own store.");
  await c.var.db.batch([
    c.var.db.stmt("UPDATE orders SET user_id = ?, guest_access_hash = NULL, updated_at = ? WHERE id = ? AND user_id IS NULL", user.id, Date.now(), o.id),
    c.var.db.stmt("UPDATE invoices SET user_id = ? WHERE order_id = ?", user.id, o.id),
    eventStatement(c.var.db, o.id, "customer", user.id, "Order added to an account", null, null),
  ]);
  return c.json({ ok: true });
});

// ----------------------------------------------------------------- reviews

/**
 * The invoice is only a lookup key. Eligibility comes from the stored relationships:
 * caller owns the order, the order contains the product from that seller, it was delivered.
 */
checkout.post("/reviews", async (c) => {
  const user = requireUser(c);
  await limit(c, "post", user.id);
  const body = await readBody(c, z.object({ invoiceId: text("Invoice", 6, 30).toUpperCase(), productId: id, rating: z.number().int().min(1, "Choose a rating.").max(5), title: optionalText(120), body: text("Review", 10, 3000), imageIds: z.array(id).max(4).default([]) }));
  const { db } = c.var;
  const item = await db.one<{ id: string; order_id: string; store_id: string; owner_id: string; status: string; delivered_at: number | null; product_name: string; slug: string }>(
    `SELECT oi.id, oi.order_id, o.store_id, s.owner_id, o.status, o.delivered_at, oi.product_name, p.slug FROM invoices i JOIN orders o ON o.id = i.order_id AND o.store_id = i.store_id
     JOIN order_items oi ON oi.order_id = o.id AND oi.store_id = o.store_id JOIN products p ON p.id = oi.product_id AND p.store_id = o.store_id JOIN seller_stores s ON s.id = o.store_id
     WHERE i.id = ? AND o.user_id = ? AND oi.product_id = ? ORDER BY oi.id LIMIT 1`, body.invoiceId, user.id, body.productId);
  if (!item) throw forbidden("You can only review products you bought.", "NOT_PURCHASED");
  if (item.status !== "delivered" || !item.delivered_at) throw forbidden("You can review this product after it is delivered.", "NOT_DELIVERED");
  if (item.owner_id === user.id) throw forbidden("You cannot review your own products.", "OWN_STORE");
  await assertOwnAssets(c, body.imageIds, ["review"]);
  const reviewId = newId("rev");
  const now = Date.now();
  try {
    await db.batch([
      db.stmt("INSERT INTO product_reviews (id, product_id, store_id, order_id, order_item_id, invoice_id, user_id, rating, title, body, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", reviewId, body.productId, item.store_id, item.order_id, item.id, body.invoiceId, user.id, body.rating, body.title, body.body, now, now),
      ...body.imageIds.map((asset, i) => db.stmt("INSERT INTO review_images (review_id, asset_id, position) VALUES (?,?,?)", reviewId, asset, i)),
      ...ratingStatements(db, body.productId, item.store_id),
      notifyStmt(db, item.owner_id, "seller", { kind: "review_new", title: `New ${body.rating}-star review`, body: `${item.product_name}: ${body.title || body.body}`, link: "/seller/reviews" }),
    ]);
  } catch (err) {
    if (isConstraintError(err, "product_reviews")) throw conflict("You already reviewed this product for this order.", "ALREADY_REVIEWED");
    throw err;
  }
  background(c, async () => {
    await recomputeSellers(db, [item.store_id], "New verified review");
    await recomputeProducts(db, [body.productId], "New verified review");
  });
  return c.json({ id: reviewId }, 201);
});


import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buy, expectCode, listProduct, openShop, ship, signUp, superAdmin, World, type Client, type Listed, type Shop } from "./harness";

let w: World;
let admin: Client;
let shop: Shop;
let rival: Shop;
let buyer: Client;
let board: Listed;
beforeAll(async () => {
  w = await World.create();
  admin = await superAdmin(w);
  shop = await openShop(w, admin, "Volt House");
  rival = await openShop(w, admin, "Circuit Bazaar");
  buyer = await signUp(w, "buyer@shop.test", "Karim Ahmed");
  await shop.client.ok("PUT", "/seller/payment-methods/bkash", { isEnabled: true, accountType: "personal", accountName: "Volt", accountNumber: "01712345678", requiresReference: true });
});
beforeEach(async () => { w.advance(601); board = await listProduct(w, shop); });
afterAll(() => w.close());

const stock = (variantId: string) => w.one("SELECT on_hand, reserved FROM product_inventory WHERE variant_id = ?", variantId);
const place = async (client = buyer, options: Parameters<typeof buy>[1] = {}) => {
  const r = await buy(client, { variantId: board.variantId, ...options });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { invoiceId: r.body.invoiceId as string, id: (await w.one("SELECT order_id FROM invoices WHERE id = ?", r.body.invoiceId)).order_id as string };
};
const review = (client: Client, invoiceId: string, extra: Record<string, unknown> = {}) => client.post("/reviews", { invoiceId, productId: board.id, rating: 5, title: "Works well", body: "Flashed on the first try and has been stable.", ...extra });

describe("order progress", () => {
  it("follows allowed steps, moves stock once and shows the buyer each step", async () => {
    const o = await place(buyer, { quantity: 2 });
    expectCode(await shop.client.post(`/seller/orders/${o.id}/status`, { status: "delivered" }), 409, "INVALID_TRANSITION");
    await ship(shop, o.id, "ready_for_dispatch");
    await shop.client.ok("PUT", `/seller/orders/${o.id}/shipment`, { courierName: "Pathao", trackingNumber: "PTH-778812" });
    expect(await stock(board.variantId)).toEqual({ on_hand: 10, reserved: 2 });
    await shop.client.ok("POST", `/seller/orders/${o.id}/status`, { status: "shipped", location: "Dhaka hub" });
    expect(await stock(board.variantId)).toEqual({ on_hand: 8, reserved: 0 });
    const proof = await shop.client.upload("delivery_proof");
    await shop.client.ok("POST", `/seller/orders/${o.id}/proofs`, { assetId: proof.id, recipientName: "Karim", deliveredAt: Date.now(), markDelivered: true });
    const view = await buyer.ok("GET", `/orders/${o.invoiceId}`);
    expect(view).toMatchObject({ status: "delivered", shipment: { courierName: "Pathao", trackingNumber: "PTH-778812" } });
    expect(view.events.length).toBeGreaterThanOrEqual(7);
    expect((await buyer.raw("GET", `/api/orders/${o.invoiceId}/proofs/${view.proofs[0].id}`)).headers.get("content-type")).toBe("image/png");
    expect((await rival.client.get(`/seller/orders/${o.id}/proofs/${view.proofs[0].id}`)).status).toBe(404);
    await shop.client.ok("POST", `/seller/orders/${o.id}/payment`, { status: "cod_collected" });
    expect((await buyer.ok("GET", `/orders/${o.invoiceId}`)).payment.status).toBe("cod_collected");
  });

  it("applies one of two simultaneous updates", async () => {
    const o = await place();
    const replies = await Promise.all([1, 2].map(() => shop.client.post(`/seller/orders/${o.id}/status`, { status: "confirmed" })));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("puts undelivered parcels back in stock", async () => {
    const o = await place(buyer, { quantity: 3 });
    await ship(shop, o.id, "shipped");
    for (const status of ["delivery_failed", "returned"]) await shop.client.ok("POST", `/seller/orders/${o.id}/status`, { status });
    expect(await stock(board.variantId)).toEqual({ on_hand: 10, reserved: 0 });
    expect((await w.one("SELECT status FROM payments WHERE order_id = ?", o.id)).status).toBe("failed");
  });
});

describe("manual payment verification", () => {
  const pay = () => place(buyer, { paymentMethod: "bkash", extra: { transactionReference: `TRX${Math.floor(Date.now() / 1000)}` } });
  it("blocks dispatch until the seller confirms, and keeps an audit trail", async () => {
    const o = await pay();
    await ship(shop, o.id, "ready_for_dispatch");
    expectCode(await shop.client.post(`/seller/orders/${o.id}/status`, { status: "shipped" }), 409, "PAYMENT_NOT_VERIFIED");
    await shop.client.ok("POST", `/seller/orders/${o.id}/payment`, { status: "verified", note: "Seen in the app" });
    await shop.client.ok("POST", `/seller/orders/${o.id}/status`, { status: "shipped" });
    const events = await w.all("SELECT from_status, to_status, actor_type FROM payment_events e JOIN payments p ON p.id = e.payment_id WHERE p.order_id = ? ORDER BY e.rowid", o.id);
    expect(events).toEqual([{ from_status: null, to_status: "awaiting_verification", actor_type: "customer" }, { from_status: "awaiting_verification", to_status: "verified", actor_type: "seller" }]);
    expectCode(await shop.client.post(`/seller/orders/${o.id}/payment`, { status: "failed" }), 409, "INVALID_TRANSITION");
  });
  it("lets the buyer send a corrected transaction ID after a failure", async () => {
    const o = await pay();
    await shop.client.ok("POST", `/seller/orders/${o.id}/payment`, { status: "failed", note: "No such transaction" });
    await buyer.ok("POST", `/orders/${o.invoiceId}/payment-reference`, { transactionReference: "FIXED12345" });
    expect((await buyer.ok("GET", `/orders/${o.invoiceId}`)).payment).toMatchObject({ status: "awaiting_verification", reference: "FIXED12345" });
  });
});

describe("cancellation", () => {
  it("is immediate before confirmation and releases stock", async () => {
    const o = await place(buyer, { quantity: 4 });
    await buyer.ok("POST", `/orders/${o.invoiceId}/cancel`, { reasonCode: "changed_mind" });
    expect(await stock(board.variantId)).toEqual({ on_hand: 10, reserved: 0 });
    expect(await w.one("SELECT status, fault FROM orders WHERE id = ?", o.id)).toEqual({ status: "cancelled", fault: "customer" });
    expect((await buyer.post(`/orders/${o.invoiceId}/cancel`, { reasonCode: "changed_mind" })).status).toBe(409);
    expect(await stock(board.variantId)).toEqual({ on_hand: 10, reserved: 0 });
  });
  it("becomes a request once the seller has started, and never blames the seller", async () => {
    const o = await place();
    await ship(shop, o.id, "processing");
    expect((await buyer.ok("POST", `/orders/${o.invoiceId}/cancel`, { reasonCode: "found_elsewhere" })).result).toBe("requested");
    await shop.client.ok("POST", `/seller/orders/${o.id}/cancel`, { reasonCode: "customer_request" });
    expect((await w.one("SELECT fault FROM orders WHERE id = ?", o.id)).fault).toBe("customer");
  });
  it("is refused after dispatch", async () => {
    const o = await place();
    await ship(shop, o.id, "shipped");
    expectCode(await buyer.post(`/orders/${o.invoiceId}/cancel`, { reasonCode: "changed_mind" }), 409, "INVALID_TRANSITION");
    expectCode(await shop.client.post(`/seller/orders/${o.id}/cancel`, { reasonCode: "out_of_stock" }), 409, "INVALID_TRANSITION");
  });
});

describe("verified reviews", () => {
  it("need a delivered order that belongs to the reviewer", async () => {
    const o = await place();
    expectCode(await review(buyer, o.invoiceId), 403, "NOT_DELIVERED");
    await ship(shop, o.id);
    const stranger = await signUp(w, `stranger${o.id}@shop.test`);
    expectCode(await review(stranger, o.invoiceId), 403, "NOT_PURCHASED");
    expect((await review(w.visitor(), o.invoiceId)).status).toBe(401);
    expectCode(await review(buyer, "INV-0000-FAKEFAKE"), 403, "NOT_PURCHASED");
    const elsewhere = await listProduct(w, rival, { name: "Other seller board" });
    expectCode(await review(buyer, o.invoiceId, { productId: elsewhere.id }), 403, "NOT_PURCHASED");
    expect((await review(buyer, o.invoiceId)).status).toBe(201);
    expectCode(await review(buyer, o.invoiceId, { rating: 1 }), 409, "ALREADY_REVIEWED");
  });
  it("appear publicly with a first name only; sellers may reply but not change them", async () => {
    const o = await place();
    await ship(shop, o.id);
    const photo = await buyer.upload("review");
    const { id } = await buyer.ok("POST", "/reviews", { invoiceId: o.invoiceId, productId: board.id, rating: 2, title: "Pins were bent", body: "Two header pins arrived bent.", imageIds: [photo.id] });
    await shop.client.ok("PUT", `/seller/reviews/${id}/response`, { body: "Sorry about that. We will send new headers." });
    expect((await rival.client.put(`/seller/reviews/${id}/response`, { body: "Buy from us instead" })).status).toBe(404);
    for (const r of [await shop.client.delete(`/seller/reviews/${id}`), await shop.client.patch(`/seller/reviews/${id}`, { rating: 5 })]) expect(r.status).toBe(404);
    const list = await w.visitor().ok("GET", `/products/${board.id}/reviews`);
    expect(list.items[0]).toMatchObject({ rating: 2, author: "Karim", sellerResponse: "Sorry about that. We will send new headers." });
    expect(JSON.stringify(list)).not.toContain(o.invoiceId);
    expect((await w.visitor().ok("GET", `/products/${board.slug}`))).toMatchObject({ ratingAvg: 2, ratingCount: 1 });
  });
  it("work for a guest order after it is added to an account", async () => {
    const guest = w.visitor();
    const r = await buy(guest, { variantId: board.variantId });
    await ship(shop, (await w.one("SELECT order_id FROM invoices WHERE id = ?", r.body.invoiceId)).order_id);
    const later = await signUp(w, `later${r.body.invoiceId.toLowerCase()}@shop.test`);
    expect((await review(later, r.body.invoiceId)).status).toBe(403);
    expect((await later.post(`/orders/${r.body.invoiceId}/claim`)).status).toBe(404);
    await later.ok("POST", `/orders/${r.body.invoiceId}/claim`, {}, { "x-order-token": r.body.accessToken });
    expect((await review(later, r.body.invoiceId)).status).toBe(201);
  });
});

describe("returns", () => {
  it("run from request to refund, never above what was paid", async () => {
    await shop.client.ok("POST", "/seller/coupons", { code: `R${Date.now()}`, kind: "percent", percentOff: 10 }).then(async ({ id }) => {
      await buyer.ok("POST", "/cart/items", { variantId: board.variantId, quantity: 2 });
      await buyer.ok("PUT", "/cart/coupon", { code: (await w.one("SELECT code FROM coupons WHERE id = ?", id)).code });
    });
    const r = await buy(buyer);
    const { order_id: id } = await w.one("SELECT order_id FROM invoices WHERE id = ?", r.body.invoiceId);
    await ship(shop, id);
    await shop.client.ok("POST", `/seller/orders/${id}/payment`, { status: "cod_collected" });
    const order = await buyer.ok("GET", `/orders/${r.body.invoiceId}`);
    const evidence = await buyer.upload("evidence");
    const request = { orderItemId: order.items[0].id, quantity: 1, reasonCode: "defective", details: "The board does not power on at all.", evidenceAssetId: evidence.id };
    await buyer.ok("POST", `/orders/${r.body.invoiceId}/returns`, request);
    expectCode(await buyer.post(`/orders/${r.body.invoiceId}/returns`, request), 409, "RETURN_EXISTS");
    const { returns } = await shop.client.ok("GET", `/seller/orders/${id}`);
    const path = `/seller/orders/${id}/returns/${returns[0].id}`;
    expect((await shop.client.raw("GET", `/api${path}/evidence`)).status).toBe(200);
    expect((await rival.client.get(`${path}/evidence`)).status).toBe(404);
    await shop.client.ok("POST", path, { status: "approved" });
    await shop.client.ok("POST", path, { status: "received", restock: true });
    expect(await stock(board.variantId)).toEqual({ on_hand: 9, reserved: 0 });
    expect((await shop.client.post(path, { status: "refunded", refund: 65_000 })).status).toBe(400);
    const done = await shop.client.ok("POST", path, { status: "refunded" });
    expect(done.returns[0].refund).toBe(58_500);
    expect(done.payment.refunded).toBe(58_500);
  });
  it("are decided by support when the seller refuses", async () => {
    for (const [outcome, status] of [["seller_fault", "approved"], ["customer_fault", "rejected"]] as const) {
      w.advance(601);
      const o = await place();
      await ship(shop, o.id);
      const { items } = await buyer.ok("GET", `/orders/${o.invoiceId}`);
      const evidence = await buyer.upload("evidence");
      await buyer.ok("POST", `/orders/${o.invoiceId}/returns`, { orderItemId: items[0].id, quantity: 1, reasonCode: "defective", details: "The board does not power on at all.", evidenceAssetId: evidence.id });
      const ret = (await shop.client.ok("GET", `/seller/orders/${o.id}`)).returns[0];
      await shop.client.ok("POST", `/seller/orders/${o.id}/returns/${ret.id}`, { status: "rejected", note: "It worked when it was packed." });
      const ticket = await buyer.ok("POST", "/support/tickets", { category: "return_dispute", subject: "Return refused", message: "The seller refused although the board is dead.", invoiceId: o.invoiceId, returnId: ret.id });
      expect((await admin.raw("GET", `/api/admin/orders/${o.id}/files/return/${ret.id}`)).status).toBe(200);
      expect((await buyer.get(`/admin/orders/${o.id}/files/return/${ret.id}`)).status).toBe(403);
      expectCode(await admin.patch(`/admin/support/${ticket.id}`, { status: "resolved", resolution: "Checked the photos." }), 400, "OUTCOME_REQUIRED");
      await admin.ok("PATCH", `/admin/support/${ticket.id}`, { status: "resolved", outcome, resolution: "Checked the photos." });
      expect((await buyer.ok("GET", `/orders/${o.invoiceId}`)).returns[0].status).toBe(status);
    }
  });
  it("close after the return window", async () => {
    const o = await place();
    await ship(shop, o.id);
    const { items } = await buyer.ok("GET", `/orders/${o.invoiceId}`);
    w.advance(8 * 86_400);
    expectCode(await buyer.post(`/orders/${o.invoiceId}/returns`, { orderItemId: items[0].id, quantity: 1, reasonCode: "changed_mind", details: "I no longer need this board." }), 409, "RETURN_WINDOW_CLOSED");
  });
});

describe("notifications", () => {
  it("tell the seller about new orders and the buyer about progress", async () => {
    const o = await place();
    await shop.client.ok("POST", `/seller/orders/${o.id}/status`, { status: "confirmed" });
    expect((await shop.client.ok("GET", "/account/notifications?audience=seller")).items[0].title).toContain(o.invoiceId);
    expect((await buyer.ok("GET", "/account/notifications")).items[0].title).toBe(`Confirmed: ${o.invoiceId}`);
    expect(w.mails.some((m) => m.to === "buyer@shop.test" && m.subject === `Confirmed: ${o.invoiceId}`)).toBe(true);
  });
});

describe("email identities", () => {
  it("sends from the platform address and puts the other party in Reply-To", async () => {
    const before = w.mails.length;
    const o = await place();
    const sent = w.mails.slice(before);
    const placed = sent.find((m) => m.to === "buyer@shop.test" && m.subject.startsWith("Order received:"));
    expect(placed).toMatchObject({ from: { email: "shop@shop.test", name: "IoTClub" }, replyTo: { email: "volthouse@shop.test" } });
    const notified = sent.find((m) => m.to === "volthouse@shop.test" && m.subject.startsWith("New order for Volt House:"));
    expect(notified).toMatchObject({ from: { email: "shop@shop.test" }, replyTo: { email: "buyer@shop.test" } });
    await shop.client.ok("POST", `/seller/orders/${o.id}/status`, { status: "confirmed" });
    expect(w.mails.find((m) => m.subject === `Confirmed: ${o.invoiceId}`)).toMatchObject({ from: { email: "shop@shop.test" }, replyTo: { email: "volthouse@shop.test" } });
    // Platform mail such as a password reset carries no reply-to at all.
    await w.visitor().post("/auth/forgot-password", { email: "buyer@shop.test" });
    const reset = w.mails.findLast((m) => m.subject.endsWith("is your password reset code"));
    expect(reset).toBeDefined();
    expect("replyTo" in reset!).toBe(false);
    expect(reset!.from.email).toBe("shop@shop.test");
  });
});

describe("cash on delivery advance", () => {
  const configure = (mode: "none" | "delivery" | "custom", minor = 0) => shop.client.ok("PUT", "/seller/payment-methods/cod", { instructions: "Keep the exact amount ready.", isEnabled: true, advanceMode: mode, advanceMinor: minor });
  afterAll(async () => { await configure("none"); });

  it("rejects a custom advance below one taka", async () => {
    expectCode(await shop.client.put("/seller/payment-methods/cod", { instructions: "", isEnabled: true, advanceMode: "custom", advanceMinor: 50 }), 400, "ADVANCE_TOO_SMALL");
  });

  it("charges the configured advance, never more than half the order, and blocks confirmation until it is verified", async () => {
    await configure("custom", 99_999_99);
    const missing = await buy(buyer, { variantId: board.variantId });
    expectCode(missing, 422, "VALIDATION");
    const o = await place(buyer, { extra: { advanceMethod: "bkash", advanceReference: "ADV1000001" } });
    const view = await buyer.ok("GET", `/orders/${o.invoiceId}`);
    expect(view.payment.advance).toMatchObject({ minor: Math.floor(view.total / 2), status: "awaiting_verification", method: "bkash" });
    expectCode(await shop.client.post(`/seller/orders/${o.id}/status`, { status: "confirmed" }), 409, "ADVANCE_NOT_VERIFIED");

    await shop.client.ok("POST", `/seller/orders/${o.id}/advance`, { decision: "failed", note: "No such transaction" });
    expect((await buyer.ok("GET", `/orders/${o.invoiceId}`)).payment.advance.status).toBe("failed");
    await buyer.ok("POST", `/orders/${o.invoiceId}/payment-reference`, { transactionReference: "ADV1000001B" });
    expect((await buyer.ok("GET", `/orders/${o.invoiceId}`)).payment.advance).toMatchObject({ status: "awaiting_verification", reference: "ADV1000001B" });
    expectCode(await shop.client.post(`/seller/orders/${o.id}/status`, { status: "confirmed" }), 409, "ADVANCE_NOT_VERIFIED");

    await shop.client.ok("POST", `/seller/orders/${o.id}/advance`, { decision: "verified", note: "Seen in bKash" });
    expect((await buyer.ok("GET", `/orders/${o.invoiceId}`)).payment.advance).toMatchObject({ status: "verified", verifiedAt: expect.any(Number) });
    await ship(shop, o.id, "shipped");
    const events = await w.all("SELECT from_status, to_status, actor_type FROM payment_events e JOIN payments p ON p.id = e.payment_id WHERE p.order_id = ? ORDER BY e.rowid", o.id);
    expect(events).toEqual([
      { from_status: null, to_status: "cod_pending", actor_type: "customer" },
      { from_status: "awaiting_verification", to_status: "failed", actor_type: "seller" },
      { from_status: "failed", to_status: "awaiting_verification", actor_type: "customer" },
      { from_status: "awaiting_verification", to_status: "verified", actor_type: "seller" },
    ]);
    expectCode(await shop.client.post(`/seller/orders/${o.id}/advance`, { decision: "verified" }), 409, "INVALID_TRANSITION");
  });

  it("takes the delivery charge as the advance when the seller chooses that option", async () => {
    await configure("delivery");
    const o = await place(buyer, { extra: { advanceMethod: "bkash", advanceReference: "ADV1000002" } });
    const view = await buyer.ok("GET", `/orders/${o.invoiceId}`);
    expect(view.payment.advance.minor).toBe(view.shippingFee);
    expect(view.payment.advance.minor).toBeGreaterThan(0);
    // No advance: a plain cash-on-delivery order behaves exactly as before.
    await configure("none");
    const plain = await place(buyer);
    const plainView = await buyer.ok("GET", `/orders/${plain.invoiceId}`);
    expect(plainView.payment.advance).toMatchObject({ minor: 0, status: "none" });
    await ship(shop, plain.id, "shipped");
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADDRESS, buy, expectCode, listProduct, openShop, orderKey, PASSWORD, signUp, superAdmin, World, type Client, type Listed, type Shop } from "./harness";

let w: World;
let shop: Shop;
let rival: Shop;
let board: Listed;
let other: Listed;
beforeAll(async () => {
  w = await World.create();
  const admin = await superAdmin(w);
  shop = await openShop(w, admin, "Volt House");
  rival = await openShop(w, admin, "Circuit Bazaar");
  other = await listProduct(w, rival, { name: "OLED 0.96 inch display", modelNumber: "SSD1306" });
});
beforeEach(async () => { board = await listProduct(w, shop); });
afterAll(() => w.close());

const stock = (variantId: string) => w.one("SELECT on_hand, reserved FROM product_inventory WHERE variant_id = ?", variantId);
const checkoutBody = (total: number, extra: Record<string, unknown> = {}) => ({ idempotencyKey: orderKey(), address: ADDRESS, email: "", service: "standard", paymentMethod: "cod", expectedTotal: total, ...extra });

describe("cart", () => {
  it("holds one seller and only switches when the shopper agrees", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId, quantity: 2 });
    const refused = await c.post("/cart/items", { variantId: other.variantId });
    expectCode(refused, 409, "DIFFERENT_SELLER");
    expect(refused.body.error.details).toEqual({ currentStore: "Volt House", newStore: "Circuit Bazaar" });
    expect((await c.ok("GET", "/cart")).lines).toHaveLength(1);
    await c.ok("POST", "/cart/items", { variantId: other.variantId, replaceCart: true });
    const cart = await c.ok("GET", "/cart");
    expect(cart.store.name).toBe("Circuit Bazaar");
    expect(cart.lines.map((l: { variantId: string }) => l.variantId)).toEqual([other.variantId]);
  });

  it("cannot mix sellers even in the database", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId });
    const cart = await w.one("SELECT cart_id FROM cart_items WHERE variant_id = ?", board.variantId);
    await expect(w.run("INSERT INTO cart_items (cart_id, store_id, variant_id, quantity, created_at, updated_at) VALUES (?,?,?,1,0,0)", cart.cart_id, rival.storeId, other.variantId)).rejects.toThrow(/FOREIGN KEY/);
  });

  it("refuses more than the available stock", async () => {
    const c = w.visitor();
    expectCode(await c.post("/cart/items", { variantId: board.variantId, quantity: 11 }), 409, "INSUFFICIENT_STOCK");
    await c.ok("POST", "/cart/items", { variantId: board.variantId, quantity: 10 });
    expectCode(await c.patch(`/cart/items/${board.variantId}`, { quantity: 12 }), 409, "INSUFFICIENT_STOCK");
  });

  it("follows the shopper into a new account", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId, quantity: 3 });
    const email = "carry@shop.test";
    await c.ok("POST", "/auth/register", { fullName: "Carry Over", email, password: PASSWORD, acceptTerms: true });
    await c.ok("POST", "/auth/verify-email", { email, code: w.code(email) });
    await c.refresh();
    expect((await c.ok("GET", "/cart")).lines[0].quantity).toBe(3);
  });

  it("stops sellers from buying their own products", async () => {
    expectCode(await shop.client.post("/cart/items", { variantId: board.variantId }), 400, "OWN_STORE");
  });
});

describe("guest checkout", () => {
  it("creates one invoice, one payment and one delivery, and reserves stock", async () => {
    const c = w.visitor();
    const r = await buy(c, { variantId: board.variantId, quantity: 2 });
    expect(r.status).toBe(201);
    expect(r.body.invoiceId).toMatch(/^INV-2612-[0-9A-Z]{8}$/);
    expect(await stock(board.variantId)).toEqual({ on_hand: 10, reserved: 2 });
    const order = await c.ok("GET", `/orders/${r.body.invoiceId}`, undefined, { "x-order-token": r.body.accessToken });
    expect(order).toMatchObject({ subtotal: 130_000, shippingFee: 6000, discount: 0, total: 136_000, status: "placed" });
    const counts = await w.one("SELECT (SELECT COUNT(*) FROM invoices WHERE order_id = ?1) i, (SELECT COUNT(*) FROM payments WHERE order_id = ?1) p, (SELECT COUNT(*) FROM shipments WHERE order_id = ?1) s", order.id);
    expect(counts).toEqual({ i: 1, p: 1, s: 1 });
    expect((await c.ok("GET", "/cart")).lines).toEqual([]);
  });

  it("opens an order only with the right mobile number or token", async () => {
    const c = w.visitor();
    const { body } = await buy(c, { variantId: board.variantId });
    const stranger = w.visitor();
    expect((await stranger.get(`/orders/${body.invoiceId}`)).status).toBe(404);
    expect((await stranger.get(`/orders/${body.invoiceId}?token=guess`)).status).toBe(404);
    expect((await stranger.post("/orders/lookup", { invoiceId: body.invoiceId, phone: "01511111111" })).status).toBe(404);
    const found = await stranger.ok("POST", "/orders/lookup", { invoiceId: body.invoiceId, phone: ADDRESS.phone });
    expect((await stranger.get(`/orders/${body.invoiceId}`, { "x-order-token": found.accessToken })).status).toBe(200);
  });

  it("slows down invoice guessing", async () => {
    const c = w.visitor();
    let status = 0;
    for (let i = 0; i < 21; i++) status = (await c.post("/orders/lookup", { invoiceId: `INV-2612-AAAAAA${String(i).padStart(2, "0")}`, phone: ADDRESS.phone })).status;
    expect(status).toBe(429);
  });

  it("checks the address against the district list", async () => {
    const r = await buy(w.visitor(), { variantId: board.variantId, address: { area: "Not A Place", phone: "12345" } });
    expectCode(r, 422, "VALIDATION");
    expect(Object.keys(r.body.error.details.fields)).toContain("address.phone");
  });
});

describe("account checkout", () => {
  it("belongs to the account, and nobody else can open it", async () => {
    const buyer = await signUp(w, "buyer@shop.test");
    const { body } = await buy(buyer, { variantId: board.variantId });
    expect(body.accessToken).toBeNull();
    expect((await buyer.get(`/orders/${body.invoiceId}`)).status).toBe(200);
    expect((await buyer.ok("GET", "/account/orders")).items[0].invoiceId).toBe(body.invoiceId);
    const snoop = await signUp(w, "snoop@shop.test");
    expect((await snoop.get(`/orders/${body.invoiceId}`)).status).toBe(404);
    expect((await snoop.post(`/orders/${body.invoiceId}/cancel`, { reasonCode: "changed_mind" })).status).toBe(404);
    expectCode(await w.visitor().post("/orders/lookup", { invoiceId: body.invoiceId, phone: ADDRESS.phone }), 403, "ACCOUNT_ORDER");
  });
});

describe("price integrity", () => {
  it("rejects a tampered total and ignores a supplied invoice number", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId });
    expectCode(await c.post("/checkout", checkoutBody(100)), 409, "TOTAL_CHANGED");
    const r = await c.post("/checkout", checkoutBody(71_000, { invoiceId: "INV-0000-HACKED00", total: 1, items: [] }));
    expect(r.status).toBe(201);
    expect(r.body.invoiceId).not.toContain("HACKED");
  });

  it("asks again when the seller changes the price before the order", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId });
    await w.run("UPDATE product_variants SET price_minor = 70000 WHERE id = ?", board.variantId);
    const r = await c.post("/checkout", checkoutBody(71_000));
    expectCode(r, 409, "TOTAL_CHANGED");
    expect(r.body.error.details.total).toBe(76_000);
  });
});

describe("duplicate submissions", () => {
  it("return the first order when the button is pressed twice", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId });
    const body = checkoutBody(71_000);
    const [a, b] = await Promise.all([c.post("/checkout", body), c.post("/checkout", body)]);
    const again = await c.post("/checkout", body);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(new Set([a.body.invoiceId, b.body.invoiceId, again.body.invoiceId]).size).toBe(1);
    expect(await stock(board.variantId)).toEqual({ on_hand: 10, reserved: 1 });
  });

  it("never order one cart twice from two tabs with different keys", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId });
    const replies = await Promise.all([1, 2, 3].map(() => c.post("/checkout", checkoutBody(71_000))));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await stock(board.variantId)).toEqual({ on_hand: 10, reserved: 1 });
  });
});

describe("concurrent buyers", () => {
  it("cannot oversell the last unit", async () => {
    const last = await listProduct(w, shop, { name: "Last unit board" }, { stock: 1 });
    const buyers = Array.from({ length: 5 }, () => w.visitor());
    for (const b of buyers) await b.ok("POST", "/cart/items", { variantId: last.variantId });
    const replies = await Promise.all(buyers.map((b, i) => b.post("/checkout", checkoutBody(71_000, { address: { ...ADDRESS, phone: `0191234560${i}` } }))));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(replies.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await stock(last.variantId)).toEqual({ on_hand: 1, reserved: 1 });
    expect((await w.visitor().ok("GET", `/products/${last.slug}`)).stock).toBe(0);
  });
});

describe("delivery charges", () => {
  it("come from the most specific zone, with free delivery over the threshold", async () => {
    const c = w.visitor();
    await c.ok("POST", "/cart/items", { variantId: board.variantId });
    const quote = async (district: string, area: string, service = "standard") => (await c.ok("GET", `/checkout?district=${district}&area=${area}&service=${service}`)).quote;
    expect((await quote("Dhaka", "Dhanmondi")).shippingFee).toBe(6000);
    expect((await quote("Dhaka", "Dhanmondi", "express")).shippingFee).toBe(12_000);
    expect((await quote("Khulna", "Khalishpur")).shippingFee).toBe(12_000);
    await c.ok("PATCH", `/cart/items/${board.variantId}`, { quantity: 4 });
    expect((await quote("Dhaka", "Dhanmondi")).shippingFee).toBe(0);
  });

  it("respect product restrictions", async () => {
    const local = await listProduct(w, shop, { name: "Fragile display panel", shippingMode: "only", shippingDistricts: ["Dhaka"] });
    const r = await buy(w.visitor(), { variantId: local.variantId, address: { district: "Khulna", area: "Khalishpur" } });
    expectCode(r, 409, "CART_ISSUES");
  });
});

describe("coupons", () => {
  const coupon = (body: Record<string, unknown>) => shop.client.ok("POST", "/seller/coupons", { kind: "percent", percentOff: 10, ...body });
  const apply = async (code: string, quantity = 1): Promise<{ client: Client; reply: Awaited<ReturnType<Client["put"]>> }> => {
    const client = w.visitor();
    await client.ok("POST", "/cart/items", { variantId: board.variantId, quantity });
    return { client, reply: await client.put("/cart/coupon", { code }) };
  };

  it("only work with the seller who issued them", async () => {
    await rival.client.ok("POST", "/seller/coupons", { code: "RIVAL20", kind: "percent", percentOff: 20 });
    expectCode((await apply("RIVAL20")).reply, 400, "COUPON_INVALID");
  });

  it("apply percentage caps, minimums and dates", async () => {
    await coupon({ code: "CAP", percentOff: 50, maxDiscount: 10_000 });
    expect((await apply("cap")).reply.body.discount).toBe(10_000);
    await coupon({ code: "BIG", minOrder: 500_000 });
    expectCode((await apply("BIG")).reply, 400, "COUPON_UNAVAILABLE");
    await coupon({ code: "OLD", endsAt: Date.now() - 1000 });
    expectCode((await apply("OLD")).reply, 400, "COUPON_UNAVAILABLE");
    await coupon({ code: "NOTTHIS", productMode: "exclude", productIds: [board.id] });
    expectCode((await apply("NOTTHIS")).reply, 400, "COUPON_UNAVAILABLE");
  });

  it("are dropped when the cart changes seller", async () => {
    await coupon({ code: "STAY" });
    const { client } = await apply("STAY");
    await client.ok("POST", "/cart/items", { variantId: other.variantId, replaceCart: true });
    expect((await client.ok("GET", "/cart")).coupon).toBeNull();
  });

  it("respect the total limit when several people order at once", async () => {
    await coupon({ code: "ONEUSE", usageLimit: 1 });
    const buyers = await Promise.all([1, 2, 3].map(async () => (await apply("ONEUSE")).client));
    const replies = await Promise.all(buyers.map((b, i) => b.post("/checkout", checkoutBody(64_500, { address: { ...ADDRESS, phone: `0181234560${i}` } }))));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await w.one("SELECT used_count FROM coupons WHERE code = 'ONEUSE'")).used_count).toBe(1);
  });

  it("respect the per-customer limit across guest orders with the same number, and return after cancellation", async () => {
    await coupon({ code: "ONCE", perCustomerLimit: 1 });
    const phone = "01712000111";
    const first = await apply("ONCE");
    const order = await buy(first.client, { address: { phone } });
    expect(order.status).toBe(201);
    const second = await apply("ONCE");
    expect((await buy(second.client, { address: { phone } })).body.error.code).toBe("COUPON_UNAVAILABLE");
    await first.client.ok("POST", `/orders/${order.body.invoiceId}/cancel`, { reasonCode: "changed_mind" }, { "x-order-token": order.body.accessToken });
    expect((await buy(second.client, { address: { phone } })).status).toBe(201);
  });
});

describe("manual payments", () => {
  beforeAll(async () => { w.advance(601); await shop.client.ok("PUT", "/seller/payment-methods/bkash", { isEnabled: true, accountType: "merchant", accountName: "Volt House", accountNumber: "01712345678", instructions: "Send as payment", requiresReference: true }); });
  it("need a transaction ID and wait for the seller", async () => {
    const c = w.visitor();
    expectCode(await buy(c, { variantId: board.variantId, paymentMethod: "bkash" }), 422, "VALIDATION");
    const r = await buy(c, { paymentMethod: "bkash", extra: { transactionReference: "9BX7K2LQ1M", senderNumber: "01912345678" } });
    expect(r.status).toBe(201);
    const order = await c.ok("GET", `/orders/${r.body.invoiceId}`, undefined, { "x-order-token": r.body.accessToken });
    expect(order.payment.status).toBe("awaiting_verification");
    const again = w.visitor();
    expectCode(await buy(again, { variantId: board.variantId, paymentMethod: "bkash", extra: { transactionReference: "9bx7k2lq1m" } }), 409, "REFERENCE_USED");
  });
  it("are refused when the seller does not offer them", async () => {
    expectCode(await buy(w.visitor(), { variantId: board.variantId, paymentMethod: "nagad", extra: { transactionReference: "ABCD1234" } }), 409, "PAYMENT_METHOD_UNAVAILABLE");
  });
});

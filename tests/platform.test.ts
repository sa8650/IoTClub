import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDRESS, buy, expectCode, listProduct, openShop, ship, signUp, superAdmin, World, type Client, type Listed, type Shop } from "./harness";

let w: World;
let admin: Client;
let shop: Shop;
let rival: Shop;
let buyer: Client;
let other: Client;
let board: Listed;
let invoiceId = "";
let orderId = "";
beforeAll(async () => {
  w = await World.create();
  admin = await superAdmin(w);
  shop = await openShop(w, admin, "Volt House");
  rival = await openShop(w, admin, "Circuit Bazaar");
  buyer = await signUp(w, "buyer@shop.test", "Karim Ahmed");
  other = await signUp(w, "other@shop.test", "Nadia Islam");
  board = await listProduct(w, shop, {}, { stock: 6 });
  invoiceId = (await buy(buyer, { variantId: board.variantId, quantity: 2 })).body.invoiceId;
  orderId = (await w.one("SELECT order_id FROM invoices WHERE id = ?", invoiceId)).order_id;
});
afterAll(() => w.close());

describe("privacy", () => {
  it("keeps orders between the buyer, the seller and the marketplace", async () => {
    for (const c of [other, w.visitor(), rival.client]) expect((await c.get(`/orders/${invoiceId}`)).status).toBe(404);
    expect((await rival.client.get(`/seller/orders/${orderId}`)).status).toBe(404);
    expect((await admin.ok("GET", `/admin/orders/${orderId}`)).invoiceId).toBe(invoiceId);
  });
  it("answers a guest lookup only with the matching phone, and slows guessing down", async () => {
    const guest = (await buy(w.visitor(), { variantId: (await listProduct(w, rival)).variantId })).body;
    const c = w.visitor();
    expect((await c.post("/orders/lookup", { invoiceId: guest.invoiceId, phone: "01700000000" })).status).toBe(404);
    expect((await c.ok("POST", "/orders/lookup", { invoiceId: guest.invoiceId, phone: ADDRESS.phone })).accessToken).toBe(guest.accessToken);
    expectCode(await c.post("/orders/lookup", { invoiceId, phone: ADDRESS.phone }), 403, "ACCOUNT_ORDER");
    let last = 0;
    for (let i = 0; i < 20 && last !== 429; i++) last = (await c.post("/orders/lookup", { invoiceId, phone: `0170000${String(i).padStart(4, "0")}` })).status;
    expect(last).toBe(429);
  });
  it("never shows contact details, documents or secrets in public responses", async () => {
    const c = w.visitor();
    const body = JSON.stringify(await Promise.all(["/home", "/products", `/products/${board.slug}`, "/stores", `/stores/${shop.slug}`, `/products/${board.id}/questions`, "/session"].map((p) => c.ok("GET", p))));
    for (const secret of [ADDRESS.phone, "buyer@shop.test", "volthouse@shop.test", "nid", "password", "Rahim Uddin"]) expect(body.toLowerCase(), secret).not.toContain(secret.toLowerCase());
  });
  it("keeps conversations between two people", async () => {
    const { id } = await buyer.ok("POST", "/conversations", { storeId: shop.storeId, body: "Is the CP2102 driver needed?", productId: board.id, invoiceId });
    expect((await shop.client.ok("GET", `/conversations/${id}`)).messages[0]).toMatchObject({ body: "Is the CP2102 driver needed?", invoiceId });
    await shop.client.ok("POST", `/conversations/${id}/messages`, { body: "Yes, on Windows 10." });
    expect((await buyer.refresh()).counts.messages).toBe(1);
    for (const c of [other, rival.client, admin]) expect((await c.get(`/conversations/${id}`)).status).toBe(404);
    expect((await other.post(`/conversations/${id}/messages`, { body: "Let me in" })).status).toBe(404);
    // An administrator can read it only through an open report, and that is logged.
    await buyer.ok("POST", "/reports", { targetType: "conversation", targetId: id, reason: "abusive", details: "Rude replies" });
    const report = (await admin.ok("GET", "/admin/reports")).items[0];
    expect((await admin.ok("POST", `/admin/reports/${report.id}/conversation`)).length).toBe(2);
    expect((await w.one("SELECT COUNT(*) n FROM admin_audit_logs WHERE action = 'conversation.viewed'")).n).toBe(1);
    await admin.ok("POST", `/admin/reports/${report.id}/resolve`, { status: "actioned", resolution: "Warned the seller", blockConversation: true });
    expectCode(await buyer.post(`/conversations/${id}/messages`, { body: "Hello again" }), 403, "BLOCKED");
  });
  it("keeps addresses, wishlists and notifications personal", async () => {
    await buyer.ok("POST", "/account/addresses", { label: "Home", address: ADDRESS, isDefault: true });
    const { id } = (await buyer.ok("GET", "/account/addresses"))[0];
    expect((await other.put(`/account/addresses/${id}`, { label: "Mine", address: ADDRESS, isDefault: true })).status).toBe(404);
    expect((await other.delete(`/account/addresses/${id}`)).status).toBe(404);
    expect(JSON.stringify(await other.ok("GET", "/account/addresses"))).not.toContain(ADDRESS.phone);
    expect((await other.ok("GET", "/account/orders")).total).toBe(0);
  });
  it("warns the seller once stock runs low", async () => {
    await shop.client.ok("GET", "/seller/inventory");
    await buy(other, { variantId: board.variantId, quantity: 3 });
    const { items } = await shop.client.ok("GET", "/account/notifications?audience=seller");
    expect(items.map((n: any) => n.title)).toContain("Low stock: ESP32 DevKit V1 development board");
    await buy(other, { variantId: board.variantId, quantity: 1 });
    expect((await shop.client.ok("GET", "/account/notifications?audience=seller")).items.map((n: any) => n.title)).toContain("Out of stock: ESP32 DevKit V1 development board");
  });
});

describe("support requests", () => {
  it("run between the customer and the team, with private notes kept private", async () => {
    const t = await buyer.ok("POST", "/support/tickets", { category: "order_problem", subject: "Parcel is late", message: "The courier has not called me for four days.", invoiceId });
    const id = (await w.one("SELECT id FROM support_tickets ORDER BY created_at DESC LIMIT 1")).id;
    expect(t.number).toBeTruthy();
    expect((await other.get(`/support/tickets/${id}`)).status).toBe(404);
    await admin.ok("POST", `/admin/support/${id}/messages`, { body: "Seller has two late parcels", isInternal: true });
    await admin.ok("POST", `/admin/support/${id}/messages`, { body: "We asked the courier for an update." });
    const view = JSON.stringify(await buyer.ok("GET", `/support/tickets/${id}`));
    expect(view).toContain("We asked the courier");
    expect(view).not.toContain("two late parcels");
  });
});

describe("administrator permissions", () => {
  let agent: Client;
  beforeAll(async () => {
    agent = await signUp(w, "agent@shop.test", "Support Agent");
    const { id } = await admin.ok("POST", "/admin/security/roles", { name: "Order desk", description: "", permissions: ["overview.view", "orders.view", "roles.manage"] });
    await admin.ok("PUT", "/admin/security/members", { email: "agent@shop.test", roleId: id });
    await agent.refresh();
  });
  it("limit each role to its own pages", async () => {
    expect((await agent.get("/admin/orders")).status).toBe(200);
    for (const path of ["/admin/customers", "/admin/verification", "/admin/settings", "/admin/audit", "/admin/ranking/sellers", "/admin/support", "/admin/reports", "/admin/products"]) expect((await agent.get(path)).status, path).toBe(403);
    expect((await agent.post(`/admin/orders/${orderId}/cancel`, { reason: "Trying anyway" })).status).toBe(403);
  });
  it("stop people from granting more than they have", async () => {
    expectCode(await agent.post("/admin/security/roles", { name: "Everything", permissions: ["settings.manage"] }), 403, "GRANT_DENIED");
    expectCode(await agent.put("/admin/security/members", { email: "other@shop.test", roleId: "role_super_admin" }), 403, "GRANT_DENIED");
    const me = (await admin.refresh()).user.id;
    expectCode(await agent.delete(`/admin/security/members/${me}`), 403, "GRANT_DENIED");
  });
  it("end when access is removed", async () => {
    await admin.ok("DELETE", `/admin/security/members/${(await agent.refresh()).user.id}`);
    expect((await agent.get("/admin/orders")).status).toBe(401);
  });
  it("are recorded", async () => {
    const { items } = await admin.ok("GET", "/admin/audit?pageSize=100");
    expect(items.map((i: any) => i.action)).toEqual(expect.arrayContaining(["role.created", "member.added", "member.removed"]));
  });
});

describe("platform settings", () => {
  it("reach the public site, and reject bad values", async () => {
    const { site } = await admin.ok("GET", "/admin/settings");
    await admin.ok("PUT", "/admin/settings/site", { ...site, siteName: "Circuit Market" });
    expect((await w.visitor().ok("GET", "/session")).site.siteName).toBe("Circuit Market");
    expect((await admin.put("/admin/settings/site", { ...site, siteName: "" })).status).toBe(422);
    expect((await admin.put("/admin/settings/ranking", {})).status).toBeGreaterThanOrEqual(400);
  });
  it("show setup status without showing secrets", async () => {
    const text = JSON.stringify(await admin.ok("GET", "/admin/setup"));
    for (const secret of ["test-session-secret", "abababab", "test-admin-setup-token", "test-brevo-key"]) expect(text).not.toContain(secret);
  });
  it("runs maintenance on demand", async () => {
    expect((await admin.post("/admin/setup/maintenance")).status).toBe(200);
  });
});

/** Every readable route answers without a server error, with data present, for the person who may use it. */
describe("every GET route", () => {
  const routes: [file: string, prefix: string, who: () => Client][] = [
    ["storefront", "", () => buyer], ["checkout", "", () => buyer], ["account", "/account", () => buyer], ["interaction", "", () => buyer],
    ["seller/application", "/seller", () => shop.client], ["seller/products", "/seller", () => shop.client], ["seller/promotions", "/seller", () => shop.client], ["seller/orders", "/seller", () => shop.client], ["seller/store", "/seller", () => shop.client],
    ["admin/people", "/admin", () => admin], ["admin/catalog", "/admin", () => admin], ["admin/operations", "/admin", () => admin], ["admin/platform", "/admin", () => admin],
  ];
  it("responds", async () => {
    await ship(shop, orderId);
    await buyer.ok("POST", "/reviews", { invoiceId, productId: board.id, rating: 4, body: "Works, but the packaging was thin." });
    await buyer.ok("PUT", `/account/wishlist/${board.id}`).catch(() => buyer.ok("POST", "/account/wishlist", { productId: board.id }));
    const seen: string[] = [];
    const bad: string[] = [];
    for (const [file, prefix, who] of routes) {
      const source = readFileSync(new URL(`../server/routes/${file}.ts`, import.meta.url), "utf8");
      for (const [, path] of source.matchAll(/^\w+\.get\("([^"]+)"/gm)) {
        if (/evidence|documents|proofs|\/file/.test(path!)) continue;
        const customer = (await w.one("SELECT id FROM users WHERE email = 'buyer@shop.test'")).id as string;
        const fill = path!.replace(":slug", path!.startsWith("/stores") ? shop.slug : path!.startsWith("/pages/") ? "help" : board.slug).replace(":invoiceId", invoiceId).replace(/:(id|productId|storeId)/, () =>
          /orders/.test(path!) ? orderId : /products/.test(path!) ? board.id : /customers/.test(path!) ? customer : /stores|verification|ranking/.test(path!) ? shop.storeId : "ID");
        if (fill.includes("ID") || fill.includes(":")) { seen.push(`skip ${prefix}${path}`); continue; }
        const r = await who().get(`${prefix}${fill}`);
        seen.push(`${r.status} ${prefix}${path}`);
        if (r.status !== 200) bad.push(`${r.status} ${prefix}${fill} ${JSON.stringify(r.body).slice(0, 160)}`);
      }
    }
    expect(bad).toEqual([]);
    expect(seen.length).toBeGreaterThan(70);
    expect(seen.filter((s) => s.startsWith("skip")).length).toBeLessThan(12);
  });
  it("covers every route file", () => {
    const files = readdirSync(new URL("../server/routes/", import.meta.url), { recursive: true }).map(String).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, ""));
    expect(files.filter((f) => !routes.some(([r]) => r === f) && f !== "auth" && !f.endsWith("index"))).toEqual([]);
  });
});

const emptyModal = { enabled: false, type: "promotion", title: "", message: "", imageAssetId: "", link: "", frequency: "session", periodHours: 24, startsAt: 0, endsAt: 0 };
describe("site notices", () => {
  it("reach the session without a deployment, and incomplete popups are refused", async () => {
    await admin.ok("PUT", "/admin/announcements", { bar: { enabled: true, text: "Free delivery inside Dhaka this week", link: "/shipping-policy" }, modal: emptyModal });
    const seen = await w.visitor().ok("GET", "/session");
    expect(seen.announcements.bar).toEqual({ text: "Free delivery inside Dhaka this week", link: "/shipping-policy" });
    expect(seen.announcements.modal).toBe(null);
    const bad = await admin.put("/admin/announcements", { bar: { enabled: false, text: "", link: "" }, modal: { ...emptyModal, enabled: true } });
    expect(bad.status).toBe(400);
    await admin.ok("PUT", "/admin/announcements", { bar: { enabled: false, text: "", link: "" }, modal: { ...emptyModal, enabled: true, title: "Monsoon sale", message: "Up to 30% off selected boards.", link: "/products" } });
    const withModal = await w.visitor().ok("GET", "/session");
    expect(withModal.announcements.modal).toMatchObject({ type: "promotion", title: "Monsoon sale", frequency: "session" });
    await admin.ok("PUT", "/admin/announcements", { bar: { enabled: false, text: "", link: "" }, modal: emptyModal });
  });
});

describe("public pages", () => {
  it("keep published copy live while drafts stay private, with tokens filled in", async () => {
    const before = await w.visitor().ok("GET", "/pages/help");
    expect(before.title).toBe("Help");
    await admin.ok("PUT", "/admin/pages/help", { title: "Help centre", content: "Ask us anything through [contact](/contact)." });
    expect((await w.visitor().ok("GET", "/pages/help")).title).toBe("Help");
    await admin.ok("POST", "/admin/pages/help/publish");
    const after = await w.visitor().ok("GET", "/pages/help");
    expect(after.title).toBe("Help centre");
    expect(after.content).toContain("[contact](/contact).");
    expect((await w.visitor().get("/pages/not-a-page")).status).toBe(404);
    expect((await buyer.get("/admin/pages")).status).toBe(403);
  });

  it("replace settings tokens with their live values", async () => {
    const site = await w.visitor().ok("GET", "/session");
    await admin.ok("PUT", "/admin/pages/about", { title: "About {{siteName}}", content: "Built for {{siteName}}; returns within {{returnDays}} days." });
    await admin.ok("POST", "/admin/pages/about/publish");
    const about = await w.visitor().ok("GET", "/pages/about");
    expect(about.title).toBe(`About ${site.site.siteName}`);
    expect(about.content).not.toContain("{{");
    expect(about.content).toContain(site.site.siteName);
    expect(about.content).toContain(`${site.policy.defaultReturnDays} days`);
  });
});

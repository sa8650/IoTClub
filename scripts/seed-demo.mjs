/**
 * Fills the LOCAL database with a sample shop. It runs the real application in
 * this process, so every record passes the same checks as in production. It can
 * not reach the remote database.
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "vite";
import { getPlatformProxy } from "wrangler";
import { CUSTOMERS, PASSWORD, PRODUCTS, REVIEWS, SELLERS } from "../seeds/demo.mjs";

const ORIGIN = "http://localhost:8788";
const DAY = 86_400_000;
if (!existsSync(".dev.vars")) { console.error("Copy .dev.vars.example to .dev.vars and fill it in first."); process.exit(1); }

const vite = await createServer({
  configFile: false, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] }, ssr: { noExternal: ["argon2id"] },
  plugins: [{ name: "wasm-module", enforce: "pre", load: (id) => (id.endsWith(".wasm") ? `export default new WebAssembly.Module(Buffer.from("${readFileSync(id).toString("base64")}", "base64"));` : null) }],
});
const proxy = await getPlatformProxy({ configPath: "wrangler.toml" });
const quit = async (code) => { await vite.close(); await proxy.dispose(); process.exit(code); };

const { n } = await proxy.env.DB.prepare("SELECT COUNT(*) n FROM users").first().catch(() => ({ n: -1 }));
if (n !== 0) {
  console.error(n < 0 ? "The local database has no tables yet. Run: npm run db:migrate:local" : "The local database already has accounts. To start again: rm -rf .wrangler/state && npm run db:migrate:local");
  await quit(1);
}
const { app } = await vite.ssrLoadModule("/server/app.ts");

const mails = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (!String(input).startsWith("https://api.brevo.com/")) return realFetch(input, init);
  const body = JSON.parse(init.body);
  mails.push({ to: body.to[0].email, subject: body.subject });
  return new Response("{}", { status: 201 });
};
const env = { ...proxy.env, STORAGE: proxy.env.STORAGE, DB: proxy.env.DB, ASSETS: { fetch: async () => new Response("") }, APP_ENVIRONMENT: "development", BREVO_API_KEY: "seed" };

// The clock walks through the last four weeks so that charts, scores and "new" labels look real.
const RealDate = Date;
const realNow = RealDate.now();
let clock = realNow - 27 * DAY;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };
const wait = (ms) => { clock = Math.min(clock + ms, realNow); };
const until = (daysAgo, hour = 0) => { clock = Math.max(clock, Math.min(realNow - daysAgo * DAY + hour * 3_600_000, realNow)); };

const pending = [];
let ip = 1;
class Client {
  cookies = new Map(); csrf = "guest"; ip = `10.9.0.${ip++}`;
  /** Sessions expire while the clock moves on, so people sign in again as they would in real life. */
  async call(method, path, body) {
    const first = await this.send(method, path, body);
    if (first.status !== 401 || !this.email || path.startsWith("/auth/")) return this.read(first, method, path);
    await this.signIn();
    return this.read(await this.send(method, path, body), method, path);
  }
  async signIn() {
    await this.read(await this.send("POST", "/auth/login", { email: this.email, password: PASSWORD }), "POST", "/auth/login");
    await this.refresh();
  }
  async read(res, method, path) {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  }
  async send(method, path, body) {
    wait(1500);
    const headers = { "cf-connecting-ip": this.ip, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...(method === "GET" ? {} : { origin: ORIGIN, "x-csrf-token": this.csrf }) };
    const init = { method, headers };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) { init.body = JSON.stringify(body); headers["content-type"] = "application/json"; }
    const res = await app.fetch(new Request(`${ORIGIN}/api${path}`, init), env, { waitUntil: (p) => pending.push(p), passThroughOnException() {} });
    while (pending.length) await Promise.allSettled(pending.splice(0));
    for (const line of res.headers.getSetCookie()) { const [k, ...v] = line.split(";")[0].split("="); if (v.join("=")) this.cookies.set(k, v.join("=")); else this.cookies.delete(k); }
    return res;
  }
  get = (p) => this.call("GET", p);
  post = (p, b = {}) => this.call("POST", p, b);
  put = (p, b = {}) => this.call("PUT", p, b);
  patch = (p, b = {}) => this.call("PATCH", p, b);
  async refresh() { const s = await this.get("/session"); this.csrf = s.csrfToken; return s; }
  async upload(purpose, name) {
    const form = new FormData();
    form.set("purpose", purpose);
    form.set("file", new File([readFileSync(`seeds/images/${name}.webp`)], `${name}.webp`, { type: "image/webp" }));
    form.set("thumb", new File([readFileSync(`seeds/images/${name}-thumb.webp`)], `${name}-thumb.webp`, { type: "image/webp" }));
    return this.post("/uploads", form);
  }
}
async function signUp(email, fullName) {
  const c = Object.assign(new Client(), { email });
  await c.post("/auth/register", { fullName, email, password: PASSWORD, acceptTerms: true });
  const code = mails.findLast((m) => m.to === email && /^\d{6} is your/.test(m.subject)).subject.slice(0, 6);
  await c.post("/auth/verify-email", { email, code });
  await c.refresh();
  return c;
}
async function apply(client, s) {
  await client.post("/seller/application");
  await client.put("/seller/application/personal", { legalName: s.owner, dateOfBirth: "1988-03-12", contactPhone: s.phone, contactEmail: s.email, presentAddress: `${s.address}, ${s.district}`, permanentAddress: `${s.address}, ${s.district}` });
  await client.put("/seller/application/store", { name: s.store, description: s.description, businessType: s.type, primaryCategoryId: s.category, businessAddress: s.address, district: s.district, area: s.area, businessPhone: s.phone, businessEmail: s.email });
  await client.put("/seller/application/identity", { nidNumber: s.nid });
  for (const kind of ["nid_front", "nid_back"]) {
    const form = new FormData();
    form.set("kind", kind);
    form.set("file", new File([readFileSync("public/icons/icon-512.png")], "sample.png", { type: "image/png" }));
    await client.post("/seller/application/documents", form);
  }
  await client.refresh();
  await client.post("/seller/application/submit", { consent: true, accurate: true });
  return (await client.refresh()).user.store.id;
}

try {
  console.log("Accounts and stores");
  const admin = Object.assign(new Client(), { email: "admin@demo.test" });
  await admin.post("/auth/admin-setup", { token: proxy.env.ADMIN_SETUP_TOKEN, fullName: "Demo Admin", email: "admin@demo.test", password: PASSWORD });
  await admin.refresh();
  await admin.put("/admin/settings/email", { senderEmail: "demo@demo.test", senderName: "" });
  await admin.put("/admin/settings/site", { siteName: "IoTClub", tagline: "Electronics marketplace for makers and engineers", supportEmail: "help@demo.test", supportPhone: "01700000000", officeAddress: "Dhaka, Bangladesh", requireProductReview: false, allowGuestCheckout: true, allowSellerApplications: true, maintenanceMessage: "" });

  const shops = [];
  for (const s of SELLERS) {
    const client = await signUp(s.email, s.owner);
    const id = await apply(client, s);
    wait(4 * 3_600_000);
    await admin.post(`/admin/verification/${id}/decision`, { decision: "approve", note: "" });
    await client.refresh();
    const logo = await client.upload("store", s.logo);
    await client.patch("/seller/store", { description: s.description, announcement: s.announcement, isOpen: true, closedMessage: "", returnPolicy: `Send unused items back within ${s.returnDays} days. We pay the return cost when the item is faulty or wrong.`, shippingPolicy: "We pack within one working day and send you the tracking number.", returnWindowDays: s.returnDays, handlingDays: 1, supportPhone: s.phone, supportEmail: s.email, showSupportContact: true, logoAssetId: logo.id });
    for (const zone of s.zones) await client.post("/seller/shipping", zone);
    for (const method of s.payments) await client.put(`/seller/payment-methods/${method}`, { isEnabled: true, accountType: "personal", accountName: s.owner, accountNumber: s.phone, instructions: "Use Send Money. Write your mobile number as the reference.", requiresReference: true });
    if (s.featured) await admin.post(`/admin/stores/${id}/flags`, { isFeatured: true });
    shops.push({ ...s, client, id });
  }

  console.log("Products");
  const products = [];
  for (const p of PRODUCTS) {
    wait(3 * 3_600_000);
    const shop = shops[p.s];
    const image = await shop.client.upload("product", p.image);
    const { id } = await shop.client.post("/seller/products", { name: p.name, categoryId: p.category, brand: p.brand, modelNumber: p.model, summary: p.summary, description: p.description, condition: p.condition ?? "new", conditionNote: p.conditionNote ?? "", warranty: p.warranty ?? "7-day replacement for manufacturing faults", images: [{ id: image.id, alt: p.name }], specs: p.specs, isReturnable: p.returnable ?? true, isFeatured: Boolean(p.featured), variants: p.variants, publish: true });
    const detail = await shop.client.get(`/seller/products/${id}`);
    products.push({ ...p, id, shop, variantIds: detail.variants.map((v) => v.id) });
  }
  const find = (part) => products.find((p) => p.name.startsWith(part));
  await shops[0].client.post("/seller/coupons", { code: "MAKER10", description: "10% off development boards", kind: "percent", percentOff: 10, minOrder: 100_000, maxDiscount: 50_000, endsAt: realNow + 30 * DAY });
  await shops[1].client.post("/seller/coupons", { code: "SENSOR50", description: "৳50 off your first order", kind: "fixed", amountOff: 5000, minOrder: 50_000, perCustomerLimit: 1 });
  await shops[0].client.post("/seller/collections", { name: "Start with IoT", items: [find("ESP32 DevKit V1").id, find("0.96 inch").id, find("Uno R3").id] });
  await admin.post("/admin/banners", { title: "Start your first connected project", subtitle: "Boards, sensors and displays from sellers whose identity we checked. Pay when it arrives.", ctaLabel: "See ESP32 boards", link: "/category/esp32", position: 1, isActive: true });
  const sections = await admin.get("/admin/sections");
  await admin.put("/admin/sections", { sections: sections.map((s) => ({ key: s.key, title: s.title, subtitle: s.subtitle, isEnabled: true, itemLimit: s.itemLimit, items: s.key === "featured" ? products.filter((p) => p.featured).map((p) => p.id) : s.key === "featured_stores" ? shops.filter((s2) => s2.featured).map((s2) => s2.id) : undefined })) });

  console.log("Customers and orders");
  const buyers = [];
  for (const c of CUSTOMERS) buyers.push({ ...c, client: await signUp(c.email, c.name) });
  for (const [i, b] of buyers.entries()) {
    await b.client.post("/account/addresses", { label: "Home", isDefault: true, address: { fullName: b.name, phone: b.phone, addressLine: b.line, district: b.district, area: b.area } });
    await b.client.put(`/stores/${shops[i % 3].id}/follow`);
    await b.client.put(`/account/wishlist/${products[(i * 3 + 4) % products.length].id}`);
  }
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const weighted = products.flatMap((p) => Array(p.name.includes("38 pins") ? 0 : p.sold).fill(p));
  const STEPS = ["confirmed", "processing", "packed", "ready_for_dispatch", "shipped", "in_transit", "out_for_delivery", "delivered"];
  let orderNo = 0;
  const place = async (b, items, method = "cod", coupon) => {
    if (!(await b.client.refresh()).user) await b.client.signIn();
    for (const [p, variant, quantity] of items) await b.client.post("/cart/items", { variantId: p.variantIds[variant] ?? p.variantIds[0], quantity });
    if (coupon) await b.client.put("/cart/coupon", { code: coupon });
    const address = { fullName: b.name, phone: b.phone, addressLine: b.line, district: b.district, area: b.area };
    const { quote } = await b.client.get(`/checkout?district=${encodeURIComponent(b.district)}&area=${encodeURIComponent(b.area)}&service=standard&phone=${b.phone}`);
    const r = await b.client.post("/checkout", { idempotencyKey: `demo-order-${String(++orderNo).padStart(8, "0")}`, address, email: b.email, service: "standard", paymentMethod: method, expectedTotal: quote.total, ...(method === "cod" ? {} : { transactionReference: `TX${7000 + orderNo}DEMO`, senderNumber: b.phone }) });
    const invoiceId = r.invoiceId ?? r.order?.invoiceId;
    const shop = items[0][0].shop;
    const row = (await shop.client.get(`/seller/orders?q=${invoiceId}`)).items[0];
    return { invoiceId, id: row.id, shop, items, method, buyer: b };
  };
  /** A queue of things that happen at a point in time, so orders overlap as they do in a real shop. */
  const queue = [];
  const at = (daysAgo, story) => queue.push({ time: realNow - daysAgo * DAY, story });
  const play = async () => {
    while (queue.length) {
      queue.sort((a, b) => a.time - b.time);
      const { time, story } = queue.shift();
      clock = Math.max(clock, Math.min(time, realNow));
      const { value, done } = await story.next();
      if (!done) queue.push({ time: clock + value, story });
    }
  };
  /** Yields how long the seller and the courier take before the next step. */
  const advance = async function* (o, last) {
    for (const status of STEPS) {
      if (status === "shipped") {
        if (o.method !== "cod") await o.shop.client.post(`/seller/orders/${o.id}/payment`, { status: "verified", note: "Found in the statement" });
        await o.shop.client.put(`/seller/orders/${o.id}/shipment`, { courierName: ["Pathao Courier", "Steadfast", "RedX"][orderNo % 3], trackingNumber: `DM${100200 + orderNo}` });
      }
      await o.shop.client.post(`/seller/orders/${o.id}/status`, { status, ...(status === "in_transit" ? { location: "Dhaka sorting hub" } : {}) });
      if (status === last) break;
      yield (status === "shipped" || status === "in_transit" ? 9 : 1.5) * 3_600_000;
    }
    if (last === "delivered" && o.method === "cod") await o.shop.client.post(`/seller/orders/${o.id}/payment`, { status: "cod_collected", note: "" });
  };
  const visitors = Array.from({ length: 12 }, () => new Client());
  let reviewNo = 0;
  const reviewed = new Set();
  const visits = async function* () {
    for (const v of visitors) for (let i = 0; i < 2; i += 1) await v.post(`/products/${weighted[Math.floor(random() * weighted.length)].id}/view`);
  };
  const sale = async function* () {
    const p = weighted[Math.floor(random() * weighted.length)];
    const b = buyers[Math.floor(random() * buyers.length)];
    if (p.shop === shops[2] && !["Dhaka", "Chattogram", "Sylhet"].includes(b.district)) return;
    const extra = products.filter((x) => x.shop === p.shop && x !== p && x.sold > 3 && !x.name.includes("38 pins"))[0];
    const o = await place(b, [[p, Math.floor(random() * 2), 1 + Math.floor(random() * 2)], ...(extra && random() > 0.55 ? [[extra, 0, 1]] : [])], random() > 0.6 ? p.shop.payments[0] : "cod");
    yield 2 * 3_600_000;
    yield* advance(o, "delivered");
    const key = `${b.email}:${p.id}`;
    if (reviewed.has(key)) return;
    reviewed.add(key);
    yield 20 * 3_600_000;
    const [rating, title, body] = REVIEWS[reviewNo++ % REVIEWS.length];
    await b.client.post("/reviews", { invoiceId: o.invoiceId, productId: p.id, rating, title, body });
    if (rating >= 4) return;
    yield 3 * 3_600_000;
    const review = (await p.shop.client.get("/seller/reviews")).items.find((r) => r.invoiceId === o.invoiceId);
    await p.shop.client.put(`/seller/reviews/${review.id}/response`, { body: "Thank you for telling us. We have added this to our checklist, and we are sorry for the trouble." });
  };
  for (let day = 24; day >= 3; day -= 1) {
    at(day + 0.3, visits());
    for (let i = 0; i < (day % 3 === 0 ? 2 : 1); i += 1) at(day + 0.2 - i * 0.1, sale());
  }

  const esp = find("ESP32 DevKit V1"), oled = find("0.96 inch"), dht = find("DHT22"), sonar = find("HC-SR04"), relay = find("4-channel"), nuc = find("Mini PC, Intel");
  const [ayesha, rafi, mitu, sabbir, lamia] = buyers;
  const open = async function* (b, items, method, last, coupon) {
    const o = await place(b, items, method, coupon);
    if (last) { yield 3_600_000; yield* advance(o, last); }
  };
  at(3.4, (async function* () {
    const o = await place(rafi, [[relay, 0, 1], [sonar, 1, 1]]);
    yield 3_600_000;
    yield* advance(o, "delivered");
    yield 20 * 3_600_000;
    const view = await rafi.client.get(`/orders/${o.invoiceId}`);
    await rafi.client.post(`/orders/${o.invoiceId}/returns`, { orderItemId: view.items.find((x) => JSON.stringify(x).includes("4-channel")).id, quantity: 1, reasonCode: "defective", details: "Channel 3 clicks but does not switch. I tested it with two different boards." });
  })());
  at(0.9, open(ayesha, [[esp, 0, 2], [oled, 0, 1]], "bkash", "in_transit", "MAKER10"));
  at(0.6, open(sabbir, [[nuc, 0, 1]], "nagad", "packed"));
  at(0.3, open(mitu, [[dht, 0, 3]]));
  at(0.2, open(lamia, [[esp, 1, 1]], "bkash"));
  at(0.1, open(ayesha, [[find("Uno R3"), 0, 1]]));
  await play();

  console.log("Questions, messages and support");
  await rafi.client.post(`/products/${esp.id}/questions`, { kind: "question", body: "Does this board fit on one standard breadboard with free holes on both sides?" });
  const [question] = (await shops[0].client.get(`/products/${esp.id}/questions`)).items;
  await shops[0].client.post(`/products/${esp.id}/questions`, { kind: "question", body: "Yes. The 30-pin version leaves one row free on each side.", parentId: question.id });
  await mitu.client.post(`/products/${sonar.id}/questions`, { kind: "question", body: "Can I use it outside on a water tank, or does it need a cover?" });
  await sabbir.client.post("/conversations", { storeId: shops[2].id, productId: nuc.id, body: "Can you install Proxmox before you send it? I will pay for the time." });
  await lamia.client.post("/support/tickets", { category: "payment", subject: "bKash payment sent twice", message: "The app showed an error, so I sent the money again. Both transfers went through. How do I get one back?" });
  await mitu.client.post("/reports", { targetType: "product", targetId: find("NEMA 17").id, reason: "misleading", details: "The torque is higher than the data sheet says." });
  for (const q of ["soil moisture probe", "soil moisture probe", "lora gateway"]) await visitors[0].get(`/products?q=${encodeURIComponent(q)}&track=1`);
  const applicant = await signUp("applicant@demo.test", "Farhana Yasmin");
  await apply(applicant, { ...SELLERS[1], email: "applicant@demo.test", owner: "Farhana Yasmin", nid: "1995123450009", store: "Solar Corner", type: "individual", category: "cat_solar_power", district: "Khulna", area: "Khalishpur", phone: "01311000109", description: "Small solar panels, charge controllers and batteries for field projects." });

  clock = realNow;
  for (let after = 0; after !== null;) after = (await admin.post("/admin/ranking/recalculate", { after })).next;
  console.log(`\nDone. ${products.length} products, ${orderNo} orders. Every account uses the password ${PASSWORD}\n\n  Administrator  admin@demo.test\n  Sellers        ${SELLERS.map((s) => s.email).join(", ")}\n  Applicant      applicant@demo.test\n  Customers      ${CUSTOMERS.map((c) => c.email).join(", ")}`);
  await quit(0);
} catch (err) {
  console.error("\nThe demo data is incomplete:", err.message, "\nStart again with: rm -rf .wrangler/state && npm run db:migrate:local && npm run db:seed:demo");
  await quit(1);
}

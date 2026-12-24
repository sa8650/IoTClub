import { readdirSync, readFileSync } from "node:fs";
import { expect, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { app } from "../server/app";
import type { Bindings } from "../server/env";
import { Db } from "../server/lib/db";
import { getSettings } from "../server/lib/settings";

/**
 * Runs the real application against local D1 and R2. Only Brevo is replaced,
 * so tests can read the codes that would have been emailed.
 */
export interface Mail { from: { name: string; email: string }; to: string; subject: string; text: string; replyTo?: { email: string; name: string } }
export interface Reply<T = any> { status: number; body: T; headers: Headers }

const ORIGIN = "https://shop.test";
const SHELL = "<!doctype html><html><head><!--head--><title>x</title><!--/head--></head><body><div id=\"root\"></div></body></html>";
let nextIp = 1;

export class World {
  mails: Mail[] = [];
  /** Brevo's answers by path. Sending succeeds unless a test sets an answer for it. */
  brevo: Record<string, { status: number; body: unknown }> = { "/senders": { status: 200, body: { senders: [{ email: "shop@shop.test", active: true }] } }, "/senders/domains": { status: 200, body: { domains: [] } } };
  /** Anything the server logged as an error. A healthy run leaves this empty. */
  errors: string[] = [];
  private pending: Promise<unknown>[] = [];
  private constructor(readonly env: Bindings, private readonly stop: () => Promise<void>) {}

  static async create(options: { sender?: string } = { sender: "shop@shop.test" }): Promise<World> {
    // Only Date is faked, so cooldowns and expiry can be tested without waiting.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T06:00:00Z") });
    const proxy = await getPlatformProxy<Bindings>({ configPath: "wrangler.toml", persist: false, envFiles: [] });
    const env: Bindings = {
      DB: proxy.env.DB, STORAGE: proxy.env.STORAGE,
      ASSETS: { fetch: async () => new Response(SHELL, { headers: { "content-type": "text/html" } }) } as unknown as Fetcher,
      SESSION_SECRET: "test-session-secret-0123456789abcdef", ADMIN_SETUP_TOKEN: "test-admin-setup-token",
      BREVO_API_KEY: "test-brevo-key",
    };
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).sort()) {
      const statements = readFileSync(new URL(file, dir), "utf8").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
      for (let i = 0; i < statements.length; i += 40) await env.DB.batch(statements.slice(i, i + 40).map((s) => env.DB.prepare(s)));
    }
    const { sender } = options;
    if (sender) await env.DB.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('email', ?, 0)").bind(JSON.stringify({ senderEmail: sender })).run();
    // Settings are cached for a few seconds. A new world must not see those of the previous one.
    await getSettings(new Db(env.DB), true);
    const world = new World(env, () => proxy.dispose());
    vi.spyOn(console, "error").mockImplementation((...args) => void world.errors.push(args.join(" ")));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith("https://api.brevo.com/")) throw new Error(`Unexpected request to ${String(input)}`);
      const path = String(input).slice("https://api.brevo.com/v3".length);
      const reply = world.brevo[path];
      if (reply) return Response.json(reply.body, { status: reply.status });
      if (path !== "/smtp/email") throw new Error(`Unexpected Brevo request to ${path}`);
      const body = JSON.parse(init!.body as string) as { sender: Mail["from"]; to: { email: string }[]; subject: string; textContent: string; replyTo?: { email: string; name: string } };
      world.mails.push({ from: body.sender, to: body.to[0]!.email, subject: body.subject, text: body.textContent, ...(body.replyTo ? { replyTo: body.replyTo } : {}) });
      return new Response("{}", { status: 201 });
    });
    return world;
  }

  async close(): Promise<void> {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    await this.stop();
    expect(this.errors, "server errors during the test").toEqual([]);
  }
  advance(seconds: number): void { vi.setSystemTime(Date.now() + seconds * 1000); }
  async settle(): Promise<void> { while (this.pending.length) await Promise.allSettled(this.pending.splice(0)); }
  async fetch(request: Request): Promise<Response> {
    const res = await app.fetch(request, this.env, { waitUntil: (p: Promise<unknown>) => void this.pending.push(p), passThroughOnException() {}, props: {} } as ExecutionContext);
    await this.settle();
    return res;
  }
  one<T = any>(sql: string, ...params: unknown[]): Promise<T> { return this.env.DB.prepare(sql).bind(...params).first() as Promise<T>; }
  async all<T = any>(sql: string, ...params: unknown[]): Promise<T[]> { return (await this.env.DB.prepare(sql).bind(...params).all()).results as T[]; }
  run(sql: string, ...params: unknown[]) { return this.env.DB.prepare(sql).bind(...params).run(); }
  code(to: string): string {
    const mail = this.mails.findLast((m) => m.to === to && /^\d{6} is your/.test(m.subject));
    if (!mail) throw new Error(`No code was emailed to ${to}`);
    return mail.subject.slice(0, 6);
  }
  visitor(): Client { return new Client(this); }
}

/** One browser: its own cookies, address and CSRF token. */
export class Client {
  cookies = new Map<string, string>();
  csrf = "guest";
  readonly ip = `10.0.${nextIp >> 8}.${nextIp++ & 255}`;
  constructor(readonly world: World) {}

  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const init: RequestInit = { method, headers: { "cf-connecting-ip": this.ip, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...(method === "GET" ? {} : { "x-csrf-token": this.csrf, origin: ORIGIN }), ...headers } };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Record<string, string>)["content-type"] = "application/json"; }
    const res = await this.world.fetch(new Request(ORIGIN + path, init));
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const [name, ...value] = pair!.split("=");
      if (value.join("=")) this.cookies.set(name!, value.join("="));
      else this.cookies.delete(name!);
    }
    return res;
  }
  async call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Reply> {
    const res = await this.raw(method, `/api${path}`, body, headers);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: /json/.test(res.headers.get("content-type") ?? "") ? JSON.parse(text) : text };
  }
  get = (path: string, headers?: Record<string, string>) => this.call("GET", path, undefined, headers);
  post = (path: string, body: unknown = {}, headers?: Record<string, string>) => this.call("POST", path, body, headers);
  put = (path: string, body: unknown = {}) => this.call("PUT", path, body);
  patch = (path: string, body: unknown = {}) => this.call("PATCH", path, body);
  delete = (path: string) => this.call("DELETE", path);

  /** Calls the API and fails with the server's message when the status differs. */
  async ok<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const r = await this.call(method, path, body, headers);
    if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as T;
  }
  async refresh(): Promise<any> { const s = await this.ok("GET", "/session"); this.csrf = s.csrfToken; return s; }
  async upload(purpose: string, file: Blob = png()): Promise<{ id: string; url: string | null }> {
    const form = new FormData();
    form.set("purpose", purpose);
    form.set("file", new File([file], "picture.png"));
    return this.ok("POST", "/uploads", form);
  }
}

export const png = (width = 64, height = 64): Blob => {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return new Blob([bytes], { type: "image/png" });
};

export const PASSWORD = "correct-horse-9";
export async function signUp(world: World, email: string, fullName = "Test Person"): Promise<Client> {
  const client = world.visitor();
  await client.ok("POST", "/auth/register", { fullName, email, password: PASSWORD, acceptTerms: true });
  await client.ok("POST", "/auth/verify-email", { email, code: world.code(email) });
  await client.refresh();
  return client;
}
export async function signIn(world: World, email: string, password = PASSWORD): Promise<Client> {
  const client = world.visitor();
  await client.ok("POST", "/auth/login", { email, password });
  await client.refresh();
  return client;
}
export async function superAdmin(world: World, email = "admin@shop.test"): Promise<Client> {
  const admin = await signUp(world, email, "Site Admin");
  await admin.ok("POST", "/auth/admin-setup", { token: "test-admin-setup-token" });
  await admin.refresh();
  return admin;
}

export const PERSONAL = { legalName: "Rahim Uddin", dateOfBirth: "1990-05-14", contactPhone: "01712345678", contactEmail: "rahim@shop.test", presentAddress: "House 4, Road 7, Dhanmondi, Dhaka", permanentAddress: "Village Char, Cumilla Sadar, Cumilla" };
export const storeInfo = (name: string) => ({ name, description: "Development boards and sensors with local support.", businessType: "sole_proprietorship", primaryCategoryId: "cat_temperature_sensors", businessAddress: "Shop 12, Elephant Road", district: "Dhaka", area: "Dhanmondi", businessPhone: "01812345678", businessEmail: "store@shop.test" });

export async function fillApplication(_world: World, seller: Client, storeName: string, nid = "1990123456789"): Promise<void> {
  await seller.ok("POST", "/seller/application", {});
  await seller.ok("PUT", "/seller/application/personal", PERSONAL);
  await seller.ok("PUT", "/seller/application/store", storeInfo(storeName));
  await seller.ok("PUT", "/seller/application/identity", { nidNumber: nid });
  for (const kind of ["nid_front", "nid_back"]) {
    const form = new FormData();
    form.set("kind", kind);
    form.set("file", new File([png()], "nid.png"));
    await seller.ok("POST", "/seller/application/documents", form);
  }
  await seller.refresh();
}

export interface Shop { client: Client; storeId: string; slug: string }
/** A verified seller with nationwide delivery (৳60, free from ৳2,000) and an express option in Dhaka. */
export async function openShop(world: World, admin: Client, name: string, email = `${name.toLowerCase().replace(/\W+/g, "")}@shop.test`, nid?: string): Promise<Shop> {
  const client = await signUp(world, email, `${name} Owner`);
  await fillApplication(world, client, name, nid ?? String(1_990_000_000_000 + (nextIp += 1)));
  await client.ok("POST", "/seller/application/submit", { consent: true, accurate: true });
  const storeId: string = (await client.refresh()).user.store.id;
  await admin.ok("POST", `/admin/verification/${storeId}/decision`, { decision: "approve" });
  await client.refresh();
  await client.ok("POST", "/seller/shipping", { name: "Dhaka", areas: [{ district: "Dhaka", area: "" }], rates: [{ service: "standard", fee: 6000, freeOver: 200_000, minDays: 1, maxDays: 2 }, { service: "express", fee: 12_000, minDays: 0, maxDays: 1 }] });
  await client.ok("POST", "/seller/shipping", { name: "Everywhere else", areas: [{ district: "" }], rates: [{ service: "standard", fee: 12_000, minDays: 2, maxDays: 5 }] });
  return { client, storeId, slug: (await world.one("SELECT slug FROM seller_stores WHERE id = ?", storeId)).slug };
}

let sku = 1;
export interface Listed { id: string; slug: string; variantId: string }
export async function listProduct(world: World, shop: Shop, overrides: Record<string, unknown> = {}, variant: Record<string, unknown> = {}): Promise<Listed> {
  const image = await shop.client.upload("product");
  const { id } = await shop.client.ok("POST", "/seller/products", {
    name: "ESP32 DevKit V1 development board", categoryId: "cat_temperature_sensors", brand: "Espressif", modelNumber: "ESP32-DEVKIT-V1", summary: "Wi-Fi and Bluetooth board.",
    description: "A dual-core microcontroller board with Wi-Fi and Bluetooth for connected projects.", condition: "new", images: [{ id: image.id, alt: "Board" }],
    variants: [{ sku: `SKU-${sku++}`, price: 65_000, stock: 10, ...variant }], publish: true, ...overrides,
  });
  if ((await world.one("SELECT status FROM products WHERE id = ?", id)).status === "pending_review") throw new Error("Listing needs review");
  return { id, slug: (await world.one("SELECT slug FROM products WHERE id = ?", id)).slug, variantId: (await world.one("SELECT id FROM product_variants WHERE product_id = ? ORDER BY position", id)).id };
}

export const ADDRESS = { fullName: "Karim Ahmed", phone: "01912345678", addressLine: "Flat 3B, House 12, Road 5", district: "Dhaka", area: "Dhanmondi", postalCode: "1205", instructions: "Call first" };
let key = 1;
export const orderKey = () => `order-key-${String(key++).padStart(10, "0")}`;
export async function buy(client: Client, options: { variantId?: string; quantity?: number; paymentMethod?: string; service?: string; address?: Record<string, unknown>; extra?: Record<string, unknown> } = {}): Promise<Reply> {
  if (options.variantId) await client.ok("POST", "/cart/items", { variantId: options.variantId, quantity: options.quantity ?? 1 });
  const address = { ...ADDRESS, ...options.address };
  const service = options.service ?? "standard";
  const { quote } = await client.ok("GET", `/checkout?district=${encodeURIComponent(address.district)}&area=${encodeURIComponent(address.area)}&service=${service}&phone=${address.phone}`);
  return client.post("/checkout", { idempotencyKey: orderKey(), address, email: "", service, paymentMethod: options.paymentMethod ?? "cod", expectedTotal: quote.total, ...options.extra });
}
export async function ship(shop: Shop, orderId: string, until = "delivered"): Promise<void> {
  for (const status of ["confirmed", "processing", "packed", "ready_for_dispatch", "shipped", "in_transit", "out_for_delivery", "delivered"]) {
    await shop.client.ok("POST", `/seller/orders/${orderId}/status`, { status });
    if (status === until) return;
  }
}
export function expectCode(reply: Reply, status: number, code: string): void {
  expect({ status: reply.status, code: reply.body?.error?.code }, JSON.stringify(reply.body)).toEqual({ status, code });
}

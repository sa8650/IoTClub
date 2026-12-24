import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { Bindings } from "../server/env";
import { Db } from "../server/lib/db";
import { pendingMigrations } from "../server/lib/migrations";
import { kycContext } from "../server/routes/seller/application";
import { expectCode, fillApplication, PASSWORD, signIn, signUp, World } from "./harness";

/** A new site: the tables exist and the secrets are set, but nobody has chosen a sender address yet. */
let w: World;
let admin: Awaited<ReturnType<typeof signIn>>;
const TOKEN = "test-admin-setup-token";
const owner = { fullName: "Site Owner", email: "owner@shop.test", password: PASSWORD };
const register = (email: string) => ({ fullName: "New Customer", email, password: PASSWORD, acceptTerms: true });
const status = () => admin.ok("GET", "/admin/settings/email/status");

beforeAll(async () => { w = await World.create({}); });
afterAll(() => w.close());

describe("infrastructure", () => {
  it("is one database and one bucket, chosen in Cloudflare and not in this repository", () => {
    const lines = readFileSync("wrangler.toml", "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
    expect(lines).toEqual([expect.stringMatching(/^compatibility_date = /), "[[d1_databases]]", 'binding = "DB"', "[[r2_buckets]]", 'binding = "STORAGE"']);
  });

  it("names the migrations that still have to run, also when one stopped halfway", async () => {
    const { env, dispose } = await getPlatformProxy<Bindings>({ configPath: "wrangler.toml", persist: false, envFiles: [] });
    try {
      const db = new Db(env.DB);
      const files = readdirSync("migrations").sort();
      for (const [i, file] of files.entries()) {
        expect(await pendingMigrations(db)).toEqual(files.slice(i));
        // Pasted into the D1 Console, a file is cut at every semicolon.
        const statements = readFileSync(`migrations/${file}`, "utf8").split(";").map((s) => s.trim()).filter(Boolean);
        const last = statements.pop()!;
        for (const s of statements) await env.DB.prepare(s).run();
        expect(await pendingMigrations(db), `${file} without its last statement`).toEqual(files.slice(i));
        await env.DB.prepare(last).run();
      }
      expect(await pendingMigrations(db)).toEqual([]);
    } finally { await dispose(); }
  });
});

describe("first administrator on a new site", () => {
  it("cannot be created without the token, and a wrong token leaves nothing behind", async () => {
    const c = w.visitor();
    expect((await c.post("/auth/register", register("early@shop.test"))).status).toBe(503);
    expect((await c.post("/auth/admin-setup", { token: TOKEN })).status).toBe(422);
    expectCode(await c.post("/auth/admin-setup", { ...owner, token: "wrong-token-value" }), 403, "SETUP_TOKEN");
    expect((await w.one("SELECT COUNT(*) n FROM users")).n).toBe(0);
  });

  it("is created without any email, signed in, and only once", async () => {
    const c = w.visitor();
    await c.ok("POST", "/auth/admin-setup", { ...owner, token: TOKEN });
    expect((await c.refresh()).user).toMatchObject({ email: owner.email, permissions: ["*"] });
    expect(w.mails).toEqual([]);
    admin = await signIn(w, owner.email);
    const again = await w.visitor().post("/auth/admin-setup", { ...owner, email: "second@shop.test", token: TOKEN });
    expectCode(again, 409, "ADMIN_EXISTS");
    expect((await w.one("SELECT COUNT(*) n FROM users")).n).toBe(1);
  });

  it("no longer needs the setup token", async () => {
    w.env.ADMIN_SETUP_TOKEN = undefined;
    const { config, checklist, services } = await admin.ok("GET", "/admin/setup");
    expect(services.map((s: any) => s.ok)).toEqual([true, true]);
    expect(config.map((x: any) => x.key)).toEqual(["DB", "STORAGE", "SESSION_SECRET", "BREVO_API_KEY", "APP_ENVIRONMENT", "PASSWORD_HASH_PROFILE"]);
    expect(config.every((x: any) => x.state === "ready")).toBe(true);
    expect(checklist.find((x: any) => x.label.startsWith("ADMIN_SETUP_TOKEN")).done).toBe(true);
  });
});

describe("email configuration", () => {
  it("says what is missing before a sender is saved", async () => {
    expect((await admin.ok("GET", "/admin/overview")).emailReady).toBe(false);
    expect(await status()).toMatchObject({ provider: "ready", sender: "missing" });
    const test = await admin.post("/admin/settings/email/test");
    expectCode(test, 400, "EMAIL_FAILED");
    expect(test.body.error.message).toContain("No sender address");
  });

  it("rejects an address that is not valid", async () => {
    for (const senderEmail of ["", "shop", "shop@", "a@b.test\r\nBcc: x@y.test"]) expect((await admin.put("/admin/settings/email", { senderEmail, senderName: "" })).status, senderEmail).toBe(422);
  });

  it("sends from the saved address, which can be changed at any time", async () => {
    await admin.ok("PUT", "/admin/settings/email", { senderEmail: " Shop@Shop.test ", senderName: "" });
    expect((await admin.ok("GET", "/admin/settings")).email).toEqual({ senderEmail: "shop@shop.test", senderName: "" });
    expect(await status()).toMatchObject({ provider: "ready", sender: "ready", message: expect.stringContaining("replaces this address") });
    expect(await admin.ok("POST", "/admin/settings/email/test")).toEqual({ to: owner.email });
    expect(w.mails.at(-1)).toMatchObject({ from: { email: "shop@shop.test", name: "IoTClub" }, to: owner.email, subject: "Test email" });

    await admin.ok("PUT", "/admin/settings/email", { senderEmail: "orders@shop.test", senderName: "Shop orders" });
    const customer = await signUp(w, "customer@shop.test");
    expect(w.mails.at(-1)).toMatchObject({ from: { email: "orders@shop.test", name: "Shop orders" }, to: "customer@shop.test" });
    expectCode(await customer.get("/admin/settings/email/status"), 403, "ADMIN_FORBIDDEN");
    expectCode(await customer.put("/admin/settings/email", { senderEmail: "x@shop.test" }), 403, "ADMIN_FORBIDDEN");
    expectCode(await customer.post("/admin/settings/email/test"), 403, "ADMIN_FORBIDDEN");
    expect(JSON.stringify(await customer.ok("GET", "/session"))).not.toContain("orders@shop.test");
  });

  it("checks the sender with Brevo", async () => {
    expect(await status()).toMatchObject({ provider: "ready", sender: "unverified" });
    w.brevo["/senders/domains"] = { status: 200, body: { domains: [{ domain_name: "shop.test", authenticated: true }] } };
    expect(await status()).toEqual({ provider: "ready", sender: "ready", message: "Email is ready." });
  });

  it("explains refusals without repeating Brevo's text or the key", async () => {
    const cases: [number, unknown, string][] = [
      [401, { code: "unauthorized", message: "Key not found" }, "did not accept the API key"],
      [401, { code: "unauthorized", message: "We have detected you are using an unrecognised IP address 203.0.113.9" }, "Authorized IPs"],
      [400, { code: "invalid_parameter", message: "Sending has been rejected because the sender you used orders@shop.test is not valid" }, "does not accept the sender address"],
      [500, "<html>", "(500)"],
    ];
    for (const [code, body, expected] of cases) {
      w.brevo["/smtp/email"] = { status: code, body };
      const { message } = (await admin.post("/admin/settings/email/test")).body.error;
      expect(message).toContain(expected);
      expect(message).not.toMatch(/203\.0\.113|orders@|test-brevo-key/);
    }
    delete w.brevo["/smtp/email"];
    w.brevo["/senders"] = { status: 401, body: { code: "unauthorized", message: "Key not found" } };
    expect(await status()).toMatchObject({ provider: "problem", sender: "unknown" });
  });

  it("is recorded in the audit log", async () => {
    const { items } = await admin.ok("GET", "/admin/audit?pageSize=100");
    expect(items.map((i: any) => i.action)).toEqual(expect.arrayContaining(["security.admin_bootstrap", "settings.email"]));
  });
});

describe("the shared bucket", () => {
  it("serves public folders only", async () => {
    const folders = { "product/2026-12/a.webp": 200, "brand/2026-12/a.webp": 200, "kyc/str_1/a": 404, "evidence/2026-12/a.webp": 404, "delivery_proof/2026-12/a.webp": 404, "other/a.webp": 404 };
    for (const [key, expected] of Object.entries(folders)) {
      await w.env.STORAGE.put(key, "data", { httpMetadata: { contentType: "image/webp" } });
      expect((await w.visitor().raw("GET", `/media/${key}`)).status, key).toBe(expected);
    }
    for (const path of ["product/../kyc/str_1/a", "product/%2e%2e/kyc/str_1/a", "product/%252e%252e/kyc/str_1/a", "product%2F..%2Fkyc%2Fstr_1%2Fa", "kyc%2Fstr_1%2Fa", "/kyc/str_1/a", "%zz"]) expect((await w.visitor().raw("GET", `/media/${path}`)).status, path).toBe(404);
  });
});

describe("identity data", () => {
  it("needs no key of its own, and still opens data from the key of an earlier version", async () => {
    const seller = await signUp(w, "seller@shop.test");
    await fillApplication(w, seller, "Key Store");
    const { id } = (await seller.refresh()).user.store;
    const identity = () => admin.post(`/admin/verification/${id}/identity`);
    expect((await identity()).body.nidNumber).toBe("1990123456789");

    const bytes = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", Buffer.from("ab".repeat(32), "hex"), "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes.encode(kycContext(id, "nid_number")) }, key, bytes.encode("1985000011112"));
    await w.run("UPDATE seller_verifications SET nid_number_enc = ? WHERE store_id = ?", `v1.${Buffer.concat([iv, Buffer.from(sealed)]).toString("base64")}`, id);

    expectCode(await identity(), 503, "IDENTITY_KEY");
    w.env.NID_ENCRYPTION_KEY = "ab".repeat(32);
    expect((await identity()).body).toMatchObject({ nidNumber: "1985000011112", legalName: "Rahim Uddin" });
  });

  it("is never lost silently when SESSION_SECRET changes", async () => {
    const { id } = await w.one("SELECT store_id id FROM seller_verifications LIMIT 1");
    const secret = w.env.SESSION_SECRET;
    w.env.SESSION_SECRET = "another-session-secret-0123456789abc";
    try { expectCode(await (await signIn(w, owner.email)).post(`/admin/verification/${id}/identity`), 503, "IDENTITY_KEY"); } finally { w.env.SESSION_SECRET = secret; }
    expect((await admin.post(`/admin/verification/${id}/identity`)).status).toBe(200);
  });
});

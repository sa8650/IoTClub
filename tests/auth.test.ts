import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCode, PASSWORD, signIn, signUp, superAdmin, World } from "./harness";

let w: World;
beforeAll(async () => { w = await World.create(); });
afterAll(() => w.close());
const register = (email: string) => ({ fullName: "Nadia Islam", email, password: PASSWORD, acceptTerms: true });

describe("registration", () => {
  it("needs the emailed code before sign-in works, and the code works once", async () => {
    const c = w.visitor();
    const email = "nadia@shop.test";
    expect((await c.post("/auth/register", register(email))).status).toBe(201);
    expectCode(await c.post("/auth/login", { email, password: PASSWORD }), 403, "EMAIL_NOT_VERIFIED");
    const code = w.code(email);
    expect(code).toMatch(/^\d{6}$/);
    expect((await c.post("/auth/verify-email", { email, code })).status).toBe(200);
    expect((await c.refresh()).user.email).toBe(email);
    expect((await w.visitor().post("/auth/verify-email", { email, code })).status).toBe(400);
  });

  it("stores neither the password nor the code in readable form", async () => {
    const email = "hash@shop.test";
    await w.visitor().ok("POST", "/auth/register", register(email));
    const row = await w.one("SELECT u.password_hash, o.code_hash FROM users u JOIN email_otps o ON o.user_id = u.id WHERE u.email = ?", email);
    expect(row.password_hash).toMatch(/^\$argon2id\$/);
    expect(row.code_hash).not.toContain(w.code(email));
  });

  it("rejects an expired code", async () => {
    const c = w.visitor();
    const email = "late@shop.test";
    await c.ok("POST", "/auth/register", register(email));
    w.advance(11 * 60);
    expectCode(await c.post("/auth/verify-email", { email, code: w.code(email) }), 400, "OTP_EXPIRED");
  });

  it("locks a code after five wrong attempts, even for the right code", async () => {
    const c = w.visitor();
    const email = "guess@shop.test";
    await c.ok("POST", "/auth/register", register(email));
    const right = w.code(email);
    const wrong = right === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) expectCode(await c.post("/auth/verify-email", { email, code: wrong }), 400, "OTP_INVALID");
    expectCode(await c.post("/auth/verify-email", { email, code: wrong }), 400, "OTP_LOCKED");
    expect((await c.post("/auth/verify-email", { email, code: right })).status).toBe(400);
  });

  it("enforces the resend cooldown and retires the older code", async () => {
    const c = w.visitor();
    const email = "resend@shop.test";
    await c.ok("POST", "/auth/register", register(email));
    const first = w.code(email);
    expectCode(await c.post("/auth/resend-code", { email, purpose: "verify_email" }), 429, "RATE_LIMITED");
    w.advance(61);
    await c.ok("POST", "/auth/resend-code", { email, purpose: "verify_email" });
    const second = w.code(email);
    if (first !== second) expect((await c.post("/auth/verify-email", { email, code: first })).status).toBe(400);
    expect((await c.post("/auth/verify-email", { email, code: second })).status).toBe(200);
  });

  it("caps how many codes one address can request", async () => {
    const email = "flood@shop.test";
    await w.visitor().ok("POST", "/auth/register", register(email));
    let last = 200;
    for (let i = 0; i < 6; i++) { w.advance(61); last = (await w.visitor().post("/auth/resend-code", { email, purpose: "verify_email" })).status; }
    expect(last).toBe(429);
  });

  it("answers the same way for a new and an existing address", async () => {
    await signUp(w, "taken@shop.test");
    w.advance(61);
    const existing = await w.visitor().post("/auth/register", register("taken@shop.test"));
    const fresh = await w.visitor().post("/auth/register", register("fresh@shop.test"));
    expect(existing.status).toBe(fresh.status);
    expect({ ...existing.body, email: "" }).toEqual({ ...fresh.body, email: "" });
    await signIn(w, "taken@shop.test");
  });

  it("requires a strong enough password and accepted terms", async () => {
    const r = await w.visitor().post("/auth/register", { ...register("weak@shop.test"), password: "short", acceptTerms: false });
    expectCode(r, 422, "VALIDATION");
    expect(Object.keys(r.body.error.details.fields).sort()).toEqual(["acceptTerms", "password"]);
  });
});

describe("sign-in and sessions", () => {
  it("uses one message for unknown addresses and wrong passwords, then slows guessing down", async () => {
    await signUp(w, "victim@shop.test");
    const attacker = w.visitor();
    const unknown = await attacker.post("/auth/login", { email: "nobody@shop.test", password: PASSWORD });
    const wrong = await attacker.post("/auth/login", { email: "victim@shop.test", password: "wrong-password-1" });
    expect(unknown.body).toEqual(wrong.body);
    let status = 0;
    for (let i = 0; i < 9; i++) status = (await attacker.post("/auth/login", { email: "victim@shop.test", password: "wrong-password-1" })).status;
    expect(status).toBe(429);
  });

  it("sets hardened cookies and revokes the session on sign-out", async () => {
    const c = await signUp(w, "cookie@shop.test");
    const cookie = [...c.cookies].find(([k]) => k.includes("iotclub_session"))!;
    expect(cookie[0]).toBe("__Host-iotclub_session");
    const res = await w.visitor().raw("POST", "/api/auth/login", { email: "cookie@shop.test", password: PASSWORD });
    expect(res.headers.getSetCookie().join()).toMatch(/HttpOnly/i);
    expect(res.headers.getSetCookie().join()).toMatch(/Secure/i);
    await c.ok("POST", "/auth/logout");
    c.cookies.set(...cookie);
    expect((await c.get("/account/overview")).status).toBe(401);
  });

  it("blocks forged cross-site requests", async () => {
    const c = await signUp(w, "csrf@shop.test");
    expectCode(await c.call("PATCH", "/account/profile", { fullName: "Changed" }, { origin: "https://evil.test" }), 403, "CSRF");
    c.csrf = "guest";
    expectCode(await c.patch("/account/profile", { fullName: "Changed" }), 403, "CSRF");
  });

  it("lets people sign out other devices", async () => {
    const a = await signUp(w, "devices@shop.test");
    const b = await signIn(w, "devices@shop.test");
    await a.ok("DELETE", "/account/sessions/others");
    expect((await b.get("/account/overview")).status).toBe(401);
    expect((await a.get("/account/overview")).status).toBe(200);
  });
});

describe("password recovery", () => {
  it("never reveals whether an account exists", async () => {
    await signUp(w, "known@shop.test");
    w.advance(61);
    const known = await w.visitor().post("/auth/forgot-password", { email: "known@shop.test" });
    const count = w.mails.length;
    const unknown = await w.visitor().post("/auth/forgot-password", { email: "unknown@shop.test" });
    expect(unknown).toMatchObject({ status: known.status, body: known.body });
    expect(w.mails.length).toBe(count);
    const badKnown = await w.visitor().post("/auth/verify-reset-code", { email: "known@shop.test", code: w.code("known@shop.test") === "123456" ? "654321" : "123456" });
    const badUnknown = await w.visitor().post("/auth/verify-reset-code", { email: "unknown@shop.test", code: "123456" });
    expect(badUnknown.status).toBe(badKnown.status);
  });

  it("changes the password, signs every device out and cannot be replayed", async () => {
    const email = "reset@shop.test";
    const old = await signUp(w, email);
    w.advance(61);
    const c = w.visitor();
    await c.ok("POST", "/auth/forgot-password", { email });
    const { resetToken } = await c.ok("POST", "/auth/verify-reset-code", { email, code: w.code(email) });
    await c.ok("POST", "/auth/reset-password", { email, resetToken, password: "brand-new-pass-7" });
    expect((await old.get("/account/overview")).status).toBe(401);
    expectCode(await w.visitor().post("/auth/login", { email, password: PASSWORD }), 401, "INVALID_CREDENTIALS");
    await signIn(w, email, "brand-new-pass-7");
    expectCode(await c.post("/auth/reset-password", { email, resetToken, password: "another-pass-77" }), 400, "RESET_EXPIRED");
  });

  it("does not accept a registration code for a reset", async () => {
    const email = "purpose@shop.test";
    const c = w.visitor();
    await c.ok("POST", "/auth/register", register(email));
    expect((await c.post("/auth/verify-reset-code", { email, code: w.code(email) })).status).toBe(400);
  });
});

describe("first administrator", () => {
  it("needs the setup token and works once", async () => {
    const c = await signUp(w, "someone@shop.test");
    expectCode(await c.post("/auth/admin-setup", { token: "wrong-token-value" }), 403, "SETUP_TOKEN");
    expect((await c.get("/setup-status")).body).toMatchObject({ complete: false, pendingMigrations: [] });
    await superAdmin(w);
    expectCode(await c.post("/auth/admin-setup", { token: "test-admin-setup-token" }), 409, "ADMIN_EXISTS");
    expect((await c.get("/setup-status")).body).toEqual({ complete: true, pendingMigrations: [], config: [] });
  });
});

describe("missing configuration", () => {
  it("keeps browsing available and reports names, never values", async () => {
    const saved = { ...w.env };
    Object.assign(w.env, { SESSION_SECRET: "", BREVO_API_KEY: "", ADMIN_SETUP_TOKEN: "too-short" });
    try {
      const c = w.visitor();
      expect((await c.get("/products")).status).toBe(200);
      expect((await c.post("/auth/register", register("cfg@shop.test"))).status).toBe(503);
      expect(JSON.stringify((await c.get("/setup-status")).body)).not.toContain("too-short");
    } finally { Object.assign(w.env, saved); }
  });
});

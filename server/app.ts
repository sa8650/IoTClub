import { Hono } from "hono";
import { inspectConfig, type AppEnv, type Ctx } from "./env";
import { keyedHash } from "./lib/crypto";
import { Db } from "./lib/db";
import { AppError } from "./lib/errors";
import { servePublicMedia } from "./lib/media";
import { pendingMigrations } from "./lib/migrations";
import { csrfGuard, loadUser, requireUser } from "./lib/session";
import { hasPermission } from "../shared/domain";
import { account } from "./routes/account";
import { catalog } from "./routes/admin/catalog";
import { operations } from "./routes/admin/operations";
import { people } from "./routes/admin/people";
import { platform } from "./routes/admin/platform";
import { auth } from "./routes/auth";
import { checkout } from "./routes/checkout";
import { interaction } from "./routes/interaction";
import { application } from "./routes/seller/application";
import { orders } from "./routes/seller/orders";
import { products } from "./routes/seller/products";
import { promotions } from "./routes/seller/promotions";
import { store } from "./routes/seller/store";
import { storefront } from "./routes/storefront";
import { scheduleMaintenance } from "./services/maintenance";
import { renderPage, robots, sitemap } from "./seo";

const hasSecret = (c: Ctx) => (c.env.SESSION_SECRET?.trim().length ?? 0) >= 32;

/** Prepares per-request context. Browsing keeps working while sign-in secrets are still missing. */
async function prepare(c: Ctx): Promise<void> {
  if (!c.env.DB) throw new AppError(503, "NOT_CONFIGURED", "The database is not connected yet.");
  c.set("db", new Db(c.env.DB));
  c.set("ipHash", hasSecret(c) ? (await keyedHash(c.env, "ip", c.req.header("cf-connecting-ip") ?? "local")).slice(0, 32) : "unconfigured");
  c.set("user", hasSecret(c) ? await loadUser(c) : null);
}

function fail(c: Ctx, err: unknown): Response {
  if (err instanceof AppError) {
    if (err.status === 429 && err.details?.retryAfterSeconds) c.header("retry-after", String(err.details.retryAfterSeconds));
    return c.json({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }, err.status);
  }
  const message = err instanceof Error ? err.message : "unknown";
  if (/no such table|no such column/i.test(message)) return c.json({ error: { code: "NOT_MIGRATED", message: "The database is not ready. Apply the migrations and try again." } }, 503);
  // Only the route and message are logged; bodies may hold personal data.
  console.error("request failed", c.req.method, c.req.routePath, message);
  return c.json({ error: { code: "INTERNAL", message: "Something went wrong on our side. Try again in a moment." } }, 500);
}

const api = new Hono<AppEnv>().basePath("/api");
api.use("*", async (c, next) => {
  c.header("cache-control", "private, no-store");
  c.header("x-content-type-options", "nosniff");
  const upload = c.req.path === "/api/uploads" || c.req.path === "/api/seller/application/documents";
  if (Number(c.req.header("content-length") ?? 0) > (upload ? 9 : 0.5) * 1_048_576) throw new AppError(413, "TOO_LARGE", "The request is too large.");
  // The setup check must answer even when nothing else works.
  if (c.req.path !== "/api/setup-status") await prepare(c);
  await next();
});
api.use("*", csrfGuard);

/** Readable by anyone until the first administrator exists. It reports presence, never values. */
api.get("/setup-status", async (c) => {
  const db = c.env.DB && new Db(c.env.DB);
  const admin = await db?.one("SELECT 1 FROM admin_members WHERE role_id = 'role_super_admin' LIMIT 1").catch(() => null);
  if (admin) return c.json({ complete: true, pendingMigrations: [], config: [] });
  return c.json({ complete: false, pendingMigrations: db ? await pendingMigrations(db) : [], config: inspectConfig(c.env, false) });
});

api.route("/auth", auth);
api.route("/account", account);
api.use("/admin/*", async (c, next) => {
  if (!hasPermission(requireUser(c).permissions, "overview.view") && !c.var.user!.permissions?.length) throw new AppError(403, "ADMIN_FORBIDDEN", "You do not have access to the admin area.");
  await next();
});
for (const router of [people, catalog, operations, platform]) api.route("/admin", router);
for (const router of [application, products, promotions, orders, store]) api.route("/seller", router);
api.route("/", storefront);
api.route("/", checkout);
api.route("/", interaction);
api.all("*", () => { throw new AppError(404, "NOT_FOUND", "This address does not exist."); });
api.onError((err, c) => fail(c, err));

export const app = new Hono<AppEnv>();
app.route("/", api);
app.get("/media/*", (c) => servePublicMedia(c.env, c.req.raw, c.req.path.slice("/media/".length)));
app.get("/robots.txt", async (c) => { await prepare(c); return robots(c); });
app.get("/sitemap.xml", async (c) => { await prepare(c); return sitemap(c, null); });
app.get("/sitemaps/:part", async (c) => { await prepare(c); return sitemap(c, c.req.param("part")); });
app.get("*", async (c) => {
  try {
    await prepare(c);
    scheduleMaintenance(c);
  } catch (err) {
    if (!(err instanceof AppError)) console.error("page context failed", err instanceof Error ? err.message : "unknown");
  }
  return renderPage(c);
});
app.onError((err, c) => fail(c, err));

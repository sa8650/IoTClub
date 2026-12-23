import type { MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { hasPermission } from "../../shared/domain";
import { isProduction, type AppEnv, type Ctx, type SessionUser } from "../env";
import { keyedHash, newId, randomToken, safeEqualText } from "./crypto";
import { AppError, forbidden, unauthorized } from "./errors";

const SESSION_DAYS = 14;
export const SESSION_TTL = SESSION_DAYS * 86_400_000;

export const isHttps = (c: Ctx): boolean => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";
const cookieName = (c: Ctx, base: string): string => (isHttps(c) ? `__Host-${base}` : base);

export function writeCookie(c: Ctx, base: string, value: string, maxAge: number): void {
  const https = isHttps(c);
  // Hosted previews run inside a cross-site frame; only development relaxes SameSite.
  const framed = https && !isProduction(c.env);
  setCookie(c, cookieName(c, base), value, {
    path: "/", httpOnly: true, secure: https, maxAge, sameSite: framed ? "None" : "Lax", ...(framed ? { partitioned: true } : {}),
  });
}
export const readCookie = (c: Ctx, base: string): string | undefined => getCookie(c, cookieName(c, base));

export async function createSession(c: Ctx, userId: string): Promise<void> {
  const token = randomToken();
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt(
      "INSERT INTO user_sessions (id, user_id, token_hash, user_agent, ip_hash, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?,?)",
      newId("ses"), userId, await keyedHash(c.env, "session", token), (c.req.header("user-agent") ?? "").slice(0, 200), c.var.ipHash, now, now, now + SESSION_TTL,
    ),
    c.var.db.stmt("UPDATE users SET last_login_at = ? WHERE id = ?", now, userId),
  ]);
  writeCookie(c, "iotclub_session", token, SESSION_TTL / 1000);
}
export const clearSessionCookie = (c: Ctx): void => writeCookie(c, "iotclub_session", "", 0);

interface SessionRow {
  session_id: string; last_seen_at: number; id: string; email: string; full_name: string; phone: string | null; preferred_district: string | null;
  store_id: string | null; store_slug: string | null; store_name: string | null; store_status: string | null; permissions: string | null; role_name: string | null;
}

/** Resolves the caller. Unverified, suspended, expired and revoked sessions never resolve. */
export async function loadUser(c: Ctx): Promise<SessionUser | null> {
  const token = readCookie(c, "iotclub_session");
  if (!token) return null;
  const now = Date.now();
  const row = await c.var.db.one<SessionRow>(
    `SELECT s.id session_id, s.last_seen_at, u.id, u.email, u.full_name, u.phone, u.preferred_district,
            st.id store_id, st.slug store_slug, st.name store_name, st.status store_status, r.permissions, r.name role_name
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN seller_stores st ON st.owner_id = u.id
     LEFT JOIN admin_members m ON m.user_id = u.id
     LEFT JOIN admin_roles r ON r.id = m.role_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.status = 'active' AND u.email_verified_at IS NOT NULL`,
    await keyedHash(c.env, "session", token), now,
  );
  if (!row) return null;
  if (now - row.last_seen_at > 600_000) await c.var.db.run("UPDATE user_sessions SET last_seen_at = ? WHERE id = ?", now, row.session_id);
  return {
    sessionId: row.session_id, id: row.id, email: row.email, fullName: row.full_name, phone: row.phone, preferredDistrict: row.preferred_district,
    storeId: row.store_id, storeSlug: row.store_slug, storeName: row.store_name, storeStatus: row.store_status,
    permissions: row.permissions ? (JSON.parse(row.permissions) as string[]) : null, roleName: row.role_name,
  };
}

export const csrfToken = (c: Ctx, sessionId: string): Promise<string> => keyedHash(c.env, "csrf", sessionId);

/**
 * Unsafe requests must come from this origin and carry a custom header, which a
 * cross-site form cannot send. Signed-in requests must also present the token
 * bound to their session.
 */
export const csrfGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) return next();
  const origin = c.req.header("origin");
  if (origin) {
    const allowed = new Set([new URL(c.req.url).host, c.req.header("host")]);
    if (!isProduction(c.env)) allowed.add(c.req.header("x-forwarded-host"));
    if (c.env.APP_BASE_URL) try { allowed.add(new URL(c.env.APP_BASE_URL).host); } catch { /* reported on the setup page */ }
    let host = "";
    try { host = new URL(origin).host; } catch { /* opaque origin */ }
    if (!allowed.has(host)) throw new AppError(403, "CSRF", "This request came from another website and was blocked.");
  }
  const sent = c.req.header("x-csrf-token");
  if (!sent) throw new AppError(403, "CSRF", "Security token is missing. Refresh the page and try again.");
  if (c.var.user && !safeEqualText(sent, await csrfToken(c, c.var.user.sessionId))) {
    throw new AppError(403, "CSRF", "Your session changed. Refresh the page and try again.");
  }
  return next();
};

export function requireUser(c: Ctx): SessionUser {
  if (!c.var.user) throw unauthorized();
  return c.var.user;
}
export type StoreOwner = SessionUser & { storeId: string; storeName: string };
/** Any store owner, whatever the verification state. */
export function requireStore(c: Ctx): StoreOwner {
  const user = requireUser(c);
  if (!user.storeId) throw forbidden("Create a store first.", "NO_STORE");
  return user as StoreOwner;
}
/** Only a verified, non-suspended seller. */
export function requireApprovedStore(c: Ctx): StoreOwner {
  const user = requireStore(c);
  if (user.storeStatus !== "approved") throw forbidden("Your store must be approved before you can do this.", "STORE_NOT_APPROVED");
  return user;
}
export function requirePermission(c: Ctx, permission: string): SessionUser {
  const user = requireUser(c);
  if (!hasPermission(user.permissions, permission)) throw forbidden("Your admin role does not allow this.", "ADMIN_FORBIDDEN");
  return user;
}

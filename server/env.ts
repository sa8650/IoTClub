import type { Context } from "hono";
import type { Db } from "./lib/db";

export interface Bindings {
  DB: D1Database;
  PRODUCT_MEDIA: R2Bucket;
  PRIVATE_DOCUMENTS: R2Bucket;
  ASSETS: Fetcher;
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;
  SESSION_SECRET?: string;
  NID_ENCRYPTION_KEY?: string;
  ADMIN_SETUP_TOKEN?: string;
  APP_BASE_URL?: string;
  APP_ENVIRONMENT?: string;
  PASSWORD_HASH_PROFILE?: string;
}

export interface SessionUser {
  sessionId: string;
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  preferredDistrict: string | null;
  storeId: string | null;
  storeSlug: string | null;
  storeName: string | null;
  storeStatus: string | null;
  permissions: string[] | null;
  roleName: string | null;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: { db: Db; user: SessionUser | null; ipHash: string };
};
export type Ctx = Context<AppEnv>;

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export const isProduction = (env: Bindings): boolean => text(env.APP_ENVIRONMENT) !== "development";
export const brevoReady = (env: Bindings): boolean => Boolean(text(env.BREVO_API_KEY) && text(env.BREVO_SENDER_EMAIL));

export function decodeEncryptionKey(raw: string | undefined): Uint8Array<ArrayBuffer> | null {
  const value = text(raw);
  try {
    if (/^[0-9a-f]{64}$/i.test(value)) return Uint8Array.from(value.match(/../g)!, (h) => parseInt(h, 16));
    const bytes = Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

export function baseUrl(env: Bindings, requestUrl: string): string {
  const configured = text(env.APP_BASE_URL).replace(/\/+$/, "");
  return /^https?:\/\//.test(configured) ? configured : new URL(requestUrl).origin;
}

export interface ConfigCheck {
  key: string;
  kind: "binding" | "secret" | "variable";
  required: boolean;
  state: "ready" | "missing" | "invalid";
  message: string;
}

/** Describes configuration without ever returning a value. */
export function inspectConfig(env: Bindings): ConfigCheck[] {
  const secret = text(env.SESSION_SECRET);
  const nid = text(env.NID_ENCRYPTION_KEY);
  const base = text(env.APP_BASE_URL);
  const check = (key: string, kind: ConfigCheck["kind"], required: boolean, present: boolean, valid: boolean, ok: string, missing: string, invalid = missing): ConfigCheck => ({
    key, kind, required,
    state: !present ? "missing" : valid ? "ready" : "invalid",
    message: !present ? missing : valid ? ok : invalid,
  });
  return [
    check("DB", "binding", true, Boolean(env.DB), true, "D1 database is bound.", "Bind the D1 database as DB in wrangler.toml."),
    check("PRODUCT_MEDIA", "binding", true, Boolean(env.PRODUCT_MEDIA), true, "Public media bucket is bound.", "Bind the public media R2 bucket as PRODUCT_MEDIA."),
    check("PRIVATE_DOCUMENTS", "binding", true, Boolean(env.PRIVATE_DOCUMENTS), true, "Private documents bucket is bound.", "Bind the private R2 bucket as PRIVATE_DOCUMENTS."),
    check("SESSION_SECRET", "secret", true, Boolean(secret), secret.length >= 32, "Session signing secret is set.", "Add a random secret of at least 32 characters.", "SESSION_SECRET must be at least 32 characters."),
    check("NID_ENCRYPTION_KEY", "secret", true, Boolean(nid), decodeEncryptionKey(nid) !== null, "Identity encryption key is set.", "Add a 32-byte key as 64 hex characters or base64.", "NID_ENCRYPTION_KEY must decode to exactly 32 bytes."),
    check("BREVO_API_KEY", "secret", true, Boolean(text(env.BREVO_API_KEY)), true, "Brevo API key is set.", "Add the Brevo transactional API key. Registration and password recovery need it."),
    check("BREVO_SENDER_EMAIL", "variable", true, Boolean(text(env.BREVO_SENDER_EMAIL)), /@/.test(text(env.BREVO_SENDER_EMAIL)), "Sender address is set.", "Set the sender address verified in Brevo.", "BREVO_SENDER_EMAIL is not an email address."),
    check("BREVO_SENDER_NAME", "variable", false, Boolean(text(env.BREVO_SENDER_NAME)), true, "Sender name is set.", "Optional. The site name is used when this is empty."),
    check("APP_BASE_URL", "variable", false, Boolean(base), /^https?:\/\/[^/]+/.test(base), "Public URL is set.", "Optional but recommended. Used in emails, canonical links and the sitemap.", "APP_BASE_URL must start with https://."),
    check("APP_ENVIRONMENT", "variable", false, Boolean(text(env.APP_ENVIRONMENT)), true, isProduction(env) ? "Running in production mode." : "Running in development mode.", "Not set. Production rules apply."),
    check("ADMIN_SETUP_TOKEN", "secret", false, Boolean(text(env.ADMIN_SETUP_TOKEN)), text(env.ADMIN_SETUP_TOKEN).length >= 16, "Setup token is set. Remove it once the first administrator exists.", "Only needed to create the first administrator.", "ADMIN_SETUP_TOKEN must be at least 16 characters."),
    check("PASSWORD_HASH_PROFILE", "variable", false, true, true, text(env.PASSWORD_HASH_PROFILE) === "free" ? "Argon2id 4 MiB profile, sized for the Workers Free CPU limit. Set to \"standard\" on a paid plan." : "Argon2id 19 MiB profile (OWASP recommendation).", ""),
  ];
}

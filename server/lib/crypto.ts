import setupWasm from "argon2id/lib/setup.js";
import noSimdWasm from "argon2id/dist/no-simd.wasm";
import simdWasm from "argon2id/dist/simd.wasm";
import { decodeEncryptionKey, type Bindings } from "../env";
import { AppError, notConfigured } from "./errors";

const enc = new TextEncoder();
const dec = new TextDecoder();

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const toB64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromB64 = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

/** Crockford base32: 32 symbols, so masking a random byte stays uniform. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const randomCode = (length: number): string => Array.from(randomBytes(length), (b) => ALPHABET[b & 31]).join("");
export const newId = (prefix: string): string => `${prefix}_${randomCode(22).toLowerCase()}`;
export const randomToken = (): string => toB64(randomBytes(32)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Uniform six-digit code using rejection sampling. */
export function sixDigitCode(): string {
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return String(buf[0]! % 1_000_000).padStart(6, "0");
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}
export const safeEqualText = (a: string, b: string): boolean => timingSafeEqual(enc.encode(a), enc.encode(b));

export async function sha256Hex(data: Uint8Array<ArrayBuffer> | string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data)));
}

/** Keyed hash for tokens, codes and IP addresses. `purpose` separates domains. */
export async function keyedHash(env: Bindings, purpose: string, value: string): Promise<string> {
  const secret = env.SESSION_SECRET?.trim() ?? "";
  if (secret.length < 32) throw notConfigured("Sign-in and checkout are unavailable until SESSION_SECRET is configured.");
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${purpose}\n${value}`))));
}

// ---------------------------------------------------------------- passwords

type Hasher = (p: { password: Uint8Array; salt: Uint8Array; parallelism: number; passes: number; memorySize: number; tagLength: number }) => Uint8Array;

const PROFILES = {
  standard: { memorySize: 19456, passes: 2 },
  free: { memorySize: 4096, passes: 3 },
} as const;
const profileOf = (env: Bindings) => (env.PASSWORD_HASH_PROFILE?.trim() === "standard" ? PROFILES.standard : PROFILES.free);

let hasherPromise: Promise<Hasher> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let pending = 0;

function loadHasher(): Promise<Hasher> {
  hasherPromise ??= (setupWasm(
    async (imports: WebAssembly.Imports) => ({ instance: await WebAssembly.instantiate(simdWasm, imports) }),
    async (imports: WebAssembly.Imports) => ({ instance: await WebAssembly.instantiate(noSimdWasm, imports) }),
  ) as Promise<Hasher>).catch((err: unknown) => {
    hasherPromise = null;
    throw err;
  });
  return hasherPromise;
}

/** The WASM hasher is not re-entrant, so work is serialised and the queue is bounded. */
function argon2(password: string, salt: Uint8Array, memorySize: number, passes: number, parallelism: number, tagLength: number): Promise<Uint8Array> {
  if (pending >= 32) throw new AppError(429, "BUSY", "Sign-in is busy right now. Try again in a moment.");
  pending += 1;
  const job = queue.then(async () => (await loadHasher())({ password: enc.encode(password), salt, parallelism, passes, memorySize, tagLength }));
  queue = job.then(() => undefined, () => undefined).finally(() => { pending -= 1; });
  return job;
}

export async function hashPassword(env: Bindings, password: string): Promise<string> {
  const { memorySize, passes } = profileOf(env);
  const salt = randomBytes(16);
  const digest = await argon2(password, salt, memorySize, passes, 1, 32);
  return `$argon2id$v=19$m=${memorySize},t=${passes},p=1$${toB64(salt)}$${toB64(digest)}`;
}

export async function verifyPassword(phc: string, password: string): Promise<boolean> {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(phc);
  if (!match) return false;
  const [m, t, p] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m > 65536 || t > 10 || p > 4) return false;
  const expected = fromB64(match[5]!);
  return timingSafeEqual(await argon2(password, fromB64(match[4]!), m, t, p, expected.length), expected);
}

/** True when the active profile is stronger than the stored hash. Hashes are never downgraded. */
export const needsRehash = (env: Bindings, phc: string): boolean => Number(/\$m=(\d+)/.exec(phc)?.[1] ?? 0) < profileOf(env).memorySize;

/** Verified when an account does not exist so response time does not reveal it. */
let decoy: Promise<string> | null = null;
export const decoyHash = (env: Bindings): Promise<string> => (decoy ??= hashPassword(env, randomToken()));

// ------------------------------------------------------------ identity data

/** Derived from SESSION_SECRET with its own label, so it shares nothing with the session and code hashes. */
async function identityKey(env: Bindings): Promise<CryptoKey> {
  const secret = env.SESSION_SECRET?.trim() ?? "";
  if (secret.length < 32) throw notConfigured("Seller verification is unavailable until SESSION_SECRET is configured.");
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("iotclub:identity-data:v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** AES-256-GCM with a random nonce. `context` is authenticated so ciphertext cannot be moved between records. */
export async function encryptBytes(env: Bindings, data: Uint8Array<ArrayBuffer>, context: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(context) }, await identityKey(env), data));
  const out = new Uint8Array(12 + sealed.length);
  out.set(iv);
  out.set(sealed, 12);
  return out;
}
export async function decryptBytes(env: Bindings, data: Uint8Array<ArrayBuffer>, context: string): Promise<ArrayBuffer> {
  const open = (key: CryptoKey) => crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, 12), additionalData: enc.encode(context) }, key, data.slice(12));
  try {
    return await open(await identityKey(env));
  } catch (err) {
    if (err instanceof AppError) throw err;
    // GCM rejects a wrong key, so trying the key of an earlier version is safe.
    const earlier = decodeEncryptionKey(env.NID_ENCRYPTION_KEY);
    if (earlier) try { return await open(await crypto.subtle.importKey("raw", earlier, "AES-GCM", false, ["decrypt"])); } catch { /* reported below */ }
    throw new AppError(503, "IDENTITY_KEY", "Saved identity details cannot be opened because the secret that protects them changed. Put the earlier SESSION_SECRET back, or NID_ENCRYPTION_KEY if this site used one.");
  }
}
export async function encryptText(env: Bindings, value: string, context: string): Promise<string> {
  return `v1.${toB64(await encryptBytes(env, enc.encode(value), context))}`;
}
export async function decryptText(env: Bindings, value: string | null, context: string): Promise<string> {
  if (!value?.startsWith("v1.")) return "";
  return dec.decode(await decryptBytes(env, fromB64(value.slice(3)), context));
}

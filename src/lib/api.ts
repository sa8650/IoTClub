/** Browser client for /api. Every call goes to the same origin and carries the session cookie. */

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, any> = {}) { super(message); }
  get fields(): Record<string, string> { return (this.details.fields as Record<string, string> | undefined) ?? {}; }
}

let csrf = "guest";
export const setCsrf = (token: string | null): void => { csrf = token ?? "guest"; };

const TOKENS = "iotclub:order-tokens";
/** Guest orders are opened with a secret token that only this browser (or the order email) has. */
export const orderTokens = {
  all(): Record<string, string> { try { return JSON.parse(localStorage.getItem(TOKENS) ?? "{}") as Record<string, string>; } catch { return {}; } },
  get(invoiceId: string): string | undefined { return this.all()[invoiceId.toUpperCase()]; },
  set(invoiceId: string, token: string): void {
    const recent = Object.entries({ ...this.all(), [invoiceId.toUpperCase()]: token }).slice(-20);
    try { localStorage.setItem(TOKENS, JSON.stringify(Object.fromEntries(recent))); } catch { /* storage can be blocked */ }
  },
  remove(invoiceId: string): void {
    const rest = this.all();
    delete rest[invoiceId.toUpperCase()];
    try { localStorage.setItem(TOKENS, JSON.stringify(rest)); } catch { /* storage can be blocked */ }
  },
};

const listeners = new Set<() => void>();
export const onSignedOut = (fn: () => void): (() => void) => { listeners.add(fn); return () => listeners.delete(fn); };

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const isForm = body instanceof FormData;
  if (body !== undefined && !isForm) headers["content-type"] = "application/json";
  if (method !== "GET") headers["x-csrf-token"] = csrf;
  const invoice = /^\/orders\/([^/?]+)/.exec(path)?.[1];
  const token = invoice ? orderTokens.get(invoice) : undefined;
  if (token) headers["x-order-token"] = token;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "OFFLINE", navigator.onLine ? "The server could not be reached. Try again in a moment." : "You are offline. Reconnect and try again.");
  }
  const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string; details?: Record<string, any> } } | null;
  if (!res.ok) {
    if (res.status === 401 && data?.error?.code !== "INVALID_CREDENTIALS") listeners.forEach((fn) => fn());
    throw new ApiError(res.status, data?.error?.code ?? "UNKNOWN", data?.error?.message ?? "Something went wrong. Try again.", data?.error?.details);
  }
  if (method !== "GET" && !path.endsWith("/view")) cache.clear();
  return data as T;
}

export const api = {
  get: <T,>(path: string) => send<T>("GET", path),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => send<T>("POST", path, body),
  put: <T = { ok: true }>(path: string, body: unknown = {}) => send<T>("PUT", path, body),
  patch: <T = { ok: true }>(path: string, body: unknown = {}) => send<T>("PATCH", path, body),
  delete: <T = { ok: true }>(path: string) => send<T>("DELETE", path, {}),
};

/** Last known answers, so going back shows a page at once while it refreshes. Any change clears it. */
export const cache = new Map<string, unknown>();
export const remember = (path: string, value: unknown): void => {
  cache.set(path, value);
  if (cache.size > 60) cache.delete(cache.keys().next().value!);
};

export const query = (params: Record<string, string | number | boolean | null | undefined>): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) q.set(k, String(v));
  const text = q.toString();
  return text ? `?${text}` : "";
};

async function resize(file: File, max: number, quality: number): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(16, Math.round(bitmap.width * scale));
    canvas.height = Math.max(16, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise((done) => canvas.toBlob(done, "image/webp", quality));
  } catch { return null; }
}

export interface Uploaded { id: string; url: string | null; thumbUrl: string | null }
/** Shrinks photos in the browser first: phone cameras produce files several times larger than needed. */
export async function upload(purpose: string, file: File): Promise<Uploaded> {
  const form = new FormData();
  form.set("purpose", purpose);
  const isImage = file.type.startsWith("image/");
  const main = isImage ? await resize(file, 1600, 0.86) : null;
  form.set("file", main && main.size < file.size ? new File([main], "image.webp", { type: main.type }) : file);
  const small = isImage && !["delivery_proof", "evidence"].includes(purpose) ? await resize(file, 420, 0.8) : null;
  if (small) form.set("thumb", new File([small], "thumb.webp", { type: small.type }));
  return api.post<Uploaded>("/uploads", form);
}

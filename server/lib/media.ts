import { hasPermission } from "../../shared/domain";
import type { Bindings, Ctx } from "../env";
import { newId, randomCode } from "./crypto";
import { AppError, badRequest, notFound } from "./errors";
import { requireUser } from "./session";

export type ImageMime = "image/jpeg" | "image/png" | "image/webp";
export type DocMime = ImageMime | "application/pdf";
const EXT: Record<DocMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

/** Trusts file contents, never the browser-supplied type. SVG is not accepted because it can carry script. */
export function sniff(bytes: Uint8Array): { mime: DocMime; width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47) return { mime: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  if (bytes.length > 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8X") return { mime: "image/webp", width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(26, true) >>> 8) };
    if (kind === "VP8L") {
      const b = view.getUint32(21, true);
      return { mime: "image/webp", width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
    }
    if (kind === "VP8 ") return { mime: "image/webp", width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    return null;
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let i = 2; i + 9 < bytes.length; ) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { mime: "image/jpeg", height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
      i += 2 + view.getUint16(i + 2);
    }
    return null;
  }
  if (bytes.length > 5 && ascii(0, 5) === "%PDF-") return { mime: "application/pdf", width: 0, height: 0 };
  return null;
}

export async function readUpload(file: unknown, maxBytes: number, allowPdf = false): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: DocMime; width: number; height: number; name: string }> {
  if (!(file instanceof File) || file.size === 0) throw badRequest("Choose a file to upload.", "FILE_MISSING");
  if (file.size > maxBytes) throw new AppError(413, "FILE_TOO_LARGE", `The file must be smaller than ${Math.round(maxBytes / 1_048_576)} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info || (info.mime === "application/pdf" && !allowPdf)) throw new AppError(415, "FILE_TYPE", allowPdf ? "Upload a JPG, PNG, WebP or PDF file." : "Upload a JPG, PNG or WebP image.");
  if (info.mime !== "application/pdf" && (info.width < 16 || info.height < 16 || info.width > 8000 || info.height > 8000)) throw badRequest("Images must be between 16 and 8000 pixels on each side.", "IMAGE_DIMENSIONS");
  const name = file.name.replace(/[^\w.\- ]+/g, "_").slice(-80) || "file";
  return { bytes, ...info, name };
}

/**
 * One bucket holds everything, so the first part of the key decides who may read a file.
 * Only these folders are served at /media. Everything else, including "kyc", "evidence"
 * and "delivery_proof", is private and leaves the bucket only after a permission check.
 */
const PUBLIC_FOLDERS = ["product", "store", "review", "banner", "brand"] as const;
export type UploadPurpose = (typeof PUBLIC_FOLDERS)[number] | "delivery_proof" | "evidence";
const isPublic = (folder: string): boolean => (PUBLIC_FOLDERS as readonly string[]).includes(folder);

/** Who may create each kind of asset. */
export function authorizeUpload(c: Ctx, purpose: UploadPurpose): void {
  const user = requireUser(c);
  const allowed =
    purpose === "review" || purpose === "evidence" ||
    (["product", "delivery_proof"].includes(purpose) && user.storeStatus === "approved") ||
    (purpose === "store" && Boolean(user.storeId)) ||
    (purpose === "banner" && (hasPermission(user.permissions, "content.manage") || user.storeStatus === "approved")) ||
    (purpose === "brand" && hasPermission(user.permissions, "catalog.manage"));
  if (!allowed) throw new AppError(403, "FORBIDDEN", "You cannot upload this kind of file.");
}

export async function storeAsset(c: Ctx, purpose: UploadPurpose, file: unknown, thumb: unknown) {
  const user = requireUser(c);
  const isPrivate = !isPublic(purpose);
  const main = await readUpload(file, 6 * 1_048_576, isPrivate);
  const small = thumb instanceof File && thumb.size > 0 ? await readUpload(thumb, 1_048_576) : null;
  const id = newId("med");
  const stem = `${purpose}/${new Date().toISOString().slice(0, 7)}/${randomCode(26).toLowerCase()}`;
  const key = `${stem}.${EXT[main.mime]}`;
  const thumbKey = small && !isPrivate ? `${stem}-sm.${EXT[small.mime]}` : null;
  await c.env.STORAGE.put(key, main.bytes, { httpMetadata: { contentType: main.mime } });
  if (small && thumbKey) await c.env.STORAGE.put(thumbKey, small.bytes, { httpMetadata: { contentType: small.mime } });
  await c.var.db.run(
    "INSERT INTO media_assets (id, owner_id, purpose, bucket, object_key, thumb_key, mime, byte_size, width, height, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    id, user.id, purpose, isPrivate ? "private" : "public", key, thumbKey, main.mime, main.bytes.length, main.width, main.height, Date.now(),
  );
  return { id, url: isPrivate ? null : `/media/${key}`, thumbUrl: isPrivate ? null : `/media/${thumbKey ?? key}`, mime: main.mime, width: main.width, height: main.height };
}

/** Confirms every asset belongs to the caller and was uploaded for this use. */
export async function assertOwnAssets(c: Ctx, ids: (string | null | undefined)[], purposes: UploadPurpose[]): Promise<void> {
  const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!wanted.length) return;
  const row = await c.var.db.one<{ n: number }>(
    `SELECT COUNT(*) n FROM media_assets WHERE owner_id = ? AND id IN (SELECT value FROM json_each(?)) AND purpose IN (SELECT value FROM json_each(?))`,
    requireUser(c).id, JSON.stringify(wanted), JSON.stringify(purposes),
  );
  if (row?.n !== wanted.length) throw badRequest("One of the uploaded files is not available. Upload it again.", "ASSET_INVALID");
}

/** Streams a private asset. Callers must authorise first. */
export async function servePrivateAsset(c: Ctx, assetId: string | null): Promise<Response> {
  const asset = assetId ? await c.var.db.one<{ object_key: string; mime: string }>("SELECT object_key, mime FROM media_assets WHERE id = ? AND bucket = 'private'", assetId) : null;
  const object = asset && (await c.env.STORAGE.get(asset.object_key));
  if (!asset || !object) throw notFound("File");
  return new Response(object.body, { headers: privateFileHeaders(asset.mime) });
}
export const privateFileHeaders = (mime: string): HeadersInit => ({
  "content-type": mime,
  "content-disposition": "inline",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
});

/** Public marketplace media with immutable, unguessable keys. */
export async function servePublicMedia(env: Bindings, request: Request, key: string): Promise<Response> {
  if (!isPublic(key.split("/")[0]!) || !/^\w+\/[\w./-]+$/.test(key) || key.includes("..")) return new Response("Not found", { status: 404 });
  const object = await env.STORAGE.get(key, { onlyIf: request.headers });
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers({ etag: object.httpEtag, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
  object.writeHttpMetadata(headers);
  return "body" in object && object.body ? new Response(object.body, { headers }) : new Response(null, { status: 304, headers });
}

/**
 * Every table that can point at a media asset. An uploaded file is removed from the bucket only
 * when none of these point at it any more, so an image shared by two records (or kept on an old
 * order) is never deleted under a live reference. Keys always come from media_assets rows, never
 * from request bodies, so external URLs are never treated as bucket objects.
 */
const ASSET_REFERENCES: [string, string][] = [
  ["seller_stores", "logo_asset_id"], ["seller_stores", "banner_asset_id"],
  ["brands", "logo_asset_id"],
  ["products", "primary_image_id"],
  ["product_images", "asset_id"],
  ["product_variants", "image_asset_id"],
  ["homepage_banners", "image_asset_id"],
  ["order_items", "image_asset_id"],
  ["delivery_proofs", "asset_id"],
  ["return_requests", "evidence_asset_id"],
  ["review_images", "asset_id"],
  ["support_messages", "evidence_asset_id"],
];
const referencedClause = ASSET_REFERENCES.map(([table, column]) => `EXISTS (SELECT 1 FROM ${table} WHERE ${table}.${column} = media_assets.id)`).join(" OR ");

/**
 * Deletes the given assets (database row first, then the stored objects) once their owning record
 * has been saved or deleted and nothing references them. Callers must run this only after their
 * own database change succeeded. Missing objects are fine; failures are logged, never thrown.
 */
export async function deleteUnusedAssets(c: Ctx, assetIds: Iterable<string | null | undefined>): Promise<number> {
  const { db } = c.var;
  const ids = [...new Set([...assetIds].filter((v): v is string => Boolean(v)))];
  let removed = 0;
  for (const id of ids) {
    const asset = await db.one<{ object_key: string; thumb_key: string | null }>("SELECT object_key, thumb_key FROM media_assets WHERE id = ?", id);
    if (!asset) continue;
    // One statement, so the row goes only while nothing references it: a save racing this
    // cleanup cannot lose the image it has just attached.
    await db.run(`DELETE FROM media_assets WHERE id = ? AND NOT (${referencedClause})`, id);
    if (await db.one("SELECT 1 FROM media_assets WHERE id = ?", id)) continue;
    removed += 1;
    const keys = [asset.object_key, asset.thumb_key].filter((v): v is string => Boolean(v));
    try { await c.env.STORAGE.delete(keys); }
    catch (err) { console.error("Could not delete unused image objects", keys, err); }
  }
  return removed;
}

/** Removes uploads that were never attached to anything (abandoned forms) once they are old enough that no open form can still need them. */
export async function sweepUnusedAssets(c: Ctx, olderThan: number, limit = 200): Promise<number> {
  const candidates = await c.var.db.all<{ id: string }>(
    `SELECT id FROM media_assets WHERE created_at < ? AND NOT (${referencedClause}) ORDER BY created_at LIMIT ?`, olderThan, limit);
  return deleteUnusedAssets(c, candidates.map((x) => x.id));
}

export const mediaUrl = (key: string | null | undefined): string | null => (key ? `/media/${key}` : null);

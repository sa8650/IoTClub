import { Hono } from "hono";
import { KYC_CONSENT_VERSION, slugify } from "../../../shared/domain";
import { isArea } from "../../../shared/locations";
import type { AppEnv, Ctx } from "../../env";
import { encryptBytes, encryptText, decryptText, keyedHash, newId, randomCode } from "../../lib/crypto";
import { AppError, badRequest, conflict, forbidden, isConstraintError, notFound } from "../../lib/errors";
import { assertOwnAssets, deleteUnusedAssets, mediaUrl, readUpload } from "../../lib/media";
import { notifyAdminsStmt } from "../../lib/notify";
import { limit } from "../../lib/ratelimit";
import { requireStore, requireUser } from "../../lib/session";
import { getSettings } from "../../lib/settings";
import { district, email, id, optionalEmail, optionalPhone, optionalText, phone, readBody, text, z } from "../../lib/validate";

/** Seller application: resumable steps, encrypted identity data, explicit consent. */
export const application = new Hono<AppEnv>();

const EDITABLE = ["draft", "info_required", "rejected"];
/** Encrypted columns are bound to the store and field so ciphertext cannot be swapped between records. */
export const kycContext = (storeId: string, field: string): string => `kyc:${storeId}:${field}`;

async function editableStore(c: Ctx) {
  const user = requireStore(c);
  if (!EDITABLE.includes(user.storeStatus!)) throw conflict("This application is being reviewed or was already approved, so it cannot be edited.", "APPLICATION_LOCKED");
  return user;
}

const DOC_KINDS = ["nid_front", "nid_back", "selfie", "trade_license", "other"] as const;

application.get("/application", async (c) => {
  const user = requireUser(c);
  const { policy, site, verification } = await getSettings(c.var.db);
  const terms = { consentVersion: KYC_CONSENT_VERSION, retentionDaysAfterRejection: policy.kycRetentionDaysAfterRejection, retentionDaysAfterClosure: policy.kycRetentionDaysAfterClosure, applicationsOpen: site.allowSellerApplications };
  if (!user.storeId) return c.json({ store: null, terms, requirements: verification });
  const storeId = user.storeId;
  const [stores, verifications, documents, events] = await c.var.db.many<[Record<string, unknown>, Record<string, string | number | null>, Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt("SELECT s.id, s.name, s.slug, s.description, s.status, s.status_reason statusReason, s.business_type businessType, s.primary_category_id primaryCategoryId, s.business_address businessAddress, s.district, s.area, s.business_phone businessPhone, s.business_email businessEmail, s.logo_asset_id logoAssetId, m.object_key logo_key, s.approved_at approvedAt FROM seller_stores s LEFT JOIN media_assets m ON m.id = s.logo_asset_id WHERE s.id = ?", storeId),
    c.var.db.stmt("SELECT * FROM seller_verifications WHERE store_id = ?", storeId),
    c.var.db.stmt("SELECT id, kind, file_name fileName, mime, byte_size size, created_at createdAt FROM verification_documents WHERE store_id = ? ORDER BY created_at", storeId),
    c.var.db.stmt("SELECT event, from_status fromStatus, to_status toStatus, note, created_at createdAt FROM verification_events WHERE store_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 40", storeId),
  );
  const v = verifications[0] ?? {};
  const open = (field: string) => decryptText(c.env, v[`${field}_enc`] as string | null, kycContext(storeId, field));
  const { logo_key, ...store } = stores[0]!;
  const [legalName, dateOfBirth, contactPhone, contactEmail, presentAddress, permanentAddress] = await Promise.all(["legal_name", "date_of_birth", "contact_phone", "contact_email", "present_address", "permanent_address"].map(open));
  return c.json({
    store: { ...store, logo: mediaUrl(logo_key as string | null) }, terms,
    personal: { legalName, dateOfBirth, contactPhone, contactEmail, presentAddress, permanentAddress },
    // The full number is never sent back, not even to its owner.
    identity: { nidLast4: v.nid_last4 ?? null, submittedAt: v.submitted_at ?? null, consentAt: v.consent_at ?? null, purgedAt: v.purged_at ?? null },
    documents, events, editable: EDITABLE.includes(store.status as string),
    requirements: verification,
  });
});

application.post("/application", async (c) => {
  const user = requireUser(c);
  if (user.storeId) return c.json({ ok: true });
  if (!(await getSettings(c.var.db)).site.allowSellerApplications) throw forbidden("New seller applications are closed at the moment.", "APPLICATIONS_CLOSED");
  const storeId = newId("sto");
  const now = Date.now();
  try {
    await c.var.db.batch([
      c.var.db.stmt("INSERT INTO seller_stores (id, owner_id, business_phone, business_email, created_at, updated_at) VALUES (?,?,?,?,?,?)", storeId, user.id, user.phone ?? "", user.email, now, now),
      c.var.db.stmt("INSERT INTO seller_verifications (store_id, created_at, updated_at) VALUES (?,?,?)", storeId, now, now),
      c.var.db.stmt("INSERT INTO verification_events (id, store_id, actor_id, event, to_status, created_at) VALUES (?,?,?,?,?,?)", newId("vev"), storeId, user.id, "Application started", "draft", now),
    ]);
  } catch (err) {
    if (!isConstraintError(err, "owner_id")) throw err;
  }
  return c.json({ ok: true }, 201);
});

const birthDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth.").refine((v) => {
  const t = Date.parse(v);
  return t < Date.now() - 18 * 365.25 * 86_400_000 && t > Date.now() - 100 * 365.25 * 86_400_000;
}, "Sellers must be at least 18 years old.");

application.put("/application/personal", async (c) => {
  const user = await editableStore(c);
  const body = await readBody(c, z.object({ legalName: text("Full legal name", 3, 120), dateOfBirth: birthDate, contactPhone: phone, contactEmail: email, presentAddress: text("Present address", 10, 400), permanentAddress: text("Permanent address", 10, 400) }));
  const seal = (field: string, value: string) => encryptText(c.env, value, kycContext(user.storeId, field));
  await c.var.db.run(
    "UPDATE seller_verifications SET legal_name_enc = ?, date_of_birth_enc = ?, contact_phone_enc = ?, contact_email_enc = ?, present_address_enc = ?, permanent_address_enc = ?, purged_at = NULL, purge_after = NULL, updated_at = ? WHERE store_id = ?",
    await seal("legal_name", body.legalName), await seal("date_of_birth", body.dateOfBirth), await seal("contact_phone", body.contactPhone), await seal("contact_email", body.contactEmail), await seal("present_address", body.presentAddress), await seal("permanent_address", body.permanentAddress), Date.now(), user.storeId);
  return c.json({ ok: true });
});

application.put("/application/store", async (c) => {
  const user = await editableStore(c);
  const body = await readBody(c, z.object({
    name: text("Store name", 3, 60), description: text("Description", 20, 1500), businessType: z.enum(["individual", "sole_proprietorship", "partnership", "limited_company"]), primaryCategoryId: id,
    businessAddress: text("Business address", 8, 300), district, area: text("City or upazila", 1, 60), businessPhone: phone, businessEmail: email, logoAssetId: id.nullish(),
  }).refine((b) => isArea(b.district, b.area), { path: ["area"], message: "Choose a city or upazila in this district." }));
  const { db } = c.var;
  if (!(await db.one("SELECT 1 FROM categories WHERE id = ? AND is_active = 1", body.primaryCategoryId))) throw badRequest("Choose a category from the list.");
  if (await db.one("SELECT 1 FROM seller_stores WHERE name = ? COLLATE NOCASE AND id <> ?", body.name, user.storeId)) throw new AppError(422, "VALIDATION", "Another store already uses this name.", { fields: { name: "Another store already uses this name." } });
  await assertOwnAssets(c, [body.logoAssetId], ["store"]);
  const base = slugify(body.name) || `store-${randomCode(6).toLowerCase()}`;
  const taken = await db.one("SELECT 1 FROM seller_stores WHERE slug = ? AND id <> ?", base, user.storeId);
  const replacedLogo = body.logoAssetId ? (await db.one<{ logo_asset_id: string | null }>("SELECT logo_asset_id FROM seller_stores WHERE id = ?", user.storeId))?.logo_asset_id ?? null : null;
  await db.run(
    "UPDATE seller_stores SET name = ?, slug = ?, description = ?, business_type = ?, primary_category_id = ?, business_address = ?, district = ?, area = ?, business_phone = ?, business_email = ?, logo_asset_id = COALESCE(?, logo_asset_id), updated_at = ? WHERE id = ?",
    body.name, taken ? `${base}-${randomCode(4).toLowerCase()}` : base, body.description, body.businessType, body.primaryCategoryId, body.businessAddress, body.district, body.area, body.businessPhone, body.businessEmail, body.logoAssetId ?? null, Date.now(), user.storeId);
  await deleteUnusedAssets(c, [replacedLogo]);
  return c.json({ ok: true });
});

application.put("/application/identity", async (c) => {
  const user = await editableStore(c);
  const body = await readBody(c, z.object({ nidNumber: z.string().transform((v) => v.replace(/[\s-]/g, "")).pipe(z.string().regex(/^(\d{10}|\d{13}|\d{17})$/, "NID numbers have 10, 13 or 17 digits.")), extraInfo: optionalText(1000) }));
  await c.var.db.run(
    "UPDATE seller_verifications SET nid_number_enc = ?, nid_fingerprint = ?, nid_last4 = ?, extra_info_enc = ?, purged_at = NULL, purge_after = NULL, updated_at = ? WHERE store_id = ?",
    await encryptText(c.env, body.nidNumber, kycContext(user.storeId, "nid_number")), await keyedHash(c.env, "nid", body.nidNumber), body.nidNumber.slice(-4), body.extraInfo ? await encryptText(c.env, body.extraInfo, kycContext(user.storeId, "extra_info")) : null, Date.now(), user.storeId);
  return c.json({ ok: true });
});

application.post("/application/documents", async (c) => {
  const user = await editableStore(c);
  await limit(c, "upload", user.id);
  const form = await c.req.parseBody();
  const kind = z.enum(DOC_KINDS).safeParse(form.kind);
  if (!kind.success) throw badRequest("Choose the document type.");
  const file = await readUpload(form.file, 5 * 1_048_576, true);
  const docId = newId("doc");
  const key = `kyc/${user.storeId}/${randomCode(32).toLowerCase()}`;
  // Encrypted before it leaves the Worker, so the bucket only ever holds ciphertext.
  await c.env.STORAGE.put(key, await encryptBytes(c.env, file.bytes, kycContext(user.storeId, docId)), { httpMetadata: { contentType: "application/octet-stream" } });
  const single = kind.data !== "other";
  const old = single ? await c.var.db.all<{ id: string; object_key: string }>("SELECT id, object_key FROM verification_documents WHERE store_id = ? AND kind = ?", user.storeId, kind.data) : [];
  if (!single && (await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM verification_documents WHERE store_id = ? AND kind = 'other'", user.storeId))!.n >= 5) {
    await c.env.STORAGE.delete(key);
    throw badRequest("You can add up to 5 extra documents.");
  }
  await c.var.db.batch([
    ...old.map((o) => c.var.db.stmt("DELETE FROM verification_documents WHERE id = ?", o.id)),
    c.var.db.stmt("INSERT INTO verification_documents (id, store_id, kind, object_key, file_name, mime, byte_size, created_at) VALUES (?,?,?,?,?,?,?,?)", docId, user.storeId, kind.data, key, `${kind.data}.${file.mime.split("/")[1]}`, file.mime, file.bytes.length, Date.now()),
    c.var.db.stmt("UPDATE seller_verifications SET purged_at = NULL, purge_after = NULL, updated_at = ? WHERE store_id = ?", Date.now(), user.storeId),
  ]);
  if (old.length) {
    try { await c.env.STORAGE.delete(old.map((o) => o.object_key)); }
    catch (err) { console.error("Could not delete replaced identity documents", old.map((o) => o.object_key), err); }
  }
  return c.json({ id: docId, kind: kind.data }, 201);
});
application.delete("/application/documents/:id", async (c) => {
  const user = await editableStore(c);
  const doc = await c.var.db.one<{ object_key: string }>("SELECT object_key FROM verification_documents WHERE id = ? AND store_id = ?", c.req.param("id"), user.storeId);
  if (!doc) throw notFound("Document");
  await c.var.db.run("DELETE FROM verification_documents WHERE id = ?", c.req.param("id"));
  try { await c.env.STORAGE.delete(doc.object_key); }
  catch (err) { console.error("Could not delete identity document", doc.object_key, err); }
  return c.json({ ok: true });
});

application.post("/application/submit", async (c) => {
  const user = await editableStore(c);
  const req = (await getSettings(c.var.db, true)).verification;
  const body = await readBody(c, z.object({
    consent: req.requireIdentity ? z.literal(true, { error: "Accept the privacy notice to submit." }) : z.boolean().default(false),
    accurate: z.literal(true, { error: "Confirm that your information is accurate." }), note: optionalText(500), supportPhone: optionalPhone, supportEmail: optionalEmail,
  }));
  const { db } = c.var;
  const [rows, docs] = await db.many<[{ name: string; slug: string | null; legal_name_enc: string | null; nid_number_enc: string | null; nid_fingerprint: string | null }, { kind: string }]>(
    db.stmt("SELECT s.name, s.slug, v.legal_name_enc, v.nid_number_enc, v.nid_fingerprint FROM seller_stores s JOIN seller_verifications v ON v.store_id = s.id WHERE s.id = ?", user.storeId),
    db.stmt("SELECT DISTINCT kind FROM verification_documents WHERE store_id = ?", user.storeId),
  );
  const row = rows[0]!;
  const kinds = docs.map((d) => d.kind);
  // Which identity details and documents are mandatory follows the admin's verification settings.
  const missing: string[] = [];
  if (!row.slug) missing.push("store information");
  if (req.requireIdentity) {
    if (req.requirePersonal && !row.legal_name_enc) missing.push("personal information");
    if (req.requireNidNumber && !row.nid_number_enc) missing.push("NID number");
    if (req.requireNidFront && !kinds.includes("nid_front")) missing.push("NID front image");
    if (req.requireNidBack && !kinds.includes("nid_back")) missing.push("NID back image");
    if (req.requireSelfie && !kinds.includes("selfie")) missing.push("a selfie photo");
    if (req.requireTradeLicense && !kinds.includes("trade_license")) missing.push("a trade licence");
    if (req.requireExtraDocuments && !kinds.includes("other")) missing.push("a supporting document");
  }
  if (missing.length) throw badRequest(`Complete these first: ${missing.join(", ")}.`, "APPLICATION_INCOMPLETE", { missing });
  const duplicate = await db.one<{ n: number }>("SELECT COUNT(*) n FROM seller_verifications WHERE nid_fingerprint = ? AND store_id <> ?", row.nid_fingerprint, user.storeId);
  const now = Date.now();
  await db.batch([
    db.stmt("UPDATE seller_stores SET status = 'submitted', status_reason = '', updated_at = ? WHERE id = ?", now, user.storeId),
    db.stmt("UPDATE seller_verifications SET consent_version = ?, consent_at = ?, submitted_at = ?, updated_at = ? WHERE store_id = ?", KYC_CONSENT_VERSION, now, now, now, user.storeId),
    db.stmt("INSERT INTO verification_events (id, store_id, actor_id, event, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?,?)", newId("vev"), user.storeId, user.id, "Application submitted", user.storeStatus, "submitted", body.note, now),
    notifyAdminsStmt(db, "sellers.verify", { kind: "seller_application", title: `Seller application: ${row.name}`, body: duplicate?.n ? "This NID was also used by another application." : "Ready for review.", link: `/admin/verification/${user.storeId}` }),
  ]);
  return c.json({ ok: true });
});

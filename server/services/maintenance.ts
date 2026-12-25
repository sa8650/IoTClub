import type { Ctx } from "../env";
import { newId } from "../lib/crypto";
import { background } from "../lib/email";
import { sweepUnusedAssets } from "../lib/media";
import { getSettings } from "../lib/settings";
import { recomputeProducts, recomputeSellers } from "./ranking";

const DAY = 86_400_000;
const INTERVAL = 30 * 60_000;
let nextCheck = 0;

/** Removes identity data and files. The record that a verification happened stays for the audit trail. */
export async function purgeIdentity(c: Ctx, storeId: string, reason: string, actorId: string | null): Promise<void> {
  const { db } = c.var;
  const docs = await db.all<{ object_key: string }>("SELECT object_key FROM verification_documents WHERE store_id = ?", storeId);
  const now = Date.now();
  await db.batch([
    db.stmt("DELETE FROM verification_documents WHERE store_id = ?", storeId),
    db.stmt("UPDATE seller_verifications SET legal_name_enc = NULL, date_of_birth_enc = NULL, contact_phone_enc = NULL, contact_email_enc = NULL, present_address_enc = NULL, permanent_address_enc = NULL, nid_number_enc = NULL, extra_info_enc = NULL, nid_last4 = NULL, purge_after = NULL, purged_at = ?, updated_at = ? WHERE store_id = ?", now, now, storeId),
    db.stmt("INSERT INTO verification_events (id, store_id, actor_id, event, note, created_at) VALUES (?,?,?,?,?,?)", newId("vev"), storeId, actorId, "Identity data deleted", reason, now),
  ]);
  // Files go only after the rows that referenced them are gone.
  if (docs.length) {
    try { await c.env.STORAGE.delete(docs.map((d) => d.object_key)); }
    catch (err) { console.error("Could not delete purged identity documents", storeId, err); }
  }
}

export async function runMaintenance(c: Ctx): Promise<string> {
  const { db } = c.var;
  const now = Date.now();
  const { policy } = await getSettings(db);
  const due = await db.all<{ store_id: string }>("SELECT store_id FROM seller_verifications WHERE purge_after IS NOT NULL AND purge_after <= ? LIMIT 10", now);
  for (const d of due) await purgeIdentity(c, d.store_id, "Retention period ended", null);
  const swept = await sweepUnusedAssets(c, now - 7 * DAY);

  const stores = await db.all<{ id: string }>("SELECT s.id FROM seller_stores s LEFT JOIN seller_rankings r ON r.store_id = s.id WHERE s.status = 'approved' AND COALESCE(r.computed_at, 0) < ? ORDER BY COALESCE(r.computed_at, 0) LIMIT 50", now - DAY / 2);
  await recomputeSellers(db, stores.map((s) => s.id), "Scheduled refresh");
  const products = await db.all<{ id: string }>("SELECT p.id FROM products p LEFT JOIN product_rankings r ON r.product_id = p.id WHERE p.status = 'published' AND COALESCE(r.computed_at, 0) < ? ORDER BY COALESCE(r.computed_at, 0) LIMIT 150", now - DAY / 4);
  await recomputeProducts(db, products.map((p) => p.id), "Scheduled refresh");

  const cleaned = await db.batch([
    db.stmt("DELETE FROM rate_limits WHERE window_ends_at < ?", now),
    db.stmt("DELETE FROM email_otps WHERE expires_at < ?", now - DAY),
    db.stmt("DELETE FROM user_sessions WHERE expires_at < ? OR revoked_at < ?", now, now - 30 * DAY),
    db.stmt("DELETE FROM carts WHERE user_id IS NULL AND updated_at < ?", now - 30 * DAY),
    db.stmt("DELETE FROM notifications WHERE created_at < ?", now - policy.notificationRetentionDays * DAY),
    db.stmt("DELETE FROM email_log WHERE created_at < ?", now - 90 * DAY),
    db.stmt("DELETE FROM users WHERE email_verified_at IS NULL AND created_at < ? AND NOT EXISTS (SELECT 1 FROM email_otps o WHERE o.user_id = users.id)", now - 7 * DAY),
  ]);
  return `${stores.length} sellers and ${products.length} products rescored, ${due.length} identity records deleted, ${swept} unused images removed, ${cleaned.reduce((n, r) => n + r.meta.changes, 0)} expired rows removed`;
}

/** Runs under a lease so only one request does the work. */
export async function maintenanceTick(c: Ctx, force = false): Promise<string | null> {
  const { db } = c.var;
  const now = Date.now();
  const acquired = await db.run(
    "INSERT INTO job_runs (job, last_run_at, lease_until) VALUES ('maintenance', 0, ?1) ON CONFLICT (job) DO UPDATE SET lease_until = ?1 WHERE lease_until < ?2 AND (?3 OR last_run_at < ?4)", now + 120_000, now, force, now - INTERVAL);
  if (!acquired) return null;
  let detail = "Failed";
  try {
    detail = await runMaintenance(c);
    return detail;
  } finally {
    await db.run("UPDATE job_runs SET last_run_at = ?, lease_until = 0, detail = ? WHERE job = 'maintenance'", Date.now(), detail);
  }
}

/** Pages Functions have no cron trigger, so ordinary traffic keeps the schedule after the response is sent. */
export function scheduleMaintenance(c: Ctx): void {
  if (Date.now() < nextCheck) return;
  nextCheck = Date.now() + 5 * 60_000;
  background(c, () => maintenanceTick(c));
}

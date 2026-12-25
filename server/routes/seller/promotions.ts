import { Hono } from "hono";
import type { AppEnv, Ctx } from "../../env";
import { newId } from "../../lib/crypto";
import { AppError, badRequest, notFound } from "../../lib/errors";
import { assertOwnAssets, deleteUnusedAssets, mediaUrl } from "../../lib/media";
import { auditStmt } from "../../lib/notify";
import { requireApprovedStore, requireStore } from "../../lib/session";
import { dateMs, id, optionalText, readBody, z } from "../../lib/validate";

/**
 * Seller homepage promotions. A banner always leads to the seller's own store page or one of
 * their own products; ownership and destination are checked here, never trusted from the body.
 * Only approved stores may create, edit or remove banners, and only approved, active, in-window
 * banners whose destination still resolves are shown on the homepage.
 */
export const promotions = new Hono<AppEnv>();

const LIST = `SELECT b.id, b.title, b.subtitle, b.cta_label ctaLabel, b.destination_type destinationType, b.destination_id destinationId,
        b.image_asset_id imageAssetId, m.object_key image_key, b.is_active isActive, b.show_title showTitle, b.show_subtitle showSubtitle, b.show_cta showCta, b.status, b.starts_at startsAt, b.ends_at endsAt,
        CASE WHEN b.destination_type = 'store' THEN '/store/' || st.slug
             WHEN b.destination_type = 'product' AND p.status = 'published' AND p.store_id = b.store_id THEN '/product/' || p.slug
             ELSE NULL END link
 FROM homepage_banners b
 LEFT JOIN media_assets m ON m.id = b.image_asset_id
 LEFT JOIN seller_stores st ON st.id = b.store_id
 LEFT JOIN products p ON p.id = b.destination_id
 WHERE b.seller_id = ?`;

promotions.get("/promotions", async (c) => {
  const s = requireStore(c);
  const now = Date.now();
  const rows = await c.var.db.all<{ image_key: string | null; isActive: number; status: string; startsAt: number | null; endsAt: number | null; link: string | null }>(LIST + " ORDER BY b.created_at DESC", s.id);
  return c.json(rows.map(({ image_key, ...b }) => ({
    ...b, isActive: Boolean(b.isActive), image: mediaUrl(image_key),
    live: Boolean(b.link && b.status === "approved" && b.isActive && (!b.startsAt || b.startsAt <= now) && (!b.endsAt || b.endsAt >= now)),
  })));
});

const schema = z.object({
  title: optionalText(90),
  subtitle: optionalText(200),
  ctaLabel: optionalText(30),
  // Each overlay element shows only while its switch is on, so a photo-only banner needs no text at all.
  // The switches are optional here: when a caller omits one, save() treats content that was sent as switched on.
  showTitle: z.boolean().optional(),
  showSubtitle: z.boolean().optional(),
  showCta: z.boolean().optional(),
  destinationType: z.enum(["store", "product"]),
  destinationId: z.string().trim().max(60).default(""),
  imageAssetId: id.nullish(),
  isActive: z.boolean().default(true),
  startsAt: dateMs,
  endsAt: dateMs,
});

async function save(c: Ctx, bannerId: string | null) {
  const s = requireApprovedStore(c);
  const b = await readBody(c, schema);
  const showTitle = b.showTitle ?? b.title.trim().length > 0;
  const showSubtitle = b.showSubtitle ?? b.subtitle.trim().length > 0;
  const showCta = b.showCta ?? b.ctaLabel.trim().length > 0;
  if (showTitle && b.title.trim().length < 3) throw new AppError(422, "VALIDATION", "Write a title, or turn the title off to use the photo on its own.", { fields: { title: "Write a title of at least 3 characters, or turn the title off." } });
  if (showSubtitle && !b.subtitle.trim()) throw new AppError(422, "VALIDATION", "Write the text, or turn the text off.", { fields: { subtitle: "Write the text, or turn the text off." } });
  if (showCta && !b.ctaLabel.trim()) throw new AppError(422, "VALIDATION", "Write the button words, or turn the button off.", { fields: { ctaLabel: "Write the button words, or turn the button off." } });
  const { db } = c.var;
  const old = bannerId ? await db.one<{ imageAssetId: string | null }>(
    "SELECT image_asset_id imageAssetId FROM homepage_banners WHERE id = ? AND seller_id = ?", bannerId, s.id,
  ) : null;
  if (bannerId && !old) throw notFound("Promotion");
  if (b.imageAssetId && b.imageAssetId !== old?.imageAssetId) await assertOwnAssets(c, [b.imageAssetId], ["banner"]);
  const destinationId = b.destinationType === "store" ? s.storeId : b.destinationId;
  if (b.destinationType === "product" && !(await db.one("SELECT 1 FROM products WHERE id = ? AND store_id = ?", destinationId, s.storeId))) {
    throw badRequest("Choose one of your own products as the destination.");
  }
  const target = bannerId ?? newId("bnr");
  const now = Date.now();
  await db.batch([
    db.stmt(
      `INSERT INTO homepage_banners (id, seller_id, store_id, title, subtitle, cta_label, show_title, show_subtitle, show_cta, destination_type, destination_id, image_asset_id, is_active, status, starts_at, ends_at, position, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'approved',?,?,0,?,?)
       ON CONFLICT (id) DO UPDATE SET title = excluded.title, subtitle = excluded.subtitle, cta_label = excluded.cta_label,
         show_title = excluded.show_title, show_subtitle = excluded.show_subtitle, show_cta = excluded.show_cta,
         destination_type = excluded.destination_type, destination_id = excluded.destination_id, image_asset_id = excluded.image_asset_id,
         is_active = excluded.is_active, starts_at = excluded.starts_at, ends_at = excluded.ends_at, updated_at = excluded.updated_at`,
      target, s.id, s.storeId, b.title, b.subtitle, b.ctaLabel, showTitle ? 1 : 0, showSubtitle ? 1 : 0, showCta ? 1 : 0, b.destinationType, destinationId, b.imageAssetId ?? null, b.isActive, b.startsAt, b.endsAt, now, now),
    auditStmt(c, bannerId ? "promotion.updated" : "promotion.created", "banner", target, b.title || "Image-only promotion"),
  ]);
  await deleteUnusedAssets(c, [old?.imageAssetId]);
  return target;
}

promotions.post("/promotions", async (c) => c.json({ id: await save(c, null) }, 201));
promotions.put("/promotions/:id", async (c) => c.json({ id: await save(c, c.req.param("id")) }));
promotions.delete("/promotions/:id", async (c) => {
  const s = requireApprovedStore(c);
  const bid = c.req.param("id");
  const old = await c.var.db.one<{ image_asset_id: string | null }>("SELECT image_asset_id FROM homepage_banners WHERE id = ? AND seller_id = ?", bid, s.id);
  if (!old) throw notFound("Promotion");
  if (!(await c.var.db.run("DELETE FROM homepage_banners WHERE id = ? AND seller_id = ?", bid, s.id))) throw notFound("Promotion");
  await c.var.db.batch([auditStmt(c, "promotion.deleted", "banner", bid, "Promotion deleted")]);
  await deleteUnusedAssets(c, [old.image_asset_id]);
  return c.json({ ok: true });
});

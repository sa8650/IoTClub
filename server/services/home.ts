import { isDistrict } from "../../shared/locations";
import type { Ctx } from "../env";
import { mediaUrl } from "../lib/media";
import { CARD_FROM, cardsByIds, PUBLIC_SQL, STORE_CARD_SQL, toStoreCard, type StoreCardRow } from "./cards";
import { dayIndex } from "./ranking";
import { SHIPS_TO_SQL } from "./search";

const RANKED = `${CARD_FROM} LEFT JOIN product_rankings pr ON pr.product_id = p.id WHERE ${PUBLIC_SQL} AND p.available_stock > 0 AND s.is_open = 1`;
/** Keeps one busy seller from filling a whole row. */
const perStore = (select: string, order: string, max = 3): string => `SELECT id FROM (SELECT p.id, ROW_NUMBER() OVER (PARTITION BY p.store_id ORDER BY ${order}) rn, ROW_NUMBER() OVER (ORDER BY ${order}) pos ${select}) WHERE rn <= ${max} ORDER BY pos LIMIT ?`;

interface Section { key: string; title: string; subtitle: string; item_limit: number }

/**
 * Every section has a fixed selection rule and a stable tie-break. "Featured" and
 * "Featured stores" move to the next window once per day; nothing changes per reload.
 */
export async function homepage(c: Ctx, district: string, recentIds: string[]) {
  const { db } = c.var;
  const now = Date.now();
  const shipsTo = isDistrict(district) ? district : "";
  const recent = JSON.stringify(recentIds.slice(0, 20));
  const userId = c.var.user?.id ?? "";
  const [sections, banners] = await db.many<[Section, { id: string; title: string; subtitle: string; cta_label: string; show_title: number; show_subtitle: number; show_cta: number; link: string; image_key: string | null }]>(
    db.stmt("SELECT key, title, subtitle, item_limit FROM homepage_sections WHERE is_enabled = 1 ORDER BY position"),
    db.stmt(
      `SELECT * FROM (
         SELECT b.id, b.title, b.subtitle, b.cta_label, b.show_title, b.show_subtitle, b.show_cta, m.object_key image_key,
                CASE WHEN b.destination_type = 'store' THEN '/store/' || st.slug
                     WHEN b.destination_type = 'product' AND p.status = 'published' AND p.store_id = b.store_id THEN '/product/' || p.slug
                     ELSE b.link END link,
                b.seller_id IS NOT NULL is_seller, b.position, b.created_at
         FROM homepage_banners b
         LEFT JOIN media_assets m ON m.id = b.image_asset_id
         LEFT JOIN seller_stores st ON st.id = b.store_id
         LEFT JOIN products p ON p.id = b.destination_id
         WHERE b.is_active = 1 AND b.status = 'approved'
           AND (b.starts_at IS NULL OR b.starts_at <= ?1) AND (b.ends_at IS NULL OR b.ends_at > ?1)
           AND (b.seller_id IS NULL OR (st.status = 'approved' AND EXISTS (SELECT 1 FROM users u WHERE u.id = b.seller_id AND u.status = 'active')))
       ) WHERE link IS NOT NULL AND link <> '' ORDER BY is_seller, position, created_at LIMIT 10`, now),
  );
  const pool = 60;
  const queries: Record<string, (limit: number) => D1PreparedStatement> = {
    featured: () => db.stmt(
      `SELECT p.id, h.item_id IS NOT NULL curated ${CARD_FROM} LEFT JOIN product_rankings pr ON pr.product_id = p.id LEFT JOIN homepage_section_items h ON h.item_id = p.id AND h.section_key = 'featured' AND h.item_type = 'product'
       WHERE ${PUBLIC_SQL} AND p.available_stock > 0 AND s.is_open = 1 AND (h.item_id IS NOT NULL OR (p.is_store_featured = 1 AND COALESCE(pr.score, 0) >= 45)) ORDER BY h.item_id IS NULL, h.position, pr.score DESC, p.seq LIMIT ${pool}`),
    trending: (n) => db.stmt(perStore(`${RANKED} AND pr.trending_score > 0`, "pr.trending_score DESC, p.seq DESC"), n),
    offers: (n) => db.stmt(perStore(`${RANKED} AND p.discount_percent >= 5`, "p.discount_percent * 0.5 + COALESCE(pr.score, 0) * 0.5 DESC, p.seq DESC", 4), n),
    best_selling: (n) => db.stmt(perStore(`${RANKED} AND pr.completed_units > 0`, "pr.completed_units DESC, pr.score DESC, p.seq DESC", 4), n),
    new_arrivals: (n) => db.stmt(perStore(`${RANKED} AND p.published_at > ${now - 30 * 86_400_000}`, "p.published_at DESC, p.seq DESC"), n),
    regional: (n) => db.stmt(
      `SELECT p.id ${RANKED} AND ${SHIPS_TO_SQL} ORDER BY s.district = ? DESC, EXISTS (SELECT 1 FROM seller_shipping_zone_areas za WHERE za.store_id = s.id AND za.district = ?) DESC, pr.score DESC, p.seq DESC LIMIT ?`, shipsTo, shipsTo, shipsTo, shipsTo, n),
    recommended: (n) => db.stmt(
      `WITH seen AS (SELECT value id FROM json_each(?1) UNION SELECT product_id FROM wishlists WHERE user_id = ?2 UNION SELECT oi.product_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.user_id = ?2),
            taste AS (SELECT DISTINCT q.category_id, COALESCE(qc.parent_id, qc.id) root_id, q.brand_id FROM seen JOIN products q ON q.id = seen.id JOIN categories qc ON qc.id = q.category_id)
       SELECT p.id ${CARD_FROM} JOIN categories pc ON pc.id = p.category_id LEFT JOIN product_rankings pr ON pr.product_id = p.id WHERE ${PUBLIC_SQL} AND p.available_stock > 0 AND p.id NOT IN (SELECT id FROM seen)
       ORDER BY COALESCE(pr.score, 0) + 30 * (p.category_id IN (SELECT category_id FROM taste)) + 15 * (COALESCE(pc.parent_id, pc.id) IN (SELECT root_id FROM taste)) + 10 * (p.brand_id IN (SELECT brand_id FROM taste)) DESC, p.seq DESC LIMIT ?3`, recent, userId, n),
    recently_viewed: (n) => db.stmt(`SELECT p.id FROM json_each(?) j JOIN products p ON p.id = j.value JOIN seller_stores s ON s.id = p.store_id WHERE ${PUBLIC_SQL} ORDER BY j.key LIMIT ?`, recent, n),
    recently_added: (n) => db.stmt(
      `SELECT id FROM (SELECT p.id, p.published_at, p.seq, ROW_NUMBER() OVER (PARTITION BY COALESCE(pc.parent_id, pc.id) ORDER BY p.published_at DESC, p.seq DESC) rn ${CARD_FROM} JOIN categories pc ON pc.id = p.category_id
       WHERE ${PUBLIC_SQL} AND p.available_stock > 0) WHERE rn = 1 ORDER BY published_at DESC, seq DESC LIMIT ?`, n),
    featured_stores: () => db.stmt(`${STORE_CARD_SQL} LEFT JOIN homepage_section_items h ON h.item_id = s.id AND h.section_key = 'featured_stores' WHERE s.status = 'approved' AND (s.is_featured = 1 OR h.item_id IS NOT NULL) ORDER BY h.item_id IS NULL, h.position, score DESC, s.id LIMIT ${pool}`),
    top_sellers: (n) => db.stmt(`${STORE_CARD_SQL} WHERE s.status = 'approved' AND r.tier <> 'new' AND s.rating_count > 0 ORDER BY r.score DESC, s.rating_count DESC, s.id LIMIT ?`, n),
  };
  const active = sections.filter((s) => queries[s.key] && !(s.key === "regional" && !shipsTo) && !(s.key === "recently_viewed" && !recentIds.length));
  const results = await db.many<Record<string, unknown>[]>(...active.map((s) => queries[s.key]!(s.item_limit)));

  const rotate = <T,>(rows: T[], size: number): T[] => {
    if (rows.length <= size) return rows;
    const start = (dayIndex(now) * size) % rows.length;
    return [...rows.slice(start), ...rows.slice(0, start)].slice(0, size);
  };
  const isStore = (key: string) => key === "featured_stores" || key === "top_sellers";
  const chosen = active.map((s, i) => {
    const rows = results[i] as Record<string, unknown>[];
    return { section: s, rows: s.key === "featured" || s.key === "featured_stores" ? rotate(rows, s.item_limit) : rows };
  });
  const ids = chosen.filter(({ section }) => !isStore(section.key)).flatMap(({ rows }) => rows.map((r) => r.id as string));
  const cards = new Map((await cardsByIds(db, [...new Set(ids)])).map((p) => [p.id, p]));
  return {
    // Overlay elements reach the homepage only where the seller switched them on; a photo-only banner sends empty strings.
    banners: banners.map((b) => ({
      id: b.id,
      title: b.show_title && b.title ? b.title : "",
      subtitle: b.show_subtitle ? b.subtitle : "",
      ctaLabel: b.show_cta ? b.cta_label : "",
      link: b.link, image: mediaUrl(b.image_key),
    })),
    sections: chosen.map(({ section, rows }) => ({
      key: section.key, title: section.key === "regional" ? `Delivers to ${shipsTo}` : section.title, subtitle: section.subtitle,
      ...(isStore(section.key) ? { stores: (rows as unknown as StoreCardRow[]).map(toStoreCard) } : { products: rows.map((r) => cards.get(r.id as string)).filter(Boolean) }),
    })).filter((s) => ("stores" in s && s.stores!.length) || ("products" in s && s.products!.length)),
  };
}

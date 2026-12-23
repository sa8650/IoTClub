import type { Db } from "../lib/db";
import { mediaUrl } from "../lib/media";

/** Only listings that pass this condition are ever visible to shoppers. Aliases: p = products, s = seller_stores. */
export const PUBLIC_SQL = "p.status = 'published' AND s.status = 'approved'";
export const CARD_FROM = "FROM products p JOIN seller_stores s ON s.id = p.store_id";

export interface ProductCard {
  id: string; slug: string; name: string; modelNumber: string; brand: string | null; condition: string;
  price: number; listPrice: number; discountPercent: number; stock: number; variantCount: number;
  ratingAvg: number; ratingCount: number; image: string | null; storeId: string; storeName: string; storeSlug: string; storeOpen: boolean;
  specs: string[]; status: string;
}
interface CardRow {
  id: string; slug: string; name: string; model_number: string; brand: string | null; condition: string; price_minor: number; list_price_minor: number;
  discount_percent: number; available_stock: number; variant_count: number; rating_avg: number; rating_count: number; image_key: string | null;
  store_id: string; store_name: string; store_slug: string; is_open: number; specs: string; status: string;
}

/** Loads display cards for a ranked list of ids, keeping its order. */
export async function cardsByIds(db: Db, ids: string[], publicOnly = true): Promise<ProductCard[]> {
  if (!ids.length) return [];
  const rows = await db.all<CardRow>(
    `SELECT p.id, p.slug, p.name, p.model_number, b.name brand, p.condition, p.price_minor, p.list_price_minor, p.discount_percent, p.available_stock,
            p.variant_count, p.rating_avg, p.rating_count, COALESCE(m.thumb_key, m.object_key) image_key, p.store_id, s.name store_name, s.slug store_slug, s.is_open, p.status,
            (SELECT json_group_array(v) FROM (
               SELECT ps.value || CASE WHEN ps.unit <> '' THEN ' ' || ps.unit WHEN d.value_type = 'number' THEN ' ' || CASE WHEN d.label GLOB '[A-Z][a-z]*' THEN lower(d.label) ELSE d.label END ELSE '' END v
               FROM product_specs ps JOIN spec_definitions d ON d.key = ps.spec_key JOIN categories pc ON pc.id = p.category_id
               JOIN category_specs cs ON cs.spec_key = ps.spec_key AND cs.category_id = COALESCE(pc.parent_id, pc.id) AND cs.is_highlight = 1
               WHERE ps.product_id = p.id AND ps.value <> 'None' ORDER BY cs.position LIMIT 3)) specs
     FROM json_each(?) ids JOIN products p ON p.id = ids.value JOIN seller_stores s ON s.id = p.store_id
     LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN media_assets m ON m.id = p.primary_image_id
     ${publicOnly ? `WHERE ${PUBLIC_SQL}` : ""} ORDER BY ids.key`,
    JSON.stringify(ids),
  );
  return rows.map((r) => ({
    id: r.id, slug: r.slug, name: r.name, modelNumber: r.model_number, brand: r.brand, condition: r.condition,
    price: r.price_minor, listPrice: r.list_price_minor, discountPercent: r.discount_percent, stock: r.available_stock, variantCount: r.variant_count,
    ratingAvg: r.rating_avg, ratingCount: r.rating_count, image: mediaUrl(r.image_key), storeId: r.store_id, storeName: r.store_name, storeSlug: r.store_slug,
    storeOpen: Boolean(r.is_open), specs: JSON.parse(r.specs) as string[], status: r.status,
  }));
}

export interface StoreCard {
  id: string; slug: string; name: string; description: string; district: string; logo: string | null; ratingAvg: number; ratingCount: number;
  followers: number; score: number; tier: string; completedOrders: number; productCount: number; isFeatured: boolean; isBusinessVerified: boolean; isOpen: boolean; approvedAt: number | null;
}
export const STORE_CARD_SQL = `SELECT s.id, s.slug, s.name, s.description, s.district, COALESCE(m.thumb_key, m.object_key) logo_key, s.rating_avg, s.rating_count, s.follower_count,
  COALESCE(r.score, 0) score, COALESCE(r.tier, 'new') tier, COALESCE(r.completed_orders, 0) completed_orders, s.is_featured, s.is_business_verified, s.is_open, s.approved_at,
  (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id AND p.status = 'published') product_count
  FROM seller_stores s LEFT JOIN seller_rankings r ON r.store_id = s.id LEFT JOIN media_assets m ON m.id = s.logo_asset_id`;
export interface StoreCardRow {
  id: string; slug: string; name: string; description: string; district: string; logo_key: string | null; rating_avg: number; rating_count: number; follower_count: number;
  score: number; tier: string; completed_orders: number; is_featured: number; is_business_verified: number; is_open: number; approved_at: number | null; product_count: number;
}
export const toStoreCard = (r: StoreCardRow): StoreCard => ({
  id: r.id, slug: r.slug, name: r.name, description: r.description, district: r.district, logo: mediaUrl(r.logo_key), ratingAvg: r.rating_avg, ratingCount: r.rating_count,
  followers: r.follower_count, score: Math.round(r.score), tier: r.tier, completedOrders: r.completed_orders, productCount: r.product_count,
  isFeatured: Boolean(r.is_featured), isBusinessVerified: Boolean(r.is_business_verified), isOpen: Boolean(r.is_open), approvedAt: r.approved_at,
});

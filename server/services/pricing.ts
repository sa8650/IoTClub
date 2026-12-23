import type { Ctx } from "../env";
import type { Db } from "../lib/db";
import { mediaUrl } from "../lib/media";

export interface CartLine {
  variantId: string; productId: string; slug: string; name: string; variantName: string; sku: string; image: string | null; imageAssetId: string | null; quantity: number;
  unitPrice: number; listPrice: number; lineTotal: number; available: number; issue: string | null; deliverable: boolean;
}
export interface ShippingOption { service: "standard" | "express"; fee: number; baseFee: number; freeOver: number | null; minDays: number; maxDays: number; zone: string }
export interface AppliedCoupon { id: string; code: string; discount: number; error: string | null; description: string }

interface LineRow {
  variant_id: string; product_id: string; slug: string; name: string; variant_name: string; sku: string; image_asset_id: string | null; image_key: string | null; quantity: number; price_minor: number; sale_price_minor: number | null;
  available: number; sellable: number; deliverable: number;
}

/** Reads current prices, stock and deliverability straight from the database. */
export async function priceLines(db: Db, cartId: string, district: string): Promise<CartLine[]> {
  const rows = await db.all<LineRow>(
    `SELECT v.id variant_id, p.id product_id, p.slug, p.name, CASE WHEN p.variant_count > 1 THEN v.name ELSE '' END variant_name, v.sku, COALESCE(v.image_asset_id, p.primary_image_id) image_asset_id,
            COALESCE(m.thumb_key, m.object_key) image_key, ci.quantity, v.price_minor, v.sale_price_minor, i.on_hand - i.reserved available,
            (p.status = 'published' AND v.is_active = 1) sellable,
            (?1 = '' OR p.shipping_mode = 'all' OR (p.shipping_mode = 'only') = EXISTS (SELECT 1 FROM product_shipping_areas sa WHERE sa.product_id = p.id AND sa.district = ?1)) deliverable
     FROM cart_items ci JOIN product_variants v ON v.id = ci.variant_id JOIN products p ON p.id = v.product_id JOIN product_inventory i ON i.variant_id = v.id
     LEFT JOIN media_assets m ON m.id = COALESCE(v.image_asset_id, p.primary_image_id)
     WHERE ci.cart_id = ?2 ORDER BY ci.created_at, v.id`,
    district, cartId,
  );
  return rows.map((r) => {
    const unitPrice = r.sale_price_minor ?? r.price_minor;
    const issue = !r.sellable ? "This item is no longer available." : r.available <= 0 ? "Out of stock." : r.available < r.quantity ? `Only ${r.available} left in stock.` : !r.deliverable ? `The seller does not deliver this item to ${district}.` : null;
    return {
      variantId: r.variant_id, productId: r.product_id, slug: r.slug, name: r.name, variantName: r.variant_name, sku: r.sku, image: mediaUrl(r.image_key), imageAssetId: r.image_asset_id, quantity: r.quantity,
      unitPrice, listPrice: r.price_minor, lineTotal: unitPrice * r.quantity, available: Math.max(0, r.available), issue, deliverable: Boolean(r.deliverable),
    };
  });
}

/** Most specific zone wins: city or upazila, then district, then nationwide. */
export async function shippingOptions(db: Db, storeId: string, district: string, area: string, amount: number): Promise<ShippingOption[]> {
  if (!district) return [];
  const rows = await db.all<{ service: "standard" | "express"; fee_minor: number; free_over_minor: number | null; min_days: number; max_days: number; zone: string }>(
    `WITH best AS (
       SELECT za.zone_id, z.name zone FROM seller_shipping_zone_areas za JOIN seller_shipping_zones z ON z.id = za.zone_id AND z.is_active = 1
       WHERE za.store_id = ? AND ((za.district = ? AND za.area IN (?, '')) OR za.district = '')
       ORDER BY za.district <> '' DESC, za.area <> '' DESC LIMIT 1)
     SELECT r.service, r.fee_minor, r.free_over_minor, r.min_days, r.max_days, best.zone FROM best JOIN seller_shipping_rates r ON r.zone_id = best.zone_id ORDER BY r.service DESC`,
    storeId, district, area,
  );
  return rows.map((r) => ({
    service: r.service, baseFee: r.fee_minor, fee: r.free_over_minor !== null && amount >= r.free_over_minor ? 0 : r.fee_minor, freeOver: r.free_over_minor, minDays: r.min_days, maxDays: r.max_days, zone: r.zone,
  }));
}

interface CouponRow {
  id: string; code: string; description: string; kind: "percent" | "fixed"; percent_off: number | null; amount_off_minor: number | null; min_order_minor: number; max_discount_minor: number | null;
  starts_at: number | null; ends_at: number | null; usage_limit: number | null; per_customer_limit: number | null; used_count: number; is_active: number; disabled_by_admin: number; rules: string; customer_uses: number;
}

/** Counts earlier uses by the same account or the same mobile number, so guest checkout cannot dodge the limit. */
export const CUSTOMER_USES_SQL = `(SELECT COUNT(*) FROM coupon_redemptions cr JOIN orders o ON o.id = cr.order_id WHERE cr.coupon_id = k.id AND cr.released_at IS NULL AND (cr.buyer_key = ? OR (o.customer_phone = ? AND o.customer_phone <> '')))`;

const taka = (minor: number): string => `৳${(minor / 100).toLocaleString("en-IN")}`;

/** The coupon must belong to `storeId`; every rule is evaluated here and nowhere else. */
export async function evaluateCoupon(db: Db, storeId: string, by: { id?: string | null; code?: string }, lines: CartLine[], buyerKey: string, phone: string): Promise<AppliedCoupon | null> {
  if (!by.id && !by.code) return null;
  const k = await db.one<CouponRow>(
    `SELECT k.*, (SELECT json_group_array(json_array(product_id, mode)) FROM coupon_products WHERE coupon_id = k.id) rules, ${CUSTOMER_USES_SQL} customer_uses
     FROM coupons k WHERE k.store_id = ? AND ${by.id ? "k.id = ?" : "k.code = ?"}`,
    buyerKey, phone, storeId, by.id ?? by.code!,
  );
  if (!k) return null;
  const now = Date.now();
  const rules = JSON.parse(k.rules) as [string, "include" | "exclude"][];
  const included = rules.filter((r) => r[1] === "include").map((r) => r[0]);
  const excluded = rules.filter((r) => r[1] === "exclude").map((r) => r[0]);
  const eligible = lines.filter((l) => (!included.length || included.includes(l.productId)) && !excluded.includes(l.productId)).reduce((s, l) => s + l.lineTotal, 0);
  const error =
    !k.is_active || k.disabled_by_admin ? "This coupon is not active."
    : k.starts_at && k.starts_at > now ? "This coupon is not active yet."
    : k.ends_at && k.ends_at <= now ? "This coupon has expired."
    : k.usage_limit !== null && k.used_count >= k.usage_limit ? "This coupon has been fully used."
    : k.per_customer_limit !== null && k.customer_uses >= k.per_customer_limit ? "You have already used this coupon."
    : eligible <= 0 ? "This coupon does not apply to the items in your cart."
    : eligible < k.min_order_minor ? `Spend at least ${taka(k.min_order_minor)} on eligible items to use this coupon.`
    : null;
  const rawDiscount = k.kind === "percent" ? Math.floor((eligible * k.percent_off!) / 100) : k.amount_off_minor!;
  const discount = error ? 0 : Math.min(rawDiscount, eligible, k.max_discount_minor ?? Infinity);
  return { id: k.id, code: k.code, discount, error, description: k.description };
}

export const buyerKeyFor = (c: Ctx, phoneHash: string): string => (c.var.user ? `u:${c.var.user.id}` : phoneHash ? `p:${phoneHash}` : "");

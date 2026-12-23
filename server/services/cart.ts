import type { Ctx } from "../env";
import { keyedHash, newId, randomToken } from "../lib/crypto";
import { badRequest, conflict, isConstraintError, notFound } from "../lib/errors";
import { mediaUrl } from "../lib/media";
import { readCookie, writeCookie } from "../lib/session";
import { evaluateCoupon, priceLines, shippingOptions } from "./pricing";
import { bumpStat } from "./stats";

export interface CartRow { id: string; user_id: string | null; store_id: string | null; coupon_id: string | null; version: number }
const COLUMNS = "id, user_id, store_id, coupon_id, version";
const GUEST_CART_AGE = 30 * 86_400;

export async function findCart(c: Ctx): Promise<CartRow | null> {
  if (c.var.user) return c.var.db.one<CartRow>(`SELECT ${COLUMNS} FROM carts WHERE user_id = ?`, c.var.user.id);
  const token = readCookie(c, "iotclub_cart");
  return token ? c.var.db.one<CartRow>(`SELECT ${COLUMNS} FROM carts WHERE guest_token_hash = ?`, await keyedHash(c.env, "cart", token)) : null;
}

async function ensureCart(c: Ctx): Promise<CartRow> {
  const existing = await findCart(c);
  if (existing) return existing;
  const id = newId("crt");
  const now = Date.now();
  if (c.var.user) {
    await c.var.db.run("INSERT INTO carts (id, user_id, created_at, updated_at) VALUES (?,?,?,?) ON CONFLICT (user_id) DO NOTHING", id, c.var.user.id, now, now);
    return (await findCart(c))!;
  }
  const token = randomToken();
  await c.var.db.run("INSERT INTO carts (id, guest_token_hash, created_at, updated_at) VALUES (?,?,?,?)", id, await keyedHash(c.env, "cart", token), now, now);
  writeCookie(c, "iotclub_cart", token, GUEST_CART_AGE);
  return { id, user_id: null, store_id: null, coupon_id: null, version: 1 };
}

export interface Destination { district: string; area: string; service: string; phone: string }
export const NO_DESTINATION: Destination = { district: "", area: "", service: "standard", phone: "" };

/** The single source of truth for what a cart costs. Checkout uses exactly the same function. */
export async function quoteCart(c: Ctx, cart: CartRow | null, to: Destination, couponCode?: string) {
  const { db } = c.var;
  const lines = cart?.store_id ? await priceLines(db, cart.id, to.district) : [];
  const empty = { cartId: cart?.id ?? null, version: cart?.version ?? 0, store: null, lines, itemCount: 0, subtotal: 0, coupon: null, discount: 0, shipping: [], shippingFee: null, service: null, total: 0, issues: [] as string[], savings: 0 };
  if (!cart?.store_id || !lines.length) return empty;
  const store = (await db.one<{ id: string; owner_id: string; name: string; slug: string; status: string; is_open: number; closed_message: string; logo_key: string | null; district: string }>(
    "SELECT s.id, s.owner_id, s.name, s.slug, s.status, s.is_open, s.closed_message, COALESCE(m.thumb_key, m.object_key) logo_key, s.district FROM seller_stores s LEFT JOIN media_assets m ON m.id = s.logo_asset_id WHERE s.id = ?", cart.store_id,
  ))!;
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const phoneHash = to.phone ? await keyedHash(c.env, "buyer", to.phone) : "";
  const buyerKey = c.var.user ? `u:${c.var.user.id}` : phoneHash ? `p:${phoneHash}` : "";
  const coupon = await evaluateCoupon(db, store.id, couponCode ? { code: couponCode } : { id: cart.coupon_id }, lines, buyerKey, to.phone);
  const discount = coupon?.discount ?? 0;
  const shipping = await shippingOptions(db, store.id, to.district, to.area, subtotal - discount);
  const chosen = shipping.find((o) => o.service === to.service) ?? shipping[0] ?? null;
  const issues = lines.flatMap((l) => (l.issue ? [`${l.name}: ${l.issue}`] : []));
  if (store.status !== "approved") issues.push("This store is not taking orders at the moment.");
  else if (!store.is_open) issues.push(store.closed_message || "This store is temporarily closed.");
  if (store.owner_id === c.var.user?.id) issues.push("You cannot buy from your own store.");
  if (to.district && !shipping.length) issues.push(`${store.name} does not deliver to ${to.area ? `${to.area}, ` : ""}${to.district}.`);
  return {
    cartId: cart.id, version: cart.version, store: { id: store.id, name: store.name, slug: store.slug, logo: mediaUrl(store.logo_key), district: store.district }, lines,
    itemCount: lines.reduce((s, l) => s + l.quantity, 0), subtotal, coupon, discount, shipping, shippingFee: chosen?.fee ?? null, service: chosen?.service ?? null,
    total: subtotal - discount + (chosen?.fee ?? 0), issues, savings: lines.reduce((s, l) => s + (l.listPrice - l.unitPrice) * l.quantity, 0), buyerKey,
  };
}
export type Quote = Awaited<ReturnType<typeof quoteCart>>;

/** Adds an item. A different seller is refused unless the shopper explicitly asked to replace the cart. */
export async function addToCart(c: Ctx, variantId: string, quantity: number, replaceCart: boolean): Promise<void> {
  const { db } = c.var;
  const item = await db.one<{ store_id: string; store_name: string; product_id: string; available: number; owner_id: string; sellable: number; is_open: number }>(
    `SELECT v.store_id, s.name store_name, v.product_id, i.on_hand - i.reserved available, s.owner_id, s.is_open, (p.status = 'published' AND v.is_active = 1 AND s.status = 'approved') sellable
     FROM product_variants v JOIN products p ON p.id = v.product_id JOIN seller_stores s ON s.id = v.store_id JOIN product_inventory i ON i.variant_id = v.id WHERE v.id = ?`, variantId,
  );
  if (!item?.sellable) throw notFound("Product");
  if (item.owner_id === c.var.user?.id) throw badRequest("You cannot buy from your own store.", "OWN_STORE");
  if (!item.is_open) throw badRequest("This store is temporarily closed.", "STORE_CLOSED");
  if (item.available <= 0) throw conflict("This item is out of stock.", "OUT_OF_STOCK");

  const cart = await ensureCart(c);
  const now = Date.now();
  const existing = await db.all<{ variant_id: string; quantity: number }>("SELECT variant_id, quantity FROM cart_items WHERE cart_id = ?", cart.id);
  const switching = existing.length > 0 && cart.store_id !== item.store_id;
  if (switching && !replaceCart) {
    const current = await db.one<{ name: string }>("SELECT name FROM seller_stores WHERE id = ?", cart.store_id);
    throw conflict(`Your cart already has items from ${current?.name ?? "another store"}. An order can only contain products from one seller.`, "DIFFERENT_SELLER", { currentStore: current?.name ?? "", newStore: item.store_name });
  }
  const total = (switching ? 0 : existing.find((e) => e.variant_id === variantId)?.quantity ?? 0) + quantity;
  if (total > item.available) throw conflict(`Only ${item.available} left in stock.`, "INSUFFICIENT_STOCK", { available: item.available });
  if (existing.length >= 40 && !switching && !existing.some((e) => e.variant_id === variantId)) throw badRequest("A cart can hold up to 40 different items.", "CART_FULL");

  const moving = cart.store_id !== item.store_id;
  try {
    await db.batch([
      ...(moving ? [
        db.stmt("DELETE FROM cart_items WHERE cart_id = ?", cart.id),
        db.stmt("UPDATE carts SET store_id = ?, coupon_id = NULL, version = version + 1, updated_at = ? WHERE id = ?", item.store_id, now, cart.id),
      ] : [db.stmt("UPDATE carts SET updated_at = ? WHERE id = ?", now, cart.id)]),
      db.stmt(
        "INSERT INTO cart_items (cart_id, store_id, variant_id, quantity, created_at, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (cart_id, variant_id) DO UPDATE SET quantity = excluded.quantity, updated_at = excluded.updated_at",
        cart.id, item.store_id, variantId, total, now, now,
      ),
      bumpStat(db, item.product_id, "cart_adds"),
    ]);
  } catch (err) {
    // The composite foreign key refuses a second seller even if two requests race.
    if (isConstraintError(err, "foreign key")) throw conflict("Your cart changed in another tab. Refresh and try again.", "CART_CHANGED");
    throw err;
  }
}

export async function setQuantity(c: Ctx, variantId: string, quantity: number): Promise<void> {
  const { db } = c.var;
  const cart = await findCart(c);
  if (!cart) throw notFound("Cart");
  if (quantity > 0) {
    const row = await db.one<{ available: number }>("SELECT i.on_hand - i.reserved available FROM cart_items ci JOIN product_inventory i ON i.variant_id = ci.variant_id WHERE ci.cart_id = ? AND ci.variant_id = ?", cart.id, variantId);
    if (!row) throw notFound("Cart item");
    if (quantity > row.available) throw conflict(row.available > 0 ? `Only ${row.available} left in stock.` : "This item is out of stock.", "INSUFFICIENT_STOCK", { available: row.available });
    await db.run("UPDATE cart_items SET quantity = ?, updated_at = ? WHERE cart_id = ? AND variant_id = ?", quantity, Date.now(), cart.id, variantId);
    return;
  }
  await db.run("DELETE FROM cart_items WHERE cart_id = ? AND variant_id = ?", cart.id, variantId);
  await db.run("UPDATE carts SET store_id = NULL, coupon_id = NULL, version = version + 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM cart_items WHERE cart_id = carts.id)", cart.id);
}

export const emptyCartStatements = (c: Ctx, cartId: string): D1PreparedStatement[] => [
  c.var.db.stmt("DELETE FROM cart_items WHERE cart_id = ?", cartId),
  c.var.db.stmt("UPDATE carts SET store_id = NULL, coupon_id = NULL, version = version + 1, updated_at = ? WHERE id = ?", Date.now(), cartId),
];

/**
 * After sign-in: same seller merges, an empty saved cart adopts the guest cart, and a
 * different seller replaces the saved cart. The caller is told which of these happened.
 */
export async function adoptGuestCart(c: Ctx, userId: string): Promise<"none" | "kept" | "merged" | "replaced"> {
  const token = readCookie(c, "iotclub_cart");
  if (!token) return "none";
  const { db } = c.var;
  const guest = await db.one<CartRow>(`SELECT ${COLUMNS} FROM carts WHERE guest_token_hash = ?`, await keyedHash(c.env, "cart", token));
  writeCookie(c, "iotclub_cart", "", 0);
  if (!guest) return "none";
  const mine = await db.one<CartRow & { items: number }>(`SELECT ${COLUMNS}, (SELECT COUNT(*) FROM cart_items WHERE cart_id = carts.id) items FROM carts WHERE user_id = ?`, userId);
  const guestItems = await db.one<{ n: number }>("SELECT COUNT(*) n FROM cart_items WHERE cart_id = ?", guest.id);
  if (!guest.store_id || !guestItems?.n) return "none";
  const now = Date.now();
  if (!mine) {
    await db.run("UPDATE carts SET user_id = ?, guest_token_hash = NULL, updated_at = ? WHERE id = ?", userId, now, guest.id);
    return "kept";
  }
  const sameStore = mine.items > 0 && mine.store_id === guest.store_id;
  await db.batch([
    ...(sameStore ? [] : [db.stmt("DELETE FROM cart_items WHERE cart_id = ?", mine.id), db.stmt("UPDATE carts SET store_id = ?, coupon_id = ?, version = version + 1 WHERE id = ?", guest.store_id, guest.coupon_id, mine.id)]),
    db.stmt(
      `INSERT INTO cart_items (cart_id, store_id, variant_id, quantity, created_at, updated_at) SELECT ?, store_id, variant_id, quantity, created_at, ? FROM cart_items WHERE cart_id = ?
       ON CONFLICT (cart_id, variant_id) DO UPDATE SET quantity = MAX(quantity, excluded.quantity)`, mine.id, now, guest.id),
    db.stmt("DELETE FROM carts WHERE id = ?", guest.id),
  ]);
  return sameStore ? "merged" : mine.items ? "replaced" : "kept";
}

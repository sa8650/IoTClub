import { CONDITION_LABEL, formatMoney, type Condition } from "../shared/domain";
import { DEFAULT_SETTINGS, type AllSettings } from "../shared/settings";
import { baseUrl, isProduction, type Ctx } from "./env";
import { mediaUrl } from "./lib/media";
import { getSettings } from "./lib/settings";

const esc = (v: string): string => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const clip = (v: string, n: number): string => { const t = v.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

interface Meta { title: string; description: string; path: string; image?: string | null; type?: string; index: boolean; status: 200 | 404; jsonLd: Record<string, unknown>[] }

const STATIC_PAGES: Record<string, [title: string, description: string]> = {
  "/products": ["All products", "Browse microcontrollers, sensors, displays, power and networking parts from verified sellers."],
  "/categories": ["Categories", "Every electronics category on the marketplace, from ESP32 boards to mini PCs."],
  "/brands": ["Brands", "Shop electronics by brand."],
  "/stores": ["Stores", "Verified electronics sellers, ranked by ratings and delivery record from real orders."],
  "/about": ["About", "How the marketplace works and how sellers are verified."],
  "/contact": ["Contact", "Get help with an order, an account or a store."],
  "/help": ["Help centre", "Answers about ordering, payment, delivery, returns and selling."],
  "/privacy": ["Privacy policy", "What we collect, why, and how long identity documents are kept."],
  "/terms": ["Terms of use", "The rules for buying and selling on the marketplace."],
  "/shipping-policy": ["Shipping policy", "How delivery charges, times and tracking work."],
  "/return-policy": ["Return policy", "When and how you can return an item."],
  "/sell": ["Sell on the marketplace", "Open a verified store and reach electronics buyers across Bangladesh."],
};
const PRIVATE = /^\/(account|seller|admin|cart|checkout|orders|track-order|login|register|verify-email|forgot-password|search|setup)(\/|$)/;

const crumbs = (origin: string, items: [string, string][]) => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: origin + path })) });

async function describe(c: Ctx, path: string, s: AllSettings, origin: string): Promise<Meta> {
  const { db } = c.var;
  const site = s.site.siteName;
  const base = { path, index: true, status: 200 as const, jsonLd: [] };
  const missing: Meta = { ...base, title: "Page not found", description: s.seo.homeDescription, index: false, status: 404 };
  if (path === "/") return {
    ...base, title: s.seo.homeTitle, description: s.seo.homeDescription, image: s.seo.socialImageUrl || null,
    jsonLd: [{ "@context": "https://schema.org", "@type": "WebSite", name: site, url: `${origin}/`, potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${origin}/search?q={search_term_string}` }, "query-input": "required name=search_term_string" } }, { "@context": "https://schema.org", "@type": "Organization", name: site, url: `${origin}/`, logo: `${origin}/icons/icon-512.png` }],
  };
  if (PRIVATE.test(path)) return { ...base, title: site, description: s.seo.homeDescription, index: false };
  const page = STATIC_PAGES[path];
  if (page) return { ...base, title: page[0], description: page[1] };
  const [, kind, slug, rest] = path.split("/");
  if (!db || !slug || rest) return missing;

  if (kind === "product") {
    const p = await db.one<{ name: string; summary: string; description: string; model_number: string; condition: Condition; price_minor: number; available_stock: number; rating_avg: number; rating_count: number; image_key: string | null; brand: string | null; store: string; store_slug: string; category: string; category_slug: string; sku: string | null; high: number; variant_count: number }>(
      `SELECT p.name, p.summary, p.description, p.model_number, p.condition, p.price_minor, p.available_stock, p.rating_avg, p.rating_count, p.variant_count, m.object_key image_key, b.name brand, s.name store, s.slug store_slug, k.name category, k.slug category_slug,
              (SELECT sku FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1 ORDER BY v.position LIMIT 1) sku, (SELECT MAX(COALESCE(v.sale_price_minor, v.price_minor)) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) high
       FROM products p JOIN seller_stores s ON s.id = p.store_id JOIN categories k ON k.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN media_assets m ON m.id = p.primary_image_id WHERE p.slug = ? AND p.status = 'published' AND s.status = 'approved'`, slug);
    if (!p) return missing;
    const image = mediaUrl(p.image_key);
    const description = clip(p.summary || p.description || `${p.name} from ${p.store}.`, 150);
    const offer = { priceCurrency: "BDT", availability: `https://schema.org/${p.available_stock > 0 ? "InStock" : "OutOfStock"}`, itemCondition: `https://schema.org/${{ new: "NewCondition", used: "UsedCondition", refurbished: "RefurbishedCondition", open_box: "UsedCondition" }[p.condition]}`, seller: { "@type": "Organization", name: p.store } };
    return {
      ...base, type: "product", image, title: clip(p.name, 70), description: `${formatMoney(p.price_minor)}, ${CONDITION_LABEL[p.condition].toLowerCase()}. ${description}`,
      jsonLd: [
        {
          "@context": "https://schema.org", "@type": "Product", name: p.name, description, url: origin + path, ...(image ? { image: [origin + image] } : {}), ...(p.sku ? { sku: p.sku } : {}), ...(p.model_number ? { mpn: p.model_number } : {}), ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
          offers: p.high > p.price_minor ? { "@type": "AggregateOffer", lowPrice: p.price_minor / 100, highPrice: p.high / 100, offerCount: p.variant_count, ...offer } : { "@type": "Offer", price: p.price_minor / 100, url: origin + path, ...offer },
          ...(p.rating_count ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating_avg, reviewCount: p.rating_count } } : {}),
        },
        crumbs(origin, [["Home", "/"], [p.category, `/category/${p.category_slug}`], [p.name, path]]),
      ],
    };
  }
  if (kind === "store") {
    const row = await db.one<{ name: string; description: string; district: string; logo_key: string | null; rating_avg: number; rating_count: number }>("SELECT s.name, s.description, s.district, m.object_key logo_key, s.rating_avg, s.rating_count FROM seller_stores s LEFT JOIN media_assets m ON m.id = s.logo_asset_id WHERE s.slug = ? AND s.status = 'approved'", slug);
    if (!row) return missing;
    const image = mediaUrl(row.logo_key);
    return { ...base, title: row.name, description: clip(row.description, 160), image, jsonLd: [{ "@context": "https://schema.org", "@type": "Store", name: row.name, description: clip(row.description, 300), url: origin + path, ...(image ? { image: origin + image } : {}), address: { "@type": "PostalAddress", addressLocality: row.district, addressCountry: "BD" }, ...(row.rating_count ? { aggregateRating: { "@type": "AggregateRating", ratingValue: row.rating_avg, reviewCount: row.rating_count } } : {}) }] };
  }
  if (kind === "category") {
    const row = await db.one<{ name: string; description: string; parent: string | null; parent_slug: string | null }>("SELECT c.name, c.description, p.name parent, p.slug parent_slug FROM categories c LEFT JOIN categories p ON p.id = c.parent_id WHERE c.slug = ? AND c.is_active = 1", slug);
    if (!row) return missing;
    return { ...base, title: `${row.name} price in Bangladesh`, description: clip(row.description || `Compare ${row.name} listings from verified sellers, with delivery across Bangladesh.`, 160), jsonLd: [crumbs(origin, [["Home", "/"], ...(row.parent ? [[row.parent, `/category/${row.parent_slug}`] as [string, string]] : []), [row.name, path]])] };
  }
  if (kind === "brand") {
    const row = await db.one<{ name: string; description: string }>("SELECT name, description FROM brands WHERE slug = ? AND is_active = 1", slug);
    if (!row) return missing;
    return { ...base, title: `${row.name} products`, description: clip(row.description || `${row.name} products from verified sellers in Bangladesh.`, 160) };
  }
  return missing;
}

function head(m: Meta, s: AllSettings, origin: string): string {
  const title = m.path === "/" || m.title === s.site.siteName ? m.title : `${m.title} | ${s.seo.titleSuffix}`;
  const canonical = origin + m.path;
  const image = m.image ? (m.image.startsWith("/") ? origin + m.image : m.image) : `${origin}/icons/social.png`;
  const tags = [
    `<title>${esc(title)}</title>`, `<meta name="description" content="${esc(m.description)}">`,
    m.index && s.seo.allowIndexing ? `<link rel="canonical" href="${esc(canonical)}">` : `<meta name="robots" content="noindex">`,
    ...Object.entries({ "og:site_name": s.site.siteName, "og:title": title, "og:description": m.description, "og:type": m.type ?? "website", "og:url": canonical, "og:image": image, "og:locale": "en_BD" }).map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`),
    `<meta name="twitter:card" content="${m.image ? "summary_large_image" : "summary"}">`,
    ...m.jsonLd.map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, "\\u003c")}</script>`),
  ];
  return tags.join("\n    ");
}

/** Serves the application shell with metadata for the requested address, so crawlers and link previews need no JavaScript. */
export async function renderPage(c: Ctx): Promise<Response> {
  const url = new URL(c.req.url);
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "/";
  if (/\.[a-z0-9]{2,5}$/i.test(path)) return c.env.ASSETS.fetch(c.req.raw);
  const shell = await c.env.ASSETS.fetch(new Request(new URL("/", url), { headers: { accept: "text/html" } }));
  let settings = DEFAULT_SETTINGS;
  let meta: Meta = { title: settings.site.siteName, description: settings.seo.homeDescription, path, index: false, status: 200, jsonLd: [] };
  const origin = baseUrl(c.env, c.req.url);
  try {
    settings = await getSettings(c.var.db);
    meta = await describe(c, path, settings, origin);
  } catch (err) {
    console.error("metadata failed", err instanceof Error ? err.message : "unknown");
  }
  const html = (await shell.text()).replace(/<!--head-->[\s\S]*?<!--\/head-->/, () => head(meta, settings, origin));
  return new Response(html, {
    status: meta.status,
    headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "permissions-policy": "camera=(), microphone=(), geolocation=()",
      "content-security-policy": `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'${isProduction(c.env) ? "; frame-ancestors 'self'; upgrade-insecure-requests" : ""}`,
      ...(isProduction(c.env) ? { "strict-transport-security": "max-age=31536000; includeSubDomains" } : {}),
    },
  });
}

export async function robots(c: Ctx): Promise<Response> {
  const { seo } = await getSettings(c.var.db);
  const body = seo.allowIndexing && isProduction(c.env)
    ? `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /account\nDisallow: /seller\nDisallow: /admin\nDisallow: /cart\nDisallow: /checkout\nDisallow: /orders\nDisallow: /search\n\nSitemap: ${baseUrl(c.env, c.req.url)}/sitemap.xml\n`
    : "User-agent: *\nDisallow: /\n";
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}

const CHUNK = 5000;
export async function sitemap(c: Ctx, part: string | null): Promise<Response> {
  const { db } = c.var;
  const origin = baseUrl(c.env, c.req.url);
  const xml = (body: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
  const day = (ms: number | null) => (ms ? `<lastmod>${new Date(ms).toISOString().slice(0, 10)}</lastmod>` : "");
  const live = "FROM products p JOIN seller_stores s ON s.id = p.store_id WHERE p.status = 'published' AND s.status = 'approved'";
  if (!part) {
    const total = (await db.one<{ n: number }>(`SELECT COUNT(*) n ${live}`))?.n ?? 0;
    const parts = ["pages", ...Array.from({ length: Math.ceil(total / CHUNK) }, (_, i) => `products-${i + 1}`)];
    return xml(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${parts.map((p) => `<sitemap><loc>${esc(`${origin}/sitemaps/${p}.xml`)}</loc></sitemap>`).join("")}</sitemapindex>`);
  }
  const page = /^products-(\d{1,3})\.xml$/.exec(part);
  let rows: { path: string; at: number | null }[];
  if (page) rows = await db.all(`SELECT '/product/' || p.slug path, p.updated_at at ${live} ORDER BY p.seq LIMIT ${CHUNK} OFFSET ?`, (Number(page[1]) - 1) * CHUNK);
  else if (part === "pages.xml") rows = [
    ...["/", ...Object.keys(STATIC_PAGES)].map((path) => ({ path, at: null })),
    ...(await db.all<{ path: string; at: number | null }>("SELECT '/category/' || slug path, NULL at FROM categories WHERE is_active = 1 UNION ALL SELECT '/store/' || slug, updated_at FROM seller_stores WHERE status = 'approved' UNION ALL SELECT '/brand/' || b.slug, NULL FROM brands b WHERE b.is_active = 1 AND EXISTS (SELECT 1 FROM products p WHERE p.brand_id = b.id AND p.status = 'published')")),
  ];
  else return new Response("Not found", { status: 404 });
  return xml(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${rows.map((r) => `<url><loc>${esc(origin + r.path)}</loc>${day(r.at)}</url>`).join("")}</urlset>`);
}

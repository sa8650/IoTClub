import { slugify } from "../../shared/domain";
import type { Ctx } from "../env";
import { type Db, likeTerm, paged, readPage } from "../lib/db";
import { getSettings } from "../lib/settings";
import { CARD_FROM, cardsByIds, PUBLIC_SQL } from "./cards";

// ------------------------------------------------------------------ text

const fold = (v: string): string => v.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** "ESP32-S3" and "esp32 s3" share the key "esp32s3". */
export const compact = (v: string): string => fold(v).replace(/[^a-z0-9\u0980-\u09ff]+/g, "");
const words = (v: string): string[] => fold(v).replace(/[^a-z0-9\u0980-\u09ff.\-/+]+/g, " ").split(" ").map((w) => w.replace(/^[.\-/+]+|[.\-/+]+$/g, "")).filter(Boolean);

/** Adds joined forms so "HC-SR04" is found by "hcsr04" and "0.96" by "0.96". */
const indexText = (v: string): string => {
  const joined = words(v).filter((w) => /[.\-/+]/.test(w)).map(compact);
  return joined.length ? `${v} ${joined.join(" ")}` : v;
};
const quote = (v: string): string => `"${v.replace(/"/g, "")}"`;

// ----------------------------------------------------------------- index

interface IndexRow { seq: number; id: string; status: string; name: string; model_number: string; summary: string; description: string; brand: string | null; category: string; parent: string | null; store: string; skus: string | null; specs: string | null }

/** Rebuilds the index rows of the given products. Unpublished products are removed. */
export async function indexProducts(db: Db, productIds: string[]): Promise<void> {
  if (!productIds.length) return;
  const rows = await db.all<IndexRow>(
    `SELECT p.seq, p.id, p.status, p.name, p.model_number, p.summary, p.description, b.name brand, c.name category, pc.name parent, s.name store,
            (SELECT group_concat(v.sku, ' ') FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) skus,
            (SELECT group_concat(ps.value || CASE WHEN ps.unit = '' THEN '' ELSE ps.unit END, ' ') FROM product_specs ps WHERE ps.product_id = p.id) specs
     FROM json_each(?) j JOIN products p ON p.id = j.value JOIN categories c ON c.id = p.category_id LEFT JOIN categories pc ON pc.id = c.parent_id
     JOIN seller_stores s ON s.id = p.store_id LEFT JOIN brands b ON b.id = p.brand_id`,
    JSON.stringify(productIds),
  );
  const live = rows.filter((r) => r.status === "published");
  const docs = live.map((r) => [
    r.seq, indexText(r.name), indexText(`${r.model_number} ${compact(r.model_number)}`), r.brand ?? "", indexText(r.skus ?? ""), `${r.category} ${r.parent ?? ""}`, r.store,
    indexText(r.specs ?? ""), indexText(`${r.summary} ${r.description.slice(0, 2000)}`),
  ]);
  const terms = new Map<string, [display: string, kind: string, weight: number]>();
  const add = (term: string, display: string, kind: string, weight: number) => {
    if (term.length >= 3 && term.length <= 40 && !/^\d+$/.test(term) && (terms.get(term)?.[2] ?? 0) < weight) terms.set(term, [display, kind, weight]);
  };
  for (const r of live) {
    for (const w of words(r.name)) add(compact(w), w, "word", 2);
    if (r.model_number) add(compact(r.model_number), r.model_number, "model", 6);
    if (r.brand) add(compact(r.brand), r.brand, "brand", 5);
    for (const w of words(`${r.category} ${r.parent ?? ""}`)) add(compact(w), w, "category", 3);
  }
  await db.batch([
    db.stmt("DELETE FROM product_search WHERE rowid IN (SELECT value FROM json_each(?))", JSON.stringify(rows.map((r) => r.seq))),
    db.stmt(
      `INSERT INTO product_search (rowid, title, model, brand, sku, category, store, specs, body)
       SELECT value->>0, value->>1, value->>2, value->>3, value->>4, value->>5, value->>6, value->>7, value->>8 FROM json_each(?)`,
      JSON.stringify(docs),
    ),
    db.stmt(
      `INSERT INTO search_terms (term, display, kind, weight, updated_at) SELECT value->>0, value->>1, value->>2, value->>3, ? FROM json_each(?) WHERE true
       ON CONFLICT (term) DO UPDATE SET weight = MAX(weight, excluded.weight), display = CASE WHEN excluded.weight > weight THEN excluded.display ELSE display END, updated_at = excluded.updated_at`,
      Date.now(), JSON.stringify([...terms].map(([term, v]) => [term, ...v])),
    ),
  ]);
}

/** Reindexes everything in chunks. Returns the number of products processed from `after`. */
export async function reindexChunk(db: Db, after: number, size = 100): Promise<{ processed: number; next: number | null }> {
  const rows = await db.all<{ id: string; seq: number }>("SELECT id, seq FROM products WHERE seq > ? ORDER BY seq LIMIT ?", after, size);
  await indexProducts(db, rows.map((r) => r.id));
  return { processed: rows.length, next: rows.length === size ? rows.at(-1)!.seq : null };
}

// ----------------------------------------------------------------- query

interface PlannedQuery { match: string; relaxed: string; compactAll: string; grams: string[]; tokens: string[] }

async function planQuery(db: Db, raw: string): Promise<PlannedQuery | null> {
  const tokens = words(raw).slice(0, 8);
  if (!tokens.length) return null;
  const keys = tokens.map(compact).filter(Boolean);
  if (!keys.length) return null;
  const grams = [...new Set([...keys, ...keys.slice(1).map((_, i) => keys[i]! + keys[i + 1]!), ...keys.slice(2).map((_, i) => keys[i]! + keys[i + 1]! + keys[i + 2]!)])];
  const phrases = [...tokens, ...tokens.slice(1).map((_, i) => `${tokens[i]} ${tokens[i + 1]}`)];
  const synonyms = await db.all<{ term: string; expansion: string }>(
    "SELECT term, expansion FROM search_synonyms WHERE term IN (SELECT value FROM json_each(?)) LIMIT 40", JSON.stringify([...new Set([...phrases, ...keys])]),
  );
  const groups = tokens.map((t) => {
    const options = [`${quote(compact(t))}*`];
    const parts = t.split(/[.\-/+]+/).filter(Boolean);
    if (parts.length > 1) options.push(`(${parts.map((p) => `${quote(p)}*`).join(" AND ")})`);
    for (const s of synonyms) if (s.term === t || s.term === compact(t)) options.push(quote(s.expansion));
    return options.length > 1 ? `(${options.join(" OR ")})` : options[0]!;
  });
  const alternatives = [`(${groups.join(" AND ")})`];
  const compactAll = keys.join("");
  if (keys.length > 1 && compactAll.length >= 4) alternatives.push(`${quote(compactAll)}*`);
  for (const s of synonyms) if (s.term.includes(" ") && phrases.includes(s.term)) alternatives.push(quote(s.expansion));
  const meaningful = groups.filter((_, i) => keys[i]!.length > 1);
  return { match: alternatives.join(" OR "), relaxed: (meaningful.length ? meaningful : groups).join(" OR "), compactAll, grams, tokens };
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, prev2[j - 2]! + 1);
    }
    prev2 = prev;
    prev = row;
  }
  return prev[b.length]!;
}

/** Suggests a corrected query from the vocabulary of real listings. */
async function correctQuery(db: Db, tokens: string[]): Promise<string | null> {
  let changed = false;
  const out: string[] = [];
  for (const token of tokens) {
    const key = compact(token);
    const known = key.length < 4 || (await db.one("SELECT 1 FROM search_terms WHERE term >= ? AND term < ? LIMIT 1", key, `${key}\uffff`));
    if (known) { out.push(token); continue; }
    const max = key.length <= 5 ? 1 : 2;
    const candidates = await db.all<{ term: string; display: string; weight: number }>(
      "SELECT term, display, weight FROM search_terms WHERE length(term) BETWEEN ? AND ? AND (substr(term, 1, 1) = ? OR substr(term, 2, 1) = ? OR substr(term, 1, 1) = ?) ORDER BY weight DESC, term LIMIT 600",
      key.length - max, key.length + max, key[0]!, key[1]!, key[1]!,
    );
    const best = candidates.map((t) => ({ ...t, d: editDistance(key, t.term, max) })).filter((t) => t.d <= max).sort((a, b) => a.d - b.d || b.weight - a.weight || a.term.localeCompare(b.term))[0];
    if (best) { out.push(best.display); changed = true; } else out.push(token);
  }
  return changed ? out.join(" ") : null;
}

// --------------------------------------------------------------- filters

export const SHIPS_TO_SQL = `EXISTS (SELECT 1 FROM seller_shipping_zone_areas za JOIN seller_shipping_zones z ON z.id = za.zone_id AND z.is_active = 1 WHERE za.store_id = p.store_id AND za.district IN ('', ?))
  AND (p.shipping_mode = 'all' OR (p.shipping_mode = 'only') = EXISTS (SELECT 1 FROM product_shipping_areas sa WHERE sa.product_id = p.id AND sa.district = ?))`;

type Param = string | number;
const list = (v: string | undefined): string[] => (v ? v.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20) : []);

const SORTS: Record<string, string> = {
  price_asc: "p.price_minor ASC", price_desc: "p.price_minor DESC", newest: "p.published_at DESC", rating: "COALESCE(pr.rating_score, 0) DESC, p.rating_count DESC",
  best_selling: "COALESCE(pr.completed_units, 0) DESC, COALESCE(pr.score, 0) DESC", trending: "COALESCE(pr.trending_score, 0) DESC, COALESCE(pr.score, 0) DESC", discount: "p.discount_percent DESC",
};

export async function listProducts(c: Ctx, query: Record<string, string>) {
  const { db } = c.var;
  const p = readPage(query, 24, 48);
  const { ranking } = await getSettings(db);
  const q = (query.q ?? "").trim().slice(0, 120);

  const base: string[] = [PUBLIC_SQL];
  const baseParams: Param[] = [];
  const add = (sql: string, ...params: Param[]) => { base.push(sql); baseParams.push(...params); };
  if (query.category) add("p.category_id IN (SELECT id FROM categories WHERE slug = ? OR parent_id = (SELECT id FROM categories WHERE slug = ?))", query.category, query.category);
  if (query.store) add("s.slug = ?", query.store);
  if (query.collection) add("p.id IN (SELECT product_id FROM store_collection_items WHERE collection_id = ?)", query.collection);

  const extra: string[] = [];
  const extraParams: Param[] = [];
  const filter = (sql: string, ...params: Param[]) => { extra.push(sql); extraParams.push(...params); };
  const brands = list(query.brand);
  if (brands.length) filter("p.brand_id IN (SELECT id FROM brands WHERE slug IN (SELECT value FROM json_each(?)))", JSON.stringify(brands));
  const conditions = list(query.condition);
  if (conditions.length) filter("p.condition IN (SELECT value FROM json_each(?))", JSON.stringify(conditions));
  if (Number(query.minPrice) > 0) filter("p.price_minor >= ?", Math.round(Number(query.minPrice) * 100));
  if (Number(query.maxPrice) > 0) filter("p.price_minor <= ?", Math.round(Number(query.maxPrice) * 100));
  if (query.inStock === "1") filter("p.available_stock > 0");
  if (query.discounted === "1") filter("p.discount_percent > 0");
  if (Number(query.rating) > 0) filter("p.rating_count > 0 AND p.rating_avg >= ?", Number(query.rating));
  if (query.district) filter("s.district = ?", query.district);
  if (query.shipsTo) filter(SHIPS_TO_SQL, query.shipsTo, query.shipsTo);
  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith("spec.") && extra.length < 14) filter("EXISTS (SELECT 1 FROM product_specs ps WHERE ps.product_id = p.id AND ps.spec_key = ? AND ps.value_key IN (SELECT value FROM json_each(?)))", key.slice(5), JSON.stringify(list(value)));
  }

  const plan = q ? await planQuery(db, q) : null;
  const w = ranking.search;
  const run = async (match: string | null, plan: PlannedQuery | null) => {
    const cte = match ? "WITH hits AS (SELECT rowid seq, bm25(product_search, 8, 12, 7, 10, 5, 2, 4, 1) bm FROM product_search WHERE product_search MATCH ?)" : "";
    const from = `${match ? "FROM hits JOIN products p ON p.seq = hits.seq JOIN seller_stores s ON s.id = p.store_id" : CARD_FROM} LEFT JOIN product_rankings pr ON pr.product_id = p.id`;
    const where = [...base, ...extra].join(" AND ");
    const stock = `CASE WHEN p.available_stock > 0 AND s.is_open = 1 THEN 0 ELSE ${w.outOfStockPenalty} END`;
    const orderParams: Param[] = [];
    let order = `COALESCE(pr.score, 0) - ${stock} DESC`;
    if (match && plan) {
      // Exact model or SKU first, then model prefix, then text relevance; quality breaks near-ties.
      order = `(CASE
          WHEN p.model_key <> '' AND p.model_key = ? THEN 1.0
          WHEN EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.sku = ? COLLATE NOCASE) THEN 0.97
          WHEN length(p.model_key) >= 3 AND p.model_key IN (SELECT value FROM json_each(?)) THEN 0.92
          WHEN p.model_key <> '' AND substr(p.model_key, 1, length(?)) = ? THEN 0.85
          ELSE 0.2 + 0.5 * (-hits.bm / (6.0 - hits.bm)) END) * ${w.relevance}
        + COALESCE(pr.score, 0) / 100.0 * ${w.quality} - ${stock} DESC`;
      orderParams.push(plan.compactAll, plan.tokens.join(" "), JSON.stringify(plan.grams), plan.compactAll, plan.compactAll);
    }
    const sort = SORTS[query.sort ?? ""];
    const head: Param[] = match ? [match] : [];
    const [ids, count] = await db.many<[{ id: string }, { n: number }]>(
      db.stmt(`${cte} SELECT p.id ${from} WHERE ${where} ORDER BY ${sort ?? order}, p.seq DESC LIMIT ? OFFSET ?`, ...head, ...baseParams, ...extraParams, ...(sort ? [] : orderParams), p.pageSize, p.offset),
      db.stmt(`${cte} SELECT COUNT(*) n ${from} WHERE ${where}`, ...head, ...baseParams, ...extraParams),
    );
    return { ids: ids.map((r) => r.id), total: count[0]?.n ?? 0, match };
  };

  let result = await run(plan?.match ?? null, plan);
  let correctedQuery: string | null = null;
  let relaxed = false;
  if (plan && result.total === 0 && !extra.length) {
    const fixed = await correctQuery(db, plan.tokens);
    const fixedPlan = fixed ? await planQuery(db, fixed) : null;
    if (fixedPlan) {
      const retry = await run(fixedPlan.match, fixedPlan);
      if (retry.total) { result = retry; correctedQuery = fixed; }
    }
    if (!result.total && plan.tokens.length > 1) { result = await run(plan.relaxed, plan); relaxed = result.total > 0; }
  }

  const facetMatch = result.match ? "AND p.seq IN (SELECT rowid FROM product_search WHERE product_search MATCH ?)" : "";
  const facetParams: Param[] = [...baseParams, ...(result.match ? [result.match] : [])];
  const facetWhere = `WHERE ${base.join(" AND ")} ${facetMatch}`;
  const [items, facetRows] = await Promise.all([
    cardsByIds(db, result.ids),
    query.facets === "0" ? null : db.many<[{ slug: string; name: string; n: number }, { slug: string; name: string; n: number }, { condition: string; n: number }, { lo: number | null; hi: number | null }, { spec_key: string; label: string; unit: string; value: string; value_key: string; n: number }]>(
      db.stmt(`SELECT c.slug, c.name, COUNT(*) n FROM products p JOIN seller_stores s ON s.id = p.store_id JOIN categories c ON c.id = p.category_id ${facetWhere} GROUP BY c.id ORDER BY n DESC, c.name LIMIT 20`, ...facetParams),
      db.stmt(`SELECT b.slug, b.name, COUNT(*) n FROM products p JOIN seller_stores s ON s.id = p.store_id JOIN brands b ON b.id = p.brand_id ${facetWhere} GROUP BY b.id ORDER BY n DESC, b.name LIMIT 20`, ...facetParams),
      db.stmt(`SELECT p.condition, COUNT(*) n FROM products p JOIN seller_stores s ON s.id = p.store_id ${facetWhere} GROUP BY p.condition ORDER BY n DESC`, ...facetParams),
      db.stmt(`SELECT MIN(p.price_minor) lo, MAX(p.price_minor) hi FROM products p JOIN seller_stores s ON s.id = p.store_id ${facetWhere}`, ...facetParams),
      db.stmt(
        `SELECT ps.spec_key, ps.label, ps.unit, MIN(ps.value) value, ps.value_key, COUNT(*) n FROM products p JOIN seller_stores s ON s.id = p.store_id JOIN product_specs ps ON ps.product_id = p.id
         JOIN categories pc ON pc.id = p.category_id JOIN category_specs cs ON cs.spec_key = ps.spec_key AND cs.category_id = COALESCE(pc.parent_id, pc.id) AND cs.is_filterable = 1
         ${facetWhere} GROUP BY ps.spec_key, ps.value_key ORDER BY MIN(cs.position), n DESC LIMIT 80`, ...facetParams),
    ),
  ]);

  const specs = new Map<string, { key: string; label: string; values: { value: string; key: string; count: number }[] }>();
  for (const r of facetRows?.[4] ?? []) {
    const entry = specs.get(r.spec_key) ?? { key: r.spec_key, label: r.label, values: [] };
    if (entry.values.length < 8) entry.values.push({ value: r.unit ? `${r.value} ${r.unit}` : r.value, key: r.value_key, count: r.n });
    specs.set(r.spec_key, entry);
  }
  return {
    ...paged(items, result.total, p), query: q, correctedQuery, relaxed,
    facets: facetRows && {
      categories: facetRows[0], brands: facetRows[1], conditions: facetRows[2], price: { min: facetRows[3][0]?.lo ?? 0, max: facetRows[3][0]?.hi ?? 0 },
      specs: [...specs.values()].filter((s) => s.values.length > 1 || query[`spec.${s.key}`]).slice(0, 8),
    },
  };
}

/** Aggregated and anonymous: no user or address is linked to a query. */
export async function recordQuery(db: Db, q: string, resultCount: number): Promise<void> {
  const key = words(q).join(" ").slice(0, 80);
  if (key.length < 2) return;
  await db.run(
    "INSERT INTO search_queries (query, hits, result_count, last_searched_at) VALUES (?, 1, ?, ?) ON CONFLICT (query) DO UPDATE SET hits = hits + 1, result_count = excluded.result_count, last_searched_at = excluded.last_searched_at",
    key, resultCount, Date.now(),
  );
}

export async function relatedSearches(db: Db, q: string): Promise<string[]> {
  const tokens = words(q);
  const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
  if (!longest || longest.length < 3) return [];
  const key = compact(longest);
  const [queries, terms, synonyms] = await db.many<[{ v: string }, { v: string }, { v: string }]>(
    db.stmt("SELECT query v FROM search_queries WHERE query LIKE ? ESCAPE '\\' AND result_count > 0 ORDER BY hits DESC, query LIMIT 8", likeTerm(longest)),
    db.stmt("SELECT display v FROM search_terms WHERE term >= ? AND term < ? AND kind IN ('model', 'brand', 'category') ORDER BY weight DESC, term LIMIT 8", key, `${key}\uffff`),
    db.stmt("SELECT expansion v FROM search_synonyms WHERE term IN (SELECT value FROM json_each(?)) LIMIT 6", JSON.stringify(tokens)),
  );
  const current = compact(q);
  const seen = new Set([current]);
  return [...queries, ...terms, ...synonyms].map((r) => r.v).filter((v) => { const k = compact(v); return !seen.has(k) && Boolean(seen.add(k)); }).slice(0, 8);
}

export async function suggest(c: Ctx, raw: string) {
  const { db } = c.var;
  const q = raw.trim().slice(0, 80);
  const plan = await planQuery(db, q);
  if (!plan) return { phrases: [], products: [], categories: [], brands: [], stores: [] };
  const like = likeTerm(q);
  const key = plan.compactAll;
  const [phrases, terms, categories, brands, stores, hits] = await db.many<[{ v: string }, { v: string }, { slug: string; name: string }, { slug: string; name: string }, { slug: string; name: string }, { id: string }]>(
    db.stmt("SELECT query v FROM search_queries WHERE query LIKE ? ESCAPE '\\' AND result_count > 0 AND hits > 1 ORDER BY hits DESC, query LIMIT 4", like.slice(1)),
    db.stmt("SELECT display v FROM search_terms WHERE term >= ? AND term < ? ORDER BY weight DESC, term LIMIT 5", key, `${key}\uffff`),
    db.stmt("SELECT slug, name FROM categories WHERE is_active = 1 AND name LIKE ? ESCAPE '\\' ORDER BY parent_id IS NOT NULL, position LIMIT 4", like),
    db.stmt("SELECT slug, name FROM brands WHERE is_active = 1 AND name LIKE ? ESCAPE '\\' ORDER BY is_featured DESC, name LIMIT 3", like),
    db.stmt("SELECT slug, name FROM seller_stores WHERE status = 'approved' AND name LIKE ? ESCAPE '\\' ORDER BY rating_avg DESC, name LIMIT 3", like),
    db.stmt(
      `WITH hits AS (SELECT rowid seq, bm25(product_search, 8, 12, 7, 10, 5, 2, 4, 1) bm FROM product_search WHERE product_search MATCH ? LIMIT 400)
       SELECT p.id FROM hits JOIN products p ON p.seq = hits.seq JOIN seller_stores s ON s.id = p.store_id LEFT JOIN product_rankings pr ON pr.product_id = p.id WHERE ${PUBLIC_SQL}
       ORDER BY p.model_key = ? DESC, p.available_stock > 0 DESC, -hits.bm / (6.0 - hits.bm) + COALESCE(pr.score, 0) / 250.0 DESC, p.seq DESC LIMIT 6`, plan.match, key),
  );
  const seen = new Set<string>();
  const merged = [...phrases, ...terms].map((r) => r.v).filter((v) => { const k = compact(v); return k !== key && !seen.has(k) && Boolean(seen.add(k)); }).slice(0, 5);
  return { phrases: merged, products: await cardsByIds(db, hits.map((h) => h.id)), categories, brands, stores };
}

export const specValueKey = (value: string): string => slugify(value) || compact(value) || value.trim().toLowerCase();

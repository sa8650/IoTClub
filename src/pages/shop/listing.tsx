import { SearchX, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { CONDITION_LABEL, type Condition } from "../../../shared/domain";
import { districtOptions, GridSkeleton, ProductGrid } from "../../components/bits";
import { Button, buttonClass, Crumbs, cx, Dialog, Empty, Load, Note, Pager, Pick, Tick, useFilters } from "../../components/ui";
import { query } from "../../lib/api";
import { count, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import type { Category, Facet, Page, ProductCard } from "../../lib/types";
import { NotFound } from "../../routes";

export interface Listing extends Page<ProductCard> {
  query: string; correctedQuery: string | null; relaxed: boolean; related: string[];
  facets: { categories: Facet[]; brands: Facet[]; conditions: { condition: Condition; n: number }[]; price: { min: number; max: number }; specs: { key: string; label: string; values: { value: string; key: string; count: number }[] }[] } | null;
}
const SORTS = { "": "Best match", best_selling: "Best selling", trending: "Trending", newest: "Newest", rating: "Highest rated", price_asc: "Price: low to high", price_desc: "Price: high to low", discount: "Biggest discount" };
const values = (v: string) => v.split(",").filter(Boolean);

function Group({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return <details open={open} className="border-b py-3 last:border-b-0"><summary className="flex min-h-8 items-center font-medium marker:text-muted">{title}</summary><div className="pt-1.5">{children}</div></details>;
}
function Choices({ name, options }: { name: string; options: { value: string; label: string; n: number }[] }) {
  const { get, set } = useFilters();
  const [all, setAll] = useState(false);
  const chosen = values(get(name));
  const shown = all ? options : options.slice(0, 7);
  return <>{shown.map((o) => <Tick key={o.value} checked={chosen.includes(o.value)} onChange={(e) => set({ [name]: (e.target.checked ? [...chosen, o.value] : chosen.filter((c) => c !== o.value)).join(",") })} className="text-[0.95rem]">{o.label} <span className="text-sm text-muted">{o.n}</span></Tick>)}{options.length > 7 && <button type="button" onClick={() => setAll(!all)} className="min-h-8 text-sm font-medium text-brand hover:underline">{all ? "Show fewer" : `Show all ${options.length}`}</button>}</>;
}
function PriceRange({ min, max }: { min: number; max: number }) {
  const { get, set } = useFilters();
  const [lo, setLo] = useState(get("minPrice"));
  const [hi, setHi] = useState(get("maxPrice"));
  const saved = `${get("minPrice")}-${get("maxPrice")}`;
  useEffect(() => { setLo(get("minPrice")); setHi(get("maxPrice")); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const clean = (v: string) => v.replace(/[^\d]/g, "");
  return (
    <form onSubmit={(e) => { e.preventDefault(); set({ minPrice: lo, maxPrice: hi }); }} className="flex items-center gap-2">
      <input aria-label="Lowest price in taka" inputMode="numeric" placeholder={String(Math.floor(min / 100))} value={lo} onChange={(e) => setLo(clean(e.target.value))} className="ctl h-9 min-w-0 px-2" /><span className="text-muted">to</span>
      <input aria-label="Highest price in taka" inputMode="numeric" placeholder={String(Math.ceil(max / 100))} value={hi} onChange={(e) => setHi(clean(e.target.value))} className="ctl h-9 min-w-0 px-2" /><Button type="submit" size="sm">Apply</Button>
    </form>
  );
}
function Filters({ facets, locked, categorySlug }: { facets: Listing["facets"]; locked: string[]; categorySlug?: string }) {
  const { get, set } = useFilters();
  if (!facets) return null;
  return (
    <div>
      <Group title="Availability"><Tick checked={get("inStock") === "1"} onChange={(e) => set({ inStock: e.target.checked ? "1" : null })}>In stock</Tick><Tick checked={get("discounted") === "1"} onChange={(e) => set({ discounted: e.target.checked ? "1" : null })}>On offer</Tick></Group>
      {!locked.includes("category") && facets.categories.length > 1 && <Group title="Category"><ul>{facets.categories.slice(0, 10).map((c) => <li key={c.slug}><button type="button" aria-pressed={get("category") === c.slug} onClick={() => set({ category: get("category") === c.slug ? null : c.slug })} className={cx("min-h-8 text-left hover:underline", get("category") === c.slug && "font-semibold text-brand")}>{c.name} <span className="text-sm text-muted">{c.n}</span></button></li>)}</ul></Group>}
      {categorySlug && facets.categories.length > 1 && <Group title="Narrow down"><ul>{facets.categories.filter((c) => c.slug !== categorySlug).map((c) => <li key={c.slug}><Link to={`/category/${c.slug}`} className="flex min-h-8 items-center gap-1.5 hover:underline">{c.name}<span className="text-sm text-muted">{c.n}</span></Link></li>)}</ul></Group>}
      {facets.price.max > facets.price.min && <Group title="Price"><PriceRange {...facets.price} /></Group>}
      {!locked.includes("brand") && facets.brands.length > 1 && <Group title="Brand"><Choices name="brand" options={facets.brands.map((b) => ({ value: b.slug, label: b.name, n: b.n }))} /></Group>}
      {facets.specs.map((s) => <Group key={s.key} title={s.label}><Choices name={`spec.${s.key}`} options={s.values.map((v) => ({ value: v.key, label: v.value, n: v.count }))} /></Group>)}
      {facets.conditions.length > 1 && <Group title="Condition"><Choices name="condition" options={facets.conditions.map((k) => ({ value: k.condition, label: CONDITION_LABEL[k.condition], n: k.n }))} /></Group>}
      <Group title="Rating" open={Boolean(get("rating"))}>{["4", "3"].map((r) => <Tick key={r} type="radio" name="rating" checked={get("rating") === r} onClick={() => { if (get("rating") === r) set({ rating: null }); }} onChange={() => set({ rating: r })}>{r} stars and up</Tick>)}</Group>
      <Group title="Delivers to" open={Boolean(get("shipsTo"))}><Pick label="Delivers to district" className="w-full!" placeholder="Any district" options={districtOptions} value={get("shipsTo")} onChange={(e) => set({ shipsTo: e.target.value })} /></Group>
    </div>
  );
}

/** Filterable product list. `fixed` holds filters that belong to the page and cannot be removed. */
export function ProductList({ fixed = {}, title, intro, crumbs, categorySlug, empty }: { fixed?: Record<string, string>; title?: string; intro?: ReactNode; crumbs?: { label: string; to?: string }[]; categorySlug?: string; empty?: ReactNode }) {
  const { get, set, params } = useFilters();
  const [open, setOpen] = useState(false);
  const locked = Object.keys(fixed);
  const all = { ...Object.fromEntries(params), ...fixed };
  const list = useApi<Listing>(`/products${query({ ...all, track: all.q ? "1" : "" })}`);
  const data = list.data;
  const [facets, setFacets] = useState<Listing["facets"]>(null);
  useEffect(() => { if (data?.facets) setFacets(data.facets); }, [data]);
  const chips = useMemo(() => {
    const out: { key: string; value: string | null; label: string }[] = [];
    const one = (key: string, label: string) => { if (get(key) && !locked.includes(key)) out.push({ key, value: null, label }); };
    const many = (key: string, name: (v: string) => string) => { const v = values(get(key)); if (!locked.includes(key)) for (const x of v) out.push({ key, value: v.filter((y) => y !== x).join(",") || null, label: name(x) }); };
    one("inStock", "In stock"); one("discounted", "On offer");
    many("category", (v) => facets?.categories.find((c) => c.slug === v)?.name ?? v); many("brand", (v) => facets?.brands.find((b) => b.slug === v)?.name ?? v); many("condition", (v) => CONDITION_LABEL[v as Condition] ?? v);
    for (const s of facets?.specs ?? []) many(`spec.${s.key}`, (v) => `${s.label}: ${s.values.find((x) => x.key === v)?.value ?? v}`);
    one("minPrice", `From ${money(Number(get("minPrice")) * 100)}`); one("maxPrice", `Up to ${money(Number(get("maxPrice")) * 100)}`); one("rating", `${get("rating")} stars and up`); one("shipsTo", `Delivers to ${get("shipsTo")}`); one("district", `Seller in ${get("district")}`);
    return out;
  }, [facets, params]); // eslint-disable-line react-hooks/exhaustive-deps
  const clear = () => set(Object.fromEntries([...params.keys()].filter((k) => k !== "q" && k !== "sort").map((k) => [k, null])));
  const q = get("q");
  return (
    <div>
      {crumbs && <Crumbs items={crumbs} />}
      {title && <div className="mb-5"><h1 className="text-2xl">{title}</h1>{intro && <div className="mt-1 max-w-[70ch] text-muted">{intro}</div>}</div>}
      <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8">
        <aside aria-label="Filters" className="hidden lg:block"><div className="sticky top-32 max-h-[calc(100dvh-9rem)] overflow-y-auto pr-2 pb-6"><Filters facets={facets} locked={locked} categorySlug={categorySlug} /></div></aside>
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <p className="mr-auto text-muted" aria-live="polite">{data ? count(data.total, "product") : "Loading"}</p>
            <Button icon={SlidersHorizontal} onClick={() => setOpen(true)} className="lg:hidden">Filters{chips.length ? ` (${chips.length})` : ""}</Button>
            <Pick label="Sort by" options={SORTS} value={get("sort")} onChange={(e) => set({ sort: e.target.value })} />
          </div>
          {chips.length > 0 && <div className="mb-4 flex flex-wrap gap-2">{chips.map((c) => <button key={c.key + c.label} type="button" onClick={() => set({ [c.key]: c.value })} className="inline-flex min-h-8 items-center gap-1.5 rounded-full border bg-surface px-3 text-sm hover:bg-sunken">{c.label}<X className="size-3.5" aria-hidden /><span className="sr-only">Remove filter</span></button>)}<button type="button" onClick={clear} className="min-h-8 px-2 text-sm font-medium text-brand hover:underline">Clear all</button></div>}
          <Load of={list} skeleton={<GridSkeleton n={12} className={LIST_GRID} />}>
            {(d) => (
              <div className={cx("transition-opacity", list.loading && "opacity-60")} aria-busy={list.loading}>
                {d.correctedQuery && <Note className="mb-4">No results for “{d.query}”. Showing results for <strong>{d.correctedQuery}</strong>.</Note>}
                {d.relaxed && <Note className="mb-4">Nothing matches every word in “{d.query}”. These match some of them.</Note>}
                {d.items.length ? <ProductGrid items={d.items} eager={4} className={LIST_GRID} /> : empty && !chips.length ? empty : (
                  <Empty title={q ? `No products found for “${q}”` : "No products match these filters"} icon={SearchX} action={chips.length ? <Button onClick={clear}>Clear filters</Button> : <Link to="/categories" className={buttonClass()}>Browse categories</Link>}>{chips.length ? "Remove a filter to see more." : "Check the spelling, or search by part number, for example “DHT22” or “ESP32-WROOM”."}</Empty>
                )}
                <Pager page={d.page} pages={d.pages} total={d.total} noun="product" />
                {d.related.length > 0 && <div className="mt-8 border-t pt-5"><h2 className="mb-2 text-base">Related searches</h2><div className="flex flex-wrap gap-2">{d.related.map((r) => <Link key={r} to={`/products?q=${encodeURIComponent(r)}`} className="inline-flex min-h-9 items-center rounded-full border bg-surface px-3.5 text-sm hover:bg-sunken">{r}</Link>)}</div></div>}
              </div>
            )}
          </Load>
        </div>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Filters" side><Filters facets={facets} locked={locked} categorySlug={categorySlug} /><div className="sticky -bottom-5 -mx-5 mt-4 flex gap-2 border-t bg-surface p-4"><Button className="flex-1" onClick={clear}>Clear</Button><Button className="flex-1" tone="primary" onClick={() => setOpen(false)}>Show {data ? data.total : ""}</Button></div></Dialog>
    </div>
  );
}
const LIST_GRID = "grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 xl:grid-cols-4";

export function Products() {
  const { get } = useFilters();
  const q = get("q");
  const title = q ? `Results for “${q}”` : get("discounted") === "1" ? "Offers" : "All products";
  useTitle(q ? `${q}: search results` : title);
  return <div className="page pt-6"><ProductList title={title} /></div>;
}

export function CategoryPage() {
  const { slug = "" } = useParams();
  const cats = useApi<Category[]>("/categories");
  const parent = cats.data?.find((c) => c.slug === slug || c.children?.some((k) => k.slug === slug));
  const current = parent?.slug === slug ? parent : parent?.children?.find((k) => k.slug === slug);
  useTitle(current?.name);
  if (cats.data && !current) return <NotFound />;
  if (!current) return <div className="page pt-8"><Load of={cats}>{() => null}</Load></div>;
  const children = parent?.slug === slug ? parent.children ?? [] : [];
  return (
    <div className="page pt-5">
      <ProductList key={slug} fixed={{ category: slug }} categorySlug={slug} title={current.name}
        crumbs={[{ label: "Home", to: "/" }, { label: "Categories", to: "/categories" }, ...(parent && parent !== current ? [{ label: parent.name, to: `/category/${parent.slug}` }] : []), { label: current.name }]}
        intro={<>{current.description}{children.length > 0 && <span className="no-bar mt-3 flex gap-2 overflow-x-auto">{children.map((k) => <Link key={k.id} to={`/category/${k.slug}`} className="inline-flex min-h-9 shrink-0 items-center rounded-full border bg-surface px-3.5 text-sm text-ink hover:bg-sunken">{k.name}</Link>)}</span>}</>}
        empty={<Empty title={`No ${current.name.toLowerCase()} listed yet`} action={<Link to="/categories" className={buttonClass()}>Browse other categories</Link>}>Sellers have not added products here yet.</Empty>} />
    </div>
  );
}

export interface Brand { id: string; name: string; slug: string; description: string; website: string; isFeatured: number; count: number; logo: string | null }
export function BrandPage() {
  const { slug = "" } = useParams();
  const brands = useApi<Brand[]>("/brands");
  const brand = brands.data?.find((b) => b.slug === slug);
  useTitle(brand?.name);
  if (brands.data && !brand) return <NotFound />;
  if (!brand) return <div className="page pt-8"><Load of={brands}>{() => null}</Load></div>;
  return (
    <div className="page pt-5">
      <ProductList key={slug} fixed={{ brand: slug }} title={brand.name} crumbs={[{ label: "Home", to: "/" }, { label: "Brands", to: "/brands" }, { label: brand.name }]}
        intro={<>{brand.description}{brand.website && <> <a href={brand.website} target="_blank" rel="noopener nofollow" className="text-brand underline underline-offset-4">Manufacturer website</a></>}</>}
        empty={<Empty title={`No ${brand.name} products yet`} action={<Link to="/brands" className={buttonClass()}>See other brands</Link>} />} />
    </div>
  );
}

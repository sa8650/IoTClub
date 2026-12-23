import { Store } from "lucide-react";
import { Link } from "react-router";
import { CategoryIcon, districtOptions, Photo, StoreTile } from "../../components/bits";
import { Empty, LinkButton, Load, PageHead, Pager, Pick, SearchBox, useFilters } from "../../components/ui";
import { query } from "../../lib/api";
import { count } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import type { Category, Page, StoreCard } from "../../lib/types";
import type { Brand } from "./listing";

export function Categories() {
  useTitle("Categories");
  const cats = useApi<Category[]>("/categories");
  return (
    <div className="page pt-6">
      <PageHead title="Categories" />
      <Load of={cats}>
        {(list) => (
          <div className="gap-x-10 sm:columns-2 lg:columns-3">
            {list.map((c) => (
              <section key={c.id} className="mb-8 break-inside-avoid">
                <h2 className="mb-1.5 text-lg"><Link to={`/category/${c.slug}`} className="inline-flex items-center gap-2.5 hover:underline"><CategoryIcon name={c.icon} className="size-5 text-brand" />{c.name}</Link></h2>
                <p className="mb-2 text-sm text-muted">{c.description}</p>
                <ul className="border-l pl-4">{c.children?.map((k) => <li key={k.id}><Link to={`/category/${k.slug}`} className="flex min-h-9 items-center justify-between gap-3 hover:underline"><span>{k.name}</span>{k.count > 0 && <span className="text-sm text-muted">{k.count}</span>}</Link></li>)}</ul>
              </section>
            ))}
          </div>
        )}
      </Load>
    </div>
  );
}

export function Brands() {
  useTitle("Brands");
  const brands = useApi<Brand[]>("/brands");
  return (
    <div className="page pt-6">
      <PageHead title="Brands" />
      <Load of={brands}>
        {(list) => <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{[...list].sort((a, b) => Number(b.count > 0) - Number(a.count > 0)).map((b) => <li key={b.id}><Link to={`/brand/${b.slug}`} className="box flex h-full min-h-20 items-center gap-3 p-3.5 hover:border-line-strong">{b.logo && <Photo src={b.logo} alt="" contain className="size-11 shrink-0 rounded-ctl" />}<span className="min-w-0"><span className="block font-medium [overflow-wrap:anywhere]">{b.name}</span><span className="text-sm text-muted">{b.count ? count(b.count, "product") : "Nothing listed yet"}</span></span></Link></li>)}</ul>}
      </Load>
    </div>
  );
}

const SORTS = { "": "Best reputation", rating: "Highest rated", followers: "Most followed", newest: "Newest", name: "Name" };
export function Stores() {
  useTitle("Stores");
  const { get, set } = useFilters();
  const cats = useApi<Category[]>("/categories");
  const list = useApi<Page<StoreCard>>(`/stores${query({ q: get("q"), district: get("district"), category: get("category"), sort: get("sort"), page: get("page") })}`);
  const filtered = Boolean(get("q") || get("district") || get("category"));
  return (
    <div className="page pt-6">
      <PageHead title="Stores">Every store passes an identity check before it can sell.</PageHead>
      <div className="mb-5 flex flex-wrap gap-2.5">
        <SearchBox placeholder="Search store names" />
        <Pick label="District" placeholder="All districts" options={districtOptions} value={get("district")} onChange={(e) => set({ district: e.target.value })} />
        <Pick label="Category" placeholder="All categories" options={(cats.data ?? []).map((c) => ({ value: c.slug, label: c.name }))} value={get("category")} onChange={(e) => set({ category: e.target.value })} />
        <Pick label="Sort by" options={SORTS} value={get("sort")} onChange={(e) => set({ sort: e.target.value })} />
      </div>
      <Load of={list}>
        {(d) => d.items.length ? <><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{d.items.map((s) => <StoreTile key={s.id} s={s} />)}</div><Pager page={d.page} pages={d.pages} total={d.total} noun="store" /></>
          : <Empty icon={Store} title={filtered ? "No stores match" : "No stores yet"} action={filtered ? <LinkButton to="/stores">Show all stores</LinkButton> : <LinkButton to="/sell" tone="primary">Open the first store</LinkButton>}>{filtered ? "Try another district or category." : "Approved sellers appear here."}</Empty>}
      </Load>
    </div>
  );
}

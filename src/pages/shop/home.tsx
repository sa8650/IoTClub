import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { CategoryIcon, GridSkeleton, ProductTile, StoreTile } from "../../components/bits";
import { useDistrict } from "../../components/shell";
import { buttonClass, cx, Empty, IconButton, LinkButton, Load } from "../../components/ui";
import { query } from "../../lib/api";
import { count } from "../../lib/format";
import { recentProducts, useApi } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Category, ProductCard, StoreCard } from "../../lib/types";

interface Banner { id: string; title: string; subtitle: string; ctaLabel: string; link: string; image: string | null }
interface Section { key: string; title: string; subtitle: string; categories?: Category[]; products?: ProductCard[]; stores?: StoreCard[] }
const MORE: Record<string, string> = { trending: "/products?sort=trending", offers: "/products?discounted=1&sort=discount", best_selling: "/products?sort=best_selling", new_arrivals: "/products?sort=newest", recently_added: "/products?sort=newest", featured_stores: "/stores", top_sellers: "/stores", categories: "/categories", featured: "/products" };

function Banners({ items }: { items: Banner[] }) {
  const [at, setAt] = useState(0);
  const b = items[at % items.length]!;
  return (
    <section aria-label="Highlights" className="page pt-5">
      <div className="relative grid min-h-64 overflow-hidden rounded-box bg-[#0a2e24] text-white sm:min-h-80">
        {b.image && <img key={b.id} src={b.image} alt="" fetchPriority="high" className="enter absolute inset-0 size-full object-cover" />}
        {b.image && <div className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/45 to-transparent" />}
        <div className="relative flex max-w-xl flex-col items-start justify-center p-6 sm:p-10">
          <h1 className="text-2xl sm:text-4xl">{b.title}</h1>
          {b.subtitle && <p className="mt-3 text-white/85 sm:text-lg">{b.subtitle}</p>}
          <Link to={b.link} className={buttonClass("plain", "lg", "mt-6 border-transparent! bg-white! text-[#0a2e24]! hover:bg-white/90!")}>{b.ctaLabel || "Shop now"}</Link>
        </div>
        {items.length > 1 && <div className="absolute right-3 bottom-3 flex items-center gap-1 rounded-ctl bg-black/45"><IconButton label="Previous banner" icon={ChevronLeft} className="text-white hover:bg-white/15" onClick={() => setAt((at + items.length - 1) % items.length)} /><span className="text-sm">{(at % items.length) + 1} of {items.length}</span><IconButton label="Next banner" icon={ChevronRight} className="text-white hover:bg-white/15" onClick={() => setAt(at + 1)} /></div>}
      </div>
    </section>
  );
}

/** A row that scrolls by touch, wheel or its two buttons. */
function Shelf({ products }: { products: ProductCard[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  useEffect(() => {
    const el = ref.current!;
    const measure = () => setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 });
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { el.removeEventListener("scroll", measure); observer.disconnect(); };
  }, [products]);
  const move = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  return (
    <div className="relative">
      <div ref={ref} className="no-bar -mx-4 grid snap-x auto-cols-[44%] grid-flow-col gap-3 overflow-x-auto scroll-px-4 px-4 pb-1 sm:mx-0 sm:auto-cols-[30%] sm:scroll-px-0 sm:gap-4 sm:px-0 md:auto-cols-[23%] xl:auto-cols-[calc((100%-4rem)/5)]">{products.map((p) => <div key={p.id} className="flex snap-start"><ProductTile p={p} /></div>)}</div>
      {!edge.start && <IconButton label="Scroll back" icon={ChevronLeft} onClick={() => move(-1)} className="absolute top-[30%] -left-4 z-10 border bg-surface shadow-sm max-lg:hidden" />}
      {!edge.end && <IconButton label="Scroll forward" icon={ChevronRight} onClick={() => move(1)} className="absolute top-[30%] -right-4 z-10 border bg-surface shadow-sm max-lg:hidden" />}
    </div>
  );
}

function CategoryRail({ items }: { items: Category[] }) {
  return (
    <ul className="grid grid-cols-2 overflow-hidden rounded-box border bg-surface sm:grid-cols-3 lg:grid-cols-4 [&>li]:-mr-px [&>li]:-mb-px [&>li]:border-r [&>li]:border-b">
      {items.map((c) => <li key={c.id}><Link to={`/category/${c.slug}`} className="flex h-full items-center gap-3 px-3.5 py-3.5 hover:bg-sunken/70 sm:px-4"><CategoryIcon name={c.icon} className="size-5.5 shrink-0 text-brand" /><span className="min-w-0"><span className="block leading-snug font-medium">{c.name}</span>{c.count > 0 && <span className="text-sm text-muted">{count(c.count, "product")}</span>}</span></Link></li>)}
      <li><Link to="/categories" className="flex h-full items-center gap-3 px-3.5 py-3.5 text-brand hover:bg-sunken/70 sm:px-4"><ArrowRight className="size-5 shrink-0" aria-hidden /><span className="font-medium">All categories</span></Link></li>
    </ul>
  );
}

export function Home() {
  const [district] = useDistrict();
  const { session } = useSession();
  const [recent] = useState(recentProducts);
  const home = useApi<{ banners: Banner[]; sections: Section[] }>(`/home${query({ district, recent: recent.join(",") })}`);
  useEffect(() => { document.title = document.title.includes("|") ? `${session?.site.siteName ?? "IoTClub"}: electronics and IoT parts in Bangladesh` : document.title; }, [session]);
  return (
    <Load of={home} skeleton={<div className="page pt-8"><GridSkeleton n={10} /></div>}>
      {(data) => {
        const sections = data.sections.filter((s) => s.categories?.length || s.products?.length || s.stores?.length);
        const hasProducts = sections.some((s) => s.products?.length);
        return (
          <>
            {data.banners.length ? <Banners items={data.banners} /> : <div className="page pt-8 pb-1"><h1 className="max-w-2xl text-2xl sm:text-3xl">Boards, sensors and parts from shops across Bangladesh</h1><p className="mt-2 max-w-2xl text-muted">Compare sellers by verified reviews, then pay cash on delivery or by mobile wallet.</p></div>}
            <div className="page space-y-11 pt-6">
              {sections.map((s) => (
                <section key={s.key} aria-labelledby={`s-${s.key}`}>
                  <div className={cx("mb-4 flex items-end justify-between gap-4", s.key === "categories" && data.banners.length === 0 && "sr-only")}>
                    <div><h2 id={`s-${s.key}`} className="text-xl">{s.title}</h2>{s.subtitle && <p className="text-muted">{s.subtitle}</p>}</div>
                    {MORE[s.key] && s.key !== "categories" && <Link to={MORE[s.key]!} className="inline-flex shrink-0 items-center gap-1 font-medium text-brand hover:underline">See all<ArrowRight className="size-4" aria-hidden /></Link>}
                  </div>
                  {s.categories ? <CategoryRail items={s.categories} /> : s.stores ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{s.stores.map((x) => <StoreTile key={x.id} s={x} />)}</div> : <Shelf products={s.products!} />}
                </section>
              ))}
              {!hasProducts && <Empty title="No products yet" action={<LinkButton to="/sell" tone="primary">Open a store</LinkButton>}>Sellers are setting up their stores. Products appear here as soon as the first ones are published.</Empty>}
            </div>
          </>
        );
      }}
    </Load>
  );
}

import { BadgeCheck, MapPin } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { Photo, ProductGrid, StoreLogo, TIER_LABEL, useSignInFirst } from "../../components/bits";
import { Histogram, MessageSeller, ReportButton, ReviewItem } from "../../components/social";
import { Badge, Button, cx, Empty, Facts, LinkButton, Load, Note, Pager, Pick, Prose, Stars, Tabs, useAction, useFilters } from "../../components/ui";
import { api, query } from "../../lib/api";
import { count, date, days, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import type { Page, ProductCard, Review, StoreCard } from "../../lib/types";
import { ProductList } from "./listing";

interface StoreView extends StoreCard {
  area: string; banner: string | null; announcement: string; closedMessage: string; returnPolicy: string; returnWindowDays: number; shippingPolicy: string; handlingDays: number; supportPhone: string; supportEmail: string;
  reputation: { key: string; label: string; value: number; detail: string }[]; collections: { id: string; name: string; count: number }[]; zones: { name: string; service: string; fee: number; freeOver: number | null; minDays: number; maxDays: number; areas: string }[];
  histogram: { rating: number; n: number }[]; following: boolean; featured: ProductCard[]; categories: { slug: string; name: string; n: number }[]; isOwner: boolean;
}

function Follow({ s }: { s: StoreView }) {
  const [on, setOn] = useState(s.following);
  const [busy, run] = useAction();
  const signedIn = useSignInFirst();
  return <Button busy={busy} aria-pressed={on} onClick={() => { if (signedIn()) void run(async () => { await (on ? api.delete(`/stores/${s.id}/follow`) : api.put(`/stores/${s.id}/follow`)); setOn(!on); }); }}>{on ? "Following" : "Follow"}</Button>;
}

function About({ s }: { s: StoreView }) {
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <div className="space-y-8">
        <section><h2 className="mb-2 text-lg">About</h2><Prose text={s.description} /></section>
        <Facts items={[["Location", `${s.area ? `${s.area}, ` : ""}${s.district}`], ["Selling since", date(s.approvedAt)], ["Prepares orders in", count(s.handlingDays, "day")], ["Phone", s.supportPhone && <a className="underline" href={`tel:${s.supportPhone}`}>{s.supportPhone}</a>], ["Email", s.supportEmail && <a className="underline" href={`mailto:${s.supportEmail}`}>{s.supportEmail}</a>]]} />
        <section><h2 className="mb-2 text-lg">Reputation</h2>{s.completedOrders === 0 ? <p className="text-muted">This store has not completed an order here yet.</p> : <ul className="space-y-3">{s.reputation.map((f) => <li key={f.key}><p className="text-sm font-medium">{f.label}</p><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full bg-brand" style={{ width: `${f.value * 100}%` }} /></div><p className="mt-0.5 text-sm text-muted">{f.detail}</p></li>)}</ul>}</section>
      </div>
      <div className="space-y-8">
        <section><h2 className="mb-2 text-lg">Delivery</h2>{s.zones.length ? <ul className="divide-y border-y">{s.zones.map((z, i) => <li key={i} className="flex justify-between gap-4 py-2.5"><div className="min-w-0"><p className="font-medium">{z.name}, {z.service}</p><p className="line-clamp-2 text-sm text-muted">{z.areas}</p></div><p className="shrink-0 text-right">{z.fee ? money(z.fee) : "Free"}<span className="block text-sm text-muted">{days(z.minDays, z.maxDays)}{z.freeOver ? `, free over ${money(z.freeOver)}` : ""}</span></p></li>)}</ul> : <p className="text-muted">No delivery areas yet.</p>}{s.shippingPolicy && <Prose className="mt-3" text={s.shippingPolicy} />}</section>
        <section><h2 className="mb-2 text-lg">Returns</h2><p>{s.returnWindowDays ? `Accepts returns within ${count(s.returnWindowDays, "day")} of delivery.` : "This store does not accept returns."}</p>{s.returnPolicy && <Prose className="mt-2" text={s.returnPolicy} />}</section>
      </div>
    </div>
  );
}
function StoreReviews({ s }: { s: StoreView }) {
  const { get } = useFilters();
  const list = useApi<Page<Review>>(`/stores/${s.slug}/reviews${query({ page: get("page") })}`);
  return <Load of={list}>{(d) => d.total === 0 ? <Empty title="No reviews yet">Reviews appear after customers receive their orders.</Empty> : <><Histogram rows={s.histogram} average={s.ratingAvg} total={d.total} /><ul className="mt-6 divide-y">{d.items.map((r) => <ReviewItem key={r.id} r={r} showProduct />)}</ul><Pager page={d.page} pages={d.pages} total={d.total} noun="review" /></>}</Load>;
}

export function StorePage() {
  const { slug = "" } = useParams();
  const store = useApi<StoreView>(`/stores/${slug}`);
  const { get, set, params } = useFilters();
  const data = store.data?.slug === slug ? store.data : undefined;
  useTitle(data?.name);
  const tab = get("tab");
  const plain = [...params.keys()].every((k) => k === "tab");
  return (
    <Load of={{ ...store, data }}>
      {(s) => (
        <div className="page pt-5">
          {s.banner && <Photo src={s.banner} alt="" eager className="mb-4 h-32 w-full rounded-box sm:h-52" />}
          <div className="mb-6 flex flex-wrap items-start gap-x-5 gap-y-4">
            <StoreLogo src={s.logo} name={s.name} className="size-18 shrink-0 text-3xl" />
            <div className="min-w-0 flex-1 basis-64">
              <h1 className="flex flex-wrap items-center gap-2 text-2xl">{s.name}{s.isBusinessVerified && <Badge tone="good"><BadgeCheck className="size-3.5" aria-hidden />Verified business</Badge>}</h1>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted"><span className="inline-flex items-center gap-1"><MapPin className="size-4" aria-hidden />{s.district}</span>{s.ratingCount > 0 ? <Stars value={s.ratingAvg} count={s.ratingCount} /> : <span>{TIER_LABEL[s.tier]}</span>}{s.completedOrders > 0 && <span>{count(s.completedOrders, "completed order")}</span>}{s.followers > 0 && <span>{count(s.followers, "follower")}</span>}</p>
            </div>
            {s.isOwner ? <LinkButton to="/seller/store">Edit store</LinkButton> : <div className="flex flex-wrap gap-2"><Follow s={s} /><MessageSeller storeId={s.id} storeName={s.name} /></div>}
          </div>
          {!s.isOpen && <Note tone="warn" className="mb-4" title="Closed for now">{s.closedMessage || "This store is not taking orders at the moment."}</Note>}
          {s.announcement && <Note className="mb-4">{s.announcement}</Note>}
          <Tabs label="Store sections" value={tab} onChange={(v) => set(Object.fromEntries([...params.keys(), "tab"].map((k) => [k, k === "tab" ? v : null])))} items={[{ value: "", label: "Products", count: s.productCount }, { value: "reviews", label: "Reviews", count: s.ratingCount }, { value: "about", label: "About and policies" }]} />
          {tab === "about" ? <About s={s} /> : tab === "reviews" ? <StoreReviews s={s} /> : (
            <>
              {plain && s.featured.length > 0 && <section className="mb-10"><h2 className="mb-4 text-lg">Featured by the seller</h2><ProductGrid items={s.featured.slice(0, 5)} /></section>}
              {(s.collections.length > 0 || s.categories.length > 1) && <div className="mb-5 flex flex-wrap items-center gap-2">{s.collections.map((c) => <button key={c.id} type="button" aria-pressed={get("collection") === c.id} onClick={() => set({ collection: get("collection") === c.id ? null : c.id })} className={cx("min-h-9 rounded-full border px-3.5 text-sm", get("collection") === c.id ? "border-brand bg-brand-soft font-medium" : "bg-surface hover:bg-sunken")}>{c.name} <span className="text-muted">{c.count}</span></button>)}{s.categories.length > 1 && <Pick label="Category" placeholder="All categories" className="h-9!" options={s.categories.map((c) => ({ value: c.slug, label: c.name }))} value={get("category")} onChange={(e) => set({ category: e.target.value })} />}</div>}
              <ProductList fixed={{ store: s.slug }} empty={<Empty title="No products yet">This store has not published anything yet.</Empty>} />
            </>
          )}
          {!s.isOwner && <ReportButton targetType="store" targetId={s.id} label="Report this store" className="mt-8" />}
        </div>
      )}
    </Load>
  );
}

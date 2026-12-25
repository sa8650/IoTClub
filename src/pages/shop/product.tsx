import { ArrowLeftRight, BadgeCheck, Banknote, ChevronDown, FileText, Minus, Plus, Share2, ShieldCheck, ShoppingCart, Truck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { CONDITION_LABEL } from "../../../shared/domain";
import { districtOptions, Photo, Price, ProductGrid, StoreLogo, TIER_LABEL, useSignInFirst, WishButton } from "../../components/bits";
import { useDistrict } from "../../components/shell";
import { MessageSeller, ProductReviews, ReportButton } from "../../components/social";
import { Badge, Button, buttonClass, Crumbs, cx, Dialog, IconButton, LinkButton, Load, Note, Pick, Prose, Skeleton, Stars, Textarea, useAction, useAsk, useForm, useToast } from "../../components/ui";
import { ApiError, api, query } from "../../lib/api";
import { ago, count, days, money } from "../../lib/format";
import { copyText, rememberProduct, useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Page, ProductView, Quote } from "../../lib/types";

export function Quantity({ value, max, onChange, disabled, label = "Quantity" }: { value: number; max: number; onChange: (n: number) => void; disabled?: boolean; label?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (n: number) => { const next = Math.min(Math.max(1, Math.floor(n) || 1), Math.max(1, max)); setText(String(next)); if (next !== value) onChange(next); };
  return (
    <div className="inline-flex h-10 items-center rounded-ctl border border-line-strong bg-surface" role="group" aria-label={label}>
      <IconButton label="One fewer" icon={Minus} disabled={disabled || value <= 1} onClick={() => commit(value - 1)} />
      <input aria-label={label} inputMode="numeric" value={text} disabled={disabled} onChange={(e) => setText(e.target.value.replace(/\D/g, ""))} onBlur={() => commit(Number(text))} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(Number(text)); } }} className="h-full w-11 bg-transparent text-center font-medium focus:outline-none" />
      <IconButton label="One more" icon={Plus} disabled={disabled || value >= max} onClick={() => commit(value + 1)} />
    </div>
  );
}

/** One cart holds one store's items. Adding from another store asks before replacing it. */
export function useAddToCart() {
  const [busy, run] = useAction();
  const ask = useAsk();
  const toast = useToast();
  const { bump } = useSession();
  const add = (variantId: string, quantity: number, then?: () => void) => run(async () => {
    let quote: Quote;
    try { quote = await api.post<Quote>("/cart/items", { variantId, quantity }); } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "DIFFERENT_SELLER") throw err;
      const { currentStore, newStore } = err.details as { currentStore: string; newStore: string };
      const ok = await ask({ title: "Start a new cart?", body: `Your cart has items from ${currentStore}. An order can only come from one store, so adding this will remove them and start a cart for ${newStore}.`, confirm: "Replace cart" });
      if (ok === null) return;
      quote = await api.post<Quote>("/cart/items", { variantId, quantity, replaceCart: true });
    }
    bump("cart", quote.itemCount);
    if (then) then(); else toast("Added to cart", "good", { label: "View cart", to: "/cart" });
  });
  return { busy, add };
}

function Gallery({ p, active }: { p: ProductView; active: string | null }) {
  const [at, setAt] = useState(0);
  const [zoom, setZoom] = useState(false);
  useEffect(() => { const i = p.images.findIndex((x) => x.url === active || x.thumb === active); if (i >= 0) setAt(i); }, [active, p.images]);
  const current = p.images[at] ?? null;
  return (
    <div className="md:sticky md:top-20 md:self-start">
      <button type="button" disabled={!current} onClick={() => setZoom(true)} aria-label="Enlarge image" className="block w-full cursor-zoom-in overflow-hidden rounded-box border bg-white"><Photo src={current?.url} alt={current?.alt || p.name} eager contain className="aspect-square w-full p-2" /></button>
      {p.images.length > 1 && <div className="no-bar mt-2 flex gap-1.5 overflow-x-auto p-0.5">{p.images.map((i, n) => <button key={i.id} type="button" aria-label={`Show image ${n + 1}`} aria-pressed={n === at} onClick={() => setAt(n)} className={cx("size-14 shrink-0 overflow-hidden rounded-ctl border bg-white", n === at && "border-brand ring-1 ring-brand")}><Photo src={i.thumb} alt="" contain className="size-full p-1" /></button>)}</div>}
      <Dialog open={zoom} onClose={() => setZoom(false)} title={p.name} wide>{current && <img src={current.url} alt={current.alt || p.name} className="mx-auto max-h-[72dvh] bg-white object-contain" />}</Dialog>
    </div>
  );
}

function Delivery({ p }: { p: ProductView }) {
  const [district, setDistrict] = useDistrict();
  const own = useApi<ProductView>(district ? `/products/${p.slug}${query({ district })}` : null);
  const options = own.data?.shipping;
  const r = p.shippingRestriction;
  const blocked = Boolean(r && district && (r.mode === "only") !== r.districts.includes(district));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2"><Truck className="size-4.5 text-muted" aria-hidden /><span className="font-medium">Delivery to</span><Pick label="Your district" placeholder="Choose your district" options={districtOptions} value={district} onChange={(e) => setDistrict(e.target.value)} className="h-9! flex-1" /></div>
      {!district ? <p className="mt-1.5 text-sm text-muted">Choose your district to see the fee and delivery time.</p>
        : blocked ? <p className="mt-1.5 text-sm text-danger">The seller does not send this item to {district}.</p>
        : options === undefined || options === null ? <Skeleton className="mt-2 h-5 w-48" />
        : options.length === 0 ? <p className="mt-1.5 text-sm text-danger">{p.store.name} does not deliver to {district}.</p>
        : <ul className="mt-2 space-y-1 text-sm">{options.map((o) => <li key={o.service} className="flex justify-between gap-3"><span>{o.service === "express" ? "Express" : "Standard"}, {days(o.minDays, o.maxDays)}</span><span className="text-right font-medium">{o.fee === 0 ? "Free" : money(o.fee)}{o.fee > 0 && o.freeOver ? <span className="block font-normal text-muted">Free over {money(o.freeOver)}</span> : null}</span></li>)}</ul>}
      {p.shippingNote && <p className="mt-1.5 text-sm text-muted">{p.shippingNote}</p>}
    </div>
  );
}

interface Question { id: string; kind: string; body: string; isSeller: number; createdAt: number; author: string; replies: Omit<Question, "replies" | "kind">[] }
function Questions({ p }: { p: ProductView }) {
  const signedIn = useSignInFirst();
  const [page, setPage] = useState(1);
  const list = useApi<Page<Question>>(`/products/${p.id}/questions${query({ page: page > 1 ? page : "" })}`);
  const form = useForm({ body: "" });
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const reply = useForm({ body: "" });
  const toast = useToast();
  return (
    <div>
      {!p.isOwner && <form onSubmit={(e) => { e.preventDefault(); if (signedIn()) void form.submit(async (v) => { await api.post(`/products/${p.id}/questions`, { kind: "question", body: v.body }); form.reset({ body: "" }); toast("Question posted. You will be notified when the seller replies."); await list.reload(); })(); }} className="mb-4 max-w-xl space-y-2.5"><Textarea label="Ask about this product" rows={2} maxLength={1000} {...form.text("body")} error={form.error("body") ?? form.message ?? undefined} placeholder="For example: does the header come soldered?" /><Button type="submit" busy={form.busy} disabled={form.values.body.trim().length < 5}>Post question</Button></form>}
      <Load of={list}>
        {(d) => d.items.length === 0 ? <p className="text-muted">No questions yet.</p> : (
          <>
            <ul className="divide-y">
              {d.items.map((q) => (
                <li key={q.id} className="py-3 first:pt-0">
                  <p className="font-medium [overflow-wrap:anywhere] whitespace-pre-line">{q.body}</p>
                  <p className="mt-0.5 text-sm text-muted">{q.author}, {ago(q.createdAt)}</p>
                  {q.replies.map((r) => <div key={r.id} className={cx("mt-3 border-l-2 pl-3.5", r.isSeller ? "border-brand" : "border-line-strong")}><p className="[overflow-wrap:anywhere] whitespace-pre-line">{r.body}</p><p className="mt-0.5 text-sm text-muted">{r.isSeller ? <Badge tone="good">Seller</Badge> : r.author}, {ago(r.createdAt)}</p></div>)}
                  <div className="mt-1.5 flex gap-4">
                    <button type="button" onClick={() => { if (signedIn()) { setReplyTo(replyTo === q.id ? null : q.id); reply.reset({ body: "" }); } }} className="min-h-8 text-sm text-muted hover:text-ink hover:underline">Reply</button><ReportButton targetType="question" targetId={q.id} />
                  </div>
                  {replyTo === q.id && <form onSubmit={reply.submit(async (v) => { await api.post(`/products/${p.id}/questions`, { body: v.body, parentId: q.id }); setReplyTo(null); await list.reload(); })} className="mt-2 max-w-xl space-y-2"><Textarea autoFocus label="Your reply" rows={2} {...reply.text("body")} error={reply.error("body") ?? reply.message ?? undefined} /><Button type="submit" size="sm" busy={reply.busy}>Post reply</Button></form>}
                </li>
              ))}
            </ul>
            {d.pages > 1 && <div className="mt-4 flex items-center gap-3"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button><span className="text-sm text-muted">Page {d.page} of {d.pages}</span><Button size="sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Older</Button></div>}
          </>
        )}
      </Load>
    </div>
  );
}

/** Shares the public product link: the device share sheet when available, otherwise a copied link. */
function ShareProduct({ p }: { p: ProductView }) {
  const toast = useToast();
  const share = async () => {
    const url = new URL(`/product/${p.slug}`, window.location.origin).href;
    if (navigator.share) {
      try { await navigator.share({ title: p.name, text: p.summary || p.name, url }); } catch { /* the visitor closed the share sheet */ }
      return;
    }
    if (await copyText(url)) toast("Product link copied", "good");
    else toast("Could not copy the link. Copy it from the address bar instead.", "error");
  };
  return (
    <button type="button" aria-label="Share this product" onClick={() => void share()} className={buttonClass("quiet", "md", "max-sm:flex-1")}>
      <Share2 className="size-4.5" aria-hidden />Share
    </button>
  );
}

function View({ p }: { p: ProductView }) {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const first = p.variants.find((v) => v.stock > 0) ?? p.variants[0]!;
  const [variantId, setVariantId] = useState(first.id);
  const [qty, setQty] = useState(1);
  // Questions and reviews start folded; the headings open and close them like an accordion.
  const [folded, setFolded] = useState({ reviews: true, questions: true });
  const v = p.variants.find((x) => x.id === variantId) ?? first;
  const { busy, add } = useAddToCart();
  const discount = v.listPrice > v.price ? Math.floor(((v.listPrice - v.price) / v.listPrice) * 100) : 0;
  const gone = v.stock <= 0;
  const blocked = p.status !== "published" ? "This listing is not public. Only you can see it." : !p.store.isOpen ? p.store.closedMessage || "This store is closed for now." : null;
  useEffect(() => { rememberProduct(p.id); if (!p.isOwner && p.status === "published") api.post(`/products/${p.id}/view`).catch(() => undefined); }, [p.id, p.isOwner, p.status]);
  useEffect(() => {
    const id = hash.slice(1);
    if (id === "reviews" || id === "questions") setFolded((f) => ({ ...f, [id]: false }));
    if (hash) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, [hash]);
  const toggle = (key: "reviews" | "questions") => setFolded((f) => ({ ...f, [key]: !f[key] }));
  const returnDays = p.store.returnWindowDays;
  return (
    <div className="page pt-3 sm:pt-4">
      <Crumbs items={[{ label: "Home", to: "/" }, ...(p.parentCategory ? [{ label: p.parentCategory.name, to: `/category/${p.parentCategory.slug}` }] : []), { label: p.category.name, to: `/category/${p.category.slug}` }, { label: p.name }]} />
      {blocked && <Note tone="warn" className="mb-3" action={p.isOwner ? <LinkButton size="sm" to={`/seller/products/${p.id}`}>Edit listing</LinkButton> : undefined}>{blocked}</Note>}
      <div className="grid gap-x-6 gap-y-5 md:grid-cols-2 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-x-8">
        <Gallery p={p} active={v.image} />
        <div className="min-w-0">
          {p.brand && <Link to={`/brand/${p.brand.slug}`} className="font-medium text-brand hover:underline">{p.brand.name}</Link>}
          <h1 className="mt-0.5 text-xl leading-snug [overflow-wrap:anywhere] sm:text-2xl">{p.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1"><a href="#reviews"><Stars value={p.ratingAvg} count={p.ratingCount} /></a>{p.modelNumber && <span className="font-mono text-sm text-muted">{p.modelNumber}</span>}{p.condition !== "new" && <Badge tone="copper">{CONDITION_LABEL[p.condition]}</Badge>}</div>
          {p.summary && <p className="mt-2 max-w-[60ch] text-sm text-muted sm:text-[0.95rem]">{p.summary}</p>}
          <div className="mt-3"><Price price={v.price} listPrice={v.listPrice} discount={discount} large /></div>
          {p.variants.length > 1 && (
            <fieldset className="mt-3.5"><legend className="mb-1.5 text-sm font-medium">Option: <span className="font-normal">{v.name || v.sku}</span></legend>
              <div className="flex flex-wrap gap-1.5">{p.variants.map((o) => <button key={o.id} type="button" aria-pressed={o.id === v.id} onClick={() => { setVariantId(o.id); setQty((q) => Math.min(q, Math.max(1, o.stock))); }} className={cx("min-h-9 rounded-ctl border px-3 py-1 text-left text-sm", o.id === v.id ? "border-brand bg-brand-soft ring-1 ring-brand" : "border-line-strong bg-surface hover:bg-sunken", o.stock <= 0 && "text-muted")}><span className={cx("block font-medium", o.stock <= 0 && "line-through")}>{o.name || o.sku}</span><span className="text-sm text-muted">{o.stock > 0 ? money(o.price) : "Out of stock"}</span></button>)}</div>
            </fieldset>
          )}
          <p className={cx("mt-3 text-sm font-medium", gone ? "text-danger" : v.stock <= 5 ? "text-copper" : "text-brand")}>{gone ? "Out of stock" : v.stock <= 5 ? `Only ${v.stock} left` : "In stock"}</p>
          {!p.isOwner && !blocked && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Quantity value={qty} max={v.stock} onChange={setQty} disabled={gone} />
              <Button tone="primary" icon={ShoppingCart} busy={busy} disabled={gone} onClick={() => void add(v.id, qty)} className="flex-1 sm:flex-none sm:px-6">Add to cart</Button>
              <Button disabled={gone || busy} onClick={() => void add(v.id, qty, () => navigate("/checkout"))} className="flex-1 sm:flex-none">Buy now</Button>
              <WishButton productId={p.id} wished={p.wished} withLabel className={buttonClass("quiet", "md", "max-sm:flex-1")} />
              <ShareProduct p={p} />
            </div>
          )}
          {p.isOwner && !blocked && <div className="mt-2 flex flex-wrap gap-2"><LinkButton to={`/seller/products/${p.id}`}>Edit your listing</LinkButton><ShareProduct p={p} /></div>}

          <div className="box mt-4 divide-y [&>*]:p-3 sm:[&>*]:p-3.5">
            <Delivery p={p} />
            <ul className="space-y-1.5 text-sm">
              <li className="flex gap-2.5"><Banknote className="mt-0.5 size-4.5 shrink-0 text-muted" aria-hidden />Cash on delivery available</li>
              <li className="flex gap-2.5"><ArrowLeftRight className="mt-0.5 size-4.5 shrink-0 text-muted" aria-hidden />{p.isReturnable && returnDays > 0 ? `Return within ${count(returnDays, "day")} of delivery` : "This item cannot be returned"}</li>
              {p.warranty && <li className="flex gap-2.5"><ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-muted" aria-hidden />{p.warranty}</li>}
            </ul>
            <div>
              <div className="flex items-center gap-2.5"><StoreLogo src={p.store.logo} name={p.store.name} className="size-10 shrink-0 text-base" /><div className="min-w-0 flex-1"><p className="flex items-center gap-1.5 font-semibold"><Link to={`/store/${p.store.slug}`} className="truncate hover:underline">{p.store.name}</Link>{p.store.isBusinessVerified && <BadgeCheck className="size-4 shrink-0 text-brand" aria-label="Verified business" />}</p><p className="text-sm text-muted">{p.store.district}, {p.store.completedOrders ? count(p.store.completedOrders, "completed order") : "new on this site"}</p></div><span className="text-right text-sm">{p.store.ratingCount > 0 ? <Stars value={p.store.ratingAvg} count={p.store.ratingCount} /> : <span className="text-muted">{TIER_LABEL[p.store.tier] ?? ""}</span>}</span></div>
              {!p.isOwner && <div className="mt-2.5 flex flex-wrap gap-2"><LinkButton size="sm" to={`/store/${p.store.slug}`}>Visit store</LinkButton><MessageSeller size="sm" storeId={p.store.id} storeName={p.store.name} productId={p.id} /></div>}
            </div>
          </div>
          {!p.isOwner && <ReportButton targetType="product" targetId={p.id} label="Report this listing" className="mt-1.5" />}
        </div>
      </div>

      <div className="mt-8 grid gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section aria-labelledby="about"><h2 id="about" className="mb-2 text-lg">About this item</h2>{p.condition !== "new" && p.conditionNote && <Note className="mb-3" title={`Condition: ${CONDITION_LABEL[p.condition]}`}>{p.conditionNote}</Note>}{p.description ? <Prose text={p.description} /> : <p className="text-muted">The seller has not written a description.</p>}</section>
        <section aria-labelledby="specs" className="min-w-0">
          <h2 id="specs" className="mb-2 text-lg">Specifications</h2>
          <table className="w-full border-y text-sm"><tbody className="divide-y">{[["SKU", v.sku], ["Model", p.modelNumber], ...p.specs.map((s) => [s.label, `${s.value}${s.unit ? ` ${s.unit}` : ""}`])].filter(([, x]) => x).map(([k, x]) => <tr key={k}><th scope="row" className="w-2/5 py-1.5 pr-4 text-left align-top font-normal text-muted">{k}</th><td className="py-1.5 font-mono text-sm [overflow-wrap:anywhere]">{x}</td></tr>)}</tbody></table>
          {(p.datasheetUrl || p.documentationUrl) && <div className="mt-3 flex flex-wrap gap-2">{p.datasheetUrl && <a href={p.datasheetUrl} target="_blank" rel="noopener nofollow" className={buttonClass("plain", "sm")}><FileText className="size-4" aria-hidden />Datasheet</a>}{p.documentationUrl && <a href={p.documentationUrl} target="_blank" rel="noopener nofollow" className={buttonClass("plain", "sm")}><FileText className="size-4" aria-hidden />Documentation</a>}</div>}
        </section>
      </div>
      <section id="reviews" aria-labelledby="reviews-h" className="mt-8">
        <h2 id="reviews-h" className="mb-2.5">
          <button type="button" aria-expanded={!folded.reviews} onClick={() => toggle("reviews")} className="flex w-full items-center justify-between gap-3 text-left text-lg font-medium">
            Reviews
            <ChevronDown className={cx("size-5 text-muted transition-transform", !folded.reviews && "rotate-180")} aria-hidden />
          </button>
        </h2>
        {!folded.reviews && <ProductReviews productId={p.id} average={p.ratingAvg} />}
      </section>
      <section id="questions" aria-labelledby="questions-h" className="mt-8">
        <h2 id="questions-h" className="mb-2.5">
          <button type="button" aria-expanded={!folded.questions} onClick={() => toggle("questions")} className="flex w-full items-center justify-between gap-3 text-left text-lg font-medium">
            Questions
            <ChevronDown className={cx("size-5 text-muted transition-transform", !folded.questions && "rotate-180")} aria-hidden />
          </button>
        </h2>
        {!folded.questions && <Questions p={p} />}
      </section>
      {p.related.length > 0 && <section className="mt-8"><h2 className="mb-3 text-lg">Similar products</h2><ProductGrid items={p.related.slice(0, 10)} /></section>}
      {p.moreFromStore.length > 0 && <section className="mt-8"><h2 className="mb-3 text-lg">More from {p.store.name}</h2><ProductGrid items={p.moreFromStore.slice(0, 5)} /></section>}
    </div>
  );
}

export function Product() {
  const { slug = "" } = useParams();
  const product = useApi<ProductView>(`/products/${slug}`);
  const data = product.data?.slug === slug ? product.data : undefined;
  useTitle(data?.name);
  return <Load of={{ ...product, data }} skeleton={<div className="page grid gap-8 pt-8 md:grid-cols-2"><Skeleton className="aspect-square rounded-box" /><div className="space-y-4"><Skeleton className="h-8 w-4/5" /><Skeleton className="h-5 w-1/3" /><Skeleton className="h-10 w-1/2" /><Skeleton className="h-12 w-full" /><Skeleton className="h-40 w-full" /></div></div>}>{(p) => <View key={p.id} p={p} />}</Load>;
}

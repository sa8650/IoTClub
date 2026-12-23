import { ShoppingCart, Tag, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Photo } from "../../components/bits";
import { useDistrict } from "../../components/shell";
import { Button, cx, Empty, IconButton, LinkButton, Load, Money, Note, PageHead, useAction, useAsk, useForm } from "../../components/ui";
import { api, query } from "../../lib/api";
import { count, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Quote } from "../../lib/types";
import { Quantity } from "./product";

export function Totals({ q, district }: { q: Quote; district: string }) {
  const row = "flex justify-between gap-4";
  return (
    <dl className="space-y-2">
      <div className={row}><dt>Subtotal, {count(q.itemCount, "item")}</dt><dd><Money value={q.subtotal} /></dd></div>
      {q.discount > 0 && <div className={cx(row, "text-brand")}><dt>Coupon {q.coupon?.code}</dt><dd>-{money(q.discount)}</dd></div>}
      <div className={row}><dt>Delivery{district ? ` to ${district}` : ""}</dt><dd>{q.shippingFee === null ? <span className="text-muted">{district ? "Not available" : "Shown at checkout"}</span> : q.shippingFee === 0 ? "Free" : money(q.shippingFee)}</dd></div>
      <div className={cx(row, "border-t pt-3 text-lg font-semibold")}><dt>Total</dt><dd><Money value={q.total} /></dd></div>
      {q.savings > 0 && <p className="text-sm text-muted">You save {money(q.savings)} on regular prices.</p>}
    </dl>
  );
}

export function CouponBox({ q, params, onChange }: { q: Quote; params: string; onChange: (q: Quote) => void }) {
  const form = useForm({ code: "" });
  const [busy, run] = useAction();
  if (q.coupon) return (
    <div>
      <div className="flex items-center justify-between gap-2 rounded-ctl bg-sunken px-3 py-2"><span className="flex min-w-0 items-center gap-2"><Tag className="size-4 shrink-0" aria-hidden /><span className="truncate font-mono text-sm">{q.coupon.code}</span></span><Button size="sm" tone="quiet" busy={busy} onClick={() => void run(async () => onChange(await api.delete<Quote>(`/cart/coupon${params}`)))}>Remove</Button></div>
      {q.coupon.error && <p className="mt-1.5 text-sm text-danger">{q.coupon.error}</p>}
    </div>
  );
  const problem = form.error("code") ?? form.message;
  return (
    <form onSubmit={form.submit(async (v) => { onChange(await api.put<Quote>(`/cart/coupon${params}`, v)); form.reset({ code: "" }); })}>
      <div className="flex gap-2"><input aria-label="Coupon code" aria-invalid={problem ? true : undefined} placeholder="Coupon code" autoCapitalize="characters" value={form.values.code} onChange={(e) => form.set("code", e.target.value.toUpperCase())} className="ctl h-10 min-w-0 font-mono text-sm placeholder:font-sans" /><Button type="submit" busy={form.busy} disabled={!form.values.code.trim()}>Apply</Button></div>
      {problem && <p role="alert" className="mt-1.5 text-sm text-danger">{problem}</p>}
    </form>
  );
}

export function Cart() {
  useTitle("Cart");
  const { bump, session } = useSession();
  const [district] = useDistrict();
  const params = query({ district });
  const cart = useApi<Quote>(`/cart${params}`);
  const [pending, setPending] = useState<string | null>(null);
  const [, run] = useAction();
  const ask = useAsk();
  const navigate = useNavigate();
  const q = cart.data;
  useEffect(() => { if (q && session && session.counts.cart !== q.itemCount) bump("cart", q.itemCount); }, [q?.itemCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (variantId: string, quantity: number) => { setPending(variantId); void run(async () => cart.setData(await api.patch<Quote>(`/cart/items/${variantId}${params}`, { quantity }))).then(() => setPending(null)); };
  return (
    <div className="page pt-6">
      <PageHead title="Cart" />
      <Load of={cart}>
        {(d) => d.lines.length === 0 ? <Empty icon={ShoppingCart} title="Your cart is empty" action={<LinkButton to="/products" tone="primary">Browse products</LinkButton>}>Items you add stay here on this device{session?.user ? " and in your account" : ""}.</Empty> : (
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="min-w-0">
              <div className="mb-3 flex items-center justify-between gap-3"><p>From <Link to={`/store/${d.store!.slug}`} className="font-semibold hover:underline">{d.store!.name}</Link></p><button type="button" onClick={async () => { if ((await ask({ title: "Empty your cart?", confirm: "Empty cart", danger: true })) !== null) await run(async () => cart.setData(await api.delete<Quote>("/cart"))); await cart.reload(); }} className="min-h-9 text-sm text-muted hover:text-ink hover:underline">Empty cart</button></div>
              {d.issues.length > 0 && <Note tone="warn" className="mb-4" title="Fix this before checkout"><ul>{d.issues.map((i) => <li key={i}>{i}</li>)}</ul></Note>}
              <ul className="box divide-y">
                {d.lines.map((l) => (
                  <li key={l.variantId} className={cx("flex gap-4 p-4", pending === l.variantId && "opacity-60")}>
                    <Link to={`/product/${l.slug}`} className="shrink-0" tabIndex={-1} aria-hidden><Photo src={l.image} alt="" contain className="size-20 rounded-ctl border sm:size-24" /></Link>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><Link to={`/product/${l.slug}`} className="line-clamp-2 font-medium hover:underline">{l.name}</Link>{l.variantName && <p className="text-sm text-muted">{l.variantName}</p>}</div><IconButton label={`Remove ${l.name}`} icon={Trash2} className="-mt-2 -mr-2 text-muted" onClick={() => change(l.variantId, 0)} /></div>
                      {l.issue && <p className="text-sm text-danger">{l.issue}</p>}
                      <div className="mt-auto flex flex-wrap items-center justify-between gap-3"><Quantity label={`Quantity of ${l.name}`} value={l.quantity} max={Math.max(l.available, 1)} disabled={pending !== null} onChange={(n) => change(l.variantId, n)} /><p className="text-right"><span className="font-semibold">{money(l.lineTotal)}</span>{l.quantity > 1 && <span className="block text-sm text-muted">{money(l.unitPrice)} each</span>}</p></div>
                    </div>
                  </li>
                ))}
              </ul>
              <Link to={`/store/${d.store!.slug}`} className="mt-3 inline-block font-medium text-brand hover:underline">Add more from this store</Link>
            </div>
            <div className="lg:sticky lg:top-32 lg:self-start"><div className="box space-y-5 p-5"><CouponBox q={d} params={params} onChange={cart.setData} /><Totals q={d} district={district} /><Button tone="primary" size="lg" className="w-full" disabled={d.issues.length > 0} onClick={() => navigate("/checkout")}>Go to checkout</Button><p className="text-center text-sm text-muted">Pay cash on delivery or with the store's mobile wallet.</p></div></div>
          </div>
        )}
      </Load>
    </div>
  );
}

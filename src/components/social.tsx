import { Flag, MessageSquare, Star } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { REPORT_REASONS } from "../../shared/domain";
import { api, query } from "../lib/api";
import { date } from "../lib/format";
import { useApi } from "../lib/hooks";
import type { Page, Review } from "../lib/types";
import { useSignInFirst } from "./bits";
import { Button, cx, Dialog, FormError, Load, Pager, Pick, Select, Stars, Textarea, useFilters, useForm, useToast } from "./ui";

export function MessageSeller({ storeId, storeName, productId, invoiceId, size = "md", className }: { storeId: string; storeName: string; productId?: string; invoiceId?: string; size?: "sm" | "md"; className?: string }) {
  const [open, setOpen] = useState(false);
  const signedIn = useSignInFirst();
  const navigate = useNavigate();
  const form = useForm({ body: "" });
  return (
    <>
      <Button size={size} icon={MessageSquare} className={className} onClick={() => { if (signedIn()) setOpen(true); }}>Message seller</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Message ${storeName}`}>
        <form onSubmit={form.submit(async (v) => { const r = await api.post<{ id: string }>("/conversations", { storeId, body: v.body, productId, invoiceId }); setOpen(false); navigate(`/account/messages/${r.id}`); })} className="space-y-4">
          <FormError message={form.message} />
          <Textarea autoFocus label="Your message" rows={5} maxLength={2000} hint="Keep payment and delivery details on this site." {...form.text("body")} />
          <div className="flex justify-end gap-2"><Button tone="quiet" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Send message</Button></div>
        </form>
      </Dialog>
    </>
  );
}

export function ReportButton({ targetType, targetId, label = "Report", className }: { targetType: "product" | "store" | "review" | "question" | "conversation"; targetId: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const signedIn = useSignInFirst();
  const toast = useToast();
  const form = useForm({ reason: "", details: "" });
  return (
    <>
      <button type="button" onClick={() => { if (signedIn()) setOpen(true); }} className={cx("inline-flex min-h-8 items-center gap-1.5 text-sm text-muted hover:text-ink hover:underline", className)}><Flag className="size-3.5" aria-hidden />{label}</button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Report this ${targetType}`}>
        <form onSubmit={form.submit(async (v) => { await api.post("/reports", { targetType, targetId, ...v }); setOpen(false); form.reset({ reason: "", details: "" }); toast("Report sent. Our team will review it."); })} className="space-y-4">
          <FormError message={form.message} />
          <Select label="Reason" placeholder="Choose a reason" options={REPORT_REASONS} {...form.text("reason")} />
          <Textarea label="Details" optional maxLength={1000} {...form.text("details")} />
          <div className="flex justify-end gap-2"><Button tone="quiet" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy} disabled={!form.values.reason}>Send report</Button></div>
        </form>
      </Dialog>
    </>
  );
}

export function Histogram({ rows, average, total }: { rows: { rating: number; n: number }[]; average: number; total: number }) {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
      <div><p className="text-4xl font-semibold">{average.toFixed(1)}</p><p className="text-sm text-muted">{total} verified {total === 1 ? "review" : "reviews"}</p></div>
      <ul className="min-w-56 flex-1 space-y-1">{[5, 4, 3, 2, 1].map((r) => { const n = rows.find((x) => x.rating === r)?.n ?? 0; return <li key={r} className="flex items-center gap-2.5 text-sm"><span className="flex w-7 items-center gap-0.5">{r}<Star className="size-3 fill-star text-star" aria-hidden /></span><span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken"><span className="block h-full bg-star" style={{ width: `${total ? (n / total) * 100 : 0}%` }} /></span><span className="w-8 text-right text-muted">{n}</span></li>; })}</ul>
    </div>
  );
}
export function ReviewItem({ r, showProduct }: { r: Review; showProduct?: boolean }) {
  return (
    <li className="py-5 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><Stars value={r.rating} /><span className="font-medium">{r.author}</span><span className="text-sm text-muted">Verified purchase, {date(r.createdAt)}</span></div>
      {showProduct && r.productName && <p className="mt-1 text-sm text-muted">{r.productName}</p>}
      {r.title && <p className="mt-2 font-medium">{r.title}</p>}
      <p className="mt-1 max-w-[70ch] [overflow-wrap:anywhere] whitespace-pre-line">{r.body}</p>
      {r.images && r.images.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{r.images.map((i) => <a key={i.url} href={i.url} target="_blank" rel="noopener"><img src={i.thumb} alt="Photo from the buyer" loading="lazy" className="size-20 rounded-ctl border object-cover" /></a>)}</div>}
      {r.sellerResponse && <div className="mt-3 max-w-[70ch] border-l-2 border-brand pl-3.5"><p className="text-sm font-medium">Seller's reply</p><p className="whitespace-pre-line text-muted">{r.sellerResponse}</p></div>}
      <ReportButton targetType="review" targetId={r.id} className="mt-1" />
    </li>
  );
}
export function ProductReviews({ productId, average }: { productId: string; average: number }) {
  const { get, set } = useFilters();
  const list = useApi<Page<Review> & { histogram: { rating: number; n: number }[] }>(`/products/${productId}/reviews${query({ sort: get("reviews"), page: get("page") })}`);
  return (
    <Load of={list}>
      {(d) => d.total === 0 ? <p className="text-muted">No reviews yet. Only customers who received this product can write one, from their order page.</p> : (
        <>
          <Histogram rows={d.histogram} average={average} total={d.total} />
          <div className="mt-6 mb-5"><Pick label="Sort reviews" options={{ "": "Newest first", positive: "Highest rating", critical: "Lowest rating" }} value={get("reviews")} onChange={(e) => set({ reviews: e.target.value })} /></div>
          <ul className="divide-y">{d.items.map((r) => <ReviewItem key={r.id} r={r} />)}</ul>
          <Pager page={d.page} pages={d.pages} total={d.total} noun="review" />
        </>
      )}
    </Load>
  );
}

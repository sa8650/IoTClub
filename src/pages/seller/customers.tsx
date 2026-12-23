import { CircleHelp, Star } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { ORDER_STATUS_LABEL, PAYMENT_METHOD_LABEL, type OrderStatus, type PaymentMethod } from "../../../shared/domain";
import { MessageCentre } from "../../components/chat";
import { NoticeList } from "../../components/notices";
import { Histogram, ReportButton } from "../../components/social";
import { Badge, Bars, Button, Empty, FormError, Load, PageHead, Pager, Panel, Stars, Stats, Table, Tabs, Textarea, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, date, money, shortDate } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import type { Page, Review } from "../../lib/types";

export const Messages = () => <MessageCentre side="seller" base="/seller/messages" />;
export const Notifications = () => <NoticeList audience="seller" />;

function Answer({ label, initial = "", send, onClose }: { label: string; initial?: string; send: (text: string) => Promise<unknown>; onClose?: () => void }) {
  const form = useForm({ body: initial });
  const toast = useToast();
  return <form className="mt-3 space-y-2" onSubmit={form.submit(async (v) => { await send(v.body.trim()); toast("Reply published"); onClose?.(); })}><FormError message={form.message} /><Textarea label={label} rows={2} {...form.text("body")} /><div className="flex gap-2"><Button type="submit" size="sm" tone="primary" busy={form.busy} disabled={form.values.body.trim().length < 2}>Publish reply</Button>{onClose && <Button size="sm" tone="quiet" onClick={onClose}>Cancel</Button>}</div></form>;
}

interface Question { id: string; kind: string; body: string; createdAt: number; author: string; productId: string; productName: string; productSlug: string; answer: string | null }
export function Questions() {
  useTitle("Questions");
  const { get, set } = useFilters();
  const list = useApi<Page<Question>>(`/seller/questions${query({ filter: get("filter"), page: get("page") })}`);
  return (
    <div className="max-w-3xl">
      <PageHead title="Questions">Your answers are public on the product page.</PageHead>
      <Tabs label="Filter" value={get("filter")} onChange={(v) => set({ filter: v })} items={[{ value: "", label: "Waiting for an answer" }, { value: "all", label: "All" }]} />
      <Load of={list}>{(d) => d.items.length ? <><ul className="box divide-y">{d.items.map((q) => <li key={q.id} className="p-4"><p className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted"><span className="font-medium text-ink">{q.author.split(" ")[0]}</span> on <Link to={`/product/${q.productSlug}#questions`} className="underline">{q.productName}</Link> {ago(q.createdAt)}{q.kind === "comment" && <Badge>Comment</Badge>}</p><p className="mt-1.5 whitespace-pre-line">{q.body}</p>{q.answer ? <p className="mt-2 border-l-2 border-brand pl-3 text-muted">{q.answer}</p> : <Answer label="Your answer" send={async (body) => { await api.post(`/products/${q.productId}/questions`, { kind: q.kind, body, parentId: q.id }); await list.reload(); }} />}<div className="mt-2"><ReportButton targetType="question" targetId={q.id} /></div></li>)}</ul><Pager page={d.page} pages={d.pages} total={d.total} noun="question" /></> : <Empty icon={CircleHelp} title={get("filter") ? "No questions yet" : "Everything is answered"} />}</Load>
    </div>
  );
}

type SellerReview = Review & { invoiceId: string; orderId: string };
function ReviewRow({ r, reload }: { r: SellerReview; reload: () => Promise<void> }) {
  const [edit, setEdit] = useState(false);
  return (
    <li className="p-4">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><Stars value={r.rating} /><Link to={`/product/${r.productSlug}`} className="font-medium hover:underline">{r.productName}</Link></p>
      <p className="mt-0.5 text-sm text-muted">{r.author.split(" ")[0]}, {date(r.createdAt)}, order <Link to={`/seller/orders/${r.orderId}`} className="font-mono underline">{r.invoiceId}</Link></p>
      {r.title && <p className="mt-2 font-medium">{r.title}</p>}<p className="mt-1 whitespace-pre-line">{r.body}</p>
      {r.sellerResponse && !edit && <p className="mt-2 border-l-2 border-brand pl-3 text-muted">{r.sellerResponse}</p>}
      {edit ? <Answer label="Your reply" initial={r.sellerResponse} onClose={() => setEdit(false)} send={async (body) => { await api.put(`/seller/reviews/${r.id}/response`, { body }); await reload(); }} /> : <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => setEdit(true)}>{r.sellerResponse ? "Edit reply" : "Reply"}</Button><ReportButton targetType="review" targetId={r.id} /></div>}
    </li>
  );
}
export function Reviews() {
  useTitle("Reviews");
  const { get, set } = useFilters();
  const list = useApi<Page<SellerReview> & { histogram: { rating: number; n: number }[] }>(`/seller/reviews${query({ filter: get("filter"), page: get("page") })}`);
  const total = list.data?.histogram.reduce((s, h) => s + h.n, 0) ?? 0;
  const average = total ? list.data!.histogram.reduce((s, h) => s + h.n * h.rating, 0) / total : 0;
  return (
    <div className="max-w-3xl">
      <PageHead title="Reviews">You can reply to every review. Report one only if it breaks the rules.</PageHead>
      {total > 0 && <Panel className="mb-6"><Histogram average={average} total={total} rows={list.data!.histogram} /></Panel>}
      <Tabs label="Filter" value={get("filter")} onChange={(v) => set({ filter: v })} items={[{ value: "", label: "All" }, { value: "unanswered", label: "No reply yet" }, { value: "negative", label: "1 and 2 stars" }]} />
      <Load of={list}>{(d) => d.items.length ? <><ul className="box divide-y">{d.items.map((r) => <ReviewRow key={r.id} r={r} reload={list.reload} />)}</ul><Pager page={d.page} pages={d.pages} total={d.total} noun="review" /></> : <Empty icon={Star} title="No reviews here">Customers can review a product after it is delivered.</Empty>}</Load>
    </div>
  );
}

interface AnalyticsData {
  days: number; summary: Record<string, number>; previous: Record<string, number>; series: { day: number; orders: number; revenue: number }[];
  top: { id: string; name: string; slug: string; units: number; revenue: number; views: number; cartAdds: number }[]; statuses: { status: OrderStatus; n: number }[]; traffic: { views: number; cartAdds: number; orders: number };
  districts: { district: string; n: number; revenue: number }[]; methods: { method: PaymentMethod; n: number }[];
}
const change = (now: number, before: number): string => (!before ? "" : now === before ? "Same as before" : `${Math.abs(Math.round(((now - before) / before) * 100))}% ${now > before ? "more" : "less"} than before`);
export const percent = (part: number, whole: number): string => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "0%");
export function Shares({ rows }: { rows: { label: string; n: number; note?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <p className="text-muted">Nothing in this period.</p>;
  return <ul className="space-y-2.5">{rows.map((r) => <li key={r.label}><div className="flex justify-between gap-3 text-sm"><span>{r.label}</span><span className="text-muted">{r.note ?? r.n}</span></div><div className="mt-1 h-1.5 rounded-full bg-sunken"><div className="h-full rounded-full bg-brand" style={{ width: `${(r.n / max) * 100}%` }} /></div></li>)}</ul>;
}
export function Analytics() {
  useTitle("Analytics");
  const { get, set } = useFilters();
  const range = get("days") || "30";
  const data = useApi<AnalyticsData>(`/seller/analytics?days=${range}`);
  return (
    <div>
      <PageHead title="Analytics" />
      <Tabs label="Period" value={range} onChange={(v) => set({ days: v })} items={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
      <Load of={data}>
        {(d) => {
          const s = d.summary;
          return (
            <div className="space-y-6">
              <Stats items={[{ label: "Sales", value: money(s.sales ?? 0), note: change(s.sales ?? 0, d.previous.sales ?? 0) }, { label: "Orders", value: s.orders ?? 0, note: change(s.orders ?? 0, d.previous.orders ?? 0) }, { label: "Average order", value: money(s.orders ? Math.round((s.sales ?? 0) / Math.max(1, s.orders - (s.cancelled ?? 0))) : 0) }, { label: "Customers", value: s.customers ?? 0 }, { label: "Cancelled", value: s.cancelled ?? 0 }]} />
              <div className="grid gap-6 lg:grid-cols-2"><Panel><Bars label="Sales" data={d.series.map((x) => ({ label: shortDate(x.day), value: x.revenue }))} format={money} /></Panel><Panel><Bars label="Orders" data={d.series.map((x) => ({ label: shortDate(x.day), value: x.orders }))} format={String} /></Panel></div>
              <Stats items={[{ label: "Product views", value: d.traffic.views }, { label: "Added to cart", value: d.traffic.cartAdds, note: `${percent(d.traffic.cartAdds, d.traffic.views)} of views` }, { label: "Ordered", value: d.traffic.orders, note: `${percent(d.traffic.orders, d.traffic.views)} of views` }]} />
              <section><h2 className="mb-3 text-lg">Best products</h2><Table rows={d.top} rowKey={(p) => p.id} to={(p) => `/seller/products/${p.id}`} empty={<Empty icon={Star} title="No views or sales in this period" />} columns={[{ head: "Product", cell: (p) => p.name }, { head: "Sales", right: true, cell: (p) => money(p.revenue) }, { head: "Units", right: true, cell: (p) => p.units }, { head: "Views", right: true, cell: (p) => p.views }, { head: "Added to cart", right: true, cell: (p) => p.cartAdds, wide: true }]} /></section>
              <div className="grid gap-6 md:grid-cols-3"><Panel title="Order status"><Shares rows={d.statuses.map((x) => ({ label: ORDER_STATUS_LABEL[x.status], n: x.n }))} /></Panel><Panel title="Districts"><Shares rows={d.districts.map((x) => ({ label: x.district, n: x.n, note: `${x.n}, ${money(x.revenue)}` }))} /></Panel><Panel title="Payment"><Shares rows={d.methods.map((x) => ({ label: PAYMENT_METHOD_LABEL[x.method], n: x.n }))} /></Panel></div>
            </div>
          );
        }}
      </Load>
    </div>
  );
}

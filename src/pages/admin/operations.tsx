import { ClipboardList, LifeBuoy, MapPinned, Ticket as TicketIcon } from "lucide-react";
import { Link, useParams } from "react-router";
import { ORDER_STATUS_LABEL, PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL, PRE_DISPATCH, TICKET_CATEGORY_LABEL, TICKET_STATUS_LABEL, type OrderStatus, type PaymentMethod, type PaymentStatus } from "../../../shared/domain";
import { humanize, Status } from "../../components/bits";
import { AddressBlock, OrderItems, OrderTotals, PaymentFacts, Proofs, ReturnSummary, ShipmentFacts, Timeline, Tracker } from "../../components/order";
import { Badge, Button, Crumbs, Empty, Facts, FormError, LinkButton, Load, Note, PageHead, Pager, Panel, Pick, SearchBox, Select, Stats, Table, Tabs, Textarea, Tick, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, count, date, dateTime, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { OrderView, Page, Tab, Ticket } from "../../lib/types";
import { TicketThread } from "../account/index";
import { couponState } from "../seller/settings";

// ------------------------------------------------------------------ orders

interface OrderRow { id: string; invoiceId: string; status: OrderStatus; customerName: string; isGuest: number; district: string; total: number; itemCount: number; createdAt: number; storeName: string; storeId: string; paymentMethod: PaymentMethod; paymentStatus: PaymentStatus; reference: string; courierName: string; trackingNumber: string }
export function Orders() {
  useTitle("Orders");
  const { get, set } = useFilters();
  const list = useApi<Page<OrderRow> & { totals: Record<string, number> }>(`/admin/orders${query({ q: get("q"), status: get("status"), paymentStatus: get("paymentStatus"), method: get("method"), page: get("page") })}`);
  const t = list.data?.totals;
  return (
    <div>
      <PageHead title="Orders" />
      {t && <div className="mb-5"><Stats items={[
        { label: "All orders", value: t.orders ?? 0 },
        { label: "Payments to check", value: t.awaiting ?? 0, to: "/admin/orders?paymentStatus=awaiting_verification" },
        { label: "On the way", value: t.inTransit ?? 0 },
        { label: "Failed delivery", value: t.failed ?? 0, to: "/admin/orders?status=delivery_failed", alert: Boolean(t.failed) },
        { label: "Late to send", value: t.late ?? 0, alert: Boolean(t.late) },
      ]} /></div>}
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchBox placeholder="Invoice, store, customer, transaction" />
        <Pick label="Order status" placeholder="Any status" options={ORDER_STATUS_LABEL} value={get("status")} onChange={(e) => set({ status: e.target.value })} />
        <Pick label="Payment method" placeholder="Any payment" options={PAYMENT_METHOD_LABEL} value={get("method")} onChange={(e) => set({ method: e.target.value })} />
        <Pick label="Payment status" placeholder="Any payment status" options={PAYMENT_STATUS_LABEL} value={get("paymentStatus")} onChange={(e) => set({ paymentStatus: e.target.value })} />
      </div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(o) => o.id} to={(o) => `/admin/orders/${o.id}`} empty={<Empty icon={ClipboardList} title="No orders match" />} columns={[
        { head: "Order", cell: (o) => <span className="font-mono whitespace-nowrap">{o.invoiceId}</span> },
        { head: "Store", cell: (o) => o.storeName },
        { head: "Customer", cell: (o) => <>{o.customerName}{Boolean(o.isGuest) && <span className="text-muted"> (guest)</span>}<span className="block text-muted">{o.district}</span></> },
        { head: "Status", cell: (o) => <Status kind="order" value={o.status} /> },
        { head: "Payment", cell: (o) => <>{PAYMENT_METHOD_LABEL[o.paymentMethod]}<span className="block text-muted">{PAYMENT_STATUS_LABEL[o.paymentStatus]}</span></> },
        { head: "Courier", wide: true, cell: (o) => <>{o.courierName}<span className="block font-mono text-xs text-muted">{o.trackingNumber}</span></> },
        { head: "Placed", cell: (o) => <span className="whitespace-nowrap">{ago(o.createdAt)}</span> },
        { head: "Total", right: true, cell: (o) => money(o.total) },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="order" /></>}</Load>
    </div>
  );
}
export function OrderDetail() {
  const { id = "" } = useParams();
  const order = useApi<OrderView>(`/admin/orders/${id}`);
  const { can } = useSession();
  const [busy, run] = useAction();
  const ask = useAsk();
  useTitle(order.data ? `Order ${order.data.invoiceId}` : "Order");
  const file = (kind: "proof" | "return", fileId: string) => `/api/admin/orders/${id}/files/${kind}/${fileId}`;
  const cancel = async () => {
    const note = await ask({ title: "Cancel this order?", body: "Customer and seller are told. The stock goes back on sale.", confirm: "Cancel order", danger: true, input: { label: "Reason", required: true, min: 5 } });
    if (note === null) return;
    await run(() => api.post(`/admin/orders/${id}/cancel`, { note }));
    await order.reload();
  };
  return (
    <Load of={{ ...order, data: order.data?.id === id ? order.data : undefined }}>
      {(o) => (
        <div className="max-w-6xl">
          <Crumbs items={[{ label: "Orders", to: "/admin/orders" }, { label: o.invoiceId }]} />
          <PageHead title={<span className="font-mono whitespace-nowrap">{o.invoiceId}</span>} action={can("orders.manage") && PRE_DISPATCH.includes(o.status) && <Button tone="danger" busy={busy} onClick={() => void cancel()}>Cancel order</Button>}>Placed {dateTime(o.createdAt)} from <Link className="font-medium text-ink hover:underline" to={`/admin/stores/${o.store.id}`}>{o.store.name}</Link></PageHead>
          <Panel className="mb-6"><Tracker o={o} /></Panel>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-6">
              <Panel title="Items"><OrderItems o={o} /><div className="mt-5 border-t pt-4"><OrderTotals o={o} /></div></Panel>
              {o.returns.length > 0 && <Panel title="Returns"><ul className="divide-y">{o.returns.map((r) => <ReturnSummary key={r.id} o={o} r={r}>{Boolean(r.hasEvidence) && <a href={file("return", r.id)} target="_blank" rel="noopener" className="text-brand underline">Customer's file</a>}</ReturnSummary>)}</ul></Panel>}
              <Panel title="Payment"><PaymentFacts o={o} />{o.payment.events.length > 0 && <ol className="mt-4 space-y-1.5 border-t pt-4 text-sm">{o.payment.events.map((e, i) => <li key={i}>{PAYMENT_STATUS_LABEL[e.toStatus]}{e.note && `: ${e.note}`} <span className="text-muted">{humanize(e.actorType)}, {dateTime(e.createdAt)}</span></li>)}</ol>}</Panel>
              <Proofs o={o} href={(p) => file("proof", p)} />
            </div>
            <div className="min-w-0 space-y-6">
              <Panel title="Delivery"><AddressBlock o={o} />{o.customer.email && <p className="mt-2">{o.customer.email}</p>}<div className="mt-4 empty:hidden"><ShipmentFacts o={o} /></div></Panel>
              <Panel title="History"><Timeline o={o} /></Panel>
            </div>
          </div>
        </div>
      )}
    </Load>
  );
}

interface CoverageRow { id: string; name: string; slug: string; zones: number; nationwide: number; districts: number; minFee: number | null; maxFee: number | null }
export function Coverage() {
  useTitle("Delivery coverage");
  const data = useApi<CoverageRow[]>("/admin/shipping/coverage");
  const { can } = useSession();
  return (
    <div className="max-w-5xl">
      <PageHead title="Delivery coverage">Where each approved store delivers. A store without a delivery area cannot take orders.</PageHead>
      <Load of={data}>{(rows) => <Table rows={rows} rowKey={(r) => r.id} to={can("sellers.view") ? (r) => `/admin/stores/${r.id}` : undefined} empty={<Empty icon={MapPinned} title="No approved stores yet" />} columns={[
        { head: "Store", cell: (r) => r.name },
        { head: "Coverage", cell: (r) => (!r.zones ? <Badge tone="danger">None</Badge> : r.nationwide ? <Badge tone="good">All of Bangladesh</Badge> : count(r.districts, "district")) },
        { head: "Areas", right: true, cell: (r) => r.zones },
        { head: "Fee", right: true, cell: (r) => (r.minFee === null ? "" : r.minFee === r.maxFee ? money(r.minFee) : `${money(r.minFee)} to ${money(r.maxFee ?? 0)}`) },
      ]} />}</Load>
    </div>
  );
}

// ----------------------------------------------------------------- coupons

interface CouponRow { id: string; code: string; description: string; kind: string; percentOff: number | null; amountOff: number | null; minOrder: number; maxDiscount: number | null; startsAt: number | null; endsAt: number | null; usageLimit: number | null; usedCount: number; isActive: number; disabledByAdmin: number; disabledReason: string; storeName: string; totalDiscount: number }
export function Coupons() {
  useTitle("Coupons");
  const { get, set } = useFilters();
  const list = useApi<Page<CouponRow>>(`/admin/coupons${query({ q: get("q"), status: get("status"), page: get("page") })}`);
  const [busy, run] = useAction();
  const ask = useAsk();
  const toggle = async (k: CouponRow) => {
    const reason = k.disabledByAdmin ? "" : await ask({ title: `Stop coupon ${k.code}?`, body: "Customers can no longer use it. The seller sees the reason.", confirm: "Stop coupon", danger: true, input: { label: "Reason", required: true, min: 5 } });
    if (reason === null) return;
    await run(() => api.post(`/admin/coupons/${k.id}/status`, { disabled: !k.disabledByAdmin, reason }));
    await list.reload();
  };
  return (
    <div>
      <PageHead title="Coupons">Sellers create and pay for their own coupons. Stop one only when it is misused.</PageHead>
      <div className="mb-4 flex flex-wrap gap-2"><SearchBox placeholder="Code or store" /><Pick label="Status" placeholder="Any status" options={{ active: "Active", disabled: "Stopped by us" }} value={get("status")} onChange={(e) => set({ status: e.target.value })} /></div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(k) => k.id} empty={<Empty icon={TicketIcon} title="No coupons match" />} columns={[
        { head: "Code", cell: (k) => <><span className="font-mono">{k.code}</span><span className="block text-sm font-normal text-muted">{k.storeName}</span></> },
        { head: "Discount", cell: (k) => <>{k.kind === "percent" ? `${k.percentOff}%` : money(k.amountOff ?? 0)}{k.minOrder > 0 && <span className="block text-muted">From {money(k.minOrder)}</span>}</> },
        { head: "Status", cell: (k) => { const [label, tone] = couponState(k); return <><Badge tone={tone}>{k.disabledByAdmin ? "Stopped by us" : label}</Badge>{Boolean(k.disabledByAdmin) && k.disabledReason && <span className="mt-1 block text-sm text-muted">{k.disabledReason}</span>}</>; } },
        { head: "Ends", wide: true, cell: (k) => date(k.endsAt) },
        { head: "Used", right: true, cell: (k) => k.usedCount },
        { head: "Given away", right: true, cell: (k) => money(k.totalDiscount) },
        { head: "", right: true, cell: (k) => <Button size="sm" disabled={busy} onClick={() => void toggle(k)}>{k.disabledByAdmin ? "Allow again" : "Stop"}</Button> },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="coupon" /></>}</Load>
    </div>
  );
}

// ----------------------------------------------------------------- support

const PRIORITY: Record<string, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };
const OUTCOME = { none: "Not decided", seller_fault: "Seller at fault", customer_fault: "Customer at fault", no_fault: "Nobody at fault" };
export function SupportQueue() {
  useTitle("Support");
  const { get, set } = useFilters();
  const list = useApi<Page<Ticket> & { tabs: Tab[] }>(`/admin/support${query({ q: get("q"), status: get("status"), category: get("category"), mine: get("mine"), page: get("page") })}`);
  const tabs = list.data?.tabs ?? [];
  const n = (status: string) => tabs.find((t) => t.status === status)?.n ?? 0;
  const active = tabs.filter((t) => t.status !== "resolved" && t.status !== "closed").reduce((sum, t) => sum + t.n, 0);
  return (
    <div>
      <PageHead title="Support" />
      <Tabs label="Status" value={get("status")} onChange={(v) => set({ status: v })} items={[{ value: "", label: "Not finished", count: active }, { value: "open", label: "New", count: n("open") }, { value: "waiting_customer", label: "Waiting for customer", count: n("waiting_customer") }, { value: "waiting_seller", label: "Waiting for seller", count: n("waiting_seller") }, { value: "resolved", label: "Resolved" }, { value: "all", label: "All" }]} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox placeholder="Number, subject or email" />
        <Pick label="Topic" placeholder="Any topic" options={TICKET_CATEGORY_LABEL} value={get("category")} onChange={(e) => set({ category: e.target.value })} />
        <Pick label="Assigned" placeholder="Everyone's" options={{ "1": "Assigned to me" }} value={get("mine")} onChange={(e) => set({ mine: e.target.value })} />
      </div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(x) => x.id} to={(x) => `/admin/support/${x.id}`} empty={<Empty icon={LifeBuoy} title="No requests here" />} columns={[
        { head: "Subject", cell: (x) => <>{x.subject}<span className="block text-sm font-normal text-muted"><span className="font-mono">{x.number}</span>, {x.contactName}</span></> },
        { head: "Topic", cell: (x) => TICKET_CATEGORY_LABEL[x.category] },
        { head: "Status", cell: (x) => <Status kind="ticket" value={x.status} /> },
        { head: "Priority", cell: (x) => <Badge tone={x.priority === "urgent" ? "danger" : x.priority === "high" ? "warn" : "neutral"}>{PRIORITY[x.priority]}</Badge> },
        { head: "Store", wide: true, cell: (x) => x.storeName ?? "" },
        { head: "Assigned to", wide: true, cell: (x) => x.assignee ?? "Nobody" },
        { head: "Updated", cell: (x) => <span className="whitespace-nowrap">{ago(x.updatedAt)}</span> },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="request" /></>}</Load>
    </div>
  );
}

interface FullTicket extends Ticket { contactEmail: string; storeId: string | null; userId: string | null; returnId?: string | null; assignedTo: string | null; resolution: string; staff: { id: string; name: string }[] }
function Reply({ t, done }: { t: FullTicket; done: () => Promise<void> }) {
  const form = useForm({ body: "", isInternal: false, nextStatus: "waiting_customer" });
  const internal = form.values.isInternal;
  return (
    <form className="mt-6 space-y-3" onSubmit={form.submit(async (v) => { await api.post(`/admin/support/${t.id}/messages`, v); form.reset({ ...v, body: "" }); await done(); })}>
      <FormError message={form.message} />
      <Textarea label={internal ? "Internal note" : "Reply"} rows={5} className={internal ? "bg-warn-soft!" : undefined} {...form.text("body")} />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Tick checked={internal} onChange={(e) => form.set("isInternal", e.target.checked)}>Only for the team</Tick>
        {!internal && <Pick label="Status after sending" options={{ waiting_customer: "Then wait for the customer", ...(t.storeId ? { waiting_seller: "Then wait for the seller" } : {}), in_progress: "Keep working on it" }} value={form.values.nextStatus} onChange={(e) => form.set("nextStatus", e.target.value)} />}
        <Button type="submit" tone="primary" busy={form.busy} disabled={form.values.body.trim().length < 2}>{internal ? "Save note" : "Send reply"}</Button>
      </div>
    </form>
  );
}
function Handling({ t, done }: { t: FullTicket; done: () => Promise<void> }) {
  const form = useForm({ status: t.status as string, priority: t.priority, assignedTo: t.assignedTo ?? "", outcome: t.outcome, resolution: t.resolution });
  const toast = useToast();
  const v = form.values;
  const dispute = t.category === "return_dispute";
  const closing = v.status === "resolved" || v.status === "closed";
  return (
    <Panel title="Handling">
      <form className="space-y-4" onSubmit={form.submit(async (x) => {
        await api.patch(`/admin/support/${t.id}`, { status: x.status, priority: x.priority, assignedTo: x.assignedTo || null, outcome: x.outcome, resolution: x.resolution === t.resolution ? "" : x.resolution });
        toast("Request updated");
        await done();
      })}>
        <FormError message={form.message} />
        <Select label="Status" options={TICKET_STATUS_LABEL} {...form.text("status")} />
        <Select label="Priority" options={PRIORITY} {...form.text("priority")} />
        <Select label="Assigned to" optional placeholder="Nobody" options={t.staff.map((s) => ({ value: s.id, label: s.name }))} {...form.text("assignedTo")} />
        {t.storeId && <Select label="Outcome" options={OUTCOME} hint={dispute ? "Decides the return when you resolve the request. Seller at fault accepts the return, anything else refuses it." : "Seller at fault lowers the store score."} {...form.text("outcome")} />}
        {closing && <Textarea label="Resolution" optional hint="Sent to the customer." {...form.text("resolution")} />}
        <Button type="submit" busy={form.busy} disabled={dispute && closing && v.outcome === "none"}>Save</Button>
      </form>
    </Panel>
  );
}
export function SupportDetail() {
  const { id = "" } = useParams();
  const ticket = useApi<FullTicket>(`/admin/support/${id}`);
  const { can } = useSession();
  useTitle(ticket.data?.subject ?? "Support");
  return (
    <Load of={{ ...ticket, data: ticket.data?.id === id ? ticket.data : undefined }}>
      {(t) => (
        <div className="max-w-6xl">
          <Crumbs items={[{ label: "Support", to: "/admin/support" }, { label: t.number }]} />
          <PageHead title={t.subject}><Status kind="ticket" value={t.status} /></PageHead>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              {t.resolution && <Note tone="good" className="mb-5" title="Resolution">{t.resolution}</Note>}
              <TicketThread messages={t.messages ?? []} />
              <Reply t={t} done={ticket.reload} />
            </div>
            <div className="min-w-0 space-y-6">
              <Panel title="About">
                <Facts className="sm:grid-cols-1!" items={[
                  ["From", t.userId && can("customers.view") ? <Link key="c" to={`/admin/customers/${t.userId}`} className="underline">{t.contactName}</Link> : `${t.contactName}${t.userId ? "" : " (guest)"}`],
                  ["Email", <a key="e" href={`mailto:${t.contactEmail}`} className="underline">{t.contactEmail}</a>],
                  ["Topic", TICKET_CATEGORY_LABEL[t.category]],
                  ["Store", t.storeId && <Link key="s" to={`/admin/stores/${t.storeId}`} className="underline">{t.storeName}</Link>],
                  ["Order", t.orderId && <Link key="o" to={`/admin/orders/${t.orderId}`} className="font-mono underline">{t.invoiceId}</Link>],
                  ["Sent", dateTime(t.createdAt)],
                ]} />
                {t.category === "return_dispute" && t.orderId && <LinkButton size="sm" className="mt-4" to={`/admin/orders/${t.orderId}`}>See the return and its files</LinkButton>}
              </Panel>
              <Handling key={t.updatedAt} t={t} done={ticket.reload} />
            </div>
          </div>
        </div>
      )}
    </Load>
  );
}

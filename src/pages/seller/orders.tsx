import { ClipboardList } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { ORDER_STATUS_LABEL, PAYMENT_METHOD_LABEL, PRE_DISPATCH, SELLER_CANCEL_REASONS, type OrderStatus, type PaymentMethod, type PaymentStatus } from "../../../shared/domain";
import { districtOptions, ImagePicker, Status } from "../../components/bits";
import { AddressBlock, InvoicePaper, OrderItems, OrderTotals, PaymentFacts, PrintButton, Proofs, ReturnSummary, ShipmentFacts, Timeline, Tracker } from "../../components/order";
import { Badge, Button, Crumbs, Dialog, Empty, FormError, Input, LinkButton, Load, Note, PageHead, Pager, Panel, Pick, SearchBox, Select, Table, Tabs, Textarea, Tick, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, count, date, fromMinor, money, toMinor } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { OrderView, Page, ReturnRequest } from "../../lib/types";

interface Row { id: string; invoiceId: string; status: OrderStatus; isNew: number; customerName: string; district: string; area: string; total: number; itemCount: number; service: string; createdAt: number; cancelRequestedAt: number | null; paymentMethod: PaymentMethod; paymentStatus: PaymentStatus; courierName: string; trackingNumber: string; firstItem: string; image: string | null }
const GROUPS: [string, string][] = [["", "All"], ["new", "New"], ["preparing", "Preparing"], ["dispatch", "Ready to send"], ["transit", "On the way"], ["failed", "Failed delivery"], ["delivered", "Delivered"], ["closed", "Cancelled"], ["payment", "Check payment"], ["returns", "Returns"], ["cancel_requests", "Cancel requests"]];

export function Orders() {
  useTitle("Orders");
  const { get, set } = useFilters();
  const list = useApi<Page<Row> & { counts: Record<string, number> }>(`/seller/orders${query({ group: get("group"), q: get("q"), method: get("method"), district: get("district"), page: get("page") })}`);
  const counts = list.data?.counts;
  return (
    <div>
      <PageHead title="Orders" />
      <Tabs label="Order group" value={get("group")} onChange={(v) => set({ group: v })} items={GROUPS.filter(([k]) => !["payment", "returns", "cancel_requests", "failed"].includes(k) || counts?.[k] || get("group") === k).map(([value, label]) => ({ value, label, count: value ? counts?.[value] : counts?.total }))} />
      <div className="mb-4 flex flex-wrap gap-2"><SearchBox placeholder="Invoice, name or phone" /><Pick label="Payment method" placeholder="Any payment" options={PAYMENT_METHOD_LABEL} value={get("method")} onChange={(e) => set({ method: e.target.value })} /><Pick label="District" placeholder="Any district" options={districtOptions} value={get("district")} onChange={(e) => set({ district: e.target.value })} /></div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(o) => o.id} to={(o) => `/seller/orders/${o.id}`} empty={<Empty icon={ClipboardList} title="No orders here" />} columns={[
        { head: "Order", cell: (o) => <span className="block"><span className="font-mono whitespace-nowrap">{o.invoiceId}</span>{Boolean(o.isNew) && <Badge tone="copper" className="ml-2">New</Badge>}<span className="block max-w-64 truncate text-sm font-normal text-muted">{o.firstItem}{o.itemCount > 1 && ` and ${o.itemCount - 1} more`}</span></span> },
        { head: "Customer", cell: (o) => <>{o.customerName}<span className="block text-muted">{o.area}, {o.district}</span></> },
        { head: "Status", cell: (o) => <><Status kind="order" value={o.status} />{o.cancelRequestedAt && !["cancelled"].includes(o.status) && <span className="mt-1 block text-sm text-danger">Wants to cancel</span>}</> },
        { head: "Payment", cell: (o) => <>{PAYMENT_METHOD_LABEL[o.paymentMethod]}{o.paymentStatus === "awaiting_verification" && <span className="block text-copper">Check payment</span>}</> },
        { head: "Placed", wide: true, cell: (o) => <span className="whitespace-nowrap">{ago(o.createdAt)}</span> }, { head: "Total", right: true, cell: (o) => money(o.total) },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="order" /></>}</Load>
    </div>
  );
}

type Update = (o: OrderView) => void;
const NEXT_LABEL: Partial<Record<OrderStatus, string>> = { confirmed: "Confirm order", processing: "Start preparing", packed: "Mark as packed", ready_for_dispatch: "Ready to send", shipped: "Mark as sent", in_transit: "In transit", out_for_delivery: "Out for delivery", delivered: "Mark as delivered", delivery_failed: "Delivery failed", returned: "Parcel came back" };

function NextStep({ o, update }: { o: OrderView; update: Update }) {
  const [busy, run] = useAction();
  const ask = useAsk();
  const [first, ...others] = o.nextStatuses;
  const unpaid = o.payment.method !== "cod" && o.payment.status !== "verified";
  if (!first) return null;
  const go = async (status: OrderStatus) => {
    let note = "";
    if (["delivery_failed", "returned", "delivered"].includes(status)) {
      const answer = await ask({ title: NEXT_LABEL[status] ?? ORDER_STATUS_LABEL[status], body: status === "delivered" ? `The customer is told that the order arrived, and the return period starts.${o.payment.method === "cod" ? " Record the cash separately under Payment." : ""}` : "The customer sees this note.", confirm: NEXT_LABEL[status] ?? "Continue", input: { label: status === "delivered" ? "Note (optional)" : "What happened?", required: status === "delivery_failed", min: status === "delivery_failed" ? 3 : undefined } });
      if (answer === null) return;
      note = answer;
    }
    await run(async () => update(await api.post<OrderView>(`/seller/orders/${o.id}/status`, { status, note })), `${ORDER_STATUS_LABEL[status]}. The customer was told.`);
  };
  return (
    <div className="mt-5 border-t pt-4">
      {unpaid && PRE_DISPATCH.includes(o.status) && <p className="mb-3 text-sm text-copper">The payment is not confirmed yet. Check it before you send the parcel.</p>}
      <div className="flex flex-wrap gap-2"><Button tone="primary" busy={busy} onClick={() => void go(first)}>{NEXT_LABEL[first] ?? ORDER_STATUS_LABEL[first]}</Button>{others.map((s) => <Button key={s} disabled={busy} onClick={() => void go(s)}>{NEXT_LABEL[s] ?? ORDER_STATUS_LABEL[s]}</Button>)}</div>
    </div>
  );
}
function CancelDialog({ o, update }: { o: OrderView; update: Update }) {
  const [open, setOpen] = useState(false);
  const form = useForm({ reasonCode: "", note: "" });
  if (!PRE_DISPATCH.includes(o.status)) return null;
  const fault = SELLER_CANCEL_REASONS[form.values.reasonCode]?.fault === "seller";
  return <><Button onClick={() => setOpen(true)}>Cancel order</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="Cancel this order"><form className="space-y-4" onSubmit={form.submit(async (v) => { update(await api.post<OrderView>(`/seller/orders/${o.id}/cancel`, v)); setOpen(false); })}>
      <FormError message={form.message} /><p className="text-muted">The stock goes back on sale and the customer is told.{o.payment.status === "verified" && " The customer has paid, so send the money back and record the refund."}</p>
      <Select label="Reason" placeholder="Choose a reason" options={Object.entries(SELLER_CANCEL_REASONS).map(([value, r]) => ({ value, label: r.label }))} {...form.text("reasonCode")} />{fault && <Note tone="warn">Cancellations for this reason lower your store score.</Note>}<Textarea label="Note to the customer" optional rows={2} {...form.text("note")} />
      <div className="flex justify-end gap-2"><Button tone="quiet" onClick={() => setOpen(false)}>Keep order</Button><Button type="submit" tone="danger" busy={form.busy}>Cancel order</Button></div></form></Dialog></>;
}
function CancelRequest({ o, update }: { o: OrderView; update: Update }) {
  const [busy, run] = useAction();
  const ask = useAsk();
  if (!o.cancelRequestedAt || !PRE_DISPATCH.includes(o.status)) return null;
  return <Note tone="warn" className="mb-6" title="The customer wants to cancel" action={<div className="flex gap-2"><Button size="sm" tone="primary" busy={busy} onClick={() => void run(async () => update(await api.post<OrderView>(`/seller/orders/${o.id}/cancel`, { reasonCode: "customer_request" })), "Order cancelled")}>Cancel order</Button><Button size="sm" disabled={busy} onClick={async () => { const note = await ask({ title: "Decline the request", confirm: "Decline", input: { label: "Why can the order not be stopped?", required: true, min: 5 } }); if (note !== null) await run(async () => update(await api.post<OrderView>(`/seller/orders/${o.id}/decline-cancellation`, { note }))); }}>Decline</Button></div>}>{o.cancelRequestReason || "No reason given."} Accepting does not affect your score.</Note>;
}
const PAY_LABEL: Partial<Record<PaymentStatus, string>> = { verified: "Payment received", failed: "Not received", refunded: "Record full refund", cod_collected: "Cash collected" };
function PaymentPanel({ o, update }: { o: OrderView; update: Update }) {
  const [busy, run] = useAction();
  const ask = useAsk();
  const allowed = o.nextPaymentStatuses.filter((s) => PAY_LABEL[s]);
  const change = async (status: PaymentStatus) => {
    const bodies: Partial<Record<PaymentStatus, string>> = { verified: `Check your ${PAYMENT_METHOD_LABEL[o.payment.method]} account first. ${money(o.total)} must have arrived${o.payment.reference ? ` with transaction ID ${o.payment.reference}` : ""}.`, failed: "The customer is asked to check the transaction ID and send it again.", refunded: `Send ${money(o.payment.amount - o.payment.refunded)} back to the customer first. This only records it.`, cod_collected: `You received ${money(o.total)} in cash from the courier.` };
    const note = await ask({ title: PAY_LABEL[status]!, body: bodies[status], confirm: PAY_LABEL[status]!, input: { label: status === "failed" ? "What is wrong?" : "Note (optional)", required: status === "failed", min: status === "failed" ? 3 : undefined } });
    if (note !== null) await run(async () => update(await api.post<OrderView>(`/seller/orders/${o.id}/payment`, { status, note })));
  };
  const advance = o.payment.advance;
  const advanceDue = (advance?.minor ?? 0) > 0 && ["pending", "awaiting_verification"].includes(advance!.status);
  const decideAdvance = async (decision: "verified" | "failed") => {
    const note = await ask({
      title: decision === "verified" ? "Confirm the advance payment" : "Advance not received",
      body: decision === "verified"
        ? `Confirm that ${money(advance!.minor)} arrived in your ${PAYMENT_METHOD_LABEL[advance!.method as PaymentMethod] ?? "wallet"} account. The customer is told at once and you can accept the order.`
        : "The customer is asked to send the transaction ID again.",
      confirm: decision === "verified" ? "Advance received" : "Not received",
      input: { label: decision === "failed" ? "What is wrong?" : "Note (optional)", required: decision === "failed", min: decision === "failed" ? 3 : undefined },
    });
    if (note !== null) await run(async () => update(await api.post<OrderView>(`/seller/orders/${o.id}/advance`, { decision, note })));
  };
  return <Panel title="Payment">
    <PaymentFacts o={o} />
    {advanceDue && (
      <div className="mt-4 space-y-2 border-t pt-4">
        <p className="text-sm text-muted">The customer owes a {money(advance!.minor)} advance before this order can be accepted or dispatched.</p>
        <div className="flex flex-wrap gap-2">
          <Button tone="primary" disabled={busy} onClick={() => void decideAdvance("verified")}>Advance received</Button>
          <Button disabled={busy} onClick={() => void decideAdvance("failed")}>Advance not received</Button>
        </div>
      </div>
    )}
    {allowed.length > 0 && <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">{allowed.map((s, i) => <Button key={s} tone={i === 0 && s !== "refunded" ? "primary" : "plain"} disabled={busy} onClick={() => void change(s)}>{PAY_LABEL[s]}</Button>)}</div>}
  </Panel>;
}
function ShipmentPanel({ o, update }: { o: OrderView; update: Update }) {
  const [edit, setEdit] = useState(false);
  const s = o.shipment;
  const form = useForm({ courierName: s.courierName, trackingNumber: s.trackingNumber, trackingUrl: s.trackingUrl, dispatchNote: s.dispatchNote });
  const closed = ["cancelled", "returned"].includes(o.status);
  return (
    <Panel title="Delivery" action={!closed && !edit && <Button size="sm" onClick={() => setEdit(true)}>{s.courierName || s.trackingNumber ? "Edit courier" : "Add courier"}</Button>}>
      <AddressBlock o={o} />
      {edit ? <form className="mt-4 space-y-4 border-t pt-4" onSubmit={form.submit(async (v) => { update(await api.put<OrderView>(`/seller/orders/${o.id}/shipment`, v)); setEdit(false); })}><FormError message={form.message} /><Input label="Courier" list="couriers" {...form.text("courierName")} /><datalist id="couriers">{["Pathao Courier", "Steadfast", "RedX", "Sundarban Courier", "SA Paribahan", "Paperfly", "eCourier"].map((c) => <option key={c} value={c} />)}</datalist><Input label="Tracking number" optional className="font-mono" {...form.text("trackingNumber")} /><Input label="Tracking link" optional type="url" placeholder="https://" {...form.text("trackingUrl")} /><Textarea label="Note to the customer" optional rows={2} {...form.text("dispatchNote")} /><div className="flex gap-2"><Button type="submit" tone="primary" busy={form.busy}>Save</Button><Button tone="quiet" onClick={() => setEdit(false)}>Cancel</Button></div></form> : <div className="mt-4 empty:hidden"><ShipmentFacts o={o} /></div>}
    </Panel>
  );
}
const localNow = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 16);
function ProofForm({ o, update }: { o: OrderView; update: Update }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const form = useForm({ recipientName: "", note: "", at: localNow(), markDelivered: true });
  if (!["shipped", "in_transit", "out_for_delivery", "delivered"].includes(o.status)) return null;
  return (
    <>
      <Button size="sm" onClick={() => { form.reset({ recipientName: "", note: "", at: localNow(), markDelivered: true }); setFile(null); setOpen(true); }}>Add proof</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Proof of delivery">
        <form className="space-y-4" onSubmit={form.submit(async (v) => { update(await api.post<OrderView>(`/seller/orders/${o.id}/proofs`, { assetId: file?.id, recipientName: v.recipientName, note: v.note, deliveredAt: Date.parse(`${v.at}:00+06:00`) || 0, markDelivered: o.status !== "delivered" && v.markDelivered })); setOpen(false); })}>
          <FormError message={form.message} />
          <div><ImagePicker purpose="delivery_proof" label="Choose photo or PDF" accept="image/jpeg,image/png,image/webp,application/pdf" onUploaded={(u, f) => setFile({ id: u.id, name: f.name })} />{file && <p className="mt-1.5 text-sm text-muted">Attached: {file.name}</p>}<p className="mt-1.5 text-sm text-muted">Only you, the customer and our support team can open it.</p></div>
          <div className="grid gap-4 sm:grid-cols-2"><Input label="Received by" optional {...form.text("recipientName")} /><Input label="Delivered at" type="datetime-local" {...form.text("at")} error={form.error("deliveredAt")} /></div>
          <Textarea label="Delivery note" optional={Boolean(file)} rows={2} {...form.text("note")} />
          {o.status !== "delivered" && <Tick checked={form.values.markDelivered} onChange={(e) => form.set("markDelivered", e.target.checked)}>Mark the order as delivered</Tick>}
          <div className="flex justify-end gap-2"><Button tone="quiet" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save proof</Button></div>
        </form>
      </Dialog>
    </>
  );
}
function ReturnActions({ o, r, update }: { o: OrderView; r: ReturnRequest; update: Update }) {
  const [step, setStep] = useState<"approved" | "rejected" | "received" | "refunded" | null>(null);
  const item = o.items.find((i) => i.id === r.orderItemId)!;
  const max = Math.floor((item.unitPrice * r.quantity * (o.subtotal - o.discount)) / o.subtotal);
  const form = useForm({ note: "", refund: fromMinor(max), restock: false });
  const toast = useToast();
  const options: [NonNullable<typeof step>, string][] = r.status === "requested" ? [["approved", "Accept return"], ["rejected", "Refuse"]] : r.status === "approved" ? [["received", "Item received"], ["refunded", "Refund now"]] : r.status === "received" ? [["refunded", "Record refund"]] : r.status === "escalated" ? [["approved", "Accept return"], ["refunded", "Record refund"]] : [];
  if (!options.length) return null;
  const title = { approved: "Accept this return", rejected: "Refuse this return", received: "Item received", refunded: "Record a refund" };
  return (
    <>
      {options.map(([s, label]) => <Button key={s} size="sm" onClick={() => { form.reset({ note: "", refund: fromMinor(max), restock: false }); setStep(s); }}>{label}</Button>)}
      <Dialog open={step !== null} onClose={() => setStep(null)} title={step ? title[step] : ""}>
        <form className="space-y-4" onSubmit={form.submit(async (v) => { const refund = step === "refunded" ? toMinor(v.refund) : undefined; if (refund === null) throw new Error("Enter the refund as a number."); update(await api.post<OrderView>(`/seller/orders/${o.id}/returns/${r.id}`, { status: step, note: v.note, refund, restock: step === "received" && v.restock })); setStep(null); toast("Return updated"); })}>
          <FormError message={form.message} />
          {step === "refunded" && <><p className="text-muted">Send the money first. This records it for you and the customer.</p><Input label="Refund amount" prefix="৳" inputMode="decimal" hint={`At most ${money(max)}, what the customer paid for ${r.quantity === 1 ? "this item" : "these items"}.`} {...form.text("refund")} /></>}
          {step === "received" && <Tick checked={form.values.restock} onChange={(e) => form.set("restock", e.target.checked)} hint="Only if it can be sold again.">Put {count(r.quantity, "unit")} back in stock</Tick>}
          <Textarea label={step === "approved" ? "Where should the customer send it?" : step === "rejected" ? "Why do you refuse?" : "Note to the customer"} optional={step !== "rejected"} rows={3} {...form.text("note")} />
          <div className="flex justify-end gap-2"><Button tone="quiet" onClick={() => setStep(null)}>Cancel</Button><Button type="submit" tone={step === "rejected" ? "danger" : "primary"} busy={form.busy}>{step === "rejected" ? "Refuse return" : "Save"}</Button></div>
        </form>
      </Dialog>
    </>
  );
}

export function OrderDetail() {
  const { id = "" } = useParams();
  const { session } = useSession();
  const order = useApi<OrderView>(`/seller/orders/${id}`);
  useTitle(order.data ? `Order ${order.data.invoiceId}` : "Order");
  if (order.error?.status === 404) return <Empty icon={ClipboardList} title="Order not found" action={<LinkButton to="/seller/orders">All orders</LinkButton>} />;
  return (
    <Load of={{ ...order, data: order.data?.id === id ? order.data : undefined }}>
      {(o) => {
        const update = order.setData;
        const base = `/api/seller/orders/${o.id}`;
        return (
          <>
            <InvoicePaper o={o} site={session?.site.siteName ?? "IoTClub"} />
            <div className="max-w-6xl print:hidden" key={o.id}>
              <Crumbs items={[{ label: "Orders", to: "/seller/orders" }, { label: o.invoiceId }]} />
              <PageHead title={<span className="font-mono whitespace-nowrap">{o.invoiceId}</span>} action={<><PrintButton /><CancelDialog o={o} update={update} /></>}>Placed {date(o.createdAt)} by {o.customer.name}{o.isGuest && " as a guest"}</PageHead>
              <CancelRequest o={o} update={update} />
              <Panel className="mb-6"><Tracker o={o} /><NextStep o={o} update={update} /></Panel>
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                <div className="min-w-0 space-y-6">
                  <Panel title="Items"><OrderItems o={o} /><div className="mt-5 border-t pt-4"><OrderTotals o={o} /></div></Panel>
                  {o.returns.length > 0 && <Panel title="Returns"><ul className="divide-y">{o.returns.map((r) => <ReturnSummary key={r.id} o={o} r={r}>{Boolean(r.hasEvidence) && <a href={`${base}/returns/${r.id}/evidence`} target="_blank" rel="noopener" className="self-center text-sm text-brand underline">Customer's file</a>}<ReturnActions o={o} r={r} update={update} /></ReturnSummary>)}</ul></Panel>}
                  <PaymentPanel o={o} update={update} />
                  <Proofs o={o} href={(p) => `${base}/proofs/${p}`} />
                </div>
                <div className="min-w-0 space-y-6">
                  <ShipmentPanel o={o} update={update} />
                  <Panel title="Customer"><p>{o.customer.email || "No email address"}</p><div className="mt-3 flex flex-wrap gap-2"><LinkButton size="sm" to={`tel:${o.customer.phone}`} reloadDocument>Call</LinkButton><ProofForm o={o} update={update} /></div></Panel>
                  <Panel title="History"><Timeline o={o} /></Panel>
                </div>
              </div>
            </div>
          </>
        );
      }}
    </Load>
  );
}

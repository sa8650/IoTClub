import { CircleCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { CUSTOMER_CANCEL_REASONS, PRE_DISPATCH, RETURN_REASONS } from "../../../shared/domain";
import { ImagePicker } from "../../components/bits";
import { AddressBlock, InvoicePaper, OrderItems, OrderTotals, PaymentFacts, PrintButton, Proofs, ReturnSummary, ShipmentFacts, Timeline, Tracker } from "../../components/order";
import { MessageSeller } from "../../components/social";
import { Button, buttonClass, cx, Dialog, FormError, Input, LinkButton, Load, Note, PageHead, Panel, Select, Stars, Textarea, useAction, useAsk, useForm, useToast } from "../../components/ui";
import { api, orderTokens } from "../../lib/api";
import { date, dateTime, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { OrderItem, OrderView } from "../../lib/types";
import { WalletDetails } from "./checkout";

type Change = (o?: unknown) => Promise<void>;

function PaymentReference({ o, done }: { o: OrderView; done: Change }) {
  const advance = o.payment.advance;
  const isAdvance = o.payment.method === "cod" && (advance?.minor ?? 0) > 0;
  const status = isAdvance ? advance!.status : o.payment.status;
  const reference = (isAdvance ? advance?.reference : o.payment.reference) ?? "";
  const failed = status === "failed";
  const form = useForm({ transactionReference: reference, senderNumber: (isAdvance ? advance?.senderNumber : o.payment.senderNumber) ?? "" });
  if (o.status === "cancelled") return null;
  if (isAdvance) {
    if (status === "awaiting_verification") return <Note className="mt-4">The seller is checking your advance of {money(advance!.minor)}. You will get a notification when it is confirmed.</Note>;
    if (!["pending", "failed"].includes(status)) return null;
  } else {
    if (o.payment.method === "cod" || !["awaiting_verification", "pending", "failed"].includes(o.payment.status)) return null;
    if (reference && !failed) return <Note className="mt-4">The seller is checking your payment. You will get a notification when it is confirmed.</Note>;
  }
  return (
    <form onSubmit={form.submit(async (v) => { await api.post(`/orders/${o.invoiceId}/payment-reference`, v); await done(); })} className="mt-4 space-y-4 border-t pt-4">
      {failed && <Note tone="danger" title={isAdvance ? "The seller could not confirm this advance" : "The seller could not confirm this payment"}>{o.payment.events.filter((e) => e.toStatus === "failed").at(-1)?.note || "Check the transaction ID and send it again."}</Note>}
      {isAdvance ? (
        <div className="rounded-ctl bg-sunken p-3.5 text-sm">
          <p>Pay the advance of <strong>{money(advance!.minor)}</strong> to the store's wallet number shown when you ordered, then enter the transaction ID here. The rest, {money(o.total - advance!.minor)}, is paid on delivery.</p>
        </div>
      ) : (
        <WalletDetails m={{ method: o.payment.method, ...o.payment.account }} amount={o.total} />
      )}
      <FormError message={form.message} />
      <div className="grid gap-4 sm:grid-cols-2"><Input label="Transaction ID" className="font-mono" autoCapitalize="characters" {...form.text("transactionReference")} /><Input label="Number you paid from" optional type="tel" {...form.text("senderNumber")} /></div>
      <Button type="submit" tone="primary" busy={form.busy}>{isAdvance ? "Send advance transaction ID" : "Send transaction ID"}</Button>
    </form>
  );
}

function CancelOrder({ o, done }: { o: OrderView; done: Change }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const form = useForm({ reasonCode: "changed_mind", note: "" });
  if (!PRE_DISPATCH.includes(o.status) || o.cancelRequestedAt) return null;
  const direct = o.status === "placed";
  return (
    <>
      <Button onClick={() => setOpen(true)}>{direct ? "Cancel order" : "Ask to cancel"}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={direct ? "Cancel this order" : "Ask the seller to cancel"}>
        <form onSubmit={form.submit(async (v) => { const r = await api.post<{ result: string }>(`/orders/${o.invoiceId}/cancel`, v); setOpen(false); toast(r.result === "cancelled" ? "Order cancelled" : "Request sent to the seller"); await done(); })} className="space-y-4">
          <FormError message={form.message} />
          {!direct && <p className="text-muted">The seller already confirmed this order, so they decide whether it can still be stopped.</p>}
          <Select label="Reason" options={CUSTOMER_CANCEL_REASONS} {...form.text("reasonCode")} /><Textarea label="Note to the seller" optional rows={2} {...form.text("note")} />
          <div className="flex justify-end gap-2"><Button tone="quiet" onClick={() => setOpen(false)}>Keep order</Button><Button type="submit" tone="danger" busy={form.busy}>{direct ? "Cancel order" : "Send request"}</Button></div>
        </form>
      </Dialog>
    </>
  );
}

function ReturnDialog({ o, item, onClose, done }: { o: OrderView; item: OrderItem | null; onClose: () => void; done: Change }) {
  const { user } = useSession();
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const toast = useToast();
  const form = useForm({ quantity: 1, reasonCode: "", details: "" });
  useEffect(() => { form.reset({ quantity: 1, reasonCode: "", details: "" }); setFile(null); }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={Boolean(item)} onClose={onClose} title="Request a return">
      {item && (
        <form onSubmit={form.submit(async (v) => { await api.post(`/orders/${o.invoiceId}/returns`, { ...v, orderItemId: item.id, evidenceAssetId: file?.id }); onClose(); toast("Return request sent to the seller"); await done(); })} className="space-y-4">
          <FormError message={form.message} />
          <p className="font-medium">{item.name}</p>
          {item.quantity > 1 && <Select label="How many" options={Array.from({ length: item.quantity }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} value={form.values.quantity} onChange={(e) => form.set("quantity", Number(e.target.value))} />}
          <Select label="Reason" placeholder="Choose a reason" options={Object.entries(RETURN_REASONS).map(([value, r]) => ({ value, label: r.label }))} {...form.text("reasonCode")} />
          <Textarea label="What is wrong" hint="At least 10 characters. Say what you tested and what happened." {...form.text("details")} />
          {user && <div><ImagePicker purpose="evidence" label="Add a photo or PDF" accept="image/jpeg,image/png,image/webp,application/pdf" onUploaded={(u, f) => setFile({ id: u.id, name: f.name })} />{file && <p className="mt-1.5 text-sm text-muted">Attached: {file.name}</p>}</div>}
          <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Send request</Button></div>
        </form>
      )}
    </Dialog>
  );
}

export function ReviewDialog({ invoiceId, item, onClose, done }: { invoiceId: string; item: { productId: string; name: string } | null; onClose: () => void; done: Change }) {
  const toast = useToast();
  const [images, setImages] = useState<{ id: string; url: string }[]>([]);
  const form = useForm({ rating: 0, title: "", body: "" });
  useEffect(() => { form.reset({ rating: 0, title: "", body: "" }); setImages([]); }, [item?.productId]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = ["", "Bad", "Poor", "Fair", "Good", "Excellent"];
  return (
    <Dialog open={Boolean(item)} onClose={onClose} title="Write a review">
      {item && (
        <form onSubmit={form.submit(async (v) => { await api.post("/reviews", { invoiceId, productId: item.productId, ...v, imageIds: images.map((i) => i.id) }); onClose(); toast("Review published. Thank you."); await done(); })} className="space-y-4">
          <FormError message={form.message} />
          <p className="font-medium">{item.name}</p>
          <fieldset><legend className="mb-1.5 text-sm font-medium">Rating</legend><div className="flex flex-wrap gap-1.5">{[1, 2, 3, 4, 5].map((n) => <label key={n} className={cx("grid h-11 min-w-11 cursor-pointer place-items-center rounded-ctl border px-3 has-focus-visible:outline-2", form.values.rating === n ? "border-brand bg-brand-soft font-semibold" : "border-line-strong hover:bg-sunken")}><input type="radio" name="rating" className="sr-only" checked={form.values.rating === n} onChange={() => form.set("rating", n)} />{n} {words[n]}</label>)}</div>{form.error("rating") && <p className="mt-1.5 text-sm text-danger">{form.error("rating")}</p>}</fieldset>
          <Input label="Title" optional maxLength={120} {...form.text("title")} /><Textarea label="Your review" hint="At least 10 characters." {...form.text("body")} />
          <div className="flex flex-wrap items-center gap-2">{images.map((i) => <img key={i.id} src={i.url} alt="" className="size-14 rounded-ctl border object-cover" />)}{images.length < 4 && <ImagePicker purpose="review" label="Add photos" multiple onUploaded={(u) => setImages((x) => [...x, { id: u.id, url: u.thumbUrl ?? "" }].slice(0, 4))} />}</div>
          <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Publish review</Button></div>
        </form>
      )}
    </Dialog>
  );
}

function View({ o, reload }: { o: OrderView; reload: Change }) {
  const { user, session, refresh } = useSession();
  const [params] = useSearchParams();
  const [returning, setReturning] = useState<OrderItem | null>(null);
  const [reviewing, setReviewing] = useState<OrderItem | null>(null);
  const [busy, run] = useAction();
  const ask = useAsk();
  const token = orderTokens.get(o.invoiceId);
  const inWindow = o.status === "delivered" && o.deliveredAt && Date.now() < o.deliveredAt + o.store.returnWindowDays * 86_400_000;
  const guest = o.via === "token";
  return (
    <>
      <InvoicePaper o={o} site={session?.site.siteName ?? "IoTClub"} />
      <div className="page pt-6 print:hidden">
        {params.get("placed") && <Note tone="good" className="mb-6" title="Order placed">{guest ? <>Save invoice number <strong className="font-mono">{o.invoiceId}</strong>. You can find this order again with it and your mobile number.</> : "The seller will confirm it soon. You will be notified at every step."}</Note>}
        <PageHead title={<>Order <span className="font-mono text-[0.92em]">{o.invoiceId}</span></>} action={<><PrintButton /><CancelOrder o={o} done={reload} /></>}>Placed {dateTime(o.createdAt)} from <Link to={`/store/${o.store.slug}`} className="font-medium text-ink hover:underline">{o.store.name}</Link></PageHead>
        {guest && user && <Note className="mb-5" action={<Button size="sm" busy={busy} onClick={() => void run(async () => { await api.post(`/orders/${o.invoiceId}/claim`); orderTokens.remove(o.invoiceId); await refresh(); await reload(); }, "Order added to your account")}>Add to my account</Button>}>You placed this order as a guest.</Note>}
        <Panel className="mb-6"><Tracker o={o} />{o.cancelRequestedAt && PRE_DISPATCH.includes(o.status) && <Note className="mt-4">You asked the seller to cancel this order on {date(o.cancelRequestedAt)}. {o.cancelRequestReason}</Note>}</Panel>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6">
            <Panel title="Items">
              <OrderItems o={o} action={(i) => o.status !== "delivered" ? null : <>
                {i.reviewId ? <span className="flex items-center gap-1.5 text-sm text-muted">Your rating <Stars value={i.rating ?? 0} /></span> : guest ? null : <Button size="sm" onClick={() => setReviewing(i)}>Write a review</Button>}
                {inWindow && i.isReturnable && !o.returns.some((r) => r.orderItemId === i.id && !["withdrawn", "rejected"].includes(r.status)) ? <Button size="sm" onClick={() => setReturning(i)}>Return</Button> : null}
              </>} />
              <div className="mt-5 border-t pt-4"><OrderTotals o={o} /></div>
              {o.status === "delivered" && guest && <p className="mt-4 text-sm text-muted">To review these items, sign in and add this order to your account.</p>}
            </Panel>
            {o.returns.length > 0 && <Panel title="Returns"><ul className="divide-y">{o.returns.map((r) => <ReturnSummary key={r.id} o={o} r={r}>{["requested", "approved"].includes(r.status) && <Button size="sm" busy={busy} onClick={async () => { if ((await ask({ title: "Withdraw this return?", confirm: "Withdraw" })) !== null) { await run(() => api.post(`/orders/${o.invoiceId}/returns/${r.id}/withdraw`)); await reload(); } }}>Withdraw</Button>}{user && !guest && ["requested", "approved", "rejected"].includes(r.status) && <LinkButton size="sm" to={`/contact?category=return_dispute&invoice=${o.invoiceId}&return=${r.id}`}>Get help from the marketplace</LinkButton>}</ReturnSummary>)}</ul></Panel>}
            <Panel title="Payment"><PaymentFacts o={o} /><PaymentReference o={o} done={reload} /></Panel>
            <Proofs o={o} href={(id) => `/api/orders/${o.invoiceId}/proofs/${id}${guest && token ? `?token=${encodeURIComponent(token)}` : ""}`} />
          </div>
          <div className="min-w-0 space-y-6">
            <Panel title="Delivery"><AddressBlock o={o} /><div className="mt-4 empty:hidden"><ShipmentFacts o={o} /></div></Panel>
            <Panel title="Need help?"><p className="text-muted">Ask {o.store.name} first. If that does not solve it, contact our support team.</p><div className="mt-3 flex flex-wrap gap-2">{!guest && <MessageSeller size="sm" storeId={o.store.id} storeName={o.store.name} invoiceId={o.invoiceId} />}{o.store.supportPhone && <a className={buttonClass("plain", "sm")} href={`tel:${o.store.supportPhone}`}>Call {o.store.supportPhone}</a>}<LinkButton size="sm" to={`/contact?category=order_problem&invoice=${o.invoiceId}`}>Contact support</LinkButton></div></Panel>
            <Panel title="History"><Timeline o={o} /></Panel>
          </div>
        </div>
      </div>
      <ReturnDialog o={o} item={returning} onClose={() => setReturning(null)} done={reload} />
      <ReviewDialog invoiceId={o.invoiceId} item={reviewing} onClose={() => setReviewing(null)} done={reload} />
    </>
  );
}

export function OrderPage() {
  const { invoiceId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const token = params.get("token");
  // The email link carries the secret. Keep it on this device and take it out of the address bar.
  const [held] = useState(() => { if (token) orderTokens.set(invoiceId, token); return Boolean(token); });
  useEffect(() => { if (held) setParams((p) => { p.delete("token"); return p; }, { replace: true }); }, [held]); // eslint-disable-line react-hooks/exhaustive-deps
  const order = useApi<OrderView>(`/orders/${invoiceId}`);
  const { user } = useSession();
  useTitle(`Order ${invoiceId}`);
  if (order.error?.status === 404) return <div className="page py-14"><Note title="We could not open this order" action={<div className="flex gap-2">{!user && <LinkButton size="sm" to={`/login?next=/orders/${invoiceId}`}>Sign in</LinkButton>}<LinkButton size="sm" to="/track-order">Find it by phone number</LinkButton></div>}>If you ordered from an account, sign in to that account. If you ordered as a guest, look it up with your mobile number.</Note></div>;
  return <Load of={order}>{(o) => <View o={o} reload={() => order.reload()} />}</Load>;
}

export function TrackOrder() {
  useTitle("Track an order");
  const navigate = useNavigate();
  const { user } = useSession();
  const [params] = useSearchParams();
  const form = useForm({ invoiceId: params.get("invoice") ?? "", phone: "" });
  const known = Object.keys(orderTokens.all()).reverse().slice(0, 5);
  return (
    <div className="page max-w-xl! pt-8">
      <PageHead title="Track an order">Enter the invoice number and the mobile number used for the order.</PageHead>
      {user && <Note className="mb-5" action={<LinkButton size="sm" to="/account/orders">My orders</LinkButton>}>Orders placed from your account are listed there.</Note>}
      <form onSubmit={form.submit(async (v) => { const r = await api.post<{ invoiceId: string; accessToken: string }>("/orders/lookup", v); orderTokens.set(r.invoiceId, r.accessToken); navigate(`/orders/${r.invoiceId}`); })} className="box space-y-4 p-5">
        <FormError message={form.message} />
        <Input label="Invoice number" placeholder="INV-2612-XXXXXXXX" autoCapitalize="characters" className="font-mono placeholder:font-sans" {...form.text("invoiceId")} />
        <Input label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" {...form.text("phone")} />
        <Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy}>Find order</Button>
      </form>
      {known.length > 0 && <section className="mt-8"><h2 className="mb-2 text-base">Orders opened on this device</h2><ul className="divide-y border-y">{known.map((k) => <li key={k}><Link to={`/orders/${k}`} className="flex min-h-11 items-center gap-2 font-mono text-sm hover:underline"><CircleCheck className="size-4 text-muted" aria-hidden />{k}</Link></li>)}</ul></section>}
    </div>
  );
}

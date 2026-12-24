import { Check, ExternalLink, FileText, Printer } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ORDER_STATUS_LABEL, PAYMENT_METHOD_LABEL, RETURN_REASONS, TRACK_STEPS } from "../../shared/domain";
import { count, date, dateTime, money } from "../lib/format";
import type { OrderView } from "../lib/types";
import { humanize, Photo, Status } from "./bits";
import { buttonClass, cx, Facts, Note, Panel } from "./ui";

const SHORT_STEPS = ["placed", "confirmed", "packed", "shipped", "out_for_delivery", "delivered"] as const;

/** Progress through the main stages. Skipped or combined steps still read as done. */
export function Tracker({ o }: { o: OrderView }) {
  if (["cancelled", "returned", "delivery_failed"].includes(o.status)) return <Note tone={o.status === "delivery_failed" ? "warn" : "danger"} title={ORDER_STATUS_LABEL[o.status]}>{o.status === "cancelled" ? <>Cancelled by the {o.cancelledBy === "admin" ? "marketplace" : o.cancelledBy}. {o.cancelNote}</> : o.status === "delivery_failed" ? "The courier could not deliver the parcel. The seller will arrange another attempt or a return." : "The parcel went back to the seller."}</Note>;
  const at = TRACK_STEPS.indexOf(o.status);
  const when = (step: string) => o.events.find((e) => e.toStatus === step || (step === "placed" && e.toStatus === "placed"))?.createdAt;
  return (
    <ol className="grid gap-0 sm:grid-cols-6">
      {SHORT_STEPS.map((step, i) => {
        const done = at >= TRACK_STEPS.indexOf(step);
        const current = done && (i === SHORT_STEPS.length - 1 || at < TRACK_STEPS.indexOf(SHORT_STEPS[i + 1]!));
        const t = when(step);
        return (
          <li key={step} aria-current={current ? "step" : undefined} className="relative flex gap-3 pb-5 last:pb-0 sm:block sm:pb-0 sm:text-center">
            {i > 0 && <span aria-hidden className={cx("absolute max-sm:-top-5 max-sm:left-[0.7rem] max-sm:h-5 max-sm:w-0.5 sm:top-3 sm:right-1/2 sm:h-0.5 sm:w-full", done ? "bg-brand" : "bg-line")} />}
            <span className={cx("relative z-[1] grid size-6 shrink-0 place-items-center rounded-full border-2 sm:mx-auto", done ? "border-brand bg-brand text-brand-ink" : "border-line-strong bg-surface")}>{done && <Check className="size-3.5" aria-hidden />}</span>
            <span className="sm:mt-2 sm:block"><span className={cx("block text-sm leading-tight", current ? "font-semibold" : !done && "text-muted")}>{ORDER_STATUS_LABEL[step]}</span>{t && done ? <span className="text-xs text-muted">{dateTime(t)}</span> : null}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function OrderItems({ o, link = true, action }: { o: OrderView; link?: boolean; action?: (item: OrderView["items"][number]) => ReactNode }) {
  return (
    <ul className="divide-y">
      {o.items.map((i) => (
        <li key={i.id} className="flex gap-4 py-4 first:pt-0 last:pb-0">
          <Photo src={i.image} alt="" contain className="size-16 shrink-0 rounded-ctl border" />
          <div className="min-w-0 flex-1">
            {link ? <Link to={`/product/${i.slug}`} className="font-medium hover:underline">{i.name}</Link> : <p className="font-medium">{i.name}</p>}
            <p className="text-sm text-muted">{i.variantName && `${i.variantName}, `}<span className="font-mono">{i.sku}</span></p>
            <p className="text-sm text-muted">{i.quantity} × {money(i.unitPrice)}</p>
            {action && <div className="mt-2 flex flex-wrap gap-2">{action(i)}</div>}
          </div>
          <span className="font-medium">{money(i.lineTotal)}</span>
        </li>
      ))}
    </ul>
  );
}
export function OrderTotals({ o }: { o: OrderView }) {
  const row = "flex justify-between gap-4";
  return <dl className="space-y-1.5"><div className={row}><dt>Subtotal</dt><dd>{money(o.subtotal)}</dd></div>{o.discount > 0 && <div className={row}><dt>Discount{o.couponCode && ` (${o.couponCode})`}</dt><dd>-{money(o.discount)}</dd></div>}<div className={row}><dt>Delivery, {o.shippingService}</dt><dd>{o.shippingFee ? money(o.shippingFee) : "Free"}</dd></div><div className={cx(row, "border-t pt-2 text-lg font-semibold")}><dt>Total</dt><dd>{money(o.total)}</dd></div>{o.payment.refunded > 0 && <div className={row}><dt>Refunded</dt><dd>{money(o.payment.refunded)}</dd></div>}</dl>;
}
export function AddressBlock({ o }: { o: OrderView }) { return <address className="not-italic"><p className="font-medium">{o.customer.name}</p><p><a href={`tel:${o.customer.phone}`} className="hover:underline">{o.customer.phone}</a></p><p>{o.address.line}</p><p>{o.address.area}, {o.address.district} {o.address.postalCode}</p>{o.address.instructions && <p className="mt-2 text-sm text-muted">Note: {o.address.instructions}</p>}</address>; }
const ADVANCE_LABEL: Record<string, string> = { none: "", pending: "Waiting for your transaction ID", awaiting_verification: "Being checked by the seller", verified: "Confirmed", failed: "Needs a new transaction ID" };
export function PaymentFacts({ o }: { o: OrderView }) {
  const advance = o.payment.advance;
  const due = (advance?.minor ?? 0) > 0;
  return <Facts items={[
    ["Method", PAYMENT_METHOD_LABEL[o.payment.method]],
    ["Status", <Status key="s" kind="payment" value={o.payment.status} />],
    ...(due ? [["Advance now", money(advance!.minor)], ["Advance status", ADVANCE_LABEL[advance!.status] ?? advance!.status], ["Remaining on delivery", money(advance!.status === "verified" ? o.total - advance!.minor : o.total)]] as [string, ReactNode][] : []),
    ["Transaction ID", o.payment.reference && <span className="font-mono">{o.payment.reference}</span>],
    ["Paid from", o.payment.senderNumber],
    ["Verified", o.payment.verifiedAt ? dateTime(o.payment.verifiedAt) : ""],
  ]} />;
}
export function ShipmentFacts({ o }: { o: OrderView }) {
  const s = o.shipment;
  if (!s.courierName && !s.trackingNumber && !s.dispatchNote && !s.dispatchedAt) return null;
  return <><Facts items={[["Courier", s.courierName], ["Tracking number", s.trackingNumber && <span className="font-mono">{s.trackingNumber}</span>], ["Dispatched", dateTime(s.dispatchedAt)], ["Expected", o.deliveredAt || !o.shippedAt ? "" : `By ${date(o.shippedAt + o.maxDays * 86_400_000)}`], ["Note", s.dispatchNote]]} />{s.trackingUrl && <a href={s.trackingUrl} target="_blank" rel="noopener nofollow" className={buttonClass("plain", "sm", "mt-4")}><ExternalLink className="size-4" aria-hidden />Track with the courier</a>}</>;
}
export function Proofs({ o, href }: { o: OrderView; href: (proofId: string) => string }) {
  if (!o.proofs.length) return null;
  return <Panel title="Proof of delivery"><ul className="space-y-4">{o.proofs.map((p) => <li key={p.id}><p className="font-medium">Delivered {dateTime(p.deliveredAt)}{p.recipientName && `, received by ${p.recipientName}`}</p>{p.note && <p className="text-muted">{p.note}</p>}{p.hasFile ? <a href={href(p.id)} target="_blank" rel="noopener" className={buttonClass("plain", "sm", "mt-2")}><FileText className="size-4" aria-hidden />Open file</a> : null}</li>)}</ul></Panel>;
}
export function Timeline({ o }: { o: OrderView }) {
  const rows = [...o.events].reverse();
  return <ol className="space-y-3.5">{rows.map((e, i) => <li key={i} className="flex gap-3"><span aria-hidden className={cx("mt-2 size-2 shrink-0 rounded-full", i === 0 ? "bg-brand" : "bg-line-strong")} /><div className="min-w-0"><p className={i === 0 ? "font-medium" : ""}>{e.event}</p>{e.note && <p className="text-sm [overflow-wrap:anywhere]">{e.note}</p>}<p className="text-sm text-muted">{dateTime(e.createdAt)}, {e.actorType === "admin" ? "marketplace" : e.actorType}</p></div></li>)}</ol>;
}
export function ReturnSummary({ o, r, children }: { o: OrderView; r: OrderView["returns"][number]; children?: ReactNode }) {
  const item = o.items.find((i) => i.id === r.orderItemId);
  return <li className="py-4 first:pt-0 last:pb-0"><div className="flex flex-wrap items-center gap-2"><Status kind="return" value={r.status} /><span className="text-sm text-muted">{date(r.createdAt)}</span></div><p className="mt-1.5 font-medium">{r.quantity} × {item?.name}</p><p className="text-sm">{RETURN_REASONS[r.reasonCode]?.label ?? humanize(r.reasonCode)}. {r.details}</p>{r.sellerNote && <p className="mt-1 text-sm text-muted">Seller: {r.sellerNote}</p>}{r.refund > 0 && <p className="mt-1 text-sm">Refund: {money(r.refund)}</p>}{children && <div className="mt-2.5 flex flex-wrap gap-2">{children}</div>}</li>;
}

/** Printed on paper or saved as PDF by the browser. Hidden on screen. */
export function InvoicePaper({ o, site }: { o: OrderView; site: string }) {
  return (
    <div className="hidden bg-white p-2 text-[12px] leading-normal text-black print:block">
      <div className="flex justify-between border-b border-black pb-3"><div><p className="text-xl font-semibold">Invoice</p><p className="font-mono">{o.invoiceId}</p><p>Issued {date(o.issuedAt)}</p></div><div className="text-right"><p className="text-base font-semibold">{o.store.name}</p><p>{o.store.address}</p><p>{o.store.district}</p><p>Sold through {site}</p></div></div>
      <div className="grid grid-cols-2 gap-6 py-3"><div><p className="font-semibold">Deliver to</p><p>{o.customer.name}, {o.customer.phone}</p><p>{o.address.line}</p><p>{o.address.area}, {o.address.district} {o.address.postalCode}</p></div><div><p className="font-semibold">Payment</p><p>{PAYMENT_METHOD_LABEL[o.payment.method]}</p><p>{o.payment.reference}</p><p>Order status: {ORDER_STATUS_LABEL[o.status]}</p></div></div>
      <table className="w-full border-collapse text-left"><thead><tr className="border-b border-black">{["Item", "SKU", "Qty", "Price", "Amount"].map((h, i) => <th key={h} className={cx("py-1.5", i > 1 && "text-right")}>{h}</th>)}</tr></thead><tbody>{o.items.map((i) => <tr key={i.id} className="border-b border-gray-300"><td className="py-1.5 pr-2">{i.name}{i.variantName && `, ${i.variantName}`}{i.warranty && <span className="block text-[11px]">Warranty: {i.warranty}</span>}</td><td className="py-1.5 font-mono">{i.sku}</td><td className="py-1.5 text-right">{i.quantity}</td><td className="py-1.5 text-right">{money(i.unitPrice)}</td><td className="py-1.5 text-right">{money(i.lineTotal)}</td></tr>)}</tbody></table>
      <div className="mt-3 ml-auto w-56"><OrderTotals o={o} /></div>
      <p className="mt-6">Keep this invoice for returns and warranty. {count(o.itemCount, "item")} in this order.</p>
    </div>
  );
}
export const PrintButton = ({ label = "Print invoice" }: { label?: string }) => <button type="button" onClick={() => print()} className={buttonClass("plain")}><Printer className="size-4" aria-hidden />{label}</button>;

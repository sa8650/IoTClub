import { Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { PAYMENT_METHOD_LABEL, type PaymentMethod } from "../../../shared/domain";
import { AddressFields, EMPTY_ADDRESS, Photo, type AddressValues } from "../../components/bits";
import { useDistrict } from "../../components/shell";
import { Button, cx, FormError, Input, LinkButton, Load, Note, PageHead, Panel, Tick, useForm, useToast } from "../../components/ui";
import { ApiError, api, orderTokens, query } from "../../lib/api";
import { days, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Address, PayMethod, Quote } from "../../lib/types";
import { CouponBox, Totals } from "./cart";

export function WalletDetails({ m, amount }: { m: { method: PaymentMethod; accountType?: string; accountName?: string; accountNumber?: string; instructions?: string }; amount: number }) {
  const toast = useToast();
  if (!m.accountNumber) return m.instructions ? <p className="text-sm whitespace-pre-line text-muted">{m.instructions}</p> : null;
  const verb = m.accountType === "merchant" ? "Make payment" : m.accountType === "agent" ? "Cash out" : "Send money";
  return (
    <div className="rounded-ctl bg-sunken p-3.5">
      <p>Open {PAYMENT_METHOD_LABEL[m.method]}, choose <strong>{verb}</strong>, and send <strong>{money(amount)}</strong> to:</p>
      <p className="mt-2 flex flex-wrap items-center gap-2"><span className="font-mono text-lg">{m.accountNumber}</span><Button size="sm" tone="quiet" icon={Copy} onClick={() => { navigator.clipboard?.writeText(m.accountNumber!).then(() => toast("Number copied"), () => toast("Copy the number by hand", "error")); }}>Copy</Button></p>
      <p className="text-sm text-muted">{m.accountName}, {m.accountType} account</p>
      {m.instructions && <p className="mt-2 text-sm whitespace-pre-line">{m.instructions}</p>}
    </div>
  );
}

/** One key per cart state: a repeated click or a lost answer can never create a second order. */
function useCheckoutKey(quote: Quote | undefined) {
  const keys = useRef(new Map<string, string>());
  const state = `${quote?.cartId}:${quote?.version}`;
  if (!keys.current.has(state)) keys.current.set(state, crypto.randomUUID());
  return keys.current.get(state)!;
}

interface CodAdvance { mode: string; amount: number }

export function Checkout() {
  useTitle("Checkout");
  const { user, session, refresh } = useSession();
  const [savedDistrict, saveDistrict] = useDistrict();
  const navigate = useNavigate();
  const book = useApi<Address[]>(user ? "/account/addresses" : null);
  const [addressId, setAddressId] = useState<string | null>(null);
  const form = useForm({ address: { ...EMPTY_ADDRESS, district: savedDistrict } as AddressValues, email: "", service: "" as "" | "standard" | "express", paymentMethod: "cod" as PaymentMethod, transactionReference: "", senderNumber: "", saveAddress: false, advanceMethod: "", advanceReference: "", advanceSenderNumber: "" });
  const { values, patch } = form;
  const a = values.address;
  const params = query({ district: a.district, area: a.area, service: values.service });
  const page = useApi<{ quote: Quote; methods: PayMethod[]; codAdvance: CodAdvance }>(session ? `/checkout${params}` : null);
  const quote = page.data?.quote;
  const key = useCheckoutKey(quote);
  const placed = useRef(false);

  useEffect(() => {
    if (addressId !== null || !book.data) return;
    const start = book.data[0];
    if (start) { setAddressId(start.id); patch({ address: pickAddress(start) }); } else { setAddressId("new"); patch({ address: { ...a, fullName: a.fullName || user?.fullName || "", phone: a.phone || user?.phone || "" } }); }
  }, [book.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (session && !user && !session.site.allowGuestCheckout) return <Navigate to="/login?next=/checkout" replace />;
  const method = page.data?.methods.find((m) => m.method === values.paymentMethod) ?? page.data?.methods[0];
  const service = quote?.service ?? "";
  const ready = Boolean(a.district && a.area && quote && quote.shipping.length);

  // Cash on delivery can require an advance: what the seller configured, capped at half the total.
  const codAdvance: CodAdvance = values.paymentMethod === "cod" ? page.data?.codAdvance ?? { mode: "none", amount: 0 } : { mode: "none", amount: 0 };
  const wallets = (page.data?.methods ?? []).filter((m) => m.method !== "cod" && Boolean(m.isEnabled ?? 1));
  const advanceWallet = wallets.find((m) => m.method === values.advanceMethod);
  const advanceDue = values.paymentMethod === "cod" && codAdvance.amount > 0;
  const advanceBlocked = advanceDue && (!values.advanceMethod || (Boolean(advanceWallet?.requiresReference) && !values.advanceReference.trim()) || wallets.length === 0);

  const submit = form.submit(async (v) => {
    if (!quote || !method) return;
    try {
      const r = await api.post<{ invoiceId: string; accessToken: string | null }>("/checkout", {
        idempotencyKey: key, address: v.address, email: v.email, service, paymentMethod: method.method, transactionReference: v.transactionReference, senderNumber: v.senderNumber, expectedTotal: quote.total,
        advanceMethod: v.advanceMethod, advanceReference: v.advanceReference, advanceSenderNumber: v.advanceSenderNumber,
      });
      placed.current = true;
      if (r.accessToken) orderTokens.set(r.invoiceId, r.accessToken);
      if (v.saveAddress && user && addressId === "new") await api.post("/account/addresses", { label: "Home", address: v.address, isDefault: !book.data?.length }).catch(() => undefined);
      await refresh();
      navigate(`/orders/${r.invoiceId}?placed=1`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && ["TOTAL_CHANGED", "CART_ISSUES", "INSUFFICIENT_STOCK", "COUPON_UNAVAILABLE", "PAYMENT_METHOD_UNAVAILABLE", "ADVANCE_METHOD_UNAVAILABLE"].includes(err.code)) void page.reload();
      throw err;
    }
  });

  return (
    <div className="page pt-6">
      <PageHead title="Checkout" />
      <Load of={page}>
        {({ quote: q, methods, codAdvance: advance }) => q.lines.length === 0 && !placed.current ? <Note title="Your cart is empty" action={<LinkButton size="sm" to="/products">Browse products</LinkButton>}>Add something before checking out.</Note> : (
          <form onSubmit={submit} noValidate className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
            <div className="min-w-0 space-y-6">
              <FormError message={form.message} />
              {!user && <Note action={<LinkButton size="sm" to="/login?next=/checkout">Sign in</LinkButton>}>You are checking out as a guest. Sign in to keep this order in your account.</Note>}
              <Panel title="Delivery address">
                {book.data && book.data.length > 0 && (
                  <div className="mb-4 grid gap-2.5 sm:grid-cols-2">
                    {book.data.map((x) => <label key={x.id} className={cx("flex cursor-pointer gap-3 rounded-ctl border p-3.5", addressId === x.id ? "border-brand bg-brand-soft/50 ring-1 ring-brand" : "hover:bg-sunken/60")}><input type="radio" name="saved" className="mt-1 size-4 accent-brand" checked={addressId === x.id} onChange={() => { setAddressId(x.id); patch({ address: pickAddress(x) }); }} /><span className="min-w-0 text-sm"><span className="block text-base font-medium">{x.label}</span>{x.fullName}, {x.phone}<span className="block text-muted">{x.addressLine}, {x.area}, {x.district}</span></span></label>)}
                    <label className={cx("flex cursor-pointer items-center gap-3 rounded-ctl border p-3.5", addressId === "new" ? "border-brand bg-brand-soft/50 ring-1 ring-brand" : "hover:bg-sunken/60")}><input type="radio" name="saved" className="size-4 accent-brand" checked={addressId === "new"} onChange={() => { setAddressId("new"); patch({ address: { ...EMPTY_ADDRESS, fullName: user?.fullName ?? "", phone: user?.phone ?? "" } }); }} />Use a different address</label>
                  </div>
                )}
                {(addressId === "new" || !user || !book.data?.length || form.error("address.phone") || form.error("address.area")) && <AddressFields value={a} error={form.error} onChange={(v) => { patch({ address: { ...a, ...v } }); if (v.district) saveDistrict(v.district); }} />}
                {user && addressId === "new" && <Tick className="mt-3" checked={values.saveAddress} onChange={(e) => patch({ saveAddress: e.target.checked })}>Save this address to my account</Tick>}
                {!user && <Input wrap="mt-4" label="Email" type="email" autoComplete="email" optional hint="We send the invoice and delivery updates here." {...form.text("email")} />}
              </Panel>
              <Panel title="Delivery speed">
                {!a.district || !a.area ? <p className="text-muted">Choose your district and area first.</p> : q.shipping.length === 0 ? <p className="text-danger">{q.store?.name} does not deliver to {a.area}, {a.district}.</p> : (
                  <div className="grid gap-2.5 sm:grid-cols-2">{q.shipping.map((o) => <label key={o.service} className={cx("flex cursor-pointer gap-3 rounded-ctl border p-3.5", service === o.service ? "border-brand bg-brand-soft/50 ring-1 ring-brand" : "hover:bg-sunken/60")}><input type="radio" name="service" className="mt-1 size-4 accent-brand" checked={service === o.service} onChange={() => patch({ service: o.service })} /><span className="flex-1"><span className="font-medium">{o.service === "express" ? "Express" : "Standard"}</span><span className="block text-sm text-muted">{days(o.minDays, o.maxDays)}</span></span><span className="font-medium">{o.fee ? money(o.fee) : "Free"}</span></label>)}</div>
                )}
              </Panel>
              <Panel title="Payment">
                <div className="space-y-2.5">
                  {methods.map((m) => (
                    <div key={m.method} className={cx("rounded-ctl border", method?.method === m.method && "border-brand ring-1 ring-brand")}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3.5"><input type="radio" name="payment" className="size-4 accent-brand" checked={method?.method === m.method} onChange={() => patch({ paymentMethod: m.method })} /><span className="font-medium">{PAYMENT_METHOD_LABEL[m.method]}</span>{m.method === "cod" && advance.amount > 0 && <span className="text-sm text-muted">advance {money(advance.amount)}</span>}</label>
                      {method?.method === m.method && (m.method === "cod" ? (
                        <div className="space-y-4 px-3.5 pb-4">
                          <p className="text-sm whitespace-pre-line text-muted">{m.instructions || "Pay the courier when your parcel arrives."}</p>
                          {advance.amount > 0 && (
                            <div className="space-y-3 rounded-ctl border border-line bg-sunken p-3.5">
                              <div className="text-sm">
                                <p className="font-medium">This store asks for an advance of {money(advance.amount)} before dispatch.</p>
                                <p className="mt-1 text-muted">Pay it now with one of the store's methods below, then place the order. The seller checks the transaction and confirms; the rest, {money(Math.max(0, q.total - advance.amount))}, is paid on delivery.</p>
                              </div>
                              {wallets.length === 0 ? (
                                <Note tone="warn">This store requires an advance but has no online payment method set up. Message the store before ordering.</Note>
                              ) : (
                                <>
                                  <fieldset className="space-y-2">
                                    <legend className="mb-1 text-sm font-medium">Pay the advance with</legend>
                                    {wallets.map((w) => (
                                      <label key={w.method} className={cx("flex min-h-11 cursor-pointer items-center gap-3 rounded-ctl border px-3", values.advanceMethod === w.method ? "border-brand bg-brand-soft/50 ring-1 ring-brand" : "bg-surface hover:bg-sunken/60")}>
                                        <input type="radio" name="advanceMethod" className="size-4 accent-brand" checked={values.advanceMethod === w.method} onChange={() => patch({ advanceMethod: w.method })} />
                                        <span className="text-sm"><span className="font-medium">{PAYMENT_METHOD_LABEL[w.method]}</span>{w.accountName && <span className="text-muted"> - {w.accountName}</span>}</span>
                                      </label>
                                    ))}
                                  </fieldset>
                                  {advanceWallet && (
                                    <div className="space-y-3">
                                      <WalletDetails m={advanceWallet} amount={advance.amount} />
                                      <div className="grid gap-4 sm:grid-cols-2">
                                        <Input label="Transaction ID" optional={!advanceWallet.requiresReference} autoCapitalize="characters" className="font-mono" hint={advanceWallet.requiresReference ? "It is in the confirmation message." : "You can add it later from the order page."} {...form.text("advanceReference")} />
                                        <Input label="Number you paid from" optional type="tel" inputMode="tel" placeholder="01XXXXXXXXX" {...form.text("advanceSenderNumber")} />
                                      </div>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-4 px-3.5 pb-4">
                          <WalletDetails m={m} amount={q.total} />
                          <div className="grid gap-4 sm:grid-cols-2"><Input label="Transaction ID" optional={!m.requiresReference} autoCapitalize="characters" className="font-mono" hint={m.requiresReference ? "It is in the confirmation message." : "You can add it later from the order page."} {...form.text("transactionReference")} /><Input label="Number you paid from" optional type="tel" inputMode="tel" placeholder="01XXXXXXXXX" {...form.text("senderNumber")} /></div>
                          <p className="text-sm text-muted">The seller checks the payment by hand before confirming the order. This site never asks for your PIN or a one-time code.</p>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </Panel>
            </div>
            <div className="lg:sticky lg:top-32 lg:self-start">
              <div className="box space-y-5 p-5">
                <h2 className="text-base">Order from {q.store?.name}</h2>
                <ul className="space-y-3">{q.lines.map((l) => <li key={l.variantId} className="flex gap-3"><Photo src={l.image} alt="" contain className="size-13 shrink-0 rounded-ctl border" /><div className="min-w-0 flex-1 text-sm"><p className="line-clamp-2 font-medium">{l.name}</p><p className="text-muted">{l.variantName ? `${l.variantName}, ` : ""}{l.quantity} × {money(l.unitPrice)}</p>{l.issue && <p className="text-danger">{l.issue}</p>}</div><span className="text-sm font-medium">{money(l.lineTotal)}</span></li>)}</ul>
                <CouponBox q={q} params={params} onChange={(next) => page.setData({ quote: next, methods, codAdvance: advance })} />
                <Totals q={q} district={a.district} />
                {values.paymentMethod === "cod" && advance.amount > 0 && (
                  <div className="space-y-1.5 rounded-ctl bg-sunken p-3.5 text-sm">
                    <p className="flex justify-between font-medium"><span>Advance due now</span><span>{money(advance.amount)}</span></p>
                    <p className="flex justify-between text-muted"><span>Remaining on delivery</span><span>{money(Math.max(0, q.total - advance.amount))}</span></p>
                    {advanceBlocked && <p className="text-copper">Choose how to pay the advance above to continue.</p>}
                  </div>
                )}
                {q.issues.length > 0 && <Note tone="warn"><ul>{q.issues.map((i) => <li key={i}>{i}</li>)}</ul></Note>}
                <Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy} disabled={!ready || q.issues.length > 0 || page.loading || advanceBlocked}>Place order, {money(q.total)}</Button>
                <p className="text-sm text-muted">By ordering you agree to the <Link to="/terms" className="underline">terms</Link> and this store's return policy.</p>
              </div>
            </div>
          </form>
        )}
      </Load>
    </div>
  );
}
const pickAddress = ({ fullName, phone, addressLine, district, area, postalCode, instructions }: Address): AddressValues => ({ fullName, phone, addressLine, district, area, postalCode, instructions });

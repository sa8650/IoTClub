import { Bell, Heart, Home, LifeBuoy, MapPin, MessageSquare, Package, ShieldCheck, Star, Store, User } from "lucide-react";
import { Suspense, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useParams } from "react-router";
import { TICKET_CATEGORY_LABEL } from "../../../shared/domain";
import { AddressFields, districtOptions, EMPTY_ADDRESS, ImagePicker, Photo, ProductGrid, Status, StoreTile, type AddressValues } from "../../components/bits";
import { MessageCentre } from "../../components/chat";
import { NoticeList } from "../../components/notices";
import { RouteFallback } from "../../components/shell";
import { Badge, Button, cx, Dialog, Empty, Facts, FormError, Input, LinkButton, Load, Loading, Note, PageHead, Pager, Panel, Select, Stars, Stats, Tabs, Textarea, Tick, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, count, date, dateTime, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Address, OrderRow, Page, ProductCard, Review, StoreCard, Ticket } from "../../lib/types";
import { Password } from "../auth";
import { ReviewDialog } from "../shop/order";

const NAV = [["/account", "Overview", User], ["/account/orders", "Orders", Package], ["/account/messages", "Messages", MessageSquare], ["/account/wishlist", "Wishlist", Heart], ["/account/stores", "Followed stores", Store], ["/account/reviews", "Reviews", Star], ["/account/addresses", "Addresses", MapPin], ["/account/notifications", "Notifications", Bell], ["/account/support", "Support", LifeBuoy], ["/account/security", "Profile and security", ShieldCheck]] as const;

export function AccountLayout() {
  const { user, session, error } = useSession();
  const { pathname, search } = useLocation();
  if (!session) return error ? null : <Loading />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  const badge: Record<string, number> = { "/account/messages": session.counts.messages, "/account/notifications": session.counts.notifications };
  return (
    <div className="page pt-5 lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-10 lg:pt-8">
      <nav aria-label="Account" className={cx("mb-5 lg:mb-0", pathname !== "/account" && "max-lg:hidden")}>
        <ul className="lg:sticky lg:top-32 max-lg:box max-lg:divide-y max-lg:overflow-hidden">{NAV.map(([to, label, Icon]) => <li key={to} className={to === "/account" ? "max-lg:hidden" : ""}><NavLink to={to} end={to === "/account"} className={({ isActive }) => cx("flex min-h-11 items-center gap-3 px-3 lg:min-h-10 lg:rounded-ctl", isActive ? "lg:bg-brand-soft lg:font-semibold lg:text-brand" : "hover:bg-sunken")}><Icon className="size-4.5 shrink-0" aria-hidden /><span className="flex-1">{label}</span>{badge[to] ? <span className="rounded-full bg-copper px-1.5 text-xs leading-5 font-semibold text-surface">{badge[to]}</span> : null}</NavLink></li>)}</ul>
      </nav>
      <div className="min-w-0">
        {pathname !== "/account" && <Link to="/account" className="mb-3 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted hover:underline lg:hidden"><Home className="size-4" aria-hidden />Account menu</Link>}
        <Suspense fallback={<RouteFallback />}><Outlet /></Suspense>
      </div>
    </div>
  );
}

interface ToReview { invoiceId: string; productId: string; name: string; slug: string; deliveredAt: number; storeName: string; image: string | null }
function OrderList({ items }: { items: OrderRow[] }) {
  return <ul className="box divide-y overflow-hidden">{items.map((o) => <li key={o.id}><Link to={`/orders/${o.invoiceId}`} className="flex items-center gap-4 p-4 hover:bg-sunken/60"><Photo src={o.image} alt="" contain className="size-14 shrink-0 rounded-ctl border" /><span className="min-w-0 flex-1"><span className="line-clamp-1 font-medium">{o.firstItem}{o.itemCount > 1 && <span className="font-normal text-muted"> and {o.itemCount - 1} more</span>}</span><span className="block text-sm text-muted">{o.storeName}, {date(o.createdAt)}</span><span className="block font-mono text-xs text-muted">{o.invoiceId}</span></span><span className="shrink-0 text-right"><span className="block font-medium">{money(o.total)}</span><Status kind="order" value={o.status} /></span></Link></li>)}</ul>;
}
function ReviewPrompts({ items, done }: { items: ToReview[]; done: () => Promise<void> }) {
  const [open, setOpen] = useState<ToReview | null>(null);
  return <><ul className="box divide-y">{items.map((r) => <li key={r.invoiceId + r.productId} className="flex flex-wrap items-center gap-3 p-4"><Photo src={r.image} alt="" contain className="size-12 rounded-ctl border" /><div className="min-w-0 flex-1 basis-44"><p className="line-clamp-1 font-medium">{r.name}</p><p className="text-sm text-muted">{r.storeName}, delivered {date(r.deliveredAt)}</p></div><Button size="sm" onClick={() => setOpen(r)}>Write a review</Button></li>)}</ul><ReviewDialog invoiceId={open?.invoiceId ?? ""} item={open} onClose={() => setOpen(null)} done={done} /></>;
}

export function Overview() {
  useTitle("My account");
  const { user, session } = useSession();
  const data = useApi<{ counts: Record<string, number>; recentOrders: OrderRow[]; toReview: ToReview[] }>("/account/overview");
  return (
    <div>
      <PageHead title={`Hello, ${user!.fullName.split(" ")[0]}`}>{user!.email}</PageHead>
      <Load of={data}>
        {(d) => (
          <div className="space-y-8">
            <Stats items={[{ label: "Active orders", value: d.counts.activeOrders ?? 0, to: "/account/orders?status=active" }, { label: "Wishlist", value: d.counts.wishlist ?? 0, to: "/account/wishlist" }, { label: "Unread messages", value: session?.counts.messages ?? 0, to: "/account/messages", alert: Boolean(session?.counts.messages) }, { label: "Open support requests", value: d.counts.openTickets ?? 0, to: "/account/support" }]} />
            {d.toReview.length > 0 && <section><h2 className="mb-3 text-lg">Waiting for your review</h2><ReviewPrompts items={d.toReview} done={data.reload} /></section>}
            <section><div className="mb-3 flex items-baseline justify-between"><h2 className="text-lg">Recent orders</h2>{d.recentOrders.length > 0 && <Link to="/account/orders" className="font-medium text-brand hover:underline">See all</Link>}</div>{d.recentOrders.length ? <OrderList items={d.recentOrders} /> : <Empty icon={Package} title="No orders yet" action={<LinkButton to="/products" tone="primary">Browse products</LinkButton>} />}</section>
          </div>
        )}
      </Load>
    </div>
  );
}
export function Orders() {
  useTitle("Orders");
  const { get, set } = useFilters();
  const list = useApi<Page<OrderRow>>(`/account/orders${query({ status: get("status"), page: get("page") })}`);
  return <div><PageHead title="Orders" /><Tabs label="Order status" value={get("status")} onChange={(v) => set({ status: v })} items={[{ value: "", label: "All" }, { value: "active", label: "Active" }, { value: "delivered", label: "Delivered" }, { value: "cancelled", label: "Cancelled and returned" }]} /><Load of={list}>{(d) => d.items.length ? <><OrderList items={d.items} /><Pager page={d.page} pages={d.pages} total={d.total} noun="order" /></> : <Empty icon={Package} title="No orders here" action={<LinkButton to="/products">Browse products</LinkButton>}>Ordered as a guest? <Link to="/track-order" className="underline">Find the order</Link> and add it to your account.</Empty>}</Load></div>;
}

function AddressDialog({ address, onClose, done }: { address: Address | "new"; onClose: () => void; done: () => Promise<void> }) {
  const { user } = useSession();
  const existing = address === "new" ? null : address;
  const form = useForm({ label: existing?.label ?? "Home", isDefault: Boolean(existing?.isDefault), address: (existing ? { fullName: existing.fullName, phone: existing.phone, addressLine: existing.addressLine, district: existing.district, area: existing.area, postalCode: existing.postalCode, instructions: existing.instructions } : { ...EMPTY_ADDRESS, fullName: user?.fullName ?? "", phone: user?.phone ?? "", district: user?.preferredDistrict ?? "" }) as AddressValues });
  return (
    <Dialog open onClose={onClose} title={existing ? "Edit address" : "Add an address"} wide>
      <form className="space-y-4" onSubmit={form.submit(async (v) => { await (existing ? api.put(`/account/addresses/${existing.id}`, v) : api.post("/account/addresses", v)); await done(); onClose(); })}>
        <FormError message={form.message} /><Input wrap="max-w-xs" label="Label" placeholder="Home, office, lab" {...form.text("label")} />
        <AddressFields value={form.values.address} error={form.error} onChange={(v) => form.patch({ address: { ...form.values.address, ...v } })} />
        <Tick checked={form.values.isDefault} onChange={(e) => form.set("isDefault", e.target.checked)}>Use this address first at checkout</Tick>
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save address</Button></div>
      </form>
    </Dialog>
  );
}
export function Addresses() {
  useTitle("Addresses");
  const list = useApi<Address[]>("/account/addresses");
  const [open, setOpen] = useState<Address | "new" | null>(null);
  const [busy, run] = useAction();
  const ask = useAsk();
  return (
    <div>
      <PageHead title="Addresses" action={<Button tone="primary" onClick={() => setOpen("new")}>Add address</Button>} />
      <Load of={list}>{(rows) => rows.length ? <ul className="grid gap-3 sm:grid-cols-2">{rows.map((a) => <li key={a.id} className="box flex flex-col p-4"><p className="flex items-center gap-2 font-semibold">{a.label}{Boolean(a.isDefault) && <Badge tone="good">Default</Badge>}</p><p className="mt-1.5">{a.fullName}, {a.phone}</p><p className="text-muted">{a.addressLine}, {a.area}, {a.district} {a.postalCode}</p><div className="mt-3 flex gap-2"><Button size="sm" onClick={() => setOpen(a)}>Edit</Button><Button size="sm" tone="quiet" busy={busy} onClick={async () => { if ((await ask({ title: `Delete ${a.label}?`, confirm: "Delete", danger: true })) !== null) { await run(() => api.delete(`/account/addresses/${a.id}`)); await list.reload(); } }}>Delete</Button></div></li>)}</ul> : <Empty icon={MapPin} title="No saved addresses" action={<Button tone="primary" onClick={() => setOpen("new")}>Add address</Button>}>Saved addresses make checkout faster.</Empty>}</Load>
      {open && <AddressDialog address={open} onClose={() => setOpen(null)} done={list.reload} />}
    </div>
  );
}

export function Wishlist() {
  useTitle("Wishlist");
  const { get } = useFilters();
  const list = useApi<Page<ProductCard>>(`/account/wishlist${query({ page: get("page") })}`);
  const [busy, run] = useAction();
  const { refresh } = useSession();
  return <div><PageHead title="Wishlist" /><Load of={list}>{(d) => d.items.length ? <><div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">{d.items.map((p) => <div key={p.id} className="flex flex-col"><ProductGrid items={[p]} className="flex-1" /><Button size="sm" className="mt-3" disabled={busy} onClick={() => void run(async () => { await api.delete(`/account/wishlist/${p.id}`); await Promise.all([list.reload(), refresh()]); })}>Remove</Button></div>)}</div><Pager page={d.page} pages={d.pages} total={d.total} noun="product" /></> : <Empty icon={Heart} title="Your wishlist is empty" action={<LinkButton to="/products">Browse products</LinkButton>}>Choose Save on a product page to keep it here.</Empty>}</Load></div>;
}
export function Following() {
  useTitle("Followed stores");
  const list = useApi<StoreCard[]>("/account/following");
  return <div><PageHead title="Followed stores" /><Load of={list}>{(d) => d.length ? <div className="grid gap-3 sm:grid-cols-2">{d.map((s) => <StoreTile key={s.id} s={s} />)}</div> : <Empty icon={Store} title="You follow no stores yet" action={<LinkButton to="/stores">Browse stores</LinkButton>} />}</Load></div>;
}
export function Reviews() {
  useTitle("Reviews");
  const data = useApi<{ written: (Review & { status: string; moderationNote: string })[]; pending: ToReview[] }>("/account/reviews");
  return (
    <div><PageHead title="Reviews" /><Load of={data}>{(d) => <div className="space-y-8">
      {d.pending.length > 0 && <section><h2 className="mb-3 text-lg">Waiting for your review</h2><ReviewPrompts items={d.pending} done={data.reload} /></section>}
      <section>{d.pending.length > 0 && <h2 className="mb-3 text-lg">Your reviews</h2>}{d.written.length ? <ul className="box divide-y">{d.written.map((r) => <li key={r.id} className="p-4"><div className="flex flex-wrap items-center gap-2.5"><Link to={`/product/${r.productSlug}`} className="font-medium hover:underline">{r.productName}</Link><Stars value={r.rating} />{r.status !== "visible" && <Status value={r.status} />}<span className="text-sm text-muted">{date(r.createdAt)}</span></div>{r.title && <p className="mt-1.5 font-medium">{r.title}</p>}<p className="mt-0.5 whitespace-pre-line">{r.body}</p>{r.moderationNote && <p className="mt-1.5 text-sm text-danger">Hidden by our team: {r.moderationNote}</p>}{r.sellerResponse && <p className="mt-2 border-l-2 border-brand pl-3 text-muted">Seller: {r.sellerResponse}</p>}</li>)}</ul> : !d.pending.length && <Empty icon={Star} title="No reviews yet">You can review a product after it is delivered.</Empty>}</section>
    </div>}</Load></div>
  );
}
export const Messages = () => <MessageCentre side="buyer" base="/account/messages" />;
export const Notifications = () => <NoticeList />;

export function TicketList({ side }: { side?: "seller" }) {
  const list = useApi<Ticket[]>(`/support/tickets${side ? "?side=seller" : ""}`);
  return <Load of={list}>{(d) => d.length ? <ul className="box divide-y overflow-hidden">{d.map((t) => <li key={t.id}><Link to={`/account/support/${t.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-sunken/60"><span className="min-w-0 flex-1 basis-56"><span className="block font-medium">{t.subject}</span><span className="text-sm text-muted"><span className="font-mono">{t.number}</span>, {TICKET_CATEGORY_LABEL[t.category]}, {ago(t.updatedAt)}</span></span><Status kind="ticket" value={t.status} /></Link></li>)}</ul> : <Empty icon={LifeBuoy} title={side ? "No support requests about your orders" : "No support requests"} action={side ? undefined : <LinkButton to="/contact">Contact support</LinkButton>} />}</Load>;
}
export function Support() { useTitle("Support"); return <div><PageHead title="Support" action={<LinkButton to="/contact" tone="primary">New request</LinkButton>} /><TicketList /></div>; }

export function TicketThread({ messages, base = "/api/support/evidence" }: { messages: NonNullable<Ticket["messages"]>; base?: string }) {
  const who: Record<string, string> = { admin: "Support team", customer: "Customer", seller: "Seller" };
  return <ol className="space-y-4">{messages.map((m) => <li key={m.id} className={cx("rounded-box border p-4", m.isInternal ? "border-dashed bg-warn-soft/60" : m.role === "admin" ? "bg-brand-soft/50" : "bg-surface")}><p className="mb-1.5 flex flex-wrap items-center gap-x-2 text-sm"><span className="font-semibold">{m.role === "admin" && !m.isInternal ? who.admin : (m.author ?? who[m.role])}</span>{m.isInternal ? <Badge tone="warn">Internal note</Badge> : m.role !== "admin" && <span className="text-muted">{who[m.role]}</span>}<span className="text-muted">{dateTime(m.createdAt)}</span></p><p className="[overflow-wrap:anywhere] whitespace-pre-line">{m.body}</p>{m.hasEvidence ? <a href={`${base}/${m.id}`} target="_blank" rel="noopener" className="mt-2 inline-block text-brand underline">Open attachment</a> : null}</li>)}</ol>;
}
export function SupportTicket() {
  const { id = "" } = useParams();
  const ticket = useApi<Ticket & { role: string }>(`/support/tickets/${id}`);
  const form = useForm({ body: "" });
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  useTitle(ticket.data?.subject);
  return (
    <Load of={ticket}>
      {(t) => (
        <div className="max-w-3xl">
          <PageHead title={t.subject}><span className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm">{t.number}</span><Status kind="ticket" value={t.status} /></span></PageHead>
          <Facts className="mb-6" items={[["Topic", TICKET_CATEGORY_LABEL[t.category]], ["Store", t.storeName], ["Order", t.invoiceId && <Link className="font-mono underline" to={t.role === "seller" ? `/seller/orders/${t.orderId}` : `/orders/${t.invoiceId}`}>{t.invoiceId}</Link>]]} />
          {t.resolution && <Note tone="good" className="mb-5" title="Resolution">{t.resolution}</Note>}
          <TicketThread messages={t.messages ?? []} />
          {t.status === "closed" ? <Note className="mt-5">This request is closed. <Link to="/contact" className="underline">Open a new one</Link> if you still need help.</Note> : (
            <form className="mt-6 space-y-3" onSubmit={form.submit(async (v) => { await api.post(`/support/tickets/${id}/messages`, { body: v.body, evidenceAssetId: file?.id }); form.reset({ body: "" }); setFile(null); await ticket.reload(); })}>
              <FormError message={form.message} /><Textarea label="Reply" {...form.text("body")} />
              <div className="flex flex-wrap items-center gap-3"><Button type="submit" tone="primary" busy={form.busy} disabled={form.values.body.trim().length < 2}>Send reply</Button><ImagePicker purpose="evidence" label="Attach a file" accept="image/jpeg,image/png,image/webp,application/pdf" className="h-10 py-0!" onUploaded={(u, f) => setFile({ id: u.id, name: f.name })} />{file && <span className="text-sm text-muted">{file.name}</span>}</div>
            </form>
          )}
        </div>
      )}
    </Load>
  );
}

function deviceName(ua: string): string {
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [browser, os].filter(Boolean).join(" on ") || "Unknown device";
}
export function Security() {
  useTitle("Profile and security");
  const { user, refresh } = useSession();
  const toast = useToast();
  const profile = useForm({ fullName: user!.fullName, phone: user!.phone ?? "", preferredDistrict: user!.preferredDistrict ?? "" });
  const pass = useForm({ currentPassword: "", newPassword: "" });
  const sessions = useApi<{ id: string; userAgent: string; createdAt: number; lastSeenAt: number; current: boolean }[]>("/account/sessions");
  const [busy, run] = useAction();
  return (
    <div className="max-w-2xl space-y-6">
      <PageHead title="Profile and security" />
      <Panel title="Profile"><form className="space-y-4" onSubmit={profile.submit(async (v) => { await api.patch("/account/profile", v); await refresh(); toast("Profile saved"); })}><FormError message={profile.message} /><Input label="Email" value={user!.email} disabled hint="To change your email address, contact support." /><div className="grid gap-4 sm:grid-cols-2"><Input label="Full name" autoComplete="name" {...profile.text("fullName")} /><Input label="Mobile number" optional type="tel" {...profile.text("phone")} /></div><Select label="Your district" optional placeholder="Not set" options={districtOptions} {...profile.text("preferredDistrict")} hint="Used to show delivery fees and nearby products." /><Button type="submit" tone="primary" busy={profile.busy}>Save profile</Button></form></Panel>
      <Panel title="Password"><form className="space-y-4" onSubmit={pass.submit(async (v) => { await api.post("/account/password", v); pass.reset({ currentPassword: "", newPassword: "" }); await Promise.all([refresh(), sessions.reload()]); toast("Password changed. Other devices were signed out."); })}><FormError message={pass.message} /><div className="grid gap-4 sm:grid-cols-2"><Password label="Current password" autoComplete="current-password" {...pass.text("currentPassword")} /><Password label="New password" autoComplete="new-password" hint="At least 10 characters." {...pass.text("newPassword")} /></div><Button type="submit" tone="primary" busy={pass.busy}>Change password</Button></form></Panel>
      <Panel title="Signed-in devices"><Load of={sessions}>{(rows) => <ul className="divide-y">{rows.map((s) => <li key={s.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"><div><p className="font-medium">{deviceName(s.userAgent)}</p><p className="text-sm text-muted">{s.current ? "This device" : `Last used ${ago(s.lastSeenAt)}`}, signed in {date(s.createdAt)}</p></div>{!s.current && <Button size="sm" busy={busy} onClick={() => void run(async () => { await api.delete(`/account/sessions/${s.id}`); await sessions.reload(); }, "Device signed out")}>Sign out</Button>}</li>)}</ul>}</Load><p className="mt-4 text-sm text-muted">{count(sessions.data?.length ?? 0, "device")} signed in.</p></Panel>
    </div>
  );
}

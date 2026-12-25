import { BadgeCheck, EyeOff, Lock, Store, Users } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { STORE_STATUS_LABEL, type OrderStatus, type StoreStatus, type TicketStatus } from "../../../shared/domain";
import { areaOptions, districtOptions, ScoreBreakdown, Status, StoreLogo, TIER_LABEL } from "../../components/bits";
import { Badge, Button, buttonClass, Crumbs, Dialog, Empty, Facts, FormError, Input, LinkButton, Load, Note, PageHead, Pager, Panel, Pick, Prose, SearchBox, Stars, Stats, Switch, Table, Tabs, Textarea, Tick, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, count, date, dateTime, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Breakdown, Page, Tab } from "../../lib/types";
import { BUSINESS_TYPES, DOC_LABEL } from "../seller/verification";

const tabCount = (tabs: Tab[] | undefined, status: string) => tabs?.find((t) => t.status === status)?.n ?? 0;

// --------------------------------------------------------------- customers

interface CustomerRow { id: string; fullName: string; email: string; phone: string | null; status: string; verifiedAt: number | null; createdAt: number; lastLoginAt: number | null; storeName: string | null; storeId: string | null; role: string | null; orders: number }
export function Customers() {
  useTitle("Customers");
  const { get, set } = useFilters();
  const list = useApi<Page<CustomerRow>>(`/admin/customers${query({ q: get("q"), status: get("status"), page: get("page") })}`);
  return (
    <div>
      <PageHead title="Customers" />
      <div className="mb-4 flex flex-wrap gap-2"><SearchBox placeholder="Name, email or phone" /><Pick label="Status" placeholder="Any status" options={{ active: "Active", suspended: "Suspended", unverified: "Email not confirmed" }} value={get("status")} onChange={(e) => set({ status: e.target.value })} /></div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(u) => u.id} to={(u) => `/admin/customers/${u.id}`} empty={<Empty icon={Users} title="Nobody matches" />} columns={[
        { head: "Name", cell: (u) => <>{u.fullName}<span className="block text-sm font-normal text-muted">{u.email}</span></> },
        { head: "Status", cell: (u) => <span className="flex flex-wrap gap-1.5">{!u.verifiedAt ? <Badge tone="warn">Email not confirmed</Badge> : <Status value={u.status} />}{u.role && <Badge tone="copper">{u.role}</Badge>}</span> },
        { head: "Store", cell: (u) => u.storeId ? <Link to={`/admin/stores/${u.storeId}`} className="underline">{u.storeName || "Unnamed"}</Link> : "" }, { head: "Orders", right: true, cell: (u) => u.orders }, { head: "Joined", cell: (u) => date(u.createdAt) }, { head: "Last sign-in", wide: true, cell: (u) => u.lastLoginAt ? ago(u.lastLoginAt) : "Never" },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="customer" /></>}</Load>
    </div>
  );
}
type CustomerView = Omit<CustomerRow, "orders" | "role"> & { statusReason: string; preferredDistrict: string | null; reviews: number; sessions: number; orders: { id: string; invoiceId: string; status: OrderStatus; total: number; createdAt: number; storeName: string }[]; tickets: { id: string; number: string; subject: string; status: TicketStatus; createdAt: number }[] };
export function Customer() {
  const { id = "" } = useParams();
  const data = useApi<CustomerView>(`/admin/customers/${id}`);
  const { can, user } = useSession();
  const [busy, run] = useAction();
  const ask = useAsk();
  useTitle(data.data?.fullName ?? "Customer");
  const toggle = async (u: CustomerView) => {
    const suspend = u.status === "active";
    const reason = await ask({ title: suspend ? `Suspend ${u.fullName}?` : `Reactivate ${u.fullName}?`, body: suspend ? "The person is signed out everywhere and cannot sign in. Open orders continue." : undefined, confirm: suspend ? "Suspend" : "Reactivate", danger: suspend, input: { label: suspend ? "Reason" : "Note (optional)", required: suspend, min: suspend ? 5 : undefined } });
    if (reason !== null && (await run(() => api.post(`/admin/customers/${id}/status`, { status: suspend ? "suspended" : "active", reason })))) await data.reload();
  };
  return (
    <Load of={data}>
      {(u) => (
        <div className="max-w-5xl space-y-6">
          <div><Crumbs items={[{ label: "Customers", to: "/admin/customers" }, { label: u.fullName }]} /><PageHead title={u.fullName} action={can("customers.manage") && u.id !== user?.id && <Button tone={u.status === "active" ? "danger" : "plain"} busy={busy} onClick={() => void toggle(u)}>{u.status === "active" ? "Suspend account" : "Reactivate account"}</Button>}><Status value={u.status} /></PageHead></div>
          {u.status === "suspended" && <Note tone="danger" title="Suspended">{u.statusReason}</Note>}
          <Panel><Facts className="lg:grid-cols-3!" items={[["Email", <a key="m" href={`mailto:${u.email}`} className="underline">{u.email}</a>], ["Mobile", u.phone], ["District", u.preferredDistrict], ["Email confirmed", date(u.verifiedAt) || "No"], ["Joined", date(u.createdAt)], ["Last sign-in", dateTime(u.lastLoginAt) || "Never"], ["Signed-in devices", String(u.sessions)], ["Reviews", String(u.reviews)], ["Store", u.storeId && <Link key="s" to={`/admin/stores/${u.storeId}`} className="underline">{u.storeName || "Unnamed"}</Link>]]} /></Panel>
          <section><h2 className="mb-3 text-lg">Orders</h2><Table rows={u.orders} rowKey={(o) => o.id} to={can("orders.view") ? (o) => `/admin/orders/${o.id}` : undefined} empty={<Empty icon={Users} title="No orders" />} columns={[{ head: "Order", cell: (o) => <span className="font-mono whitespace-nowrap">{o.invoiceId}</span> }, { head: "Store", cell: (o) => o.storeName }, { head: "Status", cell: (o) => <Status kind="order" value={o.status} /> }, { head: "Placed", cell: (o) => date(o.createdAt) }, { head: "Total", right: true, cell: (o) => money(o.total) }]} /></section>
          {u.tickets.length > 0 && <section><h2 className="mb-3 text-lg">Support requests</h2><Table rows={u.tickets} rowKey={(t) => t.id} to={can("support.manage") ? (t) => `/admin/support/${t.id}` : undefined} empty={null} columns={[{ head: "Subject", cell: (t) => t.subject }, { head: "Number", cell: (t) => <span className="font-mono">{t.number}</span> }, { head: "Status", cell: (t) => <Status kind="ticket" value={t.status} /> }, { head: "Sent", cell: (t) => date(t.createdAt) }]} /></section>}
        </div>
      )}
    </Load>
  );
}

// ------------------------------------------------------------------ stores

interface StoreRow { id: string; name: string; slug: string | null; status: StoreStatus; district: string; isOpen: number; isFeatured: number; isBusinessVerified: number; followers: number; ratingAvg: number; ratingCount: number; createdAt: number; approvedAt: number | null; ownerId: string; ownerName: string; ownerEmail: string; score: number | null; tier: string | null; products: number; orders: number; logo: string | null }
export function Stores() {
  useTitle("Stores");
  const { get, set } = useFilters();
  const list = useApi<Page<StoreRow> & { tabs: Tab[] }>(`/admin/stores${query({ q: get("q"), status: get("status"), featured: get("featured"), page: get("page") })}`);
  return (
    <div>
      <PageHead title="Stores" />
      <div className="mb-4 flex flex-wrap gap-2"><SearchBox placeholder="Store or owner" /><Pick label="Status" placeholder="Any status" options={Object.entries(STORE_STATUS_LABEL).map(([value, label]) => ({ value, label: `${label} (${tabCount(list.data?.tabs, value)})` }))} value={get("status")} onChange={(e) => set({ status: e.target.value })} /><Pick label="Featured" placeholder="All stores" options={{ "1": "Featured only" }} value={get("featured")} onChange={(e) => set({ featured: e.target.value })} /></div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(s) => s.id} to={(s) => `/admin/stores/${s.id}`} empty={<Empty icon={Store} title="No stores match" />} columns={[
        { head: "Store", cell: (s) => <span className="flex items-center gap-3"><StoreLogo src={s.logo} name={s.name || "?"} className="size-10 shrink-0" /><span className="min-w-0">{s.name || "Unnamed application"}<span className="block text-sm font-normal text-muted">{s.ownerName}{s.district && `, ${s.district}`}</span></span></span> },
        { head: "Status", cell: (s) => <span className="flex flex-wrap gap-1.5"><Status kind="store" value={s.status} />{Boolean(s.isFeatured) && <Badge tone="copper">Featured</Badge>}{s.status === "approved" && !s.isOpen && <Badge>Closed</Badge>}</span> },
        { head: "Score", right: true, cell: (s) => s.score === null ? "" : Math.round(s.score) }, { head: "Rating", cell: (s) => s.ratingCount ? <Stars value={s.ratingAvg} count={s.ratingCount} /> : "", wide: true }, { head: "Products", right: true, cell: (s) => s.products }, { head: "Orders", right: true, cell: (s) => s.orders },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="store" /></>}</Load>
    </div>
  );
}
interface StoreView extends Omit<StoreRow, "orders" | "products" | "score" | "tier" | "logo"> {
  description: string; statusReason: string; businessType: keyof typeof BUSINESS_TYPES; area: string; ownerStatus: string;
  businessAddress: string; businessPhone: string; businessEmail: string; supportPhone: string; supportEmail: string; showSupportContact: number;
  announcement: string; closedMessage: string; returnPolicy: string; returnWindowDays: number; shippingPolicy: string; handlingDays: number;
  violations: { id: string; kind: string; points: number; note: string; createdAt: number; revokedAt: number | null; createdBy: string | null }[]; orders: { total: number; delivered: number; sellerCancelled: number; revenue: number };
  events: { event: string; note: string; createdAt: number; actor: string | null }[]; ranking: { score: number; tier: string; breakdown: Breakdown; overridePoints: number | null; overrideReason: string } | null;
}
function ViolationDialog({ id, onClose, done }: { id: string; onClose: () => void; done: () => Promise<void> }) {
  const form = useForm({ kind: "", points: "5", note: "" });
  return <Dialog open onClose={onClose} title="Record a violation"><form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post(`/admin/stores/${id}/violations`, { ...v, points: Number(v.points) || 0 }); await done(); onClose(); })}><FormError message={form.message} /><Input label="What was broken" list="violation-kinds" placeholder="Counterfeit item" {...form.text("kind")} /><datalist id="violation-kinds">{["Counterfeit item", "Misleading listing", "Prohibited item", "Abusive messages", "Order fraud", "Asked customer to pay outside the platform"].map((k) => <option key={k} value={k} />)}</datalist><Input label="Points taken from the score" inputMode="numeric" hint="1 to 20." {...form.text("points")} /><Textarea label="Details" hint="The seller sees this." {...form.text("note")} /><div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="danger" busy={form.busy}>Record violation</Button></div></form></Dialog>;
}
/** The seller's own store-page fields, edited here by an administrator. The save is audited server-side. */
function StoreProfileForm({ s, done }: { s: StoreView; done: () => Promise<void> }) {
  const toast = useToast();
  const form = useForm({
    name: s.name || "", district: s.district || "", area: s.area || "",
    businessAddress: s.businessAddress || "", businessPhone: s.businessPhone || "", businessEmail: s.businessEmail || "",
    supportPhone: s.supportPhone || "", supportEmail: s.supportEmail || "", showSupportContact: Boolean(s.showSupportContact),
    description: s.description || "", announcement: s.announcement || "", isOpen: Boolean(s.isOpen), closedMessage: s.closedMessage || "",
    returnPolicy: s.returnPolicy || "", shippingPolicy: s.shippingPolicy || "",
    returnWindowDays: String(s.returnWindowDays), handlingDays: String(s.handlingDays),
  });
  const v = form.values;
  const whole = (value: string, label: string): number => { if (!/^\d+$/.test(value.trim())) throw new Error(`${label} must be a whole number.`); return Number(value); };
  return (
    <form className="space-y-4" onSubmit={form.submit(async (x) => {
      await api.put(`/admin/stores/${s.id}/profile`, { ...x, returnWindowDays: whole(x.returnWindowDays, "The return period"), handlingDays: whole(x.handlingDays, "Packing time") });
      toast("Store details saved", "good");
      await done();
    })}>
      <FormError message={form.message} />
      <Note tone="warn" title="Administrator edit">You are changing this seller's public store profile. The store owner and its web address stay the same, and this change is recorded in the audit log.</Note>
      <Input label="Store name" {...form.text("name")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Pick label="District" placeholder="Choose a district" options={districtOptions} value={v.district} onChange={(e) => { form.set("district", e.target.value); form.set("area", ""); }} />
        <Pick label="City or upazila" placeholder={v.district ? "Choose an area" : "Choose a district first"} options={areaOptions(v.district)} {...form.text("area")} />
      </div>
      <Input label="Business address" optional {...form.text("businessAddress")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Business phone" optional type="tel" {...form.text("businessPhone")} />
        <Input label="Business email" optional type="email" {...form.text("businessEmail")} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Support phone" optional type="tel" {...form.text("supportPhone")} />
        <Input label="Support email" optional type="email" {...form.text("supportEmail")} />
      </div>
      <Tick checked={v.showSupportContact} onChange={(e) => form.set("showSupportContact", e.target.checked)}>Show the support contact on the store page</Tick>
      <Textarea label="About the store" {...form.text("description")} />
      <Input label="Announcement" optional {...form.text("announcement")} />
      <Switch label={v.isOpen ? "The store is open" : "The store is closed"} checked={v.isOpen} onChange={(x) => form.set("isOpen", x)} />
      {!v.isOpen && <Input label="Message to customers" optional placeholder="Back on Sunday" {...form.text("closedMessage")} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Return period" suffix="days" inputMode="numeric" {...form.text("returnWindowDays")} />
        <Input label="Packing time" suffix="days" inputMode="numeric" {...form.text("handlingDays")} />
      </div>
      <Textarea label="Return rules" optional {...form.text("returnPolicy")} />
      <Textarea label="Delivery information" optional {...form.text("shippingPolicy")} />
      <Button type="submit" tone="primary" busy={form.busy}>Save store details</Button>
    </form>
  );
}
export function StoreDetail() {
  const { id = "" } = useParams();
  const data = useApi<StoreView>(`/admin/stores/${id}`);
  const { can } = useSession();
  const [busy, run] = useAction();
  const [adding, setAdding] = useState(false);
  const ask = useAsk();
  useTitle(data.data?.name || "Store");
  const manage = can("sellers.manage");
  const flag = (change: Record<string, boolean>) => void run(async () => { await api.post(`/admin/stores/${id}/flags`, change); await data.reload(); });
  const toggle = async (s: StoreView) => {
    const suspend = s.status === "approved";
    const reason = await ask({ title: suspend ? `Suspend ${s.name}?` : `Reinstate ${s.name}?`, body: suspend ? "All its products leave the shop. The seller can still finish open orders." : "The store and its products come back.", confirm: suspend ? "Suspend store" : "Reinstate store", danger: suspend, input: { label: "Reason, shown to the seller", required: true, min: 5 } });
    if (reason !== null && (await run(() => api.post(`/admin/stores/${id}/status`, { status: suspend ? "suspended" : "approved", reason })))) await data.reload();
  };
  return (
    <Load of={data}>
      {(s) => (
        <div className="max-w-6xl">
          <Crumbs items={[{ label: "Stores", to: "/admin/stores" }, { label: s.name || "Application" }]} />
          <PageHead title={s.name || "Unnamed application"} action={<>{s.status === "approved" && <LinkButton to={`/store/${s.slug}`}>View store</LinkButton>}{can("sellers.verify") && <LinkButton to={`/admin/verification/${s.id}`}>Verification</LinkButton>}{manage && ["approved", "suspended"].includes(s.status) && <Button tone={s.status === "approved" ? "danger" : "primary"} busy={busy} onClick={() => void toggle(s)}>{s.status === "approved" ? "Suspend store" : "Reinstate store"}</Button>}</>}><Status kind="store" value={s.status} /></PageHead>
          {s.statusReason && <Note tone={s.status === "suspended" ? "danger" : "warn"} className="mb-6">{s.statusReason}</Note>}
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-6">
              <Stats items={[{ label: "Orders", value: s.orders.total }, { label: "Delivered", value: s.orders.delivered }, { label: "Cancelled by seller", value: s.orders.sellerCancelled, alert: s.orders.sellerCancelled > 0 }, { label: "Delivered sales", value: money(s.orders.revenue) }]} />
              <Panel title="Details"><Facts items={[["Owner", <Link key="o" to={`/admin/customers/${s.ownerId}`} className="underline">{s.ownerName}</Link>], ["Email", s.ownerEmail], ["Type", BUSINESS_TYPES[s.businessType]], ["Location", [s.area, s.district].filter(Boolean).join(", ")], ["Approved", date(s.approvedAt)], ["Followers", String(s.followers)], ["Rating", s.ratingCount ? <Stars key="r" value={s.ratingAvg} count={s.ratingCount} /> : "No reviews"], ["Orders open", s.isOpen ? "Yes" : "Closed by the seller"]]} />{s.description && <div className="mt-4 border-t pt-4"><Prose text={s.description} /></div>}</Panel>
              {manage && <Panel title="Store profile"><StoreProfileForm s={s} done={data.reload} /></Panel>}
              <Panel title="Violations" action={manage && s.status !== "draft" && <Button size="sm" onClick={() => setAdding(true)}>Record violation</Button>}>{s.violations.length ? <ul className="divide-y">{s.violations.map((v) => <li key={v.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0"><div className={v.revokedAt ? "min-w-0 flex-1 text-muted line-through" : "min-w-0 flex-1"}><p className="font-medium">{v.kind}, {count(v.points, "point")}</p><p>{v.note}</p><p className="text-sm text-muted">{date(v.createdAt)}{v.createdBy && ` by ${v.createdBy}`}</p></div>{v.revokedAt ? <Badge>Withdrawn</Badge> : manage && <Button size="sm" disabled={busy} onClick={async () => { if ((await ask({ title: "Withdraw this violation?", body: "The points go back to the store.", confirm: "Withdraw" })) !== null) { await run(() => api.delete(`/admin/stores/${id}/violations/${v.id}`)); await data.reload(); } }}>Withdraw</Button>}</li>)}</ul> : <p className="text-muted">None.</p>}</Panel>
            </div>
            <div className="min-w-0 space-y-6">
              {manage && <Panel title="Badges"><Switch label="Featured store" hint="Can show up on the homepage." checked={Boolean(s.isFeatured)} disabled={busy} onChange={(v) => flag({ isFeatured: v })} /><Switch label="Business verified" hint="Turn on after checking the trade licence." checked={Boolean(s.isBusinessVerified)} disabled={busy} onChange={(v) => flag({ isBusinessVerified: v })} /></Panel>}
              {s.ranking && <Panel title="Score" action={can("ranking.manage") && <LinkButton size="sm" to={`/admin/ranking?q=${encodeURIComponent(s.name)}`}>Open ranking</LinkButton>}><p className="mb-4"><span className="text-2xl font-semibold">{Math.round(s.ranking.score)}</span> <span className="text-muted">{TIER_LABEL[s.ranking.tier]}</span></p><ScoreBreakdown score={s.ranking.score} breakdown={s.ranking.breakdown} /></Panel>}
              <Panel title="History"><ol className="space-y-3">{s.events.map((e, i) => <li key={i}><p>{e.event}</p>{e.note && <p className="text-muted">{e.note}</p>}<p className="text-sm text-muted">{dateTime(e.createdAt)}{e.actor && `, ${e.actor}`}</p></li>)}</ol></Panel>
            </div>
          </div>
          {adding && <ViolationDialog id={id} onClose={() => setAdding(false)} done={data.reload} />}
        </div>
      )}
    </Load>
  );
}

// ------------------------------------------------------------ verification

interface QueueRow { id: string; name: string; status: StoreStatus; businessType: keyof typeof BUSINESS_TYPES; district: string; category: string | null; ownerName: string; ownerEmail: string; submittedAt: number | null; nidLast4: string | null; documents: number; duplicateNid: number }
export function VerificationQueue() {
  useTitle("Seller applications");
  const { get, set } = useFilters();
  const status = get("status") || "queue";
  const list = useApi<Page<QueueRow> & { tabs: Tab[] }>(`/admin/verification${query({ status, page: get("page") })}`);
  const t = list.data?.tabs;
  return (
    <div>
      <PageHead title="Seller applications" />
      <Tabs label="Status" value={status} onChange={(v) => set({ status: v === "queue" ? null : v })} items={[{ value: "queue", label: "To review", count: tabCount(t, "submitted") + tabCount(t, "under_review") }, { value: "info_required", label: "Waiting for seller", count: tabCount(t, "info_required") }, { value: "draft", label: "Not sent yet", count: tabCount(t, "draft") }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Rejected" }, { value: "suspended", label: "Suspended" }]} />
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(r) => r.id} to={(r) => `/admin/verification/${r.id}`} empty={<Empty icon={BadgeCheck} title={status === "queue" ? "No applications to review" : "Nothing here"} />} columns={[
        { head: "Store", cell: (r) => <>{r.name || "Unnamed"}<span className="block text-sm font-normal text-muted">{r.ownerName}, {r.ownerEmail}</span></> }, { head: "Status", cell: (r) => <><Status kind="store" value={r.status} />{r.duplicateNid > 0 && <Badge tone="danger" className="ml-1.5">NID used before</Badge>}</> },
        { head: "Type", cell: (r) => BUSINESS_TYPES[r.businessType], wide: true }, { head: "District", cell: (r) => r.district }, { head: "Documents", right: true, cell: (r) => r.documents }, { head: "Sent", cell: (r) => r.submittedAt ? ago(r.submittedAt) : "" },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="application" /></>}</Load>
    </div>
  );
}
interface Review {
  id: string; name: string; slug: string | null; description: string; status: StoreStatus; statusReason: string; businessType: keyof typeof BUSINESS_TYPES; businessAddress: string; district: string; area: string; businessPhone: string; businessEmail: string; category: string | null; ownerName: string; ownerEmail: string; accountCreatedAt: number; nidLast4: string | null; submittedAt: number | null; consentAt: number | null; consentVersion: string | null; reviewedAt: number | null; purgeAfter: number | null; purgedAt: number | null; logo: string | null;
  documents: { id: string; kind: string; mime: string; size: number; createdAt: number }[]; events: { event: string; note: string; createdAt: number; actor: string | null }[]; access: { summary: string; createdAt: number; actor: string | null }[]; duplicates: { id: string; name: string; status: StoreStatus }[]; canViewIdentity: boolean;
}
type IdentityData = Record<"legalName" | "dateOfBirth" | "contactPhone" | "contactEmail" | "presentAddress" | "permanentAddress" | "nidNumber" | "extraInfo", string>;
function IdentityPanel({ a, reload }: { a: Review; reload: () => Promise<void> }) {
  const [shown, setShown] = useState<IdentityData | null>(null);
  const [busy, run] = useAction();
  if (a.purgedAt) return <Panel title="Identity"><p className="text-muted">The identity data was deleted on {date(a.purgedAt)}.</p></Panel>;
  if (!a.canViewIdentity) return <Panel title="Identity"><p className="flex gap-2.5 text-muted"><Lock className="mt-0.5 size-4.5 shrink-0" aria-hidden />Your role does not include identity documents.</p></Panel>;
  return (
    <Panel title="Identity" action={shown ? <Button size="sm" icon={EyeOff} onClick={() => setShown(null)}>Hide</Button> : <Button size="sm" busy={busy} onClick={() => void run(async () => { setShown(await api.post<IdentityData>(`/admin/verification/${a.id}/identity`)); await reload(); })}>Show details</Button>}>
      {shown ? <Facts items={[["Legal name", shown.legalName], ["Date of birth", shown.dateOfBirth], ["NID number", <span key="n" className="font-mono">{shown.nidNumber}</span>], ["Mobile", shown.contactPhone], ["Email", shown.contactEmail], ["Present address", shown.presentAddress], ["Permanent address", shown.permanentAddress], ["Note from the seller", shown.extraInfo]]} /> : <p className="text-muted">NID {a.nidLast4 ? `ends in ${a.nidLast4}` : "not given yet"}. Opening the details or a document is recorded with your name.</p>}
      <ul className="mt-4 divide-y border-t">{a.documents.map((d) => <li key={d.id} className="flex items-center justify-between gap-3 py-2.5"><span>{DOC_LABEL[d.kind]}<span className="block text-sm text-muted">{d.mime.split("/")[1]?.toUpperCase()}, {Math.round(d.size / 1024)} KB, {date(d.createdAt)}</span></span><a href={`/api/admin/verification/${a.id}/documents/${d.id}`} target="_blank" rel="noopener" onClick={() => setTimeout(() => void reload(), 1500)} className={buttonClass("plain", "sm")}>Open</a></li>)}{!a.documents.length && <li className="py-2.5 text-muted">No documents.</li>}</ul>
    </Panel>
  );
}
export function VerificationReview() {
  const { id = "" } = useParams();
  const data = useApi<Review>(`/admin/verification/${id}`);
  const [busy, run] = useAction();
  const ask = useAsk();
  const toast = useToast();
  useTitle(data.data?.name || "Application");
  const decide = async (decision: "start_review" | "request_info" | "approve" | "reject", name: string) => {
    const setup = { start_review: null, request_info: { title: "Ask for more information", body: "The seller can edit the application again and sees this message.", confirm: "Send", input: { label: "What is missing or wrong?", required: true, min: 10 } }, approve: { title: `Approve ${name}?`, body: "Compare the name and NID number with the documents first. The store opens and the seller can list products.", confirm: "Approve", input: { label: "Note to the seller (optional)" } }, reject: { title: `Reject ${name}?`, body: "The seller sees the reason and can apply again. The documents are deleted later, as set in Settings.", confirm: "Reject", danger: true, input: { label: "Reason", required: true, min: 10 } } }[decision];
    const note = setup ? await ask(setup) : "";
    if (note === null) return;
    if (await run(() => api.post(`/admin/verification/${id}/decision`, { decision, note }))) toast(decision === "approve" ? "Store approved" : decision === "reject" ? "Application rejected" : decision === "request_info" ? "Request sent" : "Review started");
    await data.reload();
  };
  return (
    <Load of={{ ...data, data: data.data?.id === id ? data.data : undefined }}>
      {(a) => {
        const pending = ["submitted", "under_review"].includes(a.status);
        return (
          <div className="max-w-6xl">
            <Crumbs items={[{ label: "Seller applications", to: "/admin/verification" }, { label: a.name || "Unnamed" }]} />
            <PageHead title={a.name || "Unnamed application"} action={<>{a.status === "submitted" && <Button busy={busy} onClick={() => void decide("start_review", a.name)}>Start review</Button>}{pending && <><Button disabled={busy} onClick={() => void decide("request_info", a.name)}>Ask for information</Button><Button tone="danger" disabled={busy} onClick={() => void decide("reject", a.name)}>Reject</Button><Button tone="primary" disabled={busy} onClick={() => void decide("approve", a.name)}>Approve</Button></>}{a.status === "info_required" && <Button tone="danger" disabled={busy} onClick={() => void decide("reject", a.name)}>Reject</Button>}</>}><Status kind="store" value={a.status} /></PageHead>
            {a.duplicates.length > 0 && <Note tone="danger" className="mb-6" title="The same NID was used before">{a.duplicates.map((d, i) => <span key={d.id}>{i > 0 && ", "}<Link to={`/admin/verification/${d.id}`} className="underline">{d.name || "Unnamed"}</Link> ({STORE_STATUS_LABEL[d.status].toLowerCase()})</span>)}</Note>}
            {a.statusReason && <Note className="mb-6">{a.statusReason}</Note>}
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <div className="min-w-0 space-y-6">
                <IdentityPanel key={a.id} a={a} reload={data.reload} />
                <Panel title="Store"><div className="mb-4 flex items-center gap-3"><StoreLogo src={a.logo} name={a.name || "?"} className="size-14" /><p className="font-medium">{a.name}</p></div><Facts items={[["Business type", BUSINESS_TYPES[a.businessType]], ["Main category", a.category], ["Address", [a.businessAddress, a.area, a.district].filter(Boolean).join(", ")], ["Phone", a.businessPhone], ["Email", a.businessEmail], ["Sent", dateTime(a.submittedAt)]]} />{a.description && <div className="mt-4 border-t pt-4"><Prose text={a.description} /></div>}</Panel>
              </div>
              <div className="min-w-0 space-y-6">
                <Panel title="Account"><Facts className="sm:grid-cols-1!" items={[["Name", a.ownerName], ["Email", a.ownerEmail], ["Account created", date(a.accountCreatedAt)], ["Privacy consent", a.consentAt && `${date(a.consentAt)}, version ${a.consentVersion}`], ["Documents are deleted on", date(a.purgeAfter)]]} />{a.canViewIdentity && !a.purgedAt && ["rejected", "suspended", "draft"].includes(a.status) && a.nidLast4 && <Button size="sm" className="mt-4" disabled={busy} onClick={async () => { if ((await ask({ title: "Delete the identity data now?", body: "The NID number, personal details and documents are removed for good.", confirm: "Delete", danger: true })) !== null) { await run(() => api.post(`/admin/verification/${id}/purge`)); await data.reload(); } }}>Delete identity data now</Button>}</Panel>
                <Panel title="History"><ol className="space-y-3">{a.events.map((e, i) => <li key={i}><p>{e.event}</p>{e.note && <p className="text-muted">{e.note}</p>}<p className="text-sm text-muted">{dateTime(e.createdAt)}{e.actor && `, ${e.actor}`}</p></li>)}</ol></Panel>
                {a.access.length > 0 && <Panel title="Who opened the identity data"><ul className="space-y-2 text-sm">{a.access.map((x, i) => <li key={i}>{x.actor}: {x.summary}<span className="block text-muted">{dateTime(x.createdAt)}</span></li>)}</ul></Panel>}
              </div>
            </div>
          </div>
        );
      }}
    </Load>
  );
}

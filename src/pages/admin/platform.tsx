import { ArrowDown, ArrowUp, CircleCheck, CircleDashed, LayoutTemplate, Mail, Plus, ScrollText, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { EmailSettings, PolicySettings, SeoSettings, SiteSettings, VerificationSettings } from "../../../shared/settings";
import { humanize, OneImage, Photo, Status } from "../../components/bits";
import { Badge, Button, cx, Dialog, Empty, Facts, FormError, IconButton, Input, LinkButton, Load, Note, PageHead, Pager, Panel, Pick, SearchBox, Select, Switch, Table, Textarea, Tick, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, count, date, dateTime, dayToMs, msToDay } from "../../lib/format";
import { useApi, useDebounced, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Page, ProductCard, StoreCard } from "../../lib/types";
import { ConfigList, type ConfigItem } from "../auth";

type Done = () => Promise<void>;

// ---------------------------------------------------------------- homepage

interface Banner { id: string; title: string; subtitle: string; ctaLabel: string; showTitle: number; showSubtitle: number; showCta: number; link: string; imageAssetId: string | null; image: string | null; position: number; isActive: number; startsAt: number | null; endsAt: number | null }
interface Section { key: string; title: string; subtitle: string; position: number; isEnabled: number; itemLimit: number; items: { type: string; id: string; name: string | null; status: string | null }[] }
type EditSection = Omit<Section, "isEnabled" | "itemLimit"> & { isEnabled: boolean; itemLimit: string };
const PICKED = ["featured", "featured_stores"];

function BannerDialog({ b, onClose, done }: { b: Banner | null; onClose: () => void; done: Done }) {
  const [image, setImage] = useState(b?.imageAssetId && b.image ? { id: b.imageAssetId, url: b.image } : null);
  const form = useForm({ title: b?.title ?? "", subtitle: b?.subtitle ?? "", ctaLabel: b?.ctaLabel ?? "Browse", showTitle: b ? Boolean(b.showTitle) : true, showSubtitle: b ? Boolean(b.showSubtitle) : false, showCta: b ? Boolean(b.showCta) : false, link: b?.link ?? "/products", position: String(b?.position ?? 0), isActive: b ? Boolean(b.isActive) : true, startsAt: msToDay(b?.startsAt), endsAt: msToDay(b?.endsAt) });
  const v = form.values;
  return (
    <Dialog open onClose={onClose} title={b ? "Edit banner" : "New banner"} wide>
      <form className="space-y-4" onSubmit={form.submit(async (v) => {
        const body = { ...v, position: Number(v.position) || 0, imageAssetId: image?.id ?? null, startsAt: dayToMs(v.startsAt), endsAt: dayToMs(v.endsAt, true) };
        await (b ? api.put(`/admin/banners/${b.id}`, body) : api.post("/admin/banners", body));
        await done();
        onClose();
      })}>
        <FormError message={form.message} />
        <p className="text-sm text-muted">Each element appears on the homepage only while its switch is on. Turn all three off for an image-only banner with nothing over the photo.</p>
        <div className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
          <Switch label="Show title" checked={v.showTitle} onChange={(x) => form.set("showTitle", x)} />
          <Switch label="Show text" checked={v.showSubtitle} onChange={(x) => form.set("showSubtitle", x)} />
          <Switch label="Show button" checked={v.showCta} onChange={(x) => form.set("showCta", x)} />
        </div>
        <Input label="Title" optional={!v.showTitle} {...form.text("title")} />
        <Textarea label="Text" optional rows={2} {...form.text("subtitle")} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Button" optional {...form.text("ctaLabel")} />
          <Input label="Link" placeholder="/category/microcontrollers" hint="A page on this site." {...form.text("link")} />
          <Input label="Starts" optional type="date" {...form.text("startsAt")} />
          <Input label="Ends" optional type="date" {...form.text("endsAt")} />
          <Input label="Position" inputMode="numeric" hint="Lower numbers come first." {...form.text("position")} />
        </div>
        <OneImage purpose="banner" label="Photo" hint="At least 1200 pixels wide." shape="h-24 w-56" value={image} onChange={setImage} />
        <Switch label="Active" checked={form.values.isActive} onChange={(x) => form.set("isActive", x)} />
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save banner</Button></div>
      </form>
    </Dialog>
  );
}
function ItemPicker({ section, onChange }: { section: EditSection; onChange: (items: Section["items"]) => void }) {
  const [q, setQ] = useState("");
  const term = useDebounced(q, 250).trim();
  const stores = section.key === "featured_stores";
  const found = useApi<Page<ProductCard | StoreCard>>(term.length > 1 ? (stores ? `/stores${query({ q: term })}` : `/products${query({ q: term, facets: 0 })}`) : null);
  const taken = new Set(section.items.map((i) => i.id));
  return (
    <div className="mt-3">
      {section.items.length > 0 && <ul className="mb-2 flex flex-wrap gap-1.5">{section.items.map((i) => (
        <li key={i.id} className="flex items-center gap-1 rounded-ctl border bg-surface py-0.5 pr-0.5 pl-2.5 text-sm">
          <span className="max-w-56 truncate">{i.name ?? "Deleted"}{i.status && !["published", "approved"].includes(i.status) && <span className="text-danger"> (hidden)</span>}</span>
          <button type="button" aria-label={`Remove ${i.name ?? "deleted item"}`} onClick={() => onChange(section.items.filter((x) => x.id !== i.id))} className="grid size-7 place-items-center rounded-ctl hover:bg-sunken"><X className="size-3.5" aria-hidden /></button>
        </li>
      ))}</ul>}
      <input type="search" aria-label={stores ? "Find stores" : "Find products"} placeholder={stores ? "Find stores to add" : "Find products to add"} value={q} onChange={(e) => setQ(e.target.value)} className="ctl h-9 max-w-sm" />
      {term.length > 1 && found.data && <ul className="mt-2 max-h-48 max-w-lg divide-y overflow-y-auto rounded-ctl border">
        {found.data.items.filter((p) => !taken.has(p.id)).slice(0, 8).map((p) => <li key={p.id}><button type="button" onClick={() => { onChange([...section.items, { type: stores ? "store" : "product", id: p.id, name: p.name, status: null }]); setQ(""); }} className="w-full truncate px-3 py-2 text-left hover:bg-sunken">{p.name}</button></li>)}
        {found.data.items.length === 0 && <li className="px-3 py-2 text-muted">Nothing found.</li>}
      </ul>}
    </div>
  );
}
function Sections({ sections, done }: { sections: Section[]; done: Done }) {
  const form = useForm<{ list: EditSection[] }>({ list: sections.map((s) => ({ ...s, isEnabled: Boolean(s.isEnabled), itemLimit: String(s.itemLimit) })) });
  const toast = useToast();
  const list = form.values.list;
  const put = (key: string, change: Partial<EditSection>) => form.set("list", list.map((s) => (s.key === key ? { ...s, ...change } : s)));
  const move = (i: number, by: number) => {
    const next = [...list];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s!);
    form.set("list", next);
  };
  return (
    <form onSubmit={form.submit(async (v) => {
      await api.put("/admin/sections", { sections: v.list.map((s) => ({ key: s.key, title: s.title, subtitle: s.subtitle, isEnabled: s.isEnabled, itemLimit: Number(s.itemLimit) || 0, items: PICKED.includes(s.key) ? s.items.map((i) => i.id) : undefined })) });
      toast("Homepage saved");
      await done();
    })}>
      <FormError message={form.message} />
      <ul className="box my-4 divide-y">{list.map((s, i) => (
        <li key={s.key} className={cx("p-4", !s.isEnabled && "bg-sunken/50")}>
          <div className="flex flex-wrap items-end gap-3">
            <span className="flex"><IconButton label={`Move ${s.title} up`} icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} /><IconButton label={`Move ${s.title} down`} icon={ArrowDown} disabled={i === list.length - 1} onClick={() => move(i, 1)} /></span>
            <Input wrap="min-w-40 flex-1" label="Title" value={s.title} error={form.error(`sections.${i}.title`)} onChange={(e) => put(s.key, { title: e.target.value })} />
            <Input wrap="min-w-40 flex-1" label="Text" optional value={s.subtitle} onChange={(e) => put(s.key, { subtitle: e.target.value })} />
            <Input wrap="w-20" label="Items" inputMode="numeric" value={s.itemLimit} error={form.error(`sections.${i}.itemLimit`)} onChange={(e) => put(s.key, { itemLimit: e.target.value })} />
            <div className="w-28 pb-1.5"><Switch label="Show" checked={s.isEnabled} onChange={(x) => put(s.key, { isEnabled: x })} /></div>
          </div>
          {PICKED.includes(s.key) && <ItemPicker section={s} onChange={(items) => put(s.key, { items })} />}
        </li>
      ))}</ul>
      <Button type="submit" tone="primary" busy={form.busy}>Save sections</Button>
    </form>
  );
}
export function Homepage() {
  useTitle("Homepage");
  const banners = useApi<Banner[]>("/admin/banners");
  const sections = useApi<Section[]>("/admin/sections");
  const [edit, setEdit] = useState<Banner | "new" | null>(null);
  const [busy, run] = useAction();
  const ask = useAsk();
  const state = (b: Banner) => (!b.isActive ? "Off" : b.startsAt && b.startsAt > Date.now() ? `Starts ${date(b.startsAt)}` : b.endsAt && b.endsAt < Date.now() ? "Ended" : "Active");
  const remove = async (b: Banner) => {
    if ((await ask({ title: "Delete this banner?", confirm: "Delete", danger: true })) === null) return;
    await run(() => api.delete(`/admin/banners/${b.id}`));
    await banners.reload();
  };
  return (
    <div className="max-w-5xl space-y-10">
      <section>
        <PageHead title="Homepage" action={<><LinkButton to="/">View homepage</LinkButton><Button tone="primary" icon={Plus} onClick={() => setEdit("new")}>New banner</Button></>} />
        <h2 className="mb-3 text-lg">Banners</h2>
        <Load of={banners}>{(rows) => rows.length ? <ul className="box divide-y">{rows.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-4 p-4">
            {b.image && <Photo src={b.image} alt="" className="h-14 w-28 rounded-ctl border" />}
            <div className="min-w-0 flex-1 basis-48"><p className="font-medium">{b.title || b.subtitle || "Image-only banner"}</p><p className="text-sm text-muted">{b.link}</p></div>
            <Badge tone={state(b) === "Active" ? "good" : "neutral"}>{state(b)}</Badge>
            <div className="flex gap-1"><Button size="sm" onClick={() => setEdit(b)}>Edit</Button><Button size="sm" tone="quiet" disabled={busy} onClick={() => void remove(b)}>Delete</Button></div>
          </li>
        ))}</ul> : <Empty icon={LayoutTemplate} title="No banners">The homepage then opens with a headline and the product shelves.</Empty>}</Load>
      </section>
      <section>
        <h2 className="text-lg">Sections</h2>
        <p className="text-muted">Empty sections are left out. You choose the items of the two featured sections; the others fill themselves.</p>
        <Load of={sections}>{(s) => <Sections key={JSON.stringify(s)} sections={s} done={sections.reload} />}</Load>
      </section>
      {edit && <BannerDialog b={edit === "new" ? null : edit} onClose={() => setEdit(null)} done={banners.reload} />}
    </div>
  );
}

// ----------------------------------------------------------- announcements

interface EmailRow { id: string; template: string; recipient: string; status: string; detail: string; createdAt: number }
interface Announcement { summary: string; metadata: { audience?: string; recipients?: number }; createdAt: number; actor: string | null }
export function Notifications() {
  useTitle("Announcements");
  const { get } = useFilters();
  const data = useApi<{ emails: Page<EmailRow>; announcements: Announcement[] }>(`/admin/notifications${query({ page: get("page") })}`);
  const form = useForm({ audience: "customers", title: "", body: "", link: "" });
  const ask = useAsk();
  const toast = useToast();
  return (
    <div className="max-w-5xl space-y-8">
      <PageHead title="Announcements" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="New announcement">
          <form className="space-y-4" onSubmit={form.submit(async (v) => {
            if ((await ask({ title: `Send to all ${v.audience}?`, body: "It shows up in their notifications. You cannot take it back.", confirm: "Send" })) === null) return;
            const r = await api.post<{ recipients: number }>("/admin/notifications", v);
            toast(`Sent to ${count(r.recipients, "person", "people")}`);
            form.reset({ audience: v.audience, title: "", body: "", link: "" });
            await data.reload();
          })}>
            <FormError message={form.message} />
            <Select label="For" options={{ customers: "All customers", sellers: "All sellers" }} {...form.text("audience")} />
            <Input label="Title" {...form.text("title")} />
            <Textarea label="Message" rows={3} {...form.text("body")} />
            <Input label="Link" optional placeholder="/help" hint="A page on this site." {...form.text("link")} />
            <Button type="submit" tone="primary" busy={form.busy}>Send announcement</Button>
          </form>
        </Panel>
        <Panel title="Sent before">{data.data?.announcements.length ? <ul className="divide-y">{data.data.announcements.map((a, i) => <li key={i} className="py-2.5 first:pt-0"><p>{a.summary}</p><p className="text-sm text-muted">{humanize(a.metadata.audience ?? "")}, {count(a.metadata.recipients ?? 0, "person", "people")}, {dateTime(a.createdAt)}{a.actor && ` by ${a.actor}`}</p></li>)}</ul> : <p className="text-muted">Nothing yet.</p>}</Panel>
      </div>
      <section>
        <h2 className="mb-3 text-lg">Email log</h2>
        <Load of={data}>{({ emails }) => <><Table rows={emails.items} rowKey={(e) => e.id} empty={<Empty icon={Mail} title="No emails sent yet" />} columns={[
          { head: "Email", cell: (e) => humanize(e.template.replace(/([A-Z])/g, " $1").toLowerCase()) },
          { head: "To", cell: (e) => e.recipient },
          { head: "Status", cell: (e) => <><Status value={e.status} />{e.detail && e.status !== "sent" && <span className="mt-1 block max-w-72 text-sm whitespace-normal text-danger">{e.detail}</span>}</> },
          { head: "Time", cell: (e) => dateTime(e.createdAt) },
        ]} /><Pager page={emails.page} pages={emails.pages} total={emails.total} noun="email" /></>}</Load>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- settings

function SiteForm({ s, done }: { s: SiteSettings; done: Done }) {
  const form = useForm(s);
  const toast = useToast();
  const v = form.values;
  return (
    <Panel title="Website">
      <form className="space-y-4" onSubmit={form.submit(async (x) => { await api.put("/admin/settings/site", x); toast("Website settings saved"); await done(); })}>
        <FormError message={form.message} />
        <div className="grid gap-4 sm:grid-cols-2"><Input label="Site name" {...form.text("siteName")} /><Input label="Tagline" optional {...form.text("tagline")} /><Input label="Support email" optional type="email" {...form.text("supportEmail")} /><Input label="Support phone" optional {...form.text("supportPhone")} /></div>
        <Input label="Office address" optional {...form.text("officeAddress")} />
        <Input label="Notice for everyone" optional hint="Shown in a bar at the top of every page." {...form.text("maintenanceMessage")} />
        <Switch label="Guests can order" checked={v.allowGuestCheckout} onChange={(x) => form.set("allowGuestCheckout", x)} />
        <Switch label="New sellers can apply" checked={v.allowSellerApplications} onChange={(x) => form.set("allowSellerApplications", x)} />
        <Switch label="Check every new product" hint="Listings wait for approval before they go live." checked={v.requireProductReview} onChange={(x) => form.set("requireProductReview", x)} />
        <Button type="submit" tone="primary" busy={form.busy}>Save website settings</Button>
      </form>
    </Panel>
  );
}
interface EmailCheck { provider: "ready" | "missing" | "problem"; sender: "ready" | "missing" | "unverified" | "unknown"; message: string }
const EMAIL_STATE = { ready: ["Ready", "good"], missing: ["Not set", "danger"], problem: ["Problem", "danger"], unverified: ["Not verified", "danger"], unknown: ["Not checked", "warn"] } as const;
const EmailState = ({ label, state }: { label: string; state: keyof typeof EMAIL_STATE }) => <span className="flex items-center gap-2">{label} <Badge tone={EMAIL_STATE[state][1]}>{EMAIL_STATE[state][0]}</Badge></span>;
function EmailForm({ s, done }: { s: EmailSettings; done: Done }) {
  const form = useForm(s);
  const toast = useToast();
  const status = useApi<EmailCheck>("/admin/settings/email/status");
  const { user } = useSession();
  const [busy, run] = useAction();
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = form.values.senderEmail !== s.senderEmail || form.values.senderName !== s.senderName;
  const send = async () => {
    setTest(null);
    try {
      const { to } = await api.post<{ to: string }>("/admin/settings/email/test");
      setTest({ ok: true, text: `Brevo accepted the test email to ${to}. If it does not arrive in a few minutes, look in the spam folder.` });
    } catch (e) { setTest({ ok: false, text: (e as Error).message }); }
  };
  return (
    <Panel title="Email configuration" action={<Button size="sm" busy={status.loading} onClick={() => void status.reload()}>Check again</Button>}>
      <div className="space-y-4">
        {!s.senderEmail && <Note tone="warn" title="No sender address is set">Until you add one, new customers cannot register and nobody can reset a password.</Note>}
        <Load of={status}>{(d) => (
          <div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 font-medium"><EmailState label="Brevo connection" state={d.provider} /><EmailState label="Sender address" state={d.sender} /></div>
            {!(d.provider === "ready" && d.sender === "missing") && <p className="mt-1.5 text-muted">{d.message}</p>}
          </div>
        )}</Load>
        <form className="space-y-4" onSubmit={form.submit(async (x) => {
          await api.put("/admin/settings/email", x);
          form.reset({ senderEmail: x.senderEmail.trim().toLowerCase(), senderName: x.senderName.trim() });
          toast("Email settings saved");
          setTest(null);
          await Promise.all([done(), status.reload()]);
        })}>
          <FormError message={form.message} />
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Input label="Sender email" type="email" autoComplete="off" placeholder="orders@your-domain.com" hint="Verify this address in Brevo first." {...form.text("senderEmail")} />
            <Input label="Sender name" optional hint="Customers see this name. The site name is used when it is empty." {...form.text("senderName")} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" tone="primary" busy={form.busy}>Save email settings</Button>
            <Button busy={busy} disabled={!s.senderEmail || changed} onClick={() => void run(send)}>Send a test email</Button>
          </div>
          {changed && s.senderEmail && <p className="text-sm text-muted">Save your changes before you send a test.</p>}
          {test ? <Note tone={test.ok ? "good" : "danger"}>{test.text}</Note> : <p className="text-sm text-muted">The test goes to {user?.email}. The Brevo API key is a Cloudflare secret and is not shown here.</p>}
        </form>
      </div>
    </Panel>
  );
}
function SeoForm({ s, done }: { s: SeoSettings; done: Done }) {
  const form = useForm(s);
  const toast = useToast();
  return (
    <Panel title="Search engines">
      <form className="space-y-4" onSubmit={form.submit(async (x) => { await api.put("/admin/settings/seo", x); toast("Search engine settings saved"); await done(); })}>
        <FormError message={form.message} />
        <Input label="Homepage title" hint={`${form.values.homeTitle.length} characters. About 60 are shown.`} {...form.text("homeTitle")} />
        <Textarea label="Homepage description" rows={2} hint={`${form.values.homeDescription.length} characters. About 155 are shown.`} {...form.text("homeDescription")} />
        <div className="grid gap-4 sm:grid-cols-2"><Input label="After every page title" {...form.text("titleSuffix")} /><Input label="Image for shared links" optional type="url" placeholder="https://" {...form.text("socialImageUrl")} /></div>
        <Switch label="Search engines may list this site" hint="Turn off for a test site." checked={form.values.allowIndexing} onChange={(x) => form.set("allowIndexing", x)} />
        <Button type="submit" tone="primary" busy={form.busy}>Save search engine settings</Button>
      </form>
    </Panel>
  );
}
const POLICY = {
  defaultReturnDays: ["Normal return period", "New stores start with this."],
  maxReturnDays: ["Longest return period a store can set", ""],
  kycRetentionDaysAfterRejection: ["Keep identity data after a rejection", ""],
  kycRetentionDaysAfterClosure: ["Keep identity data after a store closes", ""],
  notificationRetentionDays: ["Keep notifications", ""],
} as const;
type PolicyKey = keyof typeof POLICY;
function PolicyForm({ s, done }: { s: PolicySettings; done: Done }) {
  const keys = Object.keys(POLICY) as PolicyKey[];
  const form = useForm(Object.fromEntries(keys.map((k) => [k, String(s[k])])) as Record<PolicyKey, string>);
  const toast = useToast();
  return (
    <Panel title="Periods">
      <form className="space-y-4" onSubmit={form.submit(async (x) => { await api.put("/admin/settings/policy", Object.fromEntries(keys.map((k) => [k, Number(x[k])]))); toast("Periods saved"); await done(); })}>
        <FormError message={form.message} />
        <div className="grid items-start gap-4 sm:grid-cols-2">{keys.map((k) => <Input key={k} label={POLICY[k][0]} hint={POLICY[k][1] || undefined} suffix="days" inputMode="numeric" {...form.text(k)} />)}</div>
        <Button type="submit" tone="primary" busy={form.busy}>Save periods</Button>
      </form>
    </Panel>
  );
}
const VERIFY_FIELDS: [keyof VerificationSettings, string][] = [
  ["requirePersonal", "Name and date of birth"], ["requireNidNumber", "NID number"], ["requireNidFront", "NID photo, front"], ["requireNidBack", "NID photo, back"],
  ["requireSelfie", "Selfie holding the NID"], ["requireTradeLicense", "Trade licence"], ["requireExtraDocuments", "At least one supporting document"],
];
function VerificationForm({ s, done }: { s: VerificationSettings; done: Done }) {
  const form = useForm({ ...s });
  const toast = useToast();
  return (
    <Panel title="New store identity checks">
      <form className="space-y-4" onSubmit={form.submit(async (x) => { await api.put("/admin/settings/verification", x); toast("Verification requirements saved"); await done(); })}>
        <FormError message={form.message} />
        <Switch label="Require identity checks when a seller creates a store" hint="Off: sellers open a store with just their store details. On: the seller must send the details and documents ticked below before the application can go out." checked={form.values.requireIdentity} onChange={(x) => form.set("requireIdentity", x)} />
        {form.values.requireIdentity && (
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {VERIFY_FIELDS.map(([key, label]) => <Tick key={key} checked={form.values[key]} onChange={(e) => form.set(key, e.target.checked)}>{label}</Tick>)}
          </div>
        )}
        <p className="text-sm text-muted">Documents go into the private, encrypted store - never a public link. Turning a check off never deletes what sellers already sent.</p>
        <Button type="submit" tone="primary" busy={form.busy}>Save requirements</Button>
      </form>
    </Panel>
  );
}
export function Settings() {
  useTitle("Settings");
  const data = useApi<{ site: SiteSettings; email: EmailSettings; seo: SeoSettings; policy: PolicySettings; verification: VerificationSettings }>("/admin/settings");
  const { refresh } = useSession();
  const done = async () => { await Promise.all([data.reload(), refresh()]); };
  return <div className="max-w-3xl space-y-6"><PageHead title="Settings" /><Load of={data}>{(d) => <><SiteForm s={d.site} done={done} /><EmailForm s={d.email} done={done} /><SeoForm s={d.seo} done={done} /><PolicyForm s={d.policy} done={done} /><VerificationForm s={d.verification} done={done} /></>}</Load></div>;
}

// ---------------------------------------------------------------- security

interface Role { id: string; name: string; description: string; permissions: string[]; isSystem: number; members: number }
interface Member { id: string; fullName: string; email: string; lastLoginAt: number | null; roleId: string; role: string; createdAt: number; grantedBy: string | null }
function RoleDialog({ role, all, onClose, done }: { role: Role | null; all: Record<string, string>; onClose: () => void; done: Done }) {
  const form = useForm({ name: role?.name ?? "", description: role?.description ?? "", permissions: role?.permissions ?? [] });
  const { can } = useSession();
  const chosen = form.values.permissions;
  return (
    <Dialog open onClose={onClose} title={role ? `Edit ${role.name}` : "New role"} wide>
      <form className="space-y-4" onSubmit={form.submit(async (x) => { await (role ? api.put(`/admin/security/roles/${role.id}`, x) : api.post("/admin/security/roles", x)); await done(); onClose(); })}>
        <FormError message={form.message} />
        <div className="grid gap-4 sm:grid-cols-2"><Input label="Name" {...form.text("name")} /><Input label="Description" optional {...form.text("description")} /></div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">What this role can do</legend>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{Object.entries(all).map(([key, label]) => <Tick key={key} disabled={!can(key)} checked={chosen.includes(key)} onChange={() => form.set("permissions", chosen.includes(key) ? chosen.filter((p) => p !== key) : [...chosen, key])}>{label}</Tick>)}</div>
        </fieldset>
        {form.error("permissions") && <p className="text-sm text-danger">{form.error("permissions")}</p>}
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save role</Button></div>
      </form>
    </Dialog>
  );
}
export function Security() {
  useTitle("Roles and access");
  const data = useApi<{ roles: Role[]; members: Member[]; permissions: Record<string, string> }>("/admin/security");
  const { user } = useSession();
  const [edit, setEdit] = useState<Role | "new" | null>(null);
  const form = useForm({ email: "", roleId: "" });
  const [busy, run] = useAction();
  const ask = useAsk();
  const toast = useToast();
  const change = async (m: Member, roleId: string) => {
    await run(() => api.put("/admin/security/members", { email: m.email, roleId }), "Role changed");
    await data.reload();
  };
  const remove = async (m: Member) => {
    if ((await ask({ title: `Remove access for ${m.fullName}?`, body: "The person is signed out everywhere. The normal account stays.", confirm: "Remove access", danger: true })) === null) return;
    await run(() => api.delete(`/admin/security/members/${m.id}`));
    await data.reload();
  };
  const removeRole = async (r: Role) => {
    if ((await ask({ title: `Delete ${r.name}?`, confirm: "Delete", danger: true })) === null) return;
    await run(() => api.delete(`/admin/security/roles/${r.id}`));
    await data.reload();
  };
  return (
    <div className="max-w-5xl">
      <PageHead title="Roles and access">Give people only the access they need. Every change is in the audit log.</PageHead>
      <Load of={data}>{(d) => {
        const roles = d.roles.map((r) => ({ value: r.id, label: r.name }));
        return (
          <div className="space-y-8">
            <Panel title="Add an administrator">
              <form onSubmit={form.submit(async (v) => { await api.put("/admin/security/members", v); toast("Access given"); form.reset({ email: "", roleId: "" }); await data.reload(); })}>
                <FormError message={form.message} />
                <div className="mt-1 grid items-start gap-4 sm:grid-cols-[1fr_14rem_auto]"><Input label="Email" type="email" hint="The person needs an account with a confirmed email." {...form.text("email")} /><Select label="Role" placeholder="Choose a role" options={roles} {...form.text("roleId")} /><Button type="submit" tone="primary" className="sm:mt-6.5" busy={form.busy}>Give access</Button></div>
              </form>
            </Panel>
            <section>
              <h2 className="mb-3 text-lg">Administrators</h2>
              <Table rows={d.members} rowKey={(m) => m.id} empty={null} columns={[
                { head: "Name", cell: (m) => <>{m.fullName}{m.id === user?.id && <span className="font-normal text-muted"> (you)</span>}<span className="block text-sm font-normal text-muted">{m.email}</span></> },
                { head: "Role", cell: (m) => (m.id === user?.id ? m.role : <Pick label={`Role of ${m.fullName}`} disabled={busy} options={roles} value={m.roleId} onChange={(e) => void change(m, e.target.value)} />) },
                { head: "Since", cell: (m) => <>{date(m.createdAt)}{m.grantedBy && <span className="block text-muted">by {m.grantedBy}</span>}</> },
                { head: "Last sign-in", wide: true, cell: (m) => (m.lastLoginAt ? ago(m.lastLoginAt) : "Never") },
                { head: "", right: true, cell: (m) => m.id !== user?.id && <Button size="sm" disabled={busy} onClick={() => void remove(m)}>Remove</Button> },
              ]} />
            </section>
            <section>
              <div className="mb-3 flex items-center justify-between"><h2 className="text-lg">Roles</h2><Button icon={Plus} onClick={() => setEdit("new")}>New role</Button></div>
              <ul className="box divide-y">{d.roles.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start gap-3 p-4">
                  <div className="min-w-0 flex-1 basis-64"><p className="font-medium">{r.name} <span className="font-normal text-muted">({count(r.members, "person", "people")})</span></p><p className="text-muted">{r.description}</p><p className="mt-1 text-sm text-muted">{r.permissions.includes("*") ? "Everything" : count(r.permissions.length, "permission")}</p></div>
                  {r.id !== "role_super_admin" && <Button size="sm" onClick={() => setEdit(r)}>Edit</Button>}
                  {!r.isSystem && r.members === 0 && <Button size="sm" tone="quiet" disabled={busy} onClick={() => void removeRole(r)}>Delete</Button>}
                </li>
              ))}</ul>
            </section>
            {edit && <RoleDialog role={edit === "new" ? null : edit} all={d.permissions} onClose={() => setEdit(null)} done={data.reload} />}
          </div>
        );
      }}</Load>
    </div>
  );
}

interface AuditRow { id: string; action: string; targetType: string; targetId: string; summary: string; createdAt: number; actor: string | null }
export function Audit() {
  useTitle("Audit log");
  const { get, set } = useFilters();
  const list = useApi<Page<AuditRow> & { groups: string[] }>(`/admin/audit${query({ q: get("q"), action: get("action"), page: get("page") })}`);
  return (
    <div className="max-w-6xl">
      <PageHead title="Audit log">What the team changed or opened. Nobody can edit this list.</PageHead>
      <div className="mb-4 flex flex-wrap gap-2"><SearchBox placeholder="Text, person or ID" /><Pick label="Area" placeholder="Every area" options={(list.data?.groups ?? []).map((g) => ({ value: g, label: humanize(g) }))} value={get("action")} onChange={(e) => set({ action: e.target.value })} /></div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(a) => a.id} empty={<Empty icon={ScrollText} title="Nothing matches" />} columns={[
        { head: "What", className: "max-w-lg", cell: (a) => <><span className="[overflow-wrap:anywhere]">{a.summary}</span><span className="block font-mono text-xs font-normal text-muted">{a.action}</span></> },
        { head: "Who", cell: (a) => a.actor ?? "System" },
        { head: "On", wide: true, cell: (a) => humanize(a.targetType) },
        { head: "When", cell: (a) => dateTime(a.createdAt) },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="entry" /></>}</Load>
    </div>
  );
}

// ------------------------------------------------------------ setup status

interface SetupData { config: ConfigItem[]; services: { name: string; ok: boolean; detail: string }[]; checklist: { label: string; done: boolean; link: string }[]; maintenance: { lastRunAt: number; detail: string } | null; emails: { status: string; n: number; last: number }[] }
const Mark = ({ ok }: { ok: boolean }) => (ok ? <CircleCheck className="size-5 shrink-0 text-brand" aria-label="Done" /> : <CircleDashed className="size-5 shrink-0 text-copper" aria-label="Not done" />);
export function SetupStatus() {
  useTitle("Setup status");
  const data = useApi<SetupData>("/admin/setup");
  const { can } = useSession();
  const [busy, run] = useAction();
  const manage = can("settings.manage");
  return (
    <div className="max-w-4xl">
      <PageHead title="Setup status" action={<Button onClick={() => void data.reload()}>Check again</Button>} />
      <Load of={data}>{(d) => (
        <div className="space-y-6">
          {d.config.some((c) => c.required && c.state !== "ready") && <Note tone="danger" title="The site is not fully configured">Add the missing values as secrets in Cloudflare Pages, under Settings, Variables and Secrets. Then deploy again.</Note>}
          <Panel title="Services"><ul className="divide-y">{d.services.map((s) => <li key={s.name} className="flex gap-3 py-2.5 first:pt-0 last:pb-0"><Mark ok={s.ok} /><div><p className="font-medium">{s.name}</p><p className="text-sm text-muted">{s.detail}</p></div></li>)}</ul></Panel>
          <Panel title="Before you open the shop"><ul className="divide-y">{d.checklist.map((s) => <li key={s.label} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"><Mark ok={s.done} /><span className="flex-1">{s.label}</span>{!s.done && s.link && <LinkButton size="sm" to={s.link}>Open</LinkButton>}</li>)}</ul></Panel>
          <Panel title="Configuration"><ConfigList items={d.config} /></Panel>
          <div className="grid gap-6 md:grid-cols-2">
            <Panel title="Email" action={manage && <LinkButton size="sm" to="/admin/settings">Settings</LinkButton>}>
              {d.emails.length ? <Facts items={d.emails.map((e) => [humanize(e.status), `${e.n} in 7 days, last ${ago(e.last)}`])} /> : <p className="text-muted">No emails in the last 7 days.</p>}
              <Link to="/admin/notifications" className="mt-3 inline-block text-brand underline">Email log</Link>
            </Panel>
            <Panel title="Clean-up" action={manage && <Button size="sm" busy={busy} onClick={() => void run(async () => { await api.post("/admin/setup/maintenance"); await data.reload(); }, "Clean-up finished")}>Run now</Button>}>
              <p className="text-muted">Deletes expired sessions, old identity data and unused uploads. It runs by itself while people use the site.</p>
              {d.maintenance && <p className="mt-2">Last run {ago(d.maintenance.lastRunAt)}. {d.maintenance.detail}</p>}
            </Panel>
          </div>
        </div>
      )}</Load>
    </div>
  );
}

import { Check, FileText, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { areaOptions, districtOptions, OneImage, Status } from "../../components/bits";
import { Button, cx, Facts, FormError, Input, LinkButton, Load, Note, PageHead, Panel, Select, Textarea, Tick, useAction, useForm, useToast } from "../../components/ui";
import { api } from "../../lib/api";
import { count, date, dateTime } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Category } from "../../lib/types";
import type { StoreStatus } from "../../../shared/domain";
import type { VerificationSettings } from "../../../shared/settings";

export const BUSINESS_TYPES = { individual: "Individual", sole_proprietorship: "Sole proprietorship", partnership: "Partnership", limited_company: "Limited company" };
export const DOC_LABEL: Record<string, string> = { nid_front: "NID, front", nid_back: "NID, back", selfie: "Photo of you holding the NID", trade_license: "Trade licence", other: "Other document" };
interface Doc { id: string; kind: string; fileName: string; mime: string; size: number; createdAt: number }
interface App {
  store: null | { id: string; name: string; description: string; status: StoreStatus; statusReason: string; businessType: string; primaryCategoryId: string | null; businessAddress: string; district: string; area: string; businessPhone: string; businessEmail: string; logoAssetId: string | null; approvedAt: number | null; logo: string | null };
  terms: { consentVersion: string; retentionDaysAfterRejection: number; retentionDaysAfterClosure: number; applicationsOpen: boolean };
  requirements: VerificationSettings;
  personal: { legalName: string; dateOfBirth: string; contactPhone: string; contactEmail: string; presentAddress: string; permanentAddress: string };
  identity: { nidLast4: string | null; submittedAt: number | null; consentAt: number | null; purgedAt: number | null };
  documents: Doc[]; events: { event: string; fromStatus: string | null; toStatus: string | null; note: string; createdAt: number }[]; editable: boolean;
}
type Done = () => Promise<void>;
interface Step { key: "personal" | "store" | "identity" | "submit"; label: string }
/** The wizard only shows the steps the marketplace actually requires. */
const stepList = (r: VerificationSettings): Step[] => {
  const steps: Step[] = [];
  if (r.requireIdentity && r.requirePersonal) steps.push({ key: "personal", label: "Personal details" });
  steps.push({ key: "store", label: "Store details" });
  if (r.requireIdentity) steps.push({ key: "identity", label: "Identity" });
  steps.push({ key: "submit", label: "Review and send" });
  return steps;
};
const blank = (v: string | null | undefined) => v ?? "";

function Personal({ a, next }: { a: App; next: Done }) {
  const { user } = useSession();
  const p = a.personal;
  const form = useForm({ legalName: blank(p.legalName) || user!.fullName, dateOfBirth: blank(p.dateOfBirth), contactPhone: blank(p.contactPhone) || blank(user!.phone), contactEmail: blank(p.contactEmail) || user!.email, presentAddress: blank(p.presentAddress), permanentAddress: blank(p.permanentAddress) });
  return (
    <form className="space-y-4" onSubmit={form.submit(async (v) => { await api.put("/seller/application/personal", v); await next(); })}>
      <FormError message={form.message} />
      <div className="grid gap-4 sm:grid-cols-2"><Input label="Full legal name" hint="As printed on your NID." autoComplete="name" {...form.text("legalName")} /><Input label="Date of birth" type="date" autoComplete="bday" {...form.text("dateOfBirth")} /><Input label="Mobile number" type="tel" autoComplete="tel" {...form.text("contactPhone")} /><Input label="Email" type="email" autoComplete="email" {...form.text("contactEmail")} /></div>
      <Textarea label="Present address" rows={2} {...form.text("presentAddress")} />
      <Textarea label="Permanent address" rows={2} {...form.text("permanentAddress")} />
      {form.values.presentAddress && !form.values.permanentAddress && <Button size="sm" onClick={() => form.set("permanentAddress", form.values.presentAddress)}>Same as present address</Button>}
      <div><Button type="submit" tone="primary" busy={form.busy}>Save and continue</Button></div>
    </form>
  );
}
function StoreInfo({ a, next }: { a: App; next: Done }) {
  const s = a.store!;
  const categories = useApi<Category[]>("/categories");
  const [logo, setLogo] = useState(s.logoAssetId && s.logo ? { id: s.logoAssetId, url: s.logo } : null);
  const form = useForm({ name: s.name, description: s.description, businessType: s.businessType, primaryCategoryId: s.primaryCategoryId ?? "", businessAddress: s.businessAddress, district: s.district, area: s.area, businessPhone: s.businessPhone || blank(a.personal.contactPhone), businessEmail: s.businessEmail });
  return (
    <form className="space-y-4" onSubmit={form.submit(async (v) => { await api.put("/seller/application/store", { ...v, logoAssetId: logo?.id }); await next(); })}>
      <FormError message={form.message} />
      <div className="grid gap-4 sm:grid-cols-2"><Input label="Store name" {...form.text("name")} /><Select label="Business type" options={BUSINESS_TYPES} {...form.text("businessType")} /></div>
      <Textarea label="What do you sell?" hint="Shown on your store page. At least 20 characters." {...form.text("description")} />
      <Select label="Main category" placeholder="Choose a category" options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))} {...form.text("primaryCategoryId")} />
      <Input label="Business address" hint="Couriers collect parcels from here." autoComplete="street-address" {...form.text("businessAddress")} />
      <div className="grid gap-4 sm:grid-cols-2"><Select label="District" placeholder="Choose a district" options={districtOptions} {...form.text("district")} onChange={(e) => form.patch({ district: e.target.value, area: "" })} /><Select label="City or upazila" placeholder={form.values.district ? "Choose an area" : "Choose a district first"} disabled={!form.values.district} options={areaOptions(form.values.district)} {...form.text("area")} /><Input label="Business phone" type="tel" {...form.text("businessPhone")} /><Input label="Business email" type="email" {...form.text("businessEmail")} /></div>
      <OneImage purpose="store" label="Logo" hint="Optional. A square image works best." value={logo} onChange={setLogo} />
      <Button type="submit" tone="primary" busy={form.busy}>Save and continue</Button>
    </form>
  );
}
function DocSlot({ kind, doc, reload, required }: { kind: string; doc?: Doc; reload: Done; required?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, run] = useAction();
  const send = (file: File) => void run(async () => { const body = new FormData(); body.set("kind", kind); body.set("file", file); await api.post("/seller/application/documents", body); await reload(); if (input.current) input.current.value = ""; });
  return (
    <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
      {doc ? <Check className="size-5 shrink-0 text-brand" aria-hidden /> : <FileText className="size-5 shrink-0 text-muted" aria-hidden />}
      <div className="min-w-0 flex-1 basis-40"><p className="font-medium">{DOC_LABEL[kind]}{!required && <span className="font-normal text-muted"> (optional)</span>}</p>{doc && <p className="text-sm text-muted">Uploaded {dateTime(doc.createdAt)}, {(doc.size / 1024).toFixed(0)} KB</p>}</div>
      <Button size="sm" icon={Upload} busy={busy} onClick={() => input.current?.click()} aria-label={`${doc ? "Replace" : "Upload"} ${DOC_LABEL[kind]}`}>{doc ? "Replace" : "Upload"}</Button>
      {doc && !required && <Button size="sm" tone="quiet" disabled={busy} onClick={() => void run(async () => { await api.delete(`/seller/application/documents/${doc.id}`); await reload(); })}>Remove</Button>}
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf" aria-label={DOC_LABEL[kind]} onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); }} />
    </li>
  );
}
function Identity({ a, reload, next }: { a: App; reload: Done; next: Done }) {
  const r = a.requirements;
  const form = useForm({ nidNumber: "", extraInfo: "" });
  const find = (kind: string) => a.documents.find((d) => d.kind === kind);
  const others = a.documents.filter((d) => d.kind === "other");
  const saved = a.identity.nidLast4;
  const needNid = r.requireNidNumber && !saved;
  return (
    <div className="space-y-6">
      <Note title="Your documents are private">They are encrypted before they are stored. Only the staff who check sellers can open them, and every time is recorded.</Note>
      <ul className="divide-y">
        {r.requireNidFront && <DocSlot kind="nid_front" doc={find("nid_front")} reload={reload} required />}
        {r.requireNidBack && <DocSlot kind="nid_back" doc={find("nid_back")} reload={reload} required />}
        {(r.requireSelfie || find("selfie")) && <DocSlot kind="selfie" doc={find("selfie")} reload={reload} required={r.requireSelfie} />}
        {(r.requireTradeLicense || find("trade_license")) && <DocSlot kind="trade_license" doc={find("trade_license")} reload={reload} required={r.requireTradeLicense} />}
        {others.map((d) => <DocSlot key={d.id} kind="other" doc={d} reload={reload} required={r.requireExtraDocuments} />)}
        {others.length < 5 && <DocSlot key={`new-${others.length}`} kind="other" reload={reload} required={r.requireExtraDocuments} />}
      </ul>
      <p className="text-sm text-muted">JPG, PNG, WebP or PDF, up to 5 MB each. All four corners of the card must be visible and the text must be readable.</p>
      <form className="space-y-4 border-t pt-5" onSubmit={form.submit(async (v) => { if (v.nidNumber || (needNid && !saved)) await api.put("/seller/application/identity", v); await next(); })}>
        <FormError message={form.message} />
        <Input wrap="max-w-sm" label="NID number" inputMode="numeric" autoComplete="off" placeholder={saved ? `Saved, ends in ${saved}` : "10, 13 or 17 digits"} optional={!needNid} hint={saved ? "Leave empty to keep the saved number." : needNid ? undefined : "Optional."} {...form.text("nidNumber")} />
        {(!saved || form.values.nidNumber) && <Textarea label="Anything we should know" optional rows={2} {...form.text("extraInfo")} />}
        <Button type="submit" tone="primary" busy={form.busy}>Save and continue</Button>
      </form>
    </div>
  );
}
function Submit({ a, go, done }: { a: App; go: (key: Step["key"]) => void; done: Done }) {
  const r = a.requirements;
  const form = useForm({ consent: false, accurate: false, note: "" });
  const kinds = new Set(a.documents.map((d) => d.kind));
  // Mirrors the server's checks, driven by the same admin settings.
  const missing: [string, Step["key"]][] = [];
  if (!a.store!.name) missing.push(["Store details", "store"]);
  if (r.requireIdentity) {
    if (r.requirePersonal && !a.personal.legalName) missing.push(["Personal details", "personal"]);
    if (r.requireNidNumber && !a.identity.nidLast4) missing.push(["NID number", "identity"]);
    if (r.requireNidFront && !kinds.has("nid_front")) missing.push(["Front of the NID", "identity"]);
    if (r.requireNidBack && !kinds.has("nid_back")) missing.push(["Back of the NID", "identity"]);
    if (r.requireSelfie && !kinds.has("selfie")) missing.push(["Selfie photo", "identity"]);
    if (r.requireTradeLicense && !kinds.has("trade_license")) missing.push(["Trade licence", "identity"]);
    if (r.requireExtraDocuments && !kinds.has("other")) missing.push(["Supporting document", "identity"]);
  }
  return (
    <form className="space-y-5" onSubmit={form.submit(async (v) => { await api.post("/seller/application/submit", v); await done(); })}>
      <FormError message={form.message} />
      {missing.length > 0 && <Note tone="warn" title="Still missing"><ul className="space-y-1">{missing.map(([label, key]) => <li key={label}><button type="button" className="underline" onClick={() => go(key)}>{label}</button></li>)}</ul></Note>}
      <Facts items={[["Name", a.personal.legalName], ["Store", a.store!.name], ["Address", [a.store!.businessAddress, a.store!.area, a.store!.district].filter(Boolean).join(", ")], ["NID", a.identity.nidLast4 && `Ends in ${a.identity.nidLast4}`], ["Documents", count(a.documents.length, "file")]]} />
      {a.store!.status !== "draft" && <Textarea label="Note to the reviewer" optional rows={2} hint="Say what you changed." {...form.text("note")} />}
      <div className="space-y-3 border-t pt-4">
        <Tick checked={form.values.accurate} onChange={(e) => form.set("accurate", e.target.checked)}>My information is correct and the documents are mine.</Tick>
        {r.requireIdentity && <Tick checked={form.values.consent} onChange={(e) => form.set("consent", e.target.checked)}>I agree that my identity details are stored and checked for this application. They are deleted {count(a.terms.retentionDaysAfterRejection, "day")} after a rejection and {count(a.terms.retentionDaysAfterClosure, "day")} after my store closes. <a href="/privacy" target="_blank" className="underline">Privacy policy</a></Tick>}
      </div>
      <Button type="submit" tone="primary" size="lg" busy={form.busy} disabled={missing.length > 0 || !form.values.accurate || (r.requireIdentity && !form.values.consent)}>Send application</Button>
    </form>
  );
}

const EXPLAIN: Partial<Record<StoreStatus, string>> = {
  submitted: "We received your application. A reviewer will look at it soon. You get an email and a notification with the result.",
  under_review: "A reviewer is checking your application now. You cannot edit it during the check.",
  approved: "Your identity is confirmed and your store is open.",
};
function Editor({ a, reload }: { a: App; reload: Done }) {
  const { refresh } = useSession();
  const toast = useToast();
  const steps = stepList(a.requirements);
  const done: Record<Step["key"], boolean> = {
    personal: Boolean(a.personal.legalName),
    store: Boolean(a.store!.name),
    identity: (!a.requirements.requireNidNumber || Boolean(a.identity.nidLast4)) && a.documents.length > 0,
    submit: true,
  };
  const firstIndex = Math.max(0, steps.findIndex((s) => !done[s.key]));
  const [step, setStep] = useState(firstIndex);
  const key = steps[Math.min(step, steps.length - 1)]!.key;
  const advance = async () => { await reload(); setStep((s) => Math.min(steps.length - 1, s + 1)); window.scrollTo({ top: 0 }); };
  return (
    <div>
      <ol className={cx("mb-6 grid gap-1.5 sm:gap-3", steps.length === 4 ? "grid-cols-4" : "grid-cols-2")}>{steps.map((s, i) => <li key={s.key}><button type="button" onClick={() => setStep(i)} aria-current={i === step ? "step" : undefined} className={cx("w-full border-t-3 pt-2 text-left text-sm", i === step ? "border-brand font-semibold" : i < firstIndex ? "border-brand/40" : "border-line text-muted")}><span className="max-sm:sr-only">{s.label}</span><span aria-hidden className="sm:hidden">{i + 1}</span></button></li>)}</ol>
      <Panel title={steps[Math.min(step, steps.length - 1)]!.label}>
        {key === "personal" && <Personal a={a} next={advance} />}{key === "store" && <StoreInfo a={a} next={advance} />}{key === "identity" && <Identity a={a} reload={reload} next={advance} />}
        {key === "submit" && <Submit a={a} go={(k) => setStep(Math.max(0, steps.findIndex((s) => s.key === k)))} done={async () => { toast("Application sent"); await Promise.all([refresh(), reload()]); }} />}
      </Panel>
    </div>
  );
}
export function Verification() {
  useTitle("Verification");
  const { refresh } = useSession();
  const app = useApi<App>("/seller/application");
  const [busy, run] = useAction();
  return (
    <div className="max-w-3xl">
      <Load of={app}>
        {(a) => !a.store ? (
          <><PageHead title="Apply to sell" />{a.terms.applicationsOpen ? <Panel><p>{a.requirements.requireIdentity ? "Have your NID card ready. You can stop at any step and continue later on this page." : "You can stop at any step and continue later on this page."}</p><ol className="my-4 list-decimal space-y-1 pl-5">{stepList(a.requirements).map((s) => <li key={s.key}>{s.label}</li>)}</ol><Button tone="primary" size="lg" busy={busy} onClick={() => void run(async () => { await api.post("/seller/application"); await Promise.all([refresh(), app.reload()]); })}>Start application</Button></Panel> : <Note title="Applications are closed">We are not taking new sellers at the moment. Please check again later.</Note>}</>
        ) : (
          <>
            <PageHead title="Verification"><Status kind="store" value={a.store.status} /></PageHead>
            {a.store.status === "info_required" && <Note tone="warn" className="mb-6" title="We need more information">{a.store.statusReason}</Note>}
            {a.store.status === "rejected" && <Note tone="danger" className="mb-6" title="Your application was not accepted">{a.store.statusReason} You can correct the details and send it again.</Note>}
            {a.store.status === "suspended" && <Note tone="danger" className="mb-6" title="Your store is suspended" action={<LinkButton size="sm" to="/contact?category=account">Contact support</LinkButton>}>{a.store.statusReason}</Note>}
            {EXPLAIN[a.store.status] && <Note tone={a.store.status === "approved" ? "good" : "info"} className="mb-6">{EXPLAIN[a.store.status]}</Note>}
            {a.editable ? <Editor key={a.store.id} a={a} reload={app.reload} /> : <Panel title="What you sent"><Facts items={[["Store", a.store.name], ["Legal name", a.personal.legalName], ["Business address", [a.store.businessAddress, a.store.area, a.store.district].filter(Boolean).join(", ")], ["NID", a.identity.nidLast4 && `Ends in ${a.identity.nidLast4}`], ["Sent", date(a.identity.submittedAt)], ["Approved", date(a.store.approvedAt)], ["Documents deleted", date(a.identity.purgedAt)]]} /></Panel>}
            {a.events.length > 1 && <section className="mt-8"><h2 className="mb-3 text-lg">History</h2><ol className="space-y-3 border-l pl-4">{a.events.map((e, i) => <li key={i}><p>{e.event}</p>{e.note && <p className="text-muted">{e.note}</p>}<p className="text-sm text-muted">{dateTime(e.createdAt)}</p></li>)}</ol></section>}
          </>
        )}
      </Load>
    </div>
  );
}

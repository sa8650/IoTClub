import { Flag, FolderTree, Package, Plus, Search, Star, Tags, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { CONDITION_LABEL, PRODUCT_STATUS_LABEL, REPORT_REASONS, type Condition, type ProductStatus } from "../../../shared/domain";
import { CATEGORY_ICONS, CategoryIcon, humanize, OneImage, Photo, Status } from "../../components/bits";
import { Badge, Button, cx, Dialog, Empty, FormError, IconButton, Input, Load, Note, PageHead, Pager, Panel, Pick, SearchBox, Select, Stars, Switch, Table, Tabs, Textarea, Tick, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, count, date, dateTime, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Page, Tab } from "../../lib/types";
import { runSteps } from "./ranking";

type Done = () => Promise<void>;
const tabCount = (tabs: Tab[] | undefined, status: string) => tabs?.find((t) => t.status === status)?.n;

// ---------------------------------------------------------------- products

interface ProductRow { id: string; slug: string; name: string; status: ProductStatus; statusReason: string; price: number; stock: number; condition: Condition; ratingAvg: number; ratingCount: number; createdAt: number; category: string; storeName: string; storeSlug: string; score: number | null; reports: number; image: string | null }
export function Products() {
  useTitle("Products");
  const { get, set } = useFilters();
  const { can } = useSession();
  const [busy, run] = useAction();
  const ask = useAsk();
  const list = useApi<Page<ProductRow> & { tabs: Tab[] }>(`/admin/products${query({ q: get("q"), status: get("status"), reported: get("reported"), page: get("page") })}`);
  const act = async (p: ProductRow, action: "approve" | "reject" | "remove") => {
    const reason = action === "approve" ? "" : await ask({ title: action === "reject" ? `Reject ${p.name}?` : `Remove ${p.name}?`, body: "The seller sees the reason and can correct the listing.", confirm: action === "reject" ? "Reject" : "Remove", danger: true, input: { label: "Reason", required: true, min: 5 } });
    if (reason === null) return;
    await run(() => api.post(`/admin/products/${p.id}/moderate`, { action, reason }), action === "approve" ? "Listing is live" : "Seller told");
    await list.reload();
  };
  return (
    <div>
      <PageHead title="Products" />
      <Tabs label="Status" value={get("reported") ? "reported" : get("status")} onChange={(v) => set(v === "reported" ? { reported: 1, status: null } : { status: v, reported: null })} items={[{ value: "", label: "All" }, ...Object.entries(PRODUCT_STATUS_LABEL).map(([value, label]) => ({ value, label, count: tabCount(list.data?.tabs, value) })), { value: "reported", label: "Reported" }]} />
      <div className="mb-4"><SearchBox placeholder="Product, model or store" /></div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(p) => p.id} empty={<Empty icon={Package} title="No products match" />} columns={[
        { head: "Product", className: "min-w-64", cell: (p) => <span className="flex items-center gap-3"><Photo src={p.image} alt="" contain className="size-11 shrink-0 rounded-ctl border" /><span className="min-w-0">{p.status === "published" ? <Link to={`/product/${p.slug}`} className="line-clamp-2 hover:underline">{p.name}</Link> : <span className="line-clamp-2">{p.name}</span>}<span className="text-sm font-normal text-muted">{p.storeName}, {p.category}</span></span></span> },
        { head: "Status", cell: (p) => <><Status kind="product" value={p.status} />{p.reports > 0 && <Link to="/admin/reports" className="ml-1.5"><Badge tone="danger">{count(p.reports, "report")}</Badge></Link>}{p.statusReason && <span className="mt-1 block max-w-52 text-sm whitespace-normal text-muted">{p.statusReason}</span>}</> },
        { head: "Condition", wide: true, cell: (p) => CONDITION_LABEL[p.condition] },
        { head: "Price", right: true, cell: (p) => money(p.price) },
        { head: "Stock", right: true, cell: (p) => p.stock },
        { head: "Score", right: true, cell: (p) => (p.score === null ? "" : Math.round(p.score)) },
        { head: "Added", wide: true, cell: (p) => date(p.createdAt) },
        ...(can("products.moderate") ? [{ head: "", right: true, cell: (p: ProductRow) => <span className="flex justify-end gap-1">{["pending_review", "suspended"].includes(p.status) && <Button size="sm" tone="primary" disabled={busy} onClick={() => void act(p, "approve")}>{p.status === "suspended" ? "Restore" : "Approve"}</Button>}{p.status === "pending_review" && <Button size="sm" disabled={busy} onClick={() => void act(p, "reject")}>Reject</Button>}{["published", "draft"].includes(p.status) && <Button size="sm" tone="quiet" disabled={busy} onClick={() => void act(p, "remove")}>Remove</Button>}</span> }] : []),
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="product" /></>}</Load>
    </div>
  );
}

// -------------------------------------------------------------- categories

interface Cat { id: string; parentId: string | null; name: string; slug: string; description: string; icon: string; position: number; isActive: number; products: number }
interface Spec { key: string; label: string; unit: string; type: string; choices: string[] }
interface CatData { categories: Cat[]; specs: Spec[]; links: { categoryId: string; key: string; isFilterable: number; isHighlight: number }[] }
interface SpecUse { key: string; isFilterable: boolean; isHighlight: boolean }

function SpecFields({ specs, used, onChange }: { specs: Spec[]; used: SpecUse[]; onChange: (v: SpecUse[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Specification fields</legend>
      <ul className="max-h-64 divide-y overflow-y-auto rounded-ctl border">
        {specs.map((s) => {
          const on = used.find((x) => x.key === s.key);
          const put = (change: Partial<SpecUse>) => onChange(used.map((x) => (x.key === s.key ? { ...x, ...change } : x)));
          return (
            <li key={s.key} className="flex flex-wrap items-center gap-x-5 px-3 py-1.5">
              <span className="min-w-44 flex-1"><Tick checked={Boolean(on)} onChange={() => onChange(on ? used.filter((x) => x.key !== s.key) : [...used, { key: s.key, isFilterable: true, isHighlight: false }])}>{s.label}{s.unit && ` (${s.unit})`}</Tick></span>
              {on && <span className="flex gap-4 text-sm"><Tick checked={on.isFilterable} onChange={(e) => put({ isFilterable: e.target.checked })}>Filter</Tick><Tick checked={on.isHighlight} onChange={(e) => put({ isHighlight: e.target.checked })}>On cards</Tick></span>}
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-sm text-muted">Categories inside this one use the same fields.</p>
    </fieldset>
  );
}
function CategoryDialog({ cat, parentId, data, onClose, done }: { cat: Cat | null; parentId: string | null; data: CatData; onClose: () => void; done: Done }) {
  const form = useForm({
    name: cat?.name ?? "", parentId: (cat ? cat.parentId : parentId) ?? "", description: cat?.description ?? "", icon: cat?.icon ?? "microchip", position: String(cat?.position ?? 0), isActive: cat ? Boolean(cat.isActive) : true,
    specs: data.links.filter((l) => l.categoryId === cat?.id).map((l): SpecUse => ({ key: l.key, isFilterable: Boolean(l.isFilterable), isHighlight: Boolean(l.isHighlight) })),
  });
  const v = form.values;
  const hasChildren = Boolean(cat) && data.categories.some((c) => c.parentId === cat!.id);
  return (
    <Dialog open onClose={onClose} title={cat ? `Edit ${cat.name}` : "New category"} wide>
      <form className="space-y-4" onSubmit={form.submit(async (x) => { const body = { ...x, parentId: x.parentId || null, position: Number(x.position) || 0, specs: x.parentId ? undefined : x.specs }; await (cat ? api.put(`/admin/categories/${cat.id}`, body) : api.post("/admin/categories", body)); await done(); onClose(); })}>
        <FormError message={form.message} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Name" {...form.text("name")} />
          {!hasChildren && <Select label="Inside" optional placeholder="Top level" options={data.categories.filter((c) => !c.parentId && c.id !== cat?.id).map((c) => ({ value: c.id, label: c.name }))} {...form.text("parentId")} />}
          <Input label="Position" inputMode="numeric" hint="Lower numbers come first." {...form.text("position")} />
        </div>
        <Textarea label="Description" optional rows={2} hint="Shown on the category page and in search engines." {...form.text("description")} />
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Icon</legend>
          <div className="flex flex-wrap gap-1.5">{CATEGORY_ICONS.map((i) => <label key={i} title={humanize(i)} className={cx("relative grid size-10 cursor-pointer place-items-center rounded-ctl border has-focus-visible:outline-2", v.icon === i ? "border-brand bg-brand-soft text-brand" : "hover:bg-sunken")}><input type="radio" name="icon" className="sr-only" aria-label={humanize(i)} checked={v.icon === i} onChange={() => form.set("icon", i)} /><CategoryIcon name={i} className="size-5" /></label>)}</div>
        </fieldset>
        {!v.parentId && <SpecFields specs={data.specs} used={v.specs} onChange={(specs) => form.set("specs", specs)} />}
        <Switch label="Active" hint="Turned-off categories are hidden from the shop." checked={v.isActive} onChange={(x) => form.set("isActive", x)} />
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save category</Button></div>
      </form>
    </Dialog>
  );
}
function SpecDialog({ onClose, done }: { onClose: () => void; done: Done }) {
  const form = useForm({ label: "", unit: "", type: "text", choices: "" });
  return (
    <Dialog open onClose={onClose} title="New specification field">
      <form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post("/admin/specs", { ...v, choices: v.type === "choice" ? v.choices.split("\n").map((x) => x.trim()).filter(Boolean) : [] }); await done(); onClose(); })}>
        <FormError message={form.message} />
        <Input label="Label" placeholder="Operating voltage" {...form.text("label")} />
        <div className="grid gap-4 sm:grid-cols-2"><Select label="Type" options={{ text: "Text", number: "Number", choice: "Choice from a list" }} {...form.text("type")} /><Input label="Unit" optional placeholder="V" {...form.text("unit")} /></div>
        {form.values.type === "choice" && <Textarea label="Options" hint="One per line." {...form.text("choices")} />}
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Add field</Button></div>
      </form>
    </Dialog>
  );
}
export function Categories() {
  useTitle("Categories");
  const data = useApi<CatData>("/admin/categories");
  const [edit, setEdit] = useState<{ cat: Cat | null; parentId: string | null } | null>(null);
  const [spec, setSpec] = useState(false);
  const [busy, run] = useAction();
  const ask = useAsk();
  const remove = async (c: Cat) => {
    if ((await ask({ title: `Delete ${c.name}?`, confirm: "Delete", danger: true })) === null) return;
    await run(() => api.delete(`/admin/categories/${c.id}`));
    await data.reload();
  };
  const row = (c: Cat, child: boolean, empty: boolean) => (
    <div className={cx("flex flex-wrap items-center gap-3 px-4 py-2.5", child && "pl-12")}>
      {!child && <CategoryIcon name={c.icon} className="size-5 shrink-0 text-brand" />}
      <span className={cx("min-w-0 flex-1", !child && "font-medium")}>{c.name}{!c.isActive && <Badge className="ml-2">Off</Badge>}</span>
      <span className="text-sm text-muted">{count(c.products, "product")}</span>
      <Button size="sm" tone="quiet" onClick={() => setEdit({ cat: c, parentId: null })}>Edit</Button>
      {empty && c.products === 0 && <IconButton label={`Delete ${c.name}`} icon={Trash2} disabled={busy} onClick={() => void remove(c)} />}
    </div>
  );
  return (
    <div className="max-w-4xl">
      <PageHead title="Categories" action={<><Button onClick={() => setSpec(true)}>New specification field</Button><Button tone="primary" icon={Plus} onClick={() => setEdit({ cat: null, parentId: null })}>New category</Button></>} />
      <Load of={data}>{(d) => d.categories.length ? <ul className="box divide-y">{d.categories.filter((c) => !c.parentId).map((c) => {
        const children = d.categories.filter((x) => x.parentId === c.id);
        return (
          <li key={c.id}>
            {row(c, false, children.length === 0)}
            <ul>{children.map((x) => <li key={x.id} className="border-t">{row(x, true, true)}</li>)}<li className="px-4 pb-2.5 pl-12"><button type="button" onClick={() => setEdit({ cat: null, parentId: c.id })} className="text-sm font-medium text-brand hover:underline">Add inside {c.name}</button></li></ul>
          </li>
        );
      })}</ul> : <Empty icon={FolderTree} title="No categories" />}</Load>
      {edit && data.data && <CategoryDialog cat={edit.cat} parentId={edit.parentId} data={data.data} onClose={() => setEdit(null)} done={data.reload} />}
      {spec && <SpecDialog onClose={() => setSpec(false)} done={data.reload} />}
    </div>
  );
}

// ------------------------------------------------------------------ brands

interface Brand { id: string; name: string; slug: string; description: string; website: string; isActive: number; isFeatured: number; logoAssetId: string | null; logo: string | null; products: number }
function BrandDialog({ brand, onClose, done }: { brand: Brand | null; onClose: () => void; done: Done }) {
  const [logo, setLogo] = useState(brand?.logoAssetId && brand.logo ? { id: brand.logoAssetId, url: brand.logo } : null);
  const form = useForm({ name: brand?.name ?? "", description: brand?.description ?? "", website: brand?.website ?? "", isActive: brand ? Boolean(brand.isActive) : true, isFeatured: Boolean(brand?.isFeatured) });
  return (
    <Dialog open onClose={onClose} title={brand ? `Edit ${brand.name}` : "New brand"}>
      <form className="space-y-4" onSubmit={form.submit(async (v) => { const body = { ...v, logoAssetId: logo?.id ?? null }; await (brand ? api.put(`/admin/brands/${brand.id}`, body) : api.post("/admin/brands", body)); await done(); onClose(); })}>
        <FormError message={form.message} />
        <Input label="Name" {...form.text("name")} />
        <Textarea label="Description" optional rows={2} {...form.text("description")} />
        <Input label="Website" optional type="url" placeholder="https://" {...form.text("website")} />
        <OneImage purpose="brand" label="Logo" value={logo} onChange={setLogo} />
        <Switch label="Active" checked={form.values.isActive} onChange={(x) => form.set("isActive", x)} />
        <Switch label="Show on the homepage" checked={form.values.isFeatured} onChange={(x) => form.set("isFeatured", x)} />
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save brand</Button></div>
      </form>
    </Dialog>
  );
}
function MergeDialog({ brand, brands, onClose, done }: { brand: Brand; brands: Brand[]; onClose: () => void; done: Done }) {
  const form = useForm({ intoId: "" });
  return (
    <Dialog open onClose={onClose} title={`Merge ${brand.name}`}>
      <form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post(`/admin/brands/${brand.id}/merge`, v); await done(); onClose(); })}>
        <FormError message={form.message} />
        <p className="text-muted">Moves {count(brand.products, "product")} to another brand and deletes {brand.name}.</p>
        <Select label="Merge into" placeholder="Choose a brand" options={brands.filter((b) => b.id !== brand.id).map((b) => ({ value: b.id, label: b.name }))} {...form.text("intoId")} />
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy} disabled={!form.values.intoId}>Merge</Button></div>
      </form>
    </Dialog>
  );
}
export function Brands() {
  useTitle("Brands");
  const { get } = useFilters();
  const list = useApi<Brand[]>(`/admin/brands${query({ q: get("q") })}`);
  const all = useApi<Brand[]>("/admin/brands");
  const [edit, setEdit] = useState<Brand | "new" | null>(null);
  const [merge, setMerge] = useState<Brand | null>(null);
  const done = async () => { await Promise.all([list.reload(), all.reload()]); };
  return (
    <div className="max-w-5xl">
      <PageHead title="Brands" action={<Button tone="primary" icon={Plus} onClick={() => setEdit("new")}>New brand</Button>}>Sellers can type a new brand name. Merge the ones that mean the same.</PageHead>
      <div className="mb-4"><SearchBox placeholder="Find a brand" /></div>
      <Load of={list}>{(rows) => <Table rows={rows} rowKey={(b) => b.id} empty={<Empty icon={Tags} title="No brands match" />} columns={[
        { head: "Brand", cell: (b) => <span className="flex items-center gap-3">{b.logo && <Photo src={b.logo} alt="" contain className="size-9 rounded-ctl border" />}{b.name}</span> },
        { head: "Status", cell: (b) => <span className="flex gap-1.5"><Badge tone={b.isActive ? "good" : "neutral"}>{b.isActive ? "Active" : "Off"}</Badge>{Boolean(b.isFeatured) && <Badge tone="copper">Homepage</Badge>}</span> },
        { head: "Products", right: true, cell: (b) => b.products },
        { head: "", right: true, cell: (b) => <span className="flex justify-end gap-1"><Button size="sm" onClick={() => setEdit(b)}>Edit</Button><Button size="sm" tone="quiet" onClick={() => setMerge(b)}>Merge</Button></span> },
      ]} />}</Load>
      {edit && <BrandDialog brand={edit === "new" ? null : edit} onClose={() => setEdit(null)} done={done} />}
      {merge && all.data && <MergeDialog brand={merge} brands={all.data} onClose={() => setMerge(null)} done={done} />}
    </div>
  );
}

// ------------------------------------------------------------ search words

export function SearchTerms() {
  useTitle("Search words");
  const data = useApi<{ synonyms: { term: string; expansion: string }[]; misses: { query: string; hits: number; lastSearchedAt: number }[] }>("/admin/synonyms");
  const form = useForm({ term: "", expansion: "" });
  const [busy, run] = useAction();
  const toast = useToast();
  return (
    <div className="max-w-5xl">
      <PageHead title="Search words" action={<Button busy={busy} onClick={() => void run(async () => { const n = await runSteps("/admin/reindex", () => undefined); toast(`${count(n, "product")} indexed again`); })}>Rebuild search index</Button>}>When a customer searches for the first word, the shop also looks for the second.</PageHead>
      <Load of={data}>{(d) => (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Synonyms">
            <form className="mb-4 space-y-3" onSubmit={form.submit(async (v) => { await api.post("/admin/synonyms", v); form.reset({ term: "", expansion: "" }); await data.reload(); })}>
              <FormError message={form.message} />
              <div className="grid gap-3 sm:grid-cols-2"><Input id="synonym-term" label="Search word" placeholder="node mcu" {...form.text("term")} /><Input id="synonym-expansion" label="Also search for" placeholder="esp8266" {...form.text("expansion")} /></div>
              <Button type="submit" busy={form.busy}>Add</Button>
            </form>
            <ul className="max-h-[28rem] divide-y overflow-y-auto border-t">{d.synonyms.map((s) => <li key={`${s.term}|${s.expansion}`} className="flex items-center gap-2 py-1"><span className="flex-1">{s.term} <span className="text-muted">also finds</span> {s.expansion}</span><IconButton label={`Delete ${s.term}, ${s.expansion}`} icon={Trash2} disabled={busy} onClick={() => void run(async () => { await api.post("/admin/synonyms/delete", s); await data.reload(); })} /></li>)}</ul>
          </Panel>
          <Panel title="Searches without results">
            <p className="mb-3 text-muted">Add a synonym when the product exists under another name.</p>
            {d.misses.length ? <ul className="divide-y">{d.misses.map((m) => <li key={m.query} className="flex items-center gap-3 py-2"><span className="min-w-0 flex-1 truncate">{m.query}<span className="block text-sm text-muted">{count(m.hits, "time")}, last {ago(m.lastSearchedAt)}</span></span><Button size="sm" onClick={() => { form.reset({ term: m.query, expansion: "" }); document.getElementById("synonym-expansion")?.focus(); }}>Add synonym</Button></li>)}</ul> : <Empty icon={Search} title="None yet" />}
          </Panel>
        </div>
      )}</Load>
    </div>
  );
}

// -------------------------------------------------------- reviews, reports

interface ReviewRow { id: string; body: string; status: string; moderationNote: string; createdAt: number; kind: string; rating: number | null; title: string; invoiceId?: string; productName: string; productSlug: string; storeName: string; author: string; authorEmail: string; reports: number }
export function Reviews() {
  useTitle("Reviews and questions");
  const { get, set } = useFilters();
  const type = get("type") === "questions" ? "questions" : "reviews";
  const list = useApi<Page<ReviewRow>>(`/admin/reviews${query({ type: get("type"), q: get("q"), status: get("status"), page: get("page") })}`);
  const [busy, run] = useAction();
  const ask = useAsk();
  const toggle = async (r: ReviewRow) => {
    const hide = r.status === "visible";
    const note = hide ? await ask({ title: "Hide this from the shop?", body: "The writer sees the reason. The text itself is not changed.", confirm: "Hide", danger: true, input: { label: "Reason", required: true, min: 5 } }) : "";
    if (note === null) return;
    await run(() => api.post(`/admin/reviews/${type}/${r.id}/visibility`, { status: hide ? "hidden" : "visible", note }));
    await list.reload();
  };
  return (
    <div className="max-w-4xl">
      <PageHead title="Reviews and questions">Hide only what breaks the rules. A low rating is not a reason.</PageHead>
      <Tabs label="Type" value={type} onChange={(v) => set({ type: v === "reviews" ? null : v })} items={[{ value: "reviews", label: "Reviews" }, { value: "questions", label: "Questions and comments" }]} />
      <div className="mb-4 flex flex-wrap gap-2"><SearchBox placeholder="Text or product" /><Pick label="Status" placeholder="Any status" options={{ visible: "Visible", hidden: "Hidden" }} value={get("status")} onChange={(e) => set({ status: e.target.value })} /></div>
      <Load of={list}>{(d) => d.items.length ? <>
        <ul className="box divide-y">{d.items.map((r) => (
          <li key={r.id} className="p-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{r.rating !== null && <Stars value={r.rating} />}<Link to={`/product/${r.productSlug}#${type}`} className="font-medium hover:underline">{r.productName}</Link>{r.status !== "visible" && <Badge tone="danger">Hidden</Badge>}{r.reports > 0 && <Badge tone="warn">{count(r.reports, "report")}</Badge>}</div>
            <p className="mt-0.5 text-sm text-muted">{r.author} ({r.authorEmail}), {r.storeName}, {date(r.createdAt)}{r.invoiceId && <>, <span className="font-mono">{r.invoiceId}</span></>}</p>
            {r.title && <p className="mt-2 font-medium">{r.title}</p>}
            <p className="mt-1 whitespace-pre-line">{r.body}</p>
            {r.moderationNote && <p className="mt-1.5 text-sm text-danger">{r.moderationNote}</p>}
            <Button size="sm" className="mt-3" disabled={busy} onClick={() => void toggle(r)}>{r.status === "visible" ? "Hide" : "Show again"}</Button>
          </li>
        ))}</ul>
        <Pager page={d.page} pages={d.pages} total={d.total} noun="entry" /></> : <Empty icon={Star} title="Nothing here" />}</Load>
    </div>
  );
}

interface ReportRow { id: string; targetType: string; targetId: string; reason: string; details: string; status: string; resolution: string; createdAt: number; handledAt: number | null; reporter: string; handler: string | null; storeName: string | null; storeSlug: string | null; storeId: string | null; targetLabel: string | null; productSlug: string | null; totalReports: number }
const isOpen = (r: ReportRow) => r.status === "open" || r.status === "reviewing";
function ReportDialog({ r, onClose, done }: { r: ReportRow; onClose: () => void; done: Done }) {
  const form = useForm({ status: "actioned", resolution: "", blockConversation: false });
  const [talk, setTalk] = useState<{ id: string; side: string; body: string; createdAt: number }[] | null>(null);
  const [busy, run] = useAction();
  const target = r.targetType === "store" ? `/admin/stores/${r.targetId}` : r.productSlug ? `/product/${r.productSlug}${r.targetType === "review" ? "#reviews" : r.targetType === "question" ? "#questions" : ""}` : null;
  return (
    <Dialog open onClose={onClose} title={`Report about a ${r.targetType}`} wide>
      <div className="space-y-4">
        <Note title={REPORT_REASONS[r.reason] ?? humanize(r.reason)}>{r.details || "No details given."} <span className="block text-muted">{r.reporter}, {dateTime(r.createdAt)}{r.totalReports > 1 && `. Reported ${r.totalReports} times in total.`}</span></Note>
        <div><p className="text-sm text-muted">Reported {r.targetType}</p><p className="line-clamp-4">{r.targetLabel ?? "It no longer exists."}</p>{target && <Link to={target} className="text-brand underline">Open it</Link>}</div>
        {r.targetType === "conversation" && isOpen(r) && (talk
          ? <ul className="max-h-72 space-y-2 overflow-y-auto rounded-ctl border p-3">{[...talk].reverse().map((m) => <li key={m.id}><span className="font-medium">{m.side === "buyer" ? "Customer" : "Seller"}:</span> <span className="whitespace-pre-line">{m.body}</span> <span className="text-sm text-muted">{dateTime(m.createdAt)}</span></li>)}</ul>
          : <div><Button busy={busy} onClick={() => void run(async () => setTalk(await api.post(`/admin/reports/${r.id}/conversation`)))}>Read the conversation</Button><p className="mt-1.5 text-sm text-muted">This is recorded with your name.</p></div>)}
        {isOpen(r) ? (
          <form className="space-y-4 border-t pt-4" onSubmit={form.submit(async (v) => { await api.post(`/admin/reports/${r.id}/resolve`, v); await done(); onClose(); })}>
            <FormError message={form.message} />
            <Select label="Outcome" options={{ ...(r.status === "open" ? { reviewing: "Still checking" } : {}), actioned: "Broke the rules, action taken", dismissed: "No problem found" }} {...form.text("status")} />
            <Textarea label="What did you find and do?" optional={form.values.status === "reviewing"} hint="For the team. The reporter only learns that it was reviewed." {...form.text("resolution")} />
            {r.targetType === "conversation" && form.values.status === "actioned" && <Tick checked={form.values.blockConversation} onChange={(e) => form.set("blockConversation", e.target.checked)}>Stop this conversation</Tick>}
            <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save</Button></div>
          </form>
        ) : <Note tone={r.status === "actioned" ? "warn" : "info"} title={r.status === "actioned" ? "Action taken" : "No problem found"}>{r.resolution} <span className="block text-muted">{r.handler}, {dateTime(r.handledAt)}</span></Note>}
      </div>
    </Dialog>
  );
}
export function Reports() {
  useTitle("Reports");
  const { get, set } = useFilters();
  const status = get("status") || "open";
  const list = useApi<Page<ReportRow> & { tabs: Tab[] }>(`/admin/reports${query({ status, page: get("page") })}`);
  const [open, setOpen] = useState<ReportRow | null>(null);
  return (
    <div>
      <PageHead title="Reports" />
      <Tabs label="Status" value={status} onChange={(v) => set({ status: v === "open" ? null : v })} items={[{ value: "open", label: "Open", count: tabCount(list.data?.tabs, "open") }, { value: "reviewing", label: "Being checked", count: tabCount(list.data?.tabs, "reviewing") }, { value: "actioned", label: "Action taken" }, { value: "dismissed", label: "No problem" }, { value: "all", label: "All" }]} />
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(r) => r.id} empty={<Empty icon={Flag} title="No reports here" />} columns={[
        { head: "Reported", className: "max-w-80", cell: (r) => <><span className="line-clamp-2">{r.targetLabel ?? "Deleted"}</span><span className="text-sm font-normal text-muted">{humanize(r.targetType)}{r.storeName && r.targetType !== "store" && `, ${r.storeName}`}</span></> },
        { head: "Reason", cell: (r) => <>{REPORT_REASONS[r.reason] ?? humanize(r.reason)}{r.totalReports > 1 && <Badge tone="danger" className="ml-1.5">{r.totalReports} reports</Badge>}</> },
        { head: "By", wide: true, cell: (r) => r.reporter },
        { head: "Sent", cell: (r) => ago(r.createdAt) },
        { head: "Status", cell: (r) => <Status value={r.status} /> },
        { head: "", right: true, cell: (r) => <Button size="sm" onClick={() => setOpen(r)}>{isOpen(r) ? "Review" : "View"}</Button> },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="report" /></>}</Load>
      {open && <ReportDialog r={open} onClose={() => setOpen(null)} done={list.reload} />}
    </div>
  );
}

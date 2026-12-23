import { ArrowDown, ArrowUp, Boxes, Package, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useBlocker, useNavigate, useParams } from "react-router";
import { CONDITION_LABEL, PRODUCT_STATUS_LABEL, type Condition, type ProductStatus } from "../../../shared/domain";
import { DISTRICTS } from "../../../shared/locations";
import { humanize, ImagePicker, Photo, Status } from "../../components/bits";
import { Button, cx, Crumbs, Dialog, Empty, Facts, FormError, IconButton, Input, LinkButton, Load, Note, PageHead, Pager, Panel, SearchBox, Select, Stats, Table, Tabs, Textarea, Tick, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, count, dateTime, fromMinor, money, toMinor } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import type { Category, Page, Tab } from "../../lib/types";

export interface SellerProduct { id: string; slug: string; name: string; modelNumber: string; status: ProductStatus; statusReason: string; price: number; listPrice: number; stock: number; variantCount: number; isFeatured: number; ratingAvg: number; ratingCount: number; updatedAt: number; category: string; score: number | null; views: number; ordered: number; image: string | null }

export function Products() {
  useTitle("Products");
  const { get, set } = useFilters();
  const list = useApi<Page<SellerProduct> & { tabs: Tab[] }>(`/seller/products${query({ status: get("status"), q: get("q"), stock: get("stock"), page: get("page") })}`);
  const [busy, run] = useAction();
  const ask = useAsk();
  const toast = useToast();
  const change = async (p: SellerProduct, action: "publish" | "unpublish" | "archive") => {
    if (action === "archive" && (await ask({ title: `Archive ${p.name}?`, body: "It leaves the shop. Old orders keep it, and you can publish it again later.", confirm: "Archive" })) === null) return;
    await run(async () => { const r = await api.post<{ status: string }>(`/seller/products/${p.id}/status`, { action }); toast(r.status === "pending_review" ? "Sent for review. It goes live after our team checks it." : r.status === "published" ? "Product is live" : "Product is no longer in the shop"); });
    await list.reload();
  };
  const remove = async (p: SellerProduct) => { if ((await ask({ title: `Delete ${p.name}?`, body: "This cannot be undone.", confirm: "Delete", danger: true })) === null) return; if (await run(() => api.delete(`/seller/products/${p.id}`), "Product deleted")) await list.reload(); };
  const all = list.data?.tabs.reduce((s, t) => s + t.n, 0);
  return (
    <div>
      <PageHead title="Products" action={<LinkButton to="/seller/products/new" tone="primary" icon={Plus}>Add product</LinkButton>} />
      <Tabs label="Product status" value={get("status")} onChange={(v) => set({ status: v, stock: null })} items={[{ value: "", label: "All", count: all }, ...(list.data?.tabs ?? []).map((t) => ({ value: t.status, label: PRODUCT_STATUS_LABEL[t.status as ProductStatus], count: t.n }))]} />
      <div className="mb-4"><SearchBox placeholder="Search by name or model" /></div>
      <Load of={list}>
        {(d) => (
          <>
            <Table rows={d.items} rowKey={(p) => p.id} to={(p) => `/seller/products/${p.id}`} empty={<Empty icon={Package} title={get("q") || get("status") ? "No products match" : "No products yet"} action={<LinkButton to="/seller/products/new" tone="primary">Add product</LinkButton>} />} columns={[
              { head: "Product", className: "min-w-64", cell: (p) => <span className="flex items-center gap-3"><Photo src={p.image} alt="" contain className="size-11 shrink-0 rounded-ctl border" /><span className="min-w-0"><span className="line-clamp-2">{p.name}</span><span className="text-sm font-normal text-muted">{p.modelNumber || p.category}</span></span></span> },
              { head: "Status", cell: (p) => <><Status kind="product" value={p.status} />{p.statusReason && ["rejected", "suspended"].includes(p.status) && <p className="mt-1 max-w-52 text-sm whitespace-normal text-danger">{p.statusReason}</p>}</> },
              { head: "Price", right: true, cell: (p) => money(p.price) }, { head: "Stock", right: true, cell: (p) => <span className={p.stock === 0 ? "text-danger" : ""}>{p.stock}</span> },
              { head: "Sold", right: true, wide: true, cell: (p) => p.ordered }, { head: "Views", right: true, wide: true, cell: (p) => p.views },
              { head: "", right: true, cell: (p) => <span className="flex justify-end gap-1">{["draft", "archived", "rejected"].includes(p.status) && <Button size="sm" disabled={busy} onClick={() => void change(p, "publish")}>Publish</Button>}{p.status === "published" && <Button size="sm" tone="quiet" disabled={busy} onClick={() => void change(p, "unpublish")}>Hide</Button>}{p.ordered > 0 ? p.status !== "archived" && p.status !== "suspended" && <Button size="sm" tone="quiet" disabled={busy} onClick={() => void change(p, "archive")}>Archive</Button> : <IconButton label={`Delete ${p.name}`} icon={Trash2} disabled={busy} onClick={() => void remove(p)} />}</span> },
            ]} />
            <Pager page={d.page} pages={d.pages} total={d.total} noun="product" />
          </>
        )}
      </Load>
    </div>
  );
}

// ------------------------------------------------------------------- editor

interface EditVariant { key: string; id?: string; name: string; sku: string; price: string; salePrice: string; stock: string; lowStock: string; imageId: string; onHand?: number; reserved?: number }
interface EditImage { id: string; alt: string; url: string }
interface Draft {
  name: string; categoryId: string; brand: string; modelNumber: string; summary: string; description: string; condition: Condition; conditionNote: string; warranty: string; shippingNote: string; datasheetUrl: string; documentationUrl: string;
  isReturnable: boolean; isFeatured: boolean; shippingMode: "all" | "only" | "except"; shippingDistricts: string[]; images: EditImage[]; specs: Record<string, string>; variants: EditVariant[];
}
interface Loaded extends Omit<Draft, "variants" | "images" | "isReturnable" | "isFeatured"> { id: string; slug: string; brand: string; status: ProductStatus; statusReason: string; isReturnable: number; isFeatured: number; images: { id: string; alt: string; url: string; thumb: string }[]; variants: { id: string; name: string; sku: string; price: number; salePrice: number | null; imageId: string | null; onHand: number; reserved: number; lowStock: number }[] }
interface SpecField { key: string; label: string; unit: string; type: string; choices: string[] }

let seq = 0;
const newVariant = (v: Partial<EditVariant> = {}): EditVariant => ({ key: `v${++seq}`, name: "", sku: "", price: "", salePrice: "", stock: "0", lowStock: "3", imageId: "", ...v });
const EMPTY: Draft = { name: "", categoryId: "", brand: "", modelNumber: "", summary: "", description: "", condition: "new", conditionNote: "", warranty: "", shippingNote: "", datasheetUrl: "", documentationUrl: "", isReturnable: true, isFeatured: false, shippingMode: "all", shippingDistricts: [], images: [], specs: {}, variants: [] };

/** Prices are typed in taka. A value that is not a number becomes 0, which the API rejects next to the field. */
function toBody(d: Draft, publish: boolean) {
  const int = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : 0);
  return {
    ...d, brand: d.brand ?? "", images: d.images.map(({ id, alt }) => ({ id, alt })), specs: Object.fromEntries(Object.entries(d.specs).filter(([, v]) => v.trim())),
    variants: d.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, price: toMinor(v.price) ?? 0, salePrice: v.salePrice.trim() ? (toMinor(v.salePrice) ?? 0) : null, stock: int(v.stock), lowStock: int(v.lowStock), imageId: d.images.some((i) => i.id === v.imageId) ? v.imageId : null })), publish,
  };
}

function Editor({ product }: { product?: Loaded }) {
  const navigate = useNavigate();
  const toast = useToast();
  const ask = useAsk();
  const tree = useApi<Category[]>("/categories");
  const start = useMemo<Draft>(() => product ? {
    ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, product[k as keyof Loaded] ?? EMPTY[k as keyof Draft]])), isReturnable: Boolean(product.isReturnable), isFeatured: Boolean(product.isFeatured), images: product.images.map((i) => ({ id: i.id, alt: i.alt, url: i.thumb })),
    variants: product.variants.map((v) => newVariant({ id: v.id, name: v.name === "Standard" && product.variants.length === 1 ? "" : v.name, sku: v.sku, price: fromMinor(v.price), salePrice: fromMinor(v.salePrice), lowStock: String(v.lowStock), imageId: v.imageId ?? "", onHand: v.onHand, reserved: v.reserved })),
  } as Draft : { ...EMPTY, variants: [newVariant()] }, [product]);
  const form = useForm<Draft>(start);
  const v = form.values;
  const [saved, setSaved] = useState(false);
  const dirty = v !== start && !saved;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !form.busy && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => { if (blocker.state !== "blocked") return; void ask({ title: "Leave without saving?", body: "Your changes to this product will be lost.", confirm: "Leave", danger: true }).then((r) => (r === null ? blocker.reset() : blocker.proceed())); }, [blocker, ask]);
  useEffect(() => { if (!dirty) return; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", stop); return () => removeEventListener("beforeunload", stop); }, [dirty]);
  const parent = tree.data?.find((c) => c.id === v.categoryId || c.children?.some((x) => x.id === v.categoryId));
  const [group, setGroup] = useState("");
  const groupId = group || parent?.id || "";
  const subs = tree.data?.find((c) => c.id === groupId)?.children ?? [];
  const fields = useApi<SpecField[]>(v.categoryId ? `/seller/products/spec-fields?category=${v.categoryId}` : null);
  const setVariant = (key: string, change: Partial<EditVariant>) => form.patch({ variants: v.variants.map((x) => (x.key === key ? { ...x, ...change } : x)) });
  const move = <T,>(list: T[], i: number, by: number): T[] => { const next = [...list]; const [item] = next.splice(i, 1); next.splice(i + by, 0, item!); return next; };
  const save = (publish: boolean) => form.submit(async (d) => {
    const body = toBody(d, publish);
    const r = await (product ? api.put<{ id: string; status: string }>(`/seller/products/${product.id}`, body) : api.post<{ id: string; status: string }>("/seller/products", body));
    setSaved(true);
    toast(r.status === "published" ? "Product is live" : r.status === "pending_review" ? "Sent for review" : "Draft saved");
    setTimeout(() => navigate("/seller/products"), 0);
  });
  const live = product?.status === "published";
  const skuError = form.error("sku");
  const buttons = <>{!live && <Button busy={form.busy} onClick={() => void save(false)()}>Save draft</Button>}<Button tone="primary" busy={form.busy} onClick={() => void save(true)()}>{live ? "Save changes" : product?.status === "suspended" || product?.status === "rejected" ? "Save and send for review" : "Publish"}</Button></>;
  return (
    <div className="max-w-5xl pb-20">
      <Crumbs items={[{ label: "Products", to: "/seller/products" }, { label: product ? "Edit" : "New product" }]} />
      <PageHead title={product ? product.name : "Add product"} action={buttons}>{product && <span className="flex items-center gap-3"><Status kind="product" value={product.status} />{live && <Link to={`/product/${product.slug}`} className="underline">View in shop</Link>}</span>}</PageHead>
      {product?.statusReason && ["rejected", "suspended"].includes(product.status) && <Note tone="danger" className="mb-5" title={product.status === "rejected" ? "Our team did not accept this listing" : "Our team removed this listing"}>{product.statusReason} Correct it and send it for review.</Note>}
      <div className="mb-5"><FormError message={form.message} /></div>
      <div className="space-y-5">
        <Panel title="Basics">
          <div className="space-y-4">
            <Input label="Product name" hint="Start with what it is, then the model. Example: DHT22 temperature and humidity sensor module." {...form.text("name")} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Category" placeholder="Choose a category" options={(tree.data ?? []).map((c) => ({ value: c.id, label: c.name }))} value={groupId} error={!groupId ? form.error("categoryId") : undefined} onChange={(e) => { setGroup(e.target.value); const c = tree.data?.find((x) => x.id === e.target.value); form.patch({ categoryId: c && !c.children?.length ? c.id : "" }); }} />
              {subs.length > 0 && <Select label="Type" placeholder="Choose a type" options={subs.map((c) => ({ value: c.id, label: c.name }))} {...form.text("categoryId")} />}
              <Input label="Brand" optional placeholder="Espressif" {...form.text("brand")} /><Input label="Model or part number" optional className="font-mono" hint="Customers often search for this." {...form.text("modelNumber")} />
            </div>
            <Input label="Short summary" optional maxLength={240} hint="One line shown under the name." {...form.text("summary")} />
            <Textarea label="Description" rows={8} hint={`What it does, what is in the box, and what to watch out for. ${v.description.trim().length < 30 ? "At least 30 characters to publish." : ""}`} {...form.text("description")} />
          </div>
        </Panel>
        <Panel title="Photos">
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-5">
            {v.images.map((img, i) => (
              <li key={img.id} className="min-w-0"><div className="relative"><Photo src={img.url} alt={img.alt || `Photo ${i + 1}`} contain className="aspect-square w-full rounded-ctl border" />{i === 0 && <span className="absolute top-1.5 left-1.5 rounded-[4px] bg-brand px-1.5 py-0.5 text-xs font-medium text-brand-ink">Main</span>}</div>
                <input aria-label={`Description of photo ${i + 1}`} placeholder="Describe the photo" maxLength={160} value={img.alt} onChange={(e) => form.patch({ images: v.images.map((x) => (x.id === img.id ? { ...x, alt: e.target.value } : x)) })} className="ctl mt-1.5 h-9 text-sm" />
                <div className="mt-1 flex justify-between"><span><IconButton label={`Move photo ${i + 1} earlier`} icon={ArrowUp} disabled={i === 0} onClick={() => form.patch({ images: move(v.images, i, -1) })} /><IconButton label={`Move photo ${i + 1} later`} icon={ArrowDown} disabled={i === v.images.length - 1} onClick={() => form.patch({ images: move(v.images, i, 1) })} /></span><IconButton label={`Remove photo ${i + 1}`} icon={Trash2} onClick={() => form.patch({ images: v.images.filter((x) => x.id !== img.id) })} /></div></li>
            ))}
            {v.images.length < 10 && <li><PhotoAdder images={v.images} setImages={(images) => form.patch({ images })} /></li>}
          </ul>
          <p className="mt-3 text-sm text-muted">Up to 10 photos. Use your own photos of the real item on a plain background.</p>
        </Panel>
        <Panel title="Price and stock" action={v.variants.length < 40 && <Button size="sm" icon={Plus} onClick={() => form.patch({ variants: [...v.variants, newVariant({ price: v.variants[0]?.price ?? "" })] })}>Add variant</Button>}>
          {skuError && <Note tone="danger" className="mb-4">{skuError}</Note>}
          <ul className="divide-y">
            {v.variants.map((x, i) => {
              const err = (f: string) => form.error(`variants.${i}.${f}`);
              return (
                <li key={x.key} className="py-5 first:pt-0 last:pb-0">
                  {v.variants.length > 1 && <div className="mb-3 flex items-center justify-between"><h3 className="text-base">{x.name || `Variant ${i + 1}`}</h3><span><IconButton label={`Move variant ${i + 1} up`} icon={ArrowUp} disabled={i === 0} onClick={() => form.patch({ variants: move(v.variants, i, -1) })} /><IconButton label={`Remove variant ${i + 1}`} icon={Trash2} onClick={() => form.patch({ variants: v.variants.filter((y) => y.key !== x.key) })} /></span></div>}
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {v.variants.length > 1 && <Input label="Variant name" placeholder="38 pin, 5 V, pack of 10" value={x.name} error={err("name")} onChange={(e) => setVariant(x.key, { name: e.target.value })} />}
                    <Input label="SKU" className="font-mono" hint={v.variants.length > 1 ? undefined : "Your own stock code."} value={x.sku} error={err("sku")} onChange={(e) => setVariant(x.key, { sku: e.target.value })} />
                    <Input label="Price" prefix="৳" inputMode="decimal" value={x.price} error={err("price")} onChange={(e) => setVariant(x.key, { price: e.target.value })} />
                    <Input label="Sale price" optional prefix="৳" inputMode="decimal" value={x.salePrice} error={err("salePrice")} onChange={(e) => setVariant(x.key, { salePrice: e.target.value })} />
                    {x.id ? <div><p className="mb-1.5 text-sm font-medium">Stock</p><p className="flex h-10 items-center gap-3">{x.onHand}{x.reserved ? <span className="text-sm text-muted">{x.reserved} reserved</span> : null}<Link to={`/seller/inventory?q=${encodeURIComponent(x.sku)}`} className="text-sm text-brand underline">Change</Link></p></div> : <Input label="Stock" inputMode="numeric" value={x.stock} error={err("stock")} onChange={(e) => setVariant(x.key, { stock: e.target.value })} />}
                    <Input label="Low stock alert at" inputMode="numeric" value={x.lowStock} error={err("lowStock")} onChange={(e) => setVariant(x.key, { lowStock: e.target.value })} />
                    {v.variants.length > 1 && v.images.length > 0 && <Select label="Photo" optional placeholder="Main photo" options={v.images.map((img, n) => ({ value: img.id, label: img.alt || `Photo ${n + 1}` }))} value={x.imageId} onChange={(e) => setVariant(x.key, { imageId: e.target.value })} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="Specifications">
          {!v.categoryId ? <p className="text-muted">Choose a category first. The right fields then show up here.</p> : fields.data?.length ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{fields.data.map((f) => f.type === "choice" && f.choices.length ? <Select key={f.key} label={f.label} optional placeholder="Not given" options={(v.specs[f.key] && !f.choices.includes(v.specs[f.key]!) ? [v.specs[f.key]!, ...f.choices] : f.choices).map((c) => ({ value: c, label: c }))} value={v.specs[f.key] ?? ""} onChange={(e) => form.patch({ specs: { ...v.specs, [f.key]: e.target.value } })} /> : <Input key={f.key} label={f.label} optional suffix={f.unit || undefined} value={v.specs[f.key] ?? ""} error={form.error(`specs.${f.key}`)} onChange={(e) => form.patch({ specs: { ...v.specs, [f.key]: e.target.value } })} />)}</div>
          ) : <p className="text-muted">This category has no specification fields.</p>}
          <div className="mt-5 grid gap-4 border-t pt-5 sm:grid-cols-2"><Input label="Datasheet link" optional type="url" placeholder="https://" {...form.text("datasheetUrl")} /><Input label="Guide or library link" optional type="url" placeholder="https://" {...form.text("documentationUrl")} /></div>
        </Panel>
        <Panel title="Condition, warranty and returns">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2"><Select label="Condition" options={CONDITION_LABEL} {...form.text("condition")} /><Input label="Warranty" optional placeholder="7 days replacement" {...form.text("warranty")} /></div>
            {v.condition !== "new" && <Textarea label="Describe the condition" rows={2} hint="Marks, missing parts, how it was tested." {...form.text("conditionNote")} />}
            <Tick checked={v.isReturnable} onChange={(e) => form.set("isReturnable", e.target.checked)} hint="Your store's return period applies.">Customers can return this product</Tick>
            <Tick checked={v.isFeatured} onChange={(e) => form.set("isFeatured", e.target.checked)}>Show it first on my store page</Tick>
          </div>
        </Panel>
        <Panel title="Delivery">
          <div className="space-y-4">
            <Select wrap="max-w-md" label="Where can this product be sent?" options={{ all: "Everywhere my store delivers", only: "Only to some districts", except: "Everywhere except some districts" }} {...form.text("shippingMode")} />
            {v.shippingMode !== "all" && <DistrictPicker value={v.shippingDistricts} onChange={(d) => form.patch({ shippingDistricts: d })} error={form.error("shippingDistricts")} />}
            <Input label="Delivery note" optional placeholder="Contains a battery, sent by road only" {...form.text("shippingNote")} />
          </div>
        </Panel>
      </div>
      <div className="mt-6 flex justify-end gap-2">{buttons}</div>
    </div>
  );
}
/** Uploads can finish while other fields change, so new photos are added to a running list. */
function PhotoAdder({ images, setImages }: { images: EditImage[]; setImages: (i: EditImage[]) => void }) {
  const [queue, setQueue] = useState<EditImage[]>([]);
  useEffect(() => { if (!queue.length) return; setImages([...images, ...queue.filter((q) => !images.some((i) => i.id === q.id))].slice(0, 10)); setQueue([]); }, [queue]); // eslint-disable-line react-hooks/exhaustive-deps
  return <ImagePicker purpose="product" label="Add photos" multiple className="aspect-square w-full flex-col" onUploaded={(u) => setQueue((q) => [...q, { id: u.id, alt: "", url: u.thumbUrl ?? u.url ?? "" }])} />;
}
export function DistrictPicker({ value, onChange, error, blocked }: { value: string[]; onChange: (v: string[]) => void; error?: string; blocked?: (d: string) => string | null }) {
  const [q, setQ] = useState("");
  const chosen = new Set(value);
  const shown = DISTRICTS.filter((d) => d.toLowerCase().includes(q.toLowerCase()));
  const open = DISTRICTS.filter((d) => !blocked?.(d));
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Districts <span className="font-normal text-muted">({value.length} chosen)</span></legend>
      <div className="mb-2 flex flex-wrap gap-2"><input type="search" aria-label="Find a district" placeholder="Find a district" value={q} onChange={(e) => setQ(e.target.value)} className="ctl h-9 max-w-56" /><Button size="sm" onClick={() => onChange([...open])}>Choose all</Button><Button size="sm" tone="quiet" onClick={() => onChange([])}>Clear</Button></div>
      <div className="grid max-h-56 grid-cols-2 gap-x-4 overflow-y-auto rounded-ctl border p-3 sm:grid-cols-3 lg:grid-cols-4">{shown.map((d) => { const why = blocked?.(d); return <label key={d} title={why ?? undefined} className={cx("flex min-h-8 items-center gap-2", why && "text-muted")}><input type="checkbox" disabled={Boolean(why)} checked={chosen.has(d)} onChange={() => onChange(chosen.has(d) ? value.filter((x) => x !== d) : [...value, d])} className="size-4 accent-brand" />{d}</label>; })}</div>
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
    </fieldset>
  );
}
export function ProductEditor() {
  const { id } = useParams();
  const product = useApi<Loaded>(id ? `/seller/products/${id}` : null);
  useTitle(id ? (product.data?.name ?? "Edit product") : "Add product");
  if (!id) return <Editor key="new" />;
  if (product.error?.status === 404) return <Empty icon={Package} title="Product not found" action={<LinkButton to="/seller/products">All products</LinkButton>} />;
  // A cached copy may be old, and an editor must not start from old values.
  if (product.loading) return <Load of={{ ...product, data: undefined }}>{() => null}</Load>;
  return <Load of={product}>{(p) => <Editor key={p.id} product={p} />}</Load>;
}

// ---------------------------------------------------------------- inventory

interface StockRow { id: string; sku: string; variantName: string; productId: string; name: string; status: ProductStatus; variantCount: number; onHand: number; reserved: number; available: number; lowStock: number; updatedAt: number; image: string | null }
interface Movement { id: string; kind: string; onHandDelta: number; reservedDelta: number; note: string; createdAt: number; actor: string | null; invoiceId: string | null; orderId: string | null }
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

function StockDialog({ row, onClose, done }: { row: StockRow; onClose: () => void; done: () => Promise<void> }) {
  const [mode, setMode] = useState<"add" | "remove" | "set">("add");
  const form = useForm({ amount: "", lowStock: String(row.lowStock), note: "" });
  const history = useApi<Movement[]>(`/seller/inventory/${row.id}/history`);
  const toast = useToast();
  const n = /^\d+$/.test(form.values.amount.trim()) ? Number(form.values.amount) : null;
  const result = n === null ? row.onHand : mode === "add" ? row.onHand + n : mode === "remove" ? row.onHand - n : n;
  return (
    <Dialog open onClose={onClose} title={row.variantCount > 1 ? `${row.name}, ${row.variantName}` : row.name} wide>
      <Facts className="mb-5 sm:grid-cols-3!" items={[["In stock", String(row.onHand)], ["Reserved for orders", String(row.reserved)], ["Can be sold", String(row.available)]]} />
      <form className="space-y-4" onSubmit={form.submit(async (v) => { const change = n === null ? {} : mode === "set" ? { onHand: n } : { delta: mode === "add" ? n : -n }; await api.post(`/seller/inventory/${row.id}`, { ...change, lowStock: Number(v.lowStock) || 0, note: v.note }); toast("Stock updated"); await done(); onClose(); })}>
        <FormError message={form.message} />
        <Tabs label="Change type" value={mode} onChange={(m) => setMode(m as typeof mode)} items={[{ value: "add", label: "Add" }, { value: "remove", label: "Remove" }, { value: "set", label: "Set count" }]} />
        <div className="grid gap-4 sm:grid-cols-3"><Input label={mode === "set" ? "Counted units" : "Units"} inputMode="numeric" autoFocus hint={n !== null ? `New stock: ${result}` : undefined} {...form.text("amount")} /><Input label="Low stock alert at" inputMode="numeric" {...form.text("lowStock")} /><Input label="Note" optional placeholder="New shipment" {...form.text("note")} /></div>
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy} disabled={result < 0}>Save</Button></div>
      </form>
      <h3 className="mt-6 mb-2 text-base">History</h3>
      <Load of={history}>{(rows) => rows.length ? <ul className="max-h-64 divide-y overflow-y-auto border-y text-sm">{rows.map((m) => <li key={m.id} className="flex items-baseline gap-3 py-2"><span className="w-24 shrink-0 font-mono">{m.onHandDelta ? signed(m.onHandDelta) : m.reservedDelta ? `${signed(m.reservedDelta)} held` : "0"}</span><span className="min-w-0 flex-1">{humanize(m.kind)}{m.note && `, ${m.note}`}{m.invoiceId && <> <Link to={`/seller/orders/${m.orderId}`} className="font-mono underline">{m.invoiceId}</Link></>}</span><span className="shrink-0 text-muted">{dateTime(m.createdAt)}</span></li>)}</ul> : <p className="text-muted">No changes yet.</p>}</Load>
    </Dialog>
  );
}
export function Inventory() {
  useTitle("Stock");
  const { get, set } = useFilters();
  const [open, setOpen] = useState<StockRow | null>(null);
  const list = useApi<Page<StockRow> & { summary: Record<string, number> }>(`/seller/inventory${query({ q: get("q"), level: get("level"), page: get("page") })}`);
  return (
    <div>
      <PageHead title="Stock" />
      {list.data && <div className="mb-5"><Stats items={[{ label: "Units in stock", value: (list.data.summary.units ?? 0).toLocaleString("en-IN"), note: count(list.data.summary.variants ?? 0, "variant") }, { label: "Reserved for orders", value: list.data.summary.reserved ?? 0 }, { label: "Low stock", value: list.data.summary.low ?? 0, to: "/seller/inventory?level=low", alert: Boolean(list.data.summary.low) }, { label: "Out of stock", value: list.data.summary.outOfStock ?? 0, to: "/seller/inventory?level=out", alert: Boolean(list.data.summary.outOfStock) }]} /></div>}
      <Tabs label="Stock level" value={get("level")} onChange={(v) => set({ level: v })} items={[{ value: "", label: "All" }, { value: "low", label: "Low" }, { value: "out", label: "Out of stock" }]} />
      <div className="mb-4"><SearchBox placeholder="Search by name or SKU" /></div>
      <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(r) => r.id} empty={<Empty icon={Boxes} title="Nothing matches" />} columns={[
        { head: "Product", className: "min-w-64", cell: (r) => <span className="flex items-center gap-3"><Photo src={r.image} alt="" contain className="size-10 shrink-0 rounded-ctl border" /><span><span className="line-clamp-2">{r.name}{r.variantCount > 1 && `, ${r.variantName}`}</span><span className="font-mono text-xs font-normal text-muted">{r.sku}</span></span></span> },
        { head: "Can be sold", right: true, cell: (r) => <span className={cx("font-semibold", r.available <= 0 ? "text-danger" : r.available <= r.lowStock && "text-copper")}>{r.available}</span> }, { head: "Reserved", right: true, cell: (r) => r.reserved }, { head: "In stock", right: true, cell: (r) => r.onHand }, { head: "Updated", wide: true, cell: (r) => ago(r.updatedAt) },
        { head: "", right: true, cell: (r) => <Button size="sm" onClick={() => setOpen(r)}>Change stock</Button> },
      ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun="variant" /></>}</Load>
      {open && <StockDialog row={open} onClose={() => setOpen(null)} done={list.reload} />}
    </div>
  );
}

import { LayoutTemplate, Plus } from "lucide-react";
import { useState } from "react";
import { OneImage, Photo } from "../../components/bits";
import { Badge, Button, Dialog, Empty, FormError, Input, Load, Note, PageHead, Select, Switch, Textarea, useAction, useAsk, useForm } from "../../components/ui";
import { api, query } from "../../lib/api";
import { date, dayToMs, msToDay } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import type { Page } from "../../lib/types";
import type { SellerProduct } from "./products";

type Done = () => Promise<void>;

interface Promotion {
  id: string; title: string; subtitle: string; ctaLabel: string;
  showTitle: boolean; showSubtitle: boolean; showCta: boolean;
  destinationType: "store" | "product"; destinationId: string;
  imageAssetId: string | null; image: string | null;
  isActive: boolean; status: string; startsAt: number | null; endsAt: number | null;
  link: string | null; live: boolean;
}

function PromotionDialog({ p, onClose, done }: { p: Promotion | null; onClose: () => void; done: Done }) {
  const [image, setImage] = useState(p?.imageAssetId && p.image ? { id: p.imageAssetId, url: p.image } : null);
  const [type, setType] = useState<"store" | "product">(p?.destinationType ?? "store");
  const products = useApi<Page<SellerProduct>>(type === "product" ? `/seller/products${query({ status: "published", pageSize: 50 })}` : null);
  const form = useForm({
    title: p?.title ?? "", subtitle: p?.subtitle ?? "", ctaLabel: p?.ctaLabel ?? "",
    showTitle: p ? p.showTitle : true, showSubtitle: p ? p.showSubtitle : false, showCta: p ? p.showCta : false,
    destinationId: p?.destinationType === "product" ? p.destinationId : "",
    isActive: p ? p.isActive : true, startsAt: msToDay(p?.startsAt), endsAt: msToDay(p?.endsAt),
  });
  const v = form.values;
  return (
    <Dialog open onClose={onClose} title={p ? "Edit promotion" : "New promotion"} wide>
      <form className="space-y-4" onSubmit={form.submit(async (v) => {
        const body = {
          title: v.title, subtitle: v.subtitle, ctaLabel: v.ctaLabel,
          showTitle: v.showTitle, showSubtitle: v.showSubtitle, showCta: v.showCta, destinationType: type,
          destinationId: type === "product" ? v.destinationId : "", imageAssetId: image?.id ?? null,
          isActive: v.isActive, startsAt: dayToMs(v.startsAt), endsAt: dayToMs(v.endsAt, true),
        };
        await (p ? api.put(`/seller/promotions/${p.id}`, body) : api.post("/seller/promotions", body));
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
          <Input label="Button" optional placeholder="Shop now" {...form.text("ctaLabel")} />
          <Select label="Goes to" value={type} onChange={(e) => setType(e.target.value as "store" | "product")} options={[{ value: "store", label: "My store page" }, { value: "product", label: "A product" }]} />
          {type === "product" && (
            <Select label="Product" optional placeholder="Choose a product" hint="Only published products can be a destination." {...form.text("destinationId")}
              options={(products.data?.items ?? []).map((x) => ({ value: x.id, label: x.name }))} />
          )}
          <Input label="Starts" optional type="date" {...form.text("startsAt")} />
          <Input label="Ends" optional type="date" hint="Works until the end of this day." {...form.text("endsAt")} />
        </div>
        <OneImage purpose="banner" label="Photo" hint="At least 1200 pixels wide." shape="h-24 w-56" value={image} onChange={setImage} />
        <Switch label="Active" checked={form.values.isActive} onChange={(x) => form.set("isActive", x)} />
        <div className="flex justify-end gap-2"><Button tone="quiet" onClick={onClose}>Cancel</Button><Button type="submit" tone="primary" busy={form.busy}>Save promotion</Button></div>
      </form>
    </Dialog>
  );
}

const inWindow = (p: Promotion) => (!p.startsAt || p.startsAt <= Date.now()) && (!p.endsAt || p.endsAt >= Date.now());
const state = (p: Promotion): [string, "good" | "warn" | "neutral"] =>
  !p.isActive ? ["Off", "neutral"]
    : !inWindow(p) ? [p.startsAt && p.startsAt > Date.now() ? `Starts ${date(p.startsAt)}` : "Ended", "neutral"]
      : !p.link ? ["Destination missing", "warn"]
        : ["On homepage", "good"];

export function Promotions() {
  useTitle("Promotions");
  const list = useApi<Promotion[]>("/seller/promotions");
  const [edit, setEdit] = useState<Promotion | "new" | null>(null);
  const [busy, run] = useAction();
  const ask = useAsk();
  const create = <Button tone="primary" icon={Plus} onClick={() => setEdit("new")}>New promotion</Button>;
  return (
    <div>
      <PageHead title="Promotions" action={create}>Banners you run here appear on the homepage while they are active and their destination works.</PageHead>
      <Load of={list}>{(rows) => rows.length ? <ul className="box divide-y">{rows.map((p) => {
        const [label, tone] = state(p);
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-4 p-4">
            {p.image && <Photo src={p.image} alt="" className="h-14 w-28 rounded-ctl border" />}
            <div className="min-w-0 flex-1 basis-48">
              <p className="font-medium">{p.title || p.subtitle || "Image-only banner"}</p>
              <p className="truncate text-sm text-muted">{p.destinationType === "store" ? "Store page" : "Product"}{p.link ? ` · ${p.link}` : ""}</p>
            </div>
            <Badge tone={tone}>{label}</Badge>
            <div className="flex gap-1">
              <Button size="sm" onClick={() => setEdit(p)}>Edit</Button>
              <Button size="sm" tone="quiet" disabled={busy} onClick={async () => {
                if ((await ask({ title: "Delete this promotion?", confirm: "Delete", danger: true })) === null) return;
                await run(() => api.delete(`/seller/promotions/${p.id}`));
                await list.reload();
              }}>Delete</Button>
            </div>
          </li>
        );
      })}</ul> : <Empty icon={LayoutTemplate} title="No promotions yet" action={create}>Put an offer on the homepage: a banner linking to your store or one of your products.</Empty>}</Load>
      {edit && <PromotionDialog p={edit === "new" ? null : edit} onClose={() => setEdit(null)} done={list.reload} />}
      <Note className="mt-6">Promotions show only while your store is approved, the banner is active, its dates have started, and its destination page still exists.</Note>
    </div>
  );
}

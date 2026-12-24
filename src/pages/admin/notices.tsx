import { useState } from "react";
import { OneImage } from "../../components/bits";
import { Button, FormError, Input, Load, Note, PageHead, Panel, Select, Switch, Textarea, useForm, useAction, useToast } from "../../components/ui";
import { api } from "../../lib/api";
import { useApi, useTitle } from "../../lib/hooks";

interface Announcements {
  bar: { enabled: boolean; text: string; link: string };
  modal: { enabled: boolean; type: "promotion" | "warning"; title: string; message: string; imageAssetId: string; link: string; frequency: "session" | "period"; periodHours: number; startsAt: number; endsAt: number };
}

const toLocal = (ms: number) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
const fromLocal = (value: string) => (value ? new Date(value).getTime() : 0);

function NoticesForm({ saved }: { saved: Announcements }) {
  const toast = useToast();
  const [busy, run] = useAction();
  const [image, setImage] = useState(saved.modal.imageAssetId ? { id: saved.modal.imageAssetId, url: "" } : null);
  const form = useForm({
    barEnabled: saved.bar.enabled, barText: saved.bar.text, barLink: saved.bar.link,
    modalEnabled: saved.modal.enabled, modalType: saved.modal.type, modalTitle: saved.modal.title, modalMessage: saved.modal.message, modalLink: saved.modal.link,
    frequency: saved.modal.frequency, periodHours: String(saved.modal.periodHours || 24), startsAt: toLocal(saved.modal.startsAt), endsAt: toLocal(saved.modal.endsAt),
  });
  const v = form.values;
  const save = () => run(async () => {
    const body: Announcements = {
      bar: { enabled: v.barEnabled, text: v.barText.trim(), link: v.barLink.trim() },
      modal: {
        enabled: v.modalEnabled, type: v.modalType === "warning" ? "warning" : "promotion", title: v.modalTitle.trim(), message: v.modalMessage.trim(),
        imageAssetId: image?.id ?? "", link: v.modalLink.trim(), frequency: v.frequency === "period" ? "period" : "session",
        periodHours: Math.min(720, Math.max(1, Number(v.periodHours) || 24)), startsAt: fromLocal(v.startsAt), endsAt: fromLocal(v.endsAt),
      },
    };
    await api.put("/admin/announcements", body);
    toast("Site notices saved");
  });
  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <FormError message={form.message} />
      <Panel title="Scrolling bar">
        <div className="space-y-4">
          <Switch label="Show the announcement bar" checked={v.barEnabled} onChange={(x) => form.set("barEnabled", x)} />
          <Input label="Bar text" optional placeholder="Free delivery inside Dhaka this week" {...form.text("barText")} />
          <Input label="Bar link" optional placeholder="/category/new-arrivals or https://…" hint="Where the bar sends people when they click it." {...form.text("barLink")} />
          <p className="text-sm text-muted">The bar scrolls smoothly across the top of every shop page and stops for visitors who prefer reduced motion.</p>
        </div>
      </Panel>
      <Panel title="Popup announcement">
        <div className="space-y-4">
          <Switch label="Show the popup" checked={v.modalEnabled} onChange={(x) => form.set("modalEnabled", x)} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="Type" options={{ promotion: "Promotion", warning: "Warning" }} {...form.text("modalType")} />
            <Select label="Show it" options={{ session: "Once per browser session", period: "Once per visitor, within a period" }} {...form.text("frequency")} />
          </div>
          <Input label="Title" optional placeholder="Monsoon sale" {...form.text("modalTitle")} />
          <Textarea label="Message" optional rows={4} placeholder="Up to 30% off selected development boards until Friday." {...form.text("modalMessage")} />
          <OneImage purpose="banner" label="Image" shape="h-24 w-72 max-w-full" hint="Shown beside the message. Wide images look best." value={image} onChange={setImage} />
          <Input label="Destination link" optional placeholder="/products or https://…" hint="Optional. Where the Open button sends people." {...form.text("modalLink")} />
          {v.frequency === "period" && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Input label="Repeat after" suffix="hours" inputMode="numeric" hint="1 to 720" {...form.text("periodHours")} />
              <Input label="Starts" optional type="datetime-local" {...form.text("startsAt")} />
              <Input label="Ends" optional type="datetime-local" {...form.text("endsAt")} />
            </div>
          )}
          <p className="text-sm text-muted">Visitors can close the popup. It will not appear again until the period above passes - editing the text shows it once more.</p>
        </div>
      </Panel>
      <div className="flex gap-3">
        <Button type="submit" tone="primary" busy={busy || form.busy}>Save notices</Button>
      </div>
      <Note>Both notices update the live site straight away - no deployment is needed.</Note>
    </form>
  );
}

export function SiteNotices() {
  useTitle("Site notices");
  const data = useApi<Announcements>("/admin/announcements");
  return (
    <div className="max-w-3xl">
      <PageHead title="Site notices">A scrolling bar above the header and a popup dialog, both shown on the shop.</PageHead>
      <Load of={data}>{(d) => <NoticesForm saved={d} />}</Load>
    </div>
  );
}

import { useEffect, useState } from "react";
import { PAGE_KEYS, type PageKey, type PageSettings } from "../../../shared/settings";
import { Button, FormError, Input, Load, Note, PageHead, Panel, RichText, Textarea, cx, useAction, useToast } from "../../components/ui";
import { api } from "../../lib/api";
import { useApi, useTitle } from "../../lib/hooks";

const LABELS: Record<PageKey, string> = {
  help: "Help", shipping: "Shipping", returns: "Returns", contact: "Contact", company: "Company", about: "About", sell: "Sell with us", terms: "Terms", privacy: "Privacy",
};

function Editor({ slug, page, refresh }: { slug: PageKey; page: PageSettings; refresh: () => void }) {
  const toast = useToast();
  const [busy, run] = useAction();
  const [title, setTitle] = useState(page.title);
  const [content, setContent] = useState(page.content);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState("");
  // Re-seed when another page is picked or the server copy changes underneath.
  useEffect(() => { setTitle(page.title); setContent(page.content); setPreview(false); setError(""); }, [slug, page.title, page.content]);
  const published = Boolean(page.publishedContent || page.publishedTitle);
  const save = () => api.put(`/admin/pages/${slug}`, { title: title.trim(), content });
  const submit = (publish: boolean) => run(async () => {
    setError("");
    if (!title.trim() || !content.trim()) { setError("Write the title and the content first."); return; }
    await save();
    if (publish) { await api.post(`/admin/pages/${slug}/publish`); toast(`${LABELS[slug]} published`); }
    else toast("Draft saved");
    refresh();
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {published ? <>Published copy is live. {page.updatedAt > 0 && <>Last change {new Date(page.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.</>}</> : "Visitors still see the built-in copy - publish when the draft is ready."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setPreview((p) => !p)}>{preview ? "Keep editing" : "Preview"}</Button>
          <Button size="sm" busy={busy} disabled={preview} onClick={() => void submit(false)}>Save draft</Button>
          <Button size="sm" tone="primary" busy={busy} onClick={() => void submit(true)}>Publish</Button>
        </div>
      </div>
      <FormError message={error} />
      {preview ? (
        <Panel title="Preview - exactly what visitors will see">
          <h2 className="text-2xl">{title}</h2>
          <div className="mt-4"><RichText text={content} /></div>
        </Panel>
      ) : (
        <div className="space-y-4">
          <Input label="Page title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          <Textarea label="Content" rows={20} value={content} onChange={(e) => setContent(e.target.value)} hint="Plain text with ## headings, **bold**, *italic*, - lists and [links](/path). Use {{siteName}} and {{returnDays}} for live values." className="font-mono text-sm" />
        </div>
      )}
    </div>
  );
}

export function Pages() {
  useTitle("Pages");
  const data = useApi<Record<PageKey, PageSettings>>("/admin/pages");
  const [selected, setSelected] = useState<PageKey>("help");
  return (
    <div className="max-w-4xl">
      <PageHead title="Pages">The public pages under the shop footer. Edit the copy, preview it, save a draft, then publish.</PageHead>
      <nav aria-label="Pages" className="mb-4 flex flex-wrap gap-2">
        {PAGE_KEYS.map((key) => (
          <button key={key} type="button" onClick={() => setSelected(key)} aria-current={selected === key ? "page" : undefined}
            className={cx("min-h-9 rounded-ctl border px-3 text-sm", selected === key ? "border-brand bg-brand-soft font-semibold text-brand" : "border-line-strong bg-surface hover:bg-sunken")}>
            {LABELS[key]}
          </button>
        ))}
      </nav>
      <Load of={data}>{(d) => <Editor key={selected} slug={selected} page={d[selected]} refresh={() => void data.reload()} />}</Load>
      <Note className="mt-6">URLs do not change: the Help page stays at /help, Shipping at /shipping-policy, and so on.</Note>
    </div>
  );
}

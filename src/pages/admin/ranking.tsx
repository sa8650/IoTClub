import { ChartNoAxesColumn } from "lucide-react";
import { useState } from "react";
import type { RankingSettings } from "../../../shared/settings";
import { ScoreBreakdown, TIER_LABEL } from "../../components/bits";
import { Badge, Button, Dialog, Empty, FormError, Input, Load, Note, PageHead, Pager, Panel, SearchBox, Table, Tabs, Textarea, useAction, useAsk, useFilters, useForm, useToast } from "../../components/ui";
import { api, query } from "../../lib/api";
import { ago, dateTime } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import type { Breakdown, Page } from "../../lib/types";

interface Row { id: string; name: string; slug: string; storeName?: string; tier?: string; confidence?: number; trending?: number; completed: number; score: number; version: string; breakdown: Breakdown; overridePoints: number | null; overrideReason: string; baselineAt: number | null; computedAt: number }

function Detail({ kind, row, onClose, done }: { kind: "sellers" | "products"; row: Row; onClose: () => void; done: () => Promise<void> }) {
  const history = useApi<{ id: string; version: string; score: number; reason: string; createdAt: number; actor: string | null }[]>(`/admin/ranking/${kind}/${row.id}/history`);
  const form = useForm({ points: row.overridePoints ? String(row.overridePoints) : "", reason: row.overrideReason });
  const [busy, run] = useAction();
  const ask = useAsk();
  const finish = async () => { await done(); onClose(); };
  return (
    <Dialog open onClose={onClose} title={row.name} wide>
      <div className="space-y-6">
        <ScoreBreakdown score={row.score} breakdown={row.breakdown} />
        <form className="space-y-3 border-t pt-5" onSubmit={form.submit(async (v) => { await api.put(`/admin/ranking/${kind}/${row.id}/override`, { points: Number(v.points) || 0, reason: v.reason }); await finish(); })}>
          <h3 className="text-base">Manual adjustment</h3><FormError message={form.message} />
          <div className="grid gap-3 sm:grid-cols-[9rem_1fr]"><Input label="Points" inputMode="numeric" hint="-50 to 50" {...form.text("points")} /><Textarea label="Reason" rows={2} hint="Kept in the audit log." {...form.text("reason")} /></div>
          <div className="flex flex-wrap gap-2"><Button type="submit" busy={form.busy}>Save adjustment</Button>{row.overridePoints !== null && <Button disabled={busy} onClick={() => void run(async () => { await api.delete(`/admin/ranking/${kind}/${row.id}/override`); await finish(); })}>Remove adjustment</Button>}<Button tone="danger" disabled={busy} onClick={async () => { if ((await ask({ title: "Reset this score?", body: "The past no longer counts. The score starts again from today, as for a new listing or store.", confirm: "Reset", danger: true })) !== null && (await run(() => api.post(`/admin/ranking/${kind}/${row.id}/reset`)))) await finish(); }}>Reset score</Button></div>
        </form>
        <section className="border-t pt-5"><h3 className="mb-2 text-base">Score changes</h3><Load of={history}>{(rows) => rows.length ? <ul className="max-h-60 divide-y overflow-y-auto text-sm">{rows.map((h) => <li key={h.id} className="flex gap-3 py-2"><span className="w-12 shrink-0 font-semibold">{h.score.toFixed(1)}</span><span className="min-w-0 flex-1">{h.reason}{h.actor && `, ${h.actor}`}</span><span className="shrink-0 text-muted">{dateTime(h.createdAt)}</span></li>)}</ul> : <p className="text-muted">No changes yet.</p>}</Load></section>
      </div>
    </Dialog>
  );
}
const GROUPS = ["seller", "product", "search", "trending"] as const;
const WEIGHTS: Record<(typeof GROUPS)[number], { title: string; note: string; labels: Record<string, string> }> = {
  seller: { title: "Store score", note: "The first seven weights are compared with each other.", labels: { rating: "Verified ratings", delivery: "On-time delivery", cancellations: "Few cancellations", complaints: "Few complaints", fulfilment: "Fast handling", returns: "Few returns", experience: "Experience", ratingPriorMean: "Assumed rating for new stores", ratingPriorWeight: "Reviews needed to outweigh it" } },
  product: { title: "Product score", note: "Used when no search words are given, and as the quality part of a search.", labels: { rating: "Verified ratings", seller: "Store score", sales: "Sales", conversion: "Orders per view", price: "Price against similar products", shipping: "Delivery reach", listing: "Complete listing", freshness: "New listing", discount: "Discount", ratingPriorMean: "Assumed rating for new products", ratingPriorWeight: "Reviews needed to outweigh it" } },
  search: { title: "Search results", note: "How search words and quality are combined.", labels: { relevance: "Match with the words", quality: "Product score", outOfStockPenalty: "Points off when out of stock" } },
  trending: { title: "Trending", note: "What counts as recent interest.", labels: { view: "Points per view", cartAdd: "Points per cart add", order: "Points per unit ordered", halfLifeDays: "Days until a point is worth half", windowDays: "Days that count" } },
};
function Config() {
  const data = useApi<{ version: string; settings: RankingSettings; defaults: RankingSettings }>("/admin/ranking/config");
  return <Load of={data}>{(d) => <ConfigForm key={JSON.stringify(d.settings)} d={d} done={data.reload} />}</Load>;
}
function ConfigForm({ d, done }: { d: { version: string; settings: RankingSettings; defaults: RankingSettings }; done: () => Promise<void> }) {
  const flat = (s: RankingSettings) => ({ ...Object.fromEntries(GROUPS.flatMap((g) => Object.entries(s[g]).map(([k, v]) => [`${g}.${k}`, String(v)]))), lowSellerPenaltyBelow: String(s.lowSellerPenaltyBelow) }) as Record<string, string>;
  const form = useForm<Record<string, string>>(flat(d.settings));
  const toast = useToast();
  return (
    <form className="max-w-4xl space-y-5" onSubmit={form.submit(async (v) => {
      const body: Record<string, Record<string, number> | number> = {};
      for (const [key, value] of Object.entries(v)) {
        const n = Number(value);
        if (value.trim() === "" || !Number.isFinite(n)) throw new Error("Every weight must be a number.");
        const [group, name] = key.split(".") as [string, string?];
        if (name) body[group] = { ...(body[group] as Record<string, number> | undefined), [name]: n };
        else body[group] = n;
      }
      await api.put("/admin/ranking/config", body);
      toast("Weights saved. Recalculate to apply them everywhere."); await done(); })}>
      <FormError message={form.message} />
      <Note>Formula version {d.version}. New weights apply to a product or store when its score is next updated. Use Recalculate all scores to apply them at once.</Note>
      {GROUPS.map((g) => <Panel key={g} title={WEIGHTS[g].title}><p className="mb-4 text-muted">{WEIGHTS[g].note}</p><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(WEIGHTS[g].labels).map(([k, label]) => <Input key={k} label={label} inputMode="decimal" hint={`Default ${(d.defaults[g] as Record<string, number>)[k]}`} error={form.error(`${g}.${k}`)} value={form.values[`${g}.${k}`] ?? ""} onChange={(e) => form.set(`${g}.${k}`, e.target.value)} />)}{g === "product" && <Input label="Products lose points when the store score is below" inputMode="decimal" hint={`Default ${d.defaults.lowSellerPenaltyBelow}`} {...form.text("lowSellerPenaltyBelow")} />}</div></Panel>)}
      <div className="flex gap-2"><Button type="submit" tone="primary" busy={form.busy}>Save weights</Button><Button onClick={() => form.patch(flat(d.defaults))}>Fill in the defaults</Button></div>
    </form>
  );
}
/** Runs a job that the server splits into steps. */
export async function runSteps(path: string, progress: (n: number) => void): Promise<number> {
  let after: number | null = 0, total = 0;
  while (after !== null) { const r: { processed: number; next: number | null } = await api.post(path, { after }); total += r.processed; progress(total); after = r.next; }
  return total;
}
export function Ranking() {
  useTitle("Ranking");
  const { get, set } = useFilters();
  const tab = get("tab") || "sellers";
  const kind = tab === "products" ? "products" : "sellers";
  const list = useApi<Page<Row>>(tab === "weights" ? null : `/admin/ranking/${kind}${query({ q: get("q"), page: get("page") })}`);
  const [open, setOpen] = useState<Row | null>(null);
  const [busy, run] = useAction();
  const [progress, setProgress] = useState(0);
  const toast = useToast();
  return (
    <div>
      <PageHead title="Ranking" action={<Button busy={busy} onClick={() => void run(async () => { setProgress(0); const n = await runSteps("/admin/ranking/recalculate", setProgress); toast(`${n} products and all stores recalculated`); await list.reload(); })}>{busy && progress ? `${progress} products done` : "Recalculate all scores"}</Button>}>Scores come from orders, reviews, complaints and listing quality. Open a row to see why it has its score.</PageHead>
      <Tabs label="Ranking" value={tab} onChange={(v) => set({ tab: v, q: null })} items={[{ value: "sellers", label: "Stores" }, { value: "products", label: "Products" }, { value: "weights", label: "Weights" }]} />
      {tab === "weights" ? <Config /> : <><div className="mb-4"><SearchBox key={tab} placeholder={tab === "products" ? "Find a product" : "Find a store"} /></div>
        <Load of={list}>{(d) => <><Table rows={d.items} rowKey={(r) => r.id} empty={<Empty icon={ChartNoAxesColumn} title="No scores yet">Scores show up when stores are approved and products are published.</Empty>} columns={[
          { head: "Name", cell: (r) => <><button type="button" className="text-left hover:underline" onClick={() => setOpen(r)}>{r.name}</button>{r.storeName && <span className="block text-sm font-normal text-muted">{r.storeName}</span>}</> }, { head: "Score", right: true, cell: (r) => <span className="font-semibold">{r.score.toFixed(1)}</span> },
          kind === "sellers" ? { head: "Level", cell: (r) => <Badge tone={r.tier === "at_risk" ? "danger" : r.tier === "fair" ? "warn" : r.tier === "new" ? "neutral" : "good"}>{TIER_LABEL[r.tier!] ?? r.tier}</Badge> } : { head: "Trending", right: true, cell: (r) => (r.trending ?? 0).toFixed(1) },
          { head: kind === "sellers" ? "Delivered orders" : "Units sold", right: true, cell: (r) => r.completed }, { head: "Adjusted", right: true, cell: (r) => r.overridePoints ? `${r.overridePoints > 0 ? "+" : ""}${r.overridePoints}` : "" }, { head: "Updated", wide: true, cell: (r) => ago(r.computedAt) }, { head: "", right: true, cell: (r) => <Button size="sm" onClick={() => setOpen(r)}>Details</Button> },
        ]} /><Pager page={d.page} pages={d.pages} total={d.total} noun={kind === "sellers" ? "store" : "product"} /></>}</Load></>}
      {open && <Detail key={open.id} kind={kind} row={open} onClose={() => setOpen(null)} done={list.reload} />}
    </div>
  );
}

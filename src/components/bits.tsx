import { Antenna, AudioLines, BadgeCheck, BatteryCharging, Bot, Brain, Cable, CircuitBoard, CloudRain, Component, Cog, Cpu, Droplets, Factory, Flame, FlaskConical, Gauge, GraduationCap, Heart, Home, ImageOff, ImagePlus, Keyboard, LoaderCircle, Lock, Magnet, MapPin, Microchip, Monitor, Navigation, PcCase, Printer, Radar, RadioReceiver, Router, Ruler, Scale, ScanLine, Send, Shield, Store as StoreIcon, Sun, Thermometer, Vibrate, Waves, Wind, Wrench, X, Zap, type LucideIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { CONDITION_LABEL, ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, PRODUCT_STATUS_LABEL, RETURN_STATUS_LABEL, STORE_STATUS_LABEL, TICKET_STATUS_LABEL } from "../../shared/domain";
import { DISTRICTS, LOCATIONS } from "../../shared/locations";
import { ApiError, api, upload, type Uploaded } from "../lib/api";
import { count, money } from "../lib/format";
import { useSession } from "../lib/session";
import type { Address, Breakdown, ProductCard, StoreCard } from "../lib/types";
import { Badge, cx, Input, Select, Skeleton, Stars, Textarea, useToast, type BadgeTone, type FormState } from "./ui";

const ICONS: Record<string, LucideIcon> = { antenna: Antenna, "audio-lines": AudioLines, "battery-charging": BatteryCharging, brain: Brain, bot: Bot, cable: Cable, "circuit-board": CircuitBoard, "cloud-rain": CloudRain, cog: Cog, component: Component, cpu: Cpu, droplets: Droplets, factory: Factory, flame: Flame, "flask-conical": FlaskConical, gauge: Gauge, "graduation-cap": GraduationCap, home: Home, keyboard: Keyboard, lock: Lock, magnet: Magnet, microchip: Microchip, monitor: Monitor, navigation: Navigation, "pc-case": PcCase, printer: Printer, radar: Radar, "radio-receiver": RadioReceiver, router: Router, ruler: Ruler, scale: Scale, "scan-line": ScanLine, send: Send, shield: Shield, sun: Sun, thermometer: Thermometer, vibrate: Vibrate, waves: Waves, wind: Wind, wrench: Wrench, zap: Zap };
export const CATEGORY_ICONS = Object.keys(ICONS);
export function CategoryIcon({ name, className }: { name: string; className?: string }) { const Icon = ICONS[name] ?? Cpu; return <Icon className={className} aria-hidden />; }

export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
    <path fill="currentColor" d="M9 3h14a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6V9a6 6 0 0 1 6-6Z" />
    <g fill="none" stroke="var(--brand-ink)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M10 9.5v13" /><path d="M10 16h5.5l4-5" /><path d="M15.5 16l4 5" /></g>
    <g fill="var(--brand-ink)"><circle cx="21.5" cy="9.6" r="2.3" /><circle cx="21.5" cy="22.4" r="2.3" /></g>
  </svg>
);

// ----------------------------------------------------------- status badges

const TONES: Record<string, BadgeTone> = {
  placed: "copper", confirmed: "neutral", processing: "neutral", packed: "neutral", ready_for_dispatch: "neutral", shipped: "neutral", in_transit: "neutral", out_for_delivery: "good", delivered: "good", delivery_failed: "danger", returned: "warn", cancelled: "danger",
  pending: "warn", awaiting_verification: "warn", verified: "good", failed: "danger", refunded: "neutral", cod_pending: "neutral", cod_collected: "good",
  draft: "neutral", submitted: "copper", under_review: "warn", info_required: "warn", approved: "good", rejected: "danger", suspended: "danger", pending_review: "warn", published: "good", archived: "neutral",
  requested: "copper", received: "neutral", withdrawn: "neutral", escalated: "warn", open: "copper", in_progress: "neutral", waiting_customer: "warn", waiting_seller: "warn", resolved: "good", closed: "neutral",
  reviewing: "warn", actioned: "good", dismissed: "neutral", visible: "good", hidden: "danger", active: "good", sent: "good", skipped: "neutral", queued: "warn",
};
const LABELS = { order: ORDER_STATUS_LABEL, payment: PAYMENT_STATUS_LABEL, store: STORE_STATUS_LABEL, product: PRODUCT_STATUS_LABEL, return: RETURN_STATUS_LABEL, ticket: TICKET_STATUS_LABEL, other: {} } as Record<string, Record<string, string>>;
export const humanize = (key: string): string => { const t = key.replace(/[_.]/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };
export function Status({ kind = "other", value }: { kind?: "order" | "payment" | "store" | "product" | "return" | "ticket" | "other"; value: string }) { return <Badge tone={TONES[value] ?? "neutral"}>{LABELS[kind]![value] ?? humanize(value)}</Badge>; }
export const TIER_LABEL: Record<string, string> = { new: "New seller", excellent: "Excellent", good: "Good", fair: "Fair", at_risk: "Needs improvement" };

// -------------------------------------------------------------- media

export function Photo({ src, alt, className, eager, contain }: { src: string | null | undefined; alt: string; className?: string; eager?: boolean; contain?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || broken === src) return <div className={cx("grid place-items-center bg-sunken text-muted", className)} role="img" aria-label={alt || "No image"}><ImageOff className="size-6 max-h-1/2 max-w-1/2 opacity-60" aria-hidden /></div>;
  return <img src={src} alt={alt} loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : undefined} decoding="async" onError={() => setBroken(src)} className={cx("bg-white", contain ? "object-contain" : "object-cover", className)} />;
}
export function StoreLogo({ src, name, className }: { src: string | null; name: string; className?: string }) {
  return src ? <Photo src={src} alt="" className={cx("rounded-ctl border", className)} /> : <span aria-hidden className={cx("grid place-items-center rounded-ctl bg-brand-soft font-semibold text-brand", className)}>{name.slice(0, 1).toUpperCase()}</span>;
}

/** Uploads one image at a time and hands back its asset id. */
export function ImagePicker({ purpose, onUploaded, label, className, accept = "image/jpeg,image/png,image/webp", multiple, children }: { purpose: string; onUploaded: (u: Uploaded, file: File) => void; label: string; className?: string; accept?: string; multiple?: boolean; children?: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function send(files: File[]) {
    setBusy(true);
    for (const file of files) {
      try { onUploaded(await upload(purpose, file), file); } catch (err) { toast(`${file.name}: ${err instanceof ApiError ? err.message : "upload failed"}`, "error"); }
    }
    setBusy(false);
    if (input.current) input.current.value = "";
  }
  return (
    <button type="button" disabled={busy} onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void send([...e.dataTransfer.files].slice(0, multiple ? 10 : 1)); }}
      className={cx("flex items-center justify-center gap-2 rounded-ctl border border-dashed border-line-strong bg-surface px-4 py-3 text-sm font-medium text-ink hover:border-brand hover:bg-brand-soft/40 disabled:opacity-60", className)}>
      {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}{children ?? label}
      <input ref={input} type="file" accept={accept} multiple={multiple} hidden aria-label={label} onClick={(e) => e.stopPropagation()} onChange={(e) => { if (e.target.files?.length) void send([...e.target.files]); }} />
    </button>
  );
}
export function OneImage({ purpose, value, onChange, label, hint, shape = "size-24" }: { purpose: string; value: { id: string; url: string } | null; onChange: (v: { id: string; url: string } | null) => void; label: string; hint?: string; shape?: string }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">{label}</p>
      <div className="flex flex-wrap items-center gap-3">
        {value && <div className="relative"><Photo src={value.url} alt={label} className={cx("rounded-ctl border", shape)} /><button type="button" aria-label={`Remove ${label.toLowerCase()}`} onClick={() => onChange(null)} className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full border bg-surface"><X className="size-3.5" aria-hidden /></button></div>}
        <ImagePicker purpose={purpose} label={value ? "Replace image" : "Choose image"} onUploaded={(u) => onChange({ id: u.id, url: u.thumbUrl ?? u.url ?? "" })} />
      </div>
      {hint && <p className="mt-1.5 text-sm text-muted">{hint}</p>}
    </div>
  );
}

// -------------------------------------------------------------- cards

/** Sends guests to sign in and brings them back to the same page. */
export function useSignInFirst(): () => boolean {
  const { user } = useSession();
  const navigate = useNavigate();
  const here = useLocation();
  return () => { if (user) return true; navigate(`/login?next=${encodeURIComponent(here.pathname + here.search)}`); return false; };
}
export function WishButton({ productId, wished, className, withLabel }: { productId: string; wished: boolean; className?: string; withLabel?: boolean }) {
  const [on, setOn] = useState(wished);
  const signedIn = useSignInFirst();
  const toast = useToast();
  const { refresh } = useSession();
  async function toggle() {
    if (!signedIn()) return;
    setOn(!on);
    try { await (on ? api.delete(`/account/wishlist/${productId}`) : api.put(`/account/wishlist/${productId}`)); void refresh(); } catch (err) { setOn(on); toast((err as Error).message, "error"); }
  }
  return (
    <button type="button" aria-pressed={on} aria-label={withLabel ? undefined : on ? "Remove from wishlist" : "Add to wishlist"} onClick={() => void toggle()} className={className}>
      <Heart className={cx("size-4.5", on && "fill-copper text-copper")} aria-hidden />{withLabel && (on ? "Saved" : "Save")}
    </button>
  );
}

export function Price({ price, listPrice, discount, large }: { price: number; listPrice: number; discount?: number; large?: boolean }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className={cx("font-semibold", large ? "text-2xl" : "text-[1.05rem]")}>{money(price)}</span>
      {listPrice > price && <><s className={cx("text-muted", large ? "text-sm" : "text-sm")}><span className="sr-only">Regular price </span>{money(listPrice)}</s>{discount ? <span className={cx("font-medium text-copper", large ? "text-sm" : "text-sm")}>{discount}% off</span> : null}</>}
    </span>
  );
}

export function ProductTile({ p, eager }: { p: ProductCard; eager?: boolean }) {
  const gone = p.stock <= 0 || !p.storeOpen;
  return (
    <article className="group relative flex min-w-0 flex-col">
      <div className="relative overflow-hidden rounded-box border bg-white">
        <Photo src={p.image} alt="" eager={eager} contain className={cx("aspect-square w-full p-2 transition-transform duration-200 group-hover:scale-[1.03]", gone && "opacity-55")} />
        {gone ? <Badge className="absolute bottom-2 left-2">{p.stock <= 0 ? "Out of stock" : "Store closed"}</Badge> : p.condition !== "new" ? <Badge className="absolute bottom-2 left-2">{CONDITION_LABEL[p.condition]}</Badge> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col pt-2.5">
        <h3 className="line-clamp-2 text-[0.95rem] font-medium [overflow-wrap:anywhere]"><Link to={`/product/${p.slug}`} className="after:absolute after:inset-0 after:z-[1] hover:underline">{p.name}</Link></h3>
        {p.specs.length > 0 && <p className="mt-1 truncate font-mono text-xs text-muted">{p.specs.join(" / ")}</p>}
        <div className="mt-1.5"><Price price={p.price} listPrice={p.listPrice} discount={p.discountPercent} /></div>
        <div className="mt-auto flex flex-wrap items-center gap-x-2 pt-1 text-sm text-muted">{p.ratingCount > 0 && <Stars value={p.ratingAvg} count={p.ratingCount} />}<Link to={`/store/${p.storeSlug}`} className="relative z-[2] truncate hover:text-ink hover:underline">{p.storeName}</Link></div>
      </div>
    </article>
  );
}
export const GRID = "grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";
export function ProductGrid({ items, className = GRID, eager = 0 }: { items: ProductCard[]; className?: string; eager?: number }) { return <div className={className}>{items.map((p, i) => <ProductTile key={p.id} p={p} eager={i < eager} />)}</div>; }
export function GridSkeleton({ n = 10, className = GRID }: { n?: number; className?: string }) { return <div className={className} role="status" aria-label="Loading products">{Array.from({ length: n }, (_, i) => <div key={i}><Skeleton className="aspect-square w-full rounded-box" /><Skeleton className="mt-3 h-4 w-11/12" /><Skeleton className="mt-2 h-4 w-1/2" /></div>)}</div>; }

export function StoreTile({ s }: { s: StoreCard }) {
  return (
    <article className="box relative flex min-w-0 gap-3.5 p-4 hover:border-line-strong">
      <StoreLogo src={s.logo} name={s.name} className="size-14 shrink-0 text-xl" />
      <div className="min-w-0">
        <h3 className="flex items-center gap-1.5 text-base"><Link to={`/store/${s.slug}`} className="truncate after:absolute after:inset-0 hover:underline">{s.name}</Link>{s.isBusinessVerified && <BadgeCheck className="size-4 shrink-0 text-brand" aria-label="Verified business" />}</h3>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-sm text-muted"><span className="inline-flex items-center gap-1"><MapPin className="size-3.5" aria-hidden />{s.district}</span><span className="inline-flex items-center gap-1"><StoreIcon className="size-3.5" aria-hidden />{count(s.productCount, "product")}</span></p>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">{s.ratingCount > 0 ? <Stars value={s.ratingAvg} count={s.ratingCount} /> : <span className="text-muted">{TIER_LABEL.new}</span>}{!s.isOpen && <Badge tone="warn">Closed for now</Badge>}</p>
      </div>
    </article>
  );
}

// ------------------------------------------------------------- addresses

export type AddressValues = Pick<Address, "fullName" | "phone" | "addressLine" | "district" | "area" | "postalCode" | "instructions">;
export const EMPTY_ADDRESS: AddressValues = { fullName: "", phone: "", addressLine: "", district: "", area: "", postalCode: "", instructions: "" };
export const districtOptions = DISTRICTS.map((d) => ({ value: d, label: d }));
export const areaOptions = (district: string) => (LOCATIONS[district] ?? []).map((a) => ({ value: a, label: a }));
export function AddressFields({ value, onChange, error }: { value: AddressValues; onChange: (v: Partial<AddressValues>) => void; error: FormState<object>["error"] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Input label="Full name" autoComplete="name" required value={value.fullName} onChange={(e) => onChange({ fullName: e.target.value })} error={error("address.fullName")} />
      <Input label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" required placeholder="01XXXXXXXXX" value={value.phone} onChange={(e) => onChange({ phone: e.target.value })} error={error("address.phone")} />
      <Select label="District" required placeholder="Choose a district" options={districtOptions} value={value.district} onChange={(e) => onChange({ district: e.target.value, area: "" })} error={error("address.district")} />
      <Select label="City or upazila" required disabled={!value.district} placeholder={value.district ? "Choose an area" : "Choose a district first"} options={areaOptions(value.district)} value={value.area} onChange={(e) => onChange({ area: e.target.value })} error={error("address.area")} />
      <Input wrap="sm:col-span-2" label="House, road and area" autoComplete="street-address" required value={value.addressLine} onChange={(e) => onChange({ addressLine: e.target.value })} error={error("address.addressLine")} />
      <Input label="Postal code" optional inputMode="numeric" autoComplete="postal-code" maxLength={4} value={value.postalCode} onChange={(e) => onChange({ postalCode: e.target.value })} error={error("address.postalCode")} />
      <Textarea wrap="sm:col-span-2" label="Delivery instructions" optional rows={2} value={value.instructions} onChange={(e) => onChange({ instructions: e.target.value })} error={error("address.instructions")} />
    </div>
  );
}

/** Shows how a score was built, factor by factor. */
export function ScoreBreakdown({ score, breakdown }: { score?: number; breakdown: Breakdown | null }) {
  if (!breakdown?.factors?.length) return <p className="text-muted">No score yet. It appears after the first calculation.</p>;
  return (
    <div>
      {score !== undefined && <p className="mb-3 flex items-baseline gap-2"><span className="text-3xl font-semibold">{score.toFixed(1)}</span><span className="text-muted">out of 100</span></p>}
      <ul className="space-y-3">
        {breakdown.factors.map((f) => (
          <li key={f.key}>
            <div className="flex justify-between gap-3 text-sm"><span className="font-medium">{f.label}</span><span className="text-muted">{f.points.toFixed(1)} of {f.weight}</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full bg-brand" style={{ width: `${Math.min(100, Math.max(0, f.value * 100))}%` }} /></div>
            <p className="mt-0.5 text-sm text-muted">{f.detail}</p>
          </li>
        ))}
        {breakdown.adjustments.map((a, i) => <li key={i} className="flex justify-between gap-3 border-t pt-2 text-sm"><span>{a.label}</span><span className="font-medium">{a.points > 0 ? "+" : ""}{a.points.toFixed(1)}</span></li>)}
      </ul>
    </div>
  );
}

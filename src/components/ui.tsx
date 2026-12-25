import { AlertTriangle, Check, ChevronLeft, ChevronRight, Info, LoaderCircle, Star, X, type LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Link, useLocation, useSearchParams, type LinkProps } from "react-router";
import { ApiError } from "../lib/api";
import { money } from "../lib/format";

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(" ");

// ------------------------------------------------------------------ buttons

type Tone = "primary" | "plain" | "quiet" | "danger";
type Size = "sm" | "md" | "lg";
const TONE: Record<Tone, string> = {
  primary: "border-transparent bg-brand text-brand-ink hover:bg-brand-hover",
  plain: "border-line-strong bg-surface text-ink hover:bg-sunken",
  quiet: "border-transparent text-ink hover:bg-sunken",
  danger: "border-transparent bg-danger-soft text-danger hover:brightness-95",
};
const SIZE: Record<Size, string> = { sm: "h-9 px-3 text-sm", md: "h-10 px-4", lg: "h-12 px-5 font-semibold" };
export const buttonClass = (tone: Tone = "plain", size: Size = "md", extra?: string): string =>
  cx("inline-flex shrink-0 items-center justify-center gap-2 rounded-ctl border font-medium whitespace-nowrap transition-colors disabled:opacity-55", TONE[tone], SIZE[size], extra);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { tone?: Tone; size?: Size; busy?: boolean; icon?: LucideIcon }
export function Button({ tone, size, busy, icon: Icon, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={buttonClass(tone, size, className)} {...rest}>
      {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
    </button>
  );
}
export function LinkButton({ tone, size, icon: Icon, className, children, ...rest }: LinkProps & { tone?: Tone; size?: Size; icon?: LucideIcon }) {
  return <Link className={buttonClass(tone, size, className)} {...rest}>{Icon ? <Icon className="size-4" aria-hidden /> : null}{children}</Link>;
}
export function IconButton({ label, icon: Icon, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon }) {
  return <button type="button" aria-label={label} title={label} className={cx("inline-grid size-10 shrink-0 place-items-center rounded-ctl text-ink transition-colors hover:bg-sunken disabled:opacity-40", className)} {...rest}><Icon className="size-[1.15rem]" aria-hidden /></button>;
}

/** Runs an action once at a time and reports failures as a toast. */
export function useAction(): [boolean, (work: () => Promise<unknown>, done?: string) => Promise<boolean>] {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const run = useCallback(async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await work();
      if (done) toast(done);
      return true;
    } catch (err) {
      toast(err instanceof ApiError ? (Object.values(err.fields)[0] ?? err.message) : "Something went wrong. Try again.", "error");
      return false;
    } finally { setBusy(false); }
  }, [toast]);
  return [busy, run];
}

// ------------------------------------------------------------------- fields

interface FieldProps { fieldId?: string; label: ReactNode; hint?: ReactNode; error?: string; optional?: boolean; className?: string; children: (ids: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode }
export function Field({ fieldId, label, hint, error, optional, className, children }: FieldProps) {
  const own = useId();
  const id = fieldId ?? own;
  const note = error || hint ? `${id}-note` : undefined;
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className="mb-1.5 flex items-baseline gap-2 text-sm font-medium">{label}{optional && <span className="text-xs font-normal text-muted">Optional</span>}</label>
      {children({ id, "aria-describedby": note, "aria-invalid": error ? true : undefined })}
      {error ? <p id={note} className="mt-1.5 text-sm text-danger">{error}</p> : hint ? <p id={note} className="mt-1.5 text-sm text-muted">{hint}</p> : null}
    </div>
  );
}
type Extra = { label: ReactNode; hint?: ReactNode; error?: string; optional?: boolean; wrap?: string };
export function Input({ label, hint, error, optional, wrap, className, prefix, suffix, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "prefix"> & Extra & { prefix?: string; suffix?: string }) {
  return (
    <Field fieldId={rest.id} label={label} hint={hint} error={error} optional={optional} className={wrap}>
      {(ids) => prefix || suffix ? (
        <span className="relative block">
          {prefix && <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-muted">{prefix}</span>}
          <input className={cx("ctl h-10", prefix && "pl-8", suffix && "pr-14", className)} {...ids} {...rest} />
          {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm text-muted">{suffix}</span>}
        </span>
      ) : <input className={cx("ctl h-10", className)} {...ids} {...rest} />}
    </Field>
  );
}
export function Textarea({ label, hint, error, optional, wrap, className, rows = 4, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & Extra) {
  return <Field fieldId={rest.id} label={label} hint={hint} error={error} optional={optional} className={wrap}>{(ids) => <textarea rows={rows} className={cx("ctl block py-2", className)} {...ids} {...rest} />}</Field>;
}
export type Options = Record<string, string> | { value: string; label: string }[];
const optionList = (options: Options) => (Array.isArray(options) ? options : Object.entries(options).map(([value, label]) => ({ value, label })));
export function Select({ label, hint, error, optional, wrap, className, options, placeholder, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & Extra & { options: Options; placeholder?: string }) {
  return (
    <Field fieldId={rest.id} label={label} hint={hint} error={error} optional={optional} className={wrap}>
      {(ids) => <select className={cx("ctl h-10 pr-8", className)} {...ids} {...rest}>{placeholder !== undefined && <option value="">{placeholder}</option>}{optionList(options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>}
    </Field>
  );
}
/** A select without a visible label, for toolbars. */
export function Pick({ label, options, placeholder, className, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: Options; placeholder?: string }) {
  return <select aria-label={label} className={cx("ctl h-10 w-auto max-w-full pr-8", className)} {...rest}>{placeholder !== undefined && <option value="">{placeholder}</option>}{optionList(options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
}
export function Tick({ children, hint, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { hint?: ReactNode }) {
  return (
    <label className={cx("flex min-h-8 items-start gap-2.5 py-1 has-disabled:opacity-60", className)}>
      <input type={rest.type ?? "checkbox"} className="mt-1 size-4 shrink-0 accent-brand" {...rest} />
      <span className="min-w-0">{children}{hint && <span className="block text-sm text-muted">{hint}</span>}</span>
    </label>
  );
}
export function Switch({ label, hint, checked, onChange, disabled }: { label: ReactNode; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-1">
      <label htmlFor={id} className="min-w-0"><span className="font-medium">{label}</span>{hint && <span className="block text-sm text-muted">{hint}</span>}</label>
      <button id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className={cx("relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50", checked ? "border-brand bg-brand" : "border-line-strong bg-sunken")}>
        <span className={cx("absolute top-1/2 left-0.5 size-4.5 -translate-y-1/2 rounded-full transition-transform", checked ? "translate-x-5 bg-brand-ink" : "bg-muted")} />
      </button>
    </div>
  );
}

export interface FormState<T> { values: T; set: <K extends keyof T>(key: K, value: T[K]) => void; patch: (v: Partial<T>) => void; error: (path: string) => string | undefined; message: string | null; busy: boolean; submit: (work: (values: T) => Promise<unknown>) => (e?: { preventDefault: () => void }) => Promise<boolean>; text: (key: keyof T & string) => { value: string; onChange: (e: { target: { value: string } }) => void; error: string | undefined }; reset: (v: T) => void }
/** Form values plus the field messages the API returned. */
export function useForm<T extends object>(initial: T): FormState<T> {
  const [values, setValues] = useState(initial);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const root = useRef(false);
  root.current = busy;
  const patch = (v: Partial<T>) => { setValues((old) => ({ ...old, ...v })); setFields((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !Object.keys(v).some((p) => k === p || k.startsWith(`${p}.`))))); };
  const set: FormState<T>["set"] = (key, value) => patch({ [key]: value } as unknown as Partial<T>);
  return {
    values, set, patch, message, busy, reset: (v) => { setValues(v); setFields({}); setMessage(null); },
    error: (path) => fields[path],
    text: (key) => ({ value: String(values[key] ?? ""), onChange: (e) => set(key, e.target.value as T[typeof key]), error: fields[key] }),
    submit: (work) => async (e) => {
      e?.preventDefault();
      if (root.current) return false;
      setBusy(true); setFields({}); setMessage(null);
      try { await work(values); return true; } catch (err) {
        const known = err instanceof ApiError;
        setFields(known ? err.fields : {});
        setMessage(known ? err.message : err instanceof Error && err.message ? err.message : "Something went wrong. Try again.");
        requestAnimationFrame(() => (document.querySelector<HTMLElement>("[aria-invalid=true]") ?? document.querySelector<HTMLElement>("[data-form-error]"))?.focus());
        return false;
      } finally { setBusy(false); }
    },
  };
}
export const FormError = ({ message }: { message: string | null }) => (message ? <Note tone="danger" focusable>{message}</Note> : null);

// ----------------------------------------------------------------- feedback

const NOTE = { info: "bg-sunken text-ink", good: "bg-brand-soft text-ink", warn: "bg-warn-soft text-ink", danger: "bg-danger-soft text-ink" };
const NOTE_ICON = { info: "text-muted", good: "text-brand", warn: "text-warn", danger: "text-danger" };
export type NoteTone = keyof typeof NOTE;
export function Note({ tone = "info", title, children, action, focusable, className }: { tone?: NoteTone; title?: ReactNode; children?: ReactNode; action?: ReactNode; focusable?: boolean; className?: string }) {
  const Icon = tone === "good" ? Check : tone === "info" ? Info : AlertTriangle;
  return (
    <div role={tone === "danger" ? "alert" : undefined} data-form-error={focusable || undefined} tabIndex={focusable ? -1 : undefined} className={cx("flex flex-wrap items-start gap-x-3 gap-y-2 rounded-box p-3.5", NOTE[tone], className)}>
      <Icon className={cx("mt-0.5 size-4.5 shrink-0", NOTE_ICON[tone])} aria-hidden />
      <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">{title && <p className="font-semibold">{title}</p>}{children && <div className={title ? "text-sm" : ""}>{children}</div>}</div>
      {action}
    </div>
  );
}
const BADGE = { neutral: "bg-sunken text-ink", good: "bg-brand-soft text-brand", warn: "bg-warn-soft text-warn", danger: "bg-danger-soft text-danger", copper: "bg-copper-soft text-copper" };
export type BadgeTone = keyof typeof BADGE;
export const Badge = ({ tone = "neutral", children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) => <span className={cx("inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", BADGE[tone], className)}>{children}</span>;
export const Skeleton = ({ className }: { className?: string }) => <div className={cx("animate-pulse rounded-ctl bg-sunken", className)} aria-hidden />;
export function Loading({ label = "Loading" }: { label?: string }) { return <div role="status" className="flex items-center justify-center gap-2.5 py-16 text-muted"><LoaderCircle className="size-5 animate-spin" aria-hidden />{label}</div>; }
export function Empty({ title, children, action, icon: Icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="box border-dashed px-6 py-12 text-center">
      {Icon && <Icon className="mx-auto mb-3 size-7 text-muted" aria-hidden />}
      <p className="text-lg font-semibold">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-muted">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
export function Failure({ error, retry }: { error: ApiError; retry?: () => void }) {
  const missing = error.status === 404;
  return <Empty title={missing ? "We could not find this" : error.code === "OFFLINE" ? "You are offline" : "This page did not load"} icon={AlertTriangle} action={<>{retry && !missing && <Button onClick={retry}>Try again</Button>}<LinkButton to="/" tone="quiet">Go to the shop</LinkButton></>}>{error.message}</Empty>;
}
/** Chooses between loading, error and content for one request. */
export function Load<T>({ of, children, skeleton }: { of: { data: T | undefined; error: ApiError | null; loading: boolean; reload: () => Promise<void> }; children: (data: T) => ReactNode; skeleton?: ReactNode }) {
  if (of.data !== undefined) return <>{of.error && <Note tone="warn" className="mb-4" action={<Button size="sm" onClick={() => void of.reload()}>Try again</Button>}>Showing the last saved version. {of.error.message}</Note>}{children(of.data)}</>;
  if (of.error) return <Failure error={of.error} retry={() => void of.reload()} />;
  return <>{skeleton ?? <Loading />}</>;
}

type Toast = { id: number; text: string; tone: "good" | "error"; action?: { label: string; to: string } };
const ToastContext = createContext<(text: string, tone?: "good" | "error", action?: Toast["action"]) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);
export function Toaster({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const drop = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((text: string, tone: "good" | "error" = "good", action?: Toast["action"]) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone, action }]);
    setTimeout(() => drop(id), tone === "error" ? 8000 : 4500);
  }, [drop]);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div aria-live="polite" className="no-print pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {toasts.map((t) => (
          <div key={t.id} className="enter pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-box bg-ink py-2.5 pr-2 pl-4 text-canvas shadow-lg">
            {t.tone === "error" ? <AlertTriangle className="size-4.5 shrink-0" aria-hidden /> : <Check className="size-4.5 shrink-0" aria-hidden />}
            <p className="min-w-0 flex-1">{t.text}</p>
            {t.action && <Link to={t.action.to} onClick={() => drop(t.id)} className="rounded-ctl px-2 py-1 font-semibold underline underline-offset-4">{t.action.label}</Link>}
            <button type="button" aria-label="Dismiss" onClick={() => drop(t.id)} className="grid size-8 shrink-0 place-items-center rounded-ctl hover:bg-canvas/15"><X className="size-4" aria-hidden /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// ------------------------------------------------------------------ dialogs

export function Dialog({ open, onClose, title, children, wide, side }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el || !open) return;
    if (!el.open) el.showModal();
    document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = ""; if (el.open) el.close(); };
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}
      className={side ? "enter-left m-0 h-dvh max-h-none w-[min(22rem,88vw)] max-w-none overflow-hidden border-r bg-surface text-ink" : cx("enter m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-hidden rounded-box border bg-surface text-ink shadow-xl max-sm:mb-3", wide ? "max-w-3xl" : "max-w-lg")}>
      <div className={cx("flex flex-col", side ? "h-full" : "max-h-[92dvh]")}>
        <div className="flex items-center justify-between gap-3 border-b py-2.5 pr-2.5 pl-5"><h2 id={titleId} className="text-lg">{title}</h2><IconButton label="Close" icon={X} onClick={onClose} /></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </dialog>
  );
}

interface Ask { title: string; body?: ReactNode; confirm: string; danger?: boolean; input?: { label: string; required?: boolean; placeholder?: string; min?: number } }
const AskContext = createContext<(ask: Ask) => Promise<string | null>>(async () => null);
/** Resolves to null when dismissed, otherwise to the typed note (empty when none was asked for). */
export const useAsk = () => useContext(AskContext);
export function AskProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<(Ask & { done: (v: string | null) => void }) | null>(null);
  const [value, setValue] = useState("");
  const open = useCallback((a: Ask) => new Promise<string | null>((done) => { setValue(""); setAsk({ ...a, done }); }), []);
  const close = (v: string | null) => { ask?.done(v); setAsk(null); };
  const short = Boolean(ask?.input?.required && value.trim().length < (ask.input.min ?? 5));
  return (
    <AskContext.Provider value={open}>
      {children}
      <Dialog open={Boolean(ask)} onClose={() => close(null)} title={ask?.title ?? ""}>
        <form onSubmit={(e) => { e.preventDefault(); if (!short) close(value.trim()); }} className="space-y-4">
          {ask?.body && <div className="text-muted">{ask.body}</div>}
          {ask?.input && <Textarea autoFocus label={ask.input.label} optional={!ask.input.required} placeholder={ask.input.placeholder} rows={3} value={value} onChange={(e) => setValue(e.target.value)} />}
          <div className="flex flex-wrap justify-end gap-2"><Button tone="quiet" onClick={() => close(null)}>Cancel</Button><Button type="submit" tone={ask?.danger ? "danger" : "primary"} disabled={short}>{ask?.confirm}</Button></div>
        </form>
      </Dialog>
    </AskContext.Provider>
  );
}

// ---------------------------------------------------------- data and layout

export function Money({ value, className }: { value: number | null | undefined; className?: string }) { return <span className={className}>{money(value ?? 0)}</span>; }
export function Stars({ value, count, size = "sm" }: { value: number; count?: number; size?: "sm" | "lg" }) {
  if (!value) return count === undefined ? null : <span className="text-sm text-muted">No reviews yet</span>;
  return (
    <span className={cx("inline-flex items-center gap-1", size === "lg" ? "text-base" : "text-sm")}>
      <Star className={cx("fill-star text-star", size === "lg" ? "size-5" : "size-3.5")} aria-hidden /><span className="font-medium">{value.toFixed(1)}</span><span className="sr-only">out of 5</span>{count !== undefined && <span className="text-muted">({count.toLocaleString("en-IN")})</span>}
    </span>
  );
}
export function PageHead({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3"><div className="min-w-0"><h1 className="text-2xl [overflow-wrap:anywhere]">{title}</h1>{children && <div className="mt-1 max-w-[65ch] text-muted">{children}</div>}</div>{action && <div className="flex flex-wrap gap-2">{action}</div>}</div>;
}
export function Panel({ title, action, children, className, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return <section className={cx("box min-w-0", className)}>{title && <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 sm:px-5"><h2 className="text-base">{title}</h2>{action}</div>}<div className={flush ? "" : "p-4 sm:p-5"}>{children}</div></section>;
}
export function Crumbs({ items }: { items: { label: string; to?: string }[] }) {
  return <nav aria-label="Breadcrumb" className="no-bar mb-4 overflow-x-auto"><ol className="flex items-center gap-1.5 text-sm whitespace-nowrap text-muted">{items.map((item, i) => <li key={i} className="flex items-center gap-1.5">{i > 0 && <ChevronRight className="size-3.5" aria-hidden />}{item.to ? <Link to={item.to} className="hover:text-ink hover:underline">{item.label}</Link> : <span aria-current="page" className="text-ink">{item.label}</span>}</li>)}</ol></nav>;
}

/** Reads and writes filters in the address, so they survive reloads and can be shared. */
export function useFilters() {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? "";
  const set = useCallback((changes: Record<string, string | number | null | undefined>, replace = false) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (!("page" in changes)) next.delete("page");
    for (const [k, v] of Object.entries(changes)) if (v === null || v === undefined || v === "") next.delete(k); else next.set(k, String(v));
    return next;
  }, { replace, preventScrollReset: !("page" in changes) }), [setParams]);
  const text = params.toString();
  return { get, set, params, search: text ? `?${text}` : "" };
}
export function Pager({ page, pages, total, noun = "result" }: { page: number; pages: number; total: number; noun?: string }) {
  const { params } = useFilters();
  const { pathname } = useLocation();
  if (pages <= 1) return null;
  const to = (n: number) => { const next = new URLSearchParams(params); if (n > 1) next.set("page", String(n)); else next.delete("page"); return `${pathname}?${next}`; };
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages);
  return (
    <nav aria-label="Pages" className="mt-6 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted">{total.toLocaleString("en-IN")} {total === 1 ? noun : `${noun}s`}, page {page} of {pages}</p>
      <div className="flex items-center gap-1">
        {page > 1 && <Link to={to(page - 1)} rel="prev" aria-label="Previous page" className={buttonClass("plain", "sm")}><ChevronLeft className="size-4" aria-hidden /></Link>}
        {near.map((n, i) => <span key={n} className="flex items-center gap-1">{i > 0 && n - near[i - 1]! > 1 && <span className="px-1 text-muted">…</span>}<Link to={to(n)} aria-current={n === page ? "page" : undefined} className={buttonClass(n === page ? "primary" : "plain", "sm", "min-w-9 px-2")}>{n}</Link></span>)}
        {page < pages && <Link to={to(page + 1)} rel="next" aria-label="Next page" className={buttonClass("plain", "sm")}><ChevronRight className="size-4" aria-hidden /></Link>}
      </div>
    </nav>
  );
}
export function Tabs({ items, value, onChange, label }: { items: { value: string; label: string; count?: number }[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="no-bar -mx-4 mb-4 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0">
      {items.map((t) => <button key={t.value} type="button" aria-pressed={t.value === value} onClick={() => onChange(t.value)} className={cx("-mb-px flex h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 whitespace-nowrap", t.value === value ? "border-brand font-semibold text-ink" : "border-transparent text-muted hover:text-ink")}>{t.label}{t.count ? <span className={cx("min-w-5 rounded-full px-1.5 text-center text-xs", t.value === value ? "bg-brand text-brand-ink" : "bg-sunken")}>{t.count}</span> : null}</button>)}
    </div>
  );
}
/** Filters a list while typing. The text lives in the address, so the back button and links keep it. */
export function SearchBox({ placeholder, name = "q" }: { placeholder: string; name?: string }) {
  const { get, set } = useFilters();
  const current = get(name);
  const [value, setValue] = useState(current);
  const applied = useRef(current);
  const apply = useCallback((v: string) => { if (v !== applied.current) { applied.current = v; set({ [name]: v }, true); } }, [name, set]);
  useEffect(() => { if (current !== applied.current) { applied.current = current; setValue(current); } }, [current]);
  useEffect(() => { const t = setTimeout(() => apply(value.trim()), 350); return () => clearTimeout(t); }, [value, apply]);
  return <form role="search" className="min-w-0 flex-1 basis-56" onSubmit={(e) => { e.preventDefault(); apply(value.trim()); }}><input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} className="ctl h-10 max-w-sm" /></form>;
}

export interface Column<T> { head: string; cell: (row: T) => ReactNode; right?: boolean; className?: string; /** Leaves the value out of the phone layout. */ wide?: boolean }
/** A table on wide screens and a stacked list on phones. The first column is the row title. */
export function Table<T>({ rows, columns, rowKey, empty, to }: { rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; empty: ReactNode; to?: (row: T) => string }) {
  if (!rows.length) return <>{empty}</>;
  const [first, ...rest] = columns;
  const title = (row: T) => (to ? <Link to={to(row)} className="font-medium hover:underline">{first!.cell(row)}</Link> : <div className="font-medium">{first!.cell(row)}</div>);
  return (
    <div className="box overflow-hidden">
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="border-b bg-sunken/60 text-muted"><tr>{columns.map((c, i) => <th key={i} scope="col" className={cx("px-4 py-2.5 font-medium whitespace-nowrap", c.right && "text-right")}>{c.head || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
          <tbody className="divide-y">{rows.map((row) => <tr key={rowKey(row)} className="hover:bg-sunken/40"><td className={cx("px-4 py-3 align-middle", first!.className)}>{title(row)}</td>{rest.map((c, i) => <td key={i} className={cx("px-4 py-3 align-middle", c.right && "text-right whitespace-nowrap", c.className)}>{c.cell(row)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <ul className="divide-y md:hidden">
        {rows.map((row) => (
          <li key={rowKey(row)} className="p-4">
            {title(row)}
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
              {rest.filter((c) => !c.wide).map((c, i) => c.head ? <div key={i} className="contents"><dt className="text-muted">{c.head}</dt><dd className="min-w-0 text-right [overflow-wrap:anywhere]">{c.cell(row)}</dd></div> : <div key={i} className="col-span-2 mt-1.5 flex flex-wrap justify-end gap-2">{c.cell(row)}</div>)}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
export function Facts({ items, className }: { items: [string, ReactNode][]; className?: string }) {
  return <dl className={cx("grid gap-x-6 gap-y-3 sm:grid-cols-2", className)}>{items.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-muted">{k}</dt><dd className="[overflow-wrap:anywhere]">{v}</dd></div>)}</dl>;
}
export interface Stat { label: string; value: ReactNode; note?: ReactNode; to?: string; alert?: boolean }
export function Stats({ items }: { items: Stat[] }) {
  return (
    <dl className={cx("box grid grid-cols-2 overflow-hidden [&>*]:-mr-px [&>*]:-mb-px [&>*]:border-r [&>*]:border-b", items.length === 8 ? "md:grid-cols-4" : "md:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]")}>
      {items.map((s) => {
        const body = <><dt className="text-sm text-muted">{s.label}</dt><dd className={cx("mt-0.5 text-xl font-semibold", s.alert && "text-copper")}>{s.value}</dd>{s.note && <dd className="text-sm text-muted">{s.note}</dd>}</>;
        return s.to ? <Link key={s.label} to={s.to} className="p-4 hover:bg-sunken/60">{body}</Link> : <div key={s.label} className="p-4">{body}</div>;
      })}
    </dl>
  );
}
/** One series over time. The table behind it is what screen readers get. */
export function Bars({ data, label, format }: { data: { label: string; value: number }[]; label: string; format: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const [at, setAt] = useState<number | null>(null);
  const total = useMemo(() => data.reduce((s, d) => s + d.value, 0), [data]);
  const shown = at === null ? null : data[at];
  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><span className="text-sm text-muted">{shown ? shown.label : label}</span><span className="text-lg font-semibold">{format(shown ? shown.value : total)}</span></figcaption>
      <div className="flex h-36 items-end gap-px border-b" onMouseLeave={() => setAt(null)} aria-hidden>
        {data.map((d, i) => <div key={i} onMouseEnter={() => setAt(i)} onTouchStart={() => setAt(i)} className="flex h-full flex-1 items-end"><div className={cx("w-full rounded-t-[2px]", at === i ? "bg-copper" : d.value ? "bg-brand" : "bg-line")} style={{ height: d.value ? `${Math.max(3, (d.value / max) * 100)}%` : "2px" }} /></div>)}
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-muted" aria-hidden><span>{data[0]?.label}</span><span>{data.at(-1)?.label}</span></div>
      <table className="sr-only"><caption>{label}</caption><tbody>{data.map((d, i) => <tr key={i}><th scope="row">{d.label}</th><td>{format(d.value)}</td></tr>)}</tbody></table>
    </figure>
  );
}
/** Keeps long seller text readable without rendering any markup from it. */
export const Prose = ({ text, className }: { text: string; className?: string }) => <div className={cx("max-w-[70ch] space-y-3 [overflow-wrap:anywhere] whitespace-pre-line", className)}>{text}</div>;

/** Inline **bold**, *italic* and [links](/path) inside admin-edited page copy. */
function inlineText(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(\*\*([^*]+)\*\*)|(\*([^*\n]+)\*)|(\[([^\]]+)\]\((\/[^)\s]*|#[^)\s]*|https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2] !== undefined) out.push(<strong key={key++}>{m[2]}</strong>);
    else if (m[4] !== undefined) out.push(<em key={key++}>{m[4]}</em>);
    else out.push(<a key={key++} href={m[7]} className="text-brand underline underline-offset-4" {...(m[7]!.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{m[6]}</a>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Rich text for editable public pages: paragraphs, ## headings, **bold**, *italic*, lists and links. */
export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  return (
    <div className={cx("max-w-[70ch] space-y-3 [overflow-wrap:anywhere]", className)}>
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^- /.test(l))) return <ul key={i} className="list-disc space-y-1 pl-5">{lines.map((l, j) => <li key={j}>{inlineText(l.slice(2))}</li>)}</ul>;
        if (lines.every((l) => /^\d+\. /.test(l))) return <ol key={i} className="list-decimal space-y-1 pl-5">{lines.map((l, j) => <li key={j}>{inlineText(l.replace(/^\d+\. /, ""))}</li>)}</ol>;
        if (lines.every((l) => /^#{1,3} /.test(l))) return <div key={i} className="pt-2">{lines.map((l, j) => <h2 key={j} className="pt-2 text-xl font-semibold first:pt-0">{inlineText(l.replace(/^#{1,3} /, ""))}</h2>)}</div>;
        return <p key={i} className="whitespace-pre-line">{inlineText(block)}</p>;
      })}
    </div>
  );
}

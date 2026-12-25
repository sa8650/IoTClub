import { Bell, ChevronDown, Heart, House, LayoutGrid, LogOut, MapPin, Menu, MessageSquare, Moon, Package, Search, Settings, ShieldCheck, ShoppingCart, Store, Sun, Truck, User, WifiOff, type LucideIcon } from "lucide-react";
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { api, query } from "../lib/api";
import { money } from "../lib/format";
import { useDebounced, useStored, useApi } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { Category } from "../lib/types";
import { CategoryIcon, districtOptions, Mark, Photo } from "./bits";
import { Button, buttonClass, cx, Dialog, IconButton, Note, Pick } from "./ui";


interface Suggest { phrases: string[]; products: { id?: string; slug: string; name: string; price: number; image: string | null }[]; categories: { name: string; slug: string }[]; brands: { name: string; slug: string }[]; stores: { name: string; slug: string }[] }

export function HeaderSearch({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const active = pathname === "/products" ? (params.get("q") ?? "") : "";
  const [text, setText] = useState(active);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const [found, setFound] = useState<Suggest | null>(null);
  const term = useDebounced(text.trim(), 180);
  const listId = useId();
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { setText(active); }, [active]);
  useEffect(() => {
    if (term.length < 2 || !open) { setFound(null); return; }
    let live = true;
    api.get<Suggest>(`/search/suggest${query({ q: term })}`).then((r) => { if (live) { setFound(r); setAt(-1); } }, () => undefined);
    return () => { live = false; };
  }, [term, open]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);
  const rows: { key: string; to: string; label: string; kind: string; image?: string | null; price?: number }[] = found ? [
    ...found.phrases.map((p) => ({ key: `q${p}`, to: `/products?q=${encodeURIComponent(p)}`, label: p, kind: "" })),
    ...found.products.map((p) => ({ key: `p${p.slug}`, to: `/product/${p.slug}`, label: p.name, kind: "", image: p.image, price: p.price })),
    ...found.categories.map((c) => ({ key: `c${c.slug}`, to: `/category/${c.slug}`, label: c.name, kind: "Category" })),
    ...found.brands.map((b) => ({ key: `b${b.slug}`, to: `/brand/${b.slug}`, label: b.name, kind: "Brand" })),
    ...found.stores.map((s) => ({ key: `s${s.slug}`, to: `/store/${s.slug}`, label: s.name, kind: "Store" })),
  ] : [];
  const go = (to: string) => { setOpen(false); (document.activeElement as HTMLElement | null)?.blur(); navigate(to); onDone?.(); };
  const show = open && rows.length > 0;
  return (
    <form ref={box} role="search" className="relative w-full" onSubmit={(e) => { e.preventDefault(); const row = rows[at]; go(show && row ? row.to : `/products${text.trim() ? `?q=${encodeURIComponent(text.trim())}` : ""}`); }}>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted" aria-hidden />
      <input type="search" name="q" role="combobox" aria-expanded={show} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined} aria-label="Search products, part numbers and stores" placeholder="Search ESP32, DHT22, relay module" autoFocus={autoFocus} autoComplete="off" enterKeyHint="search"
        value={text} onChange={(e) => { setText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (!show || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          setAt((i) => { const n = i + (e.key === "ArrowDown" ? 1 : -1); return n >= rows.length ? -1 : n < -1 ? rows.length - 1 : n; });
        }}
        className="ctl h-11 pr-3 pl-10.5" />
      {show && (
        <ul id={listId} role="listbox" aria-label="Suggestions" className="enter box absolute inset-x-0 top-full z-50 mt-1.5 max-h-[70vh] overflow-y-auto py-1.5 shadow-lg">
          {rows.map((r, i) => (
            <li key={r.key} id={`${listId}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onClick={() => go(r.to)} onMouseEnter={() => setAt(i)} className={cx("flex min-h-11 cursor-pointer items-center gap-3 px-3.5 py-1.5", i === at && "bg-sunken")}>
              {r.price !== undefined ? <Photo src={r.image} alt="" className="size-10 shrink-0 rounded-[4px]" contain /> : <Search className="mx-0.5 size-4 shrink-0 text-muted" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              {r.price !== undefined ? <span className="shrink-0 font-medium">{money(r.price)}</span> : r.kind && <span className="shrink-0 text-sm text-muted">{r.kind}</span>}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

export function useTheme(): [boolean, () => void] {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const toggle = () => { const next = !dark; document.documentElement.classList.toggle("dark", next); try { localStorage.setItem("iotclub:theme", next ? "dark" : "light"); } catch { /* storage can be blocked */ } setDark(next); };
  return [dark, toggle];
}

export function ThemeButton({ className }: { className?: string }) {
  const [dark, toggle] = useTheme();
  return <IconButton className={className} label={dark ? "Use the light theme" : "Use the dark theme"} icon={dark ? Sun : Moon} onClick={toggle} />;
}

/** Appearance row used inside the profile menu: the theme switch and Track order live there now. */
function AppearanceRow({ onDone }: { onDone: () => void }) {
  const [dark, toggle] = useTheme();
  const item = "flex min-h-11 w-full items-center gap-3 px-4 text-left hover:bg-sunken";
  return (
    <>
      <button type="button" className={item} aria-pressed={dark} onClick={toggle}>{dark ? <Moon className="size-4.5 text-muted" aria-hidden /> : <Sun className="size-4.5 text-muted" aria-hidden />}Appearance<span className="ml-auto text-sm text-muted">{dark ? "Dark" : "Light"}</span></button>
      <Link to="/track-order" className={item} onClick={onDone}><Truck className="size-4.5 text-muted" aria-hidden />Track order</Link>
    </>
  );
}

const Count = ({ n }: { n: number }) => (n > 0 ? <span className="absolute top-0.5 right-0.5 min-w-4.5 rounded-full bg-copper px-1 text-center text-[0.68rem] leading-4.5 font-semibold text-surface">{n > 99 ? "99+" : n}</span> : null);

function AccountMenu() {
  const { user, session, signOut, can } = useSession();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const close = (e: Event) => { if (!(e instanceof KeyboardEvent) ? !box.current?.contains(e.target as Node) : e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  if (!session) return <div className="size-10" />;
  if (!user) return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} className={buttonClass("plain", "md", "max-sm:border-transparent max-sm:px-2")}><User className="size-4.5" aria-hidden /><span className="max-sm:sr-only">Sign in</span><ChevronDown className="size-4 max-sm:hidden" aria-hidden /></button>
      {open && (
        <div className="enter box absolute top-full right-0 z-50 mt-1.5 w-64 overflow-hidden py-1.5 shadow-lg">
          <Link to={`/login${pathname.startsWith("/login") || pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`}`} className="flex min-h-11 w-full items-center gap-3 px-4 text-left font-medium hover:bg-sunken"><User className="size-4.5 text-muted" aria-hidden />Sign in</Link>
          <AppearanceRow onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
  const links: [string, string, LucideIcon][] = [["/account", "My account", User], ["/account/orders", "Orders", Package], ["/account/wishlist", "Wishlist", Heart], ["/account/messages", "Messages", MessageSquare]];
  const item = "flex min-h-11 w-full items-center gap-3 px-4 text-left hover:bg-sunken";
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} className={buttonClass("quiet", "md", "max-sm:px-2")}><User className="size-4.5" aria-hidden /><span className="max-w-28 truncate max-xl:sr-only">{user.fullName.split(" ")[0]}</span><ChevronDown className="size-4 max-sm:hidden" aria-hidden /></button>
      {open && (
        <div className="enter box absolute top-full right-0 z-50 mt-1.5 w-64 overflow-hidden py-1.5 shadow-lg">
          <p className="truncate px-4 pt-1.5 pb-2.5 text-sm text-muted">{user.email}</p>
          {links.map(([to, label, Icon]) => <Link key={to} to={to} className={item}><Icon className="size-4.5 text-muted" aria-hidden />{label}</Link>)}
          <AppearanceRow onDone={() => setOpen(false)} />
          <div className="my-1.5 border-t" />
          <Link to="/seller" className={item}><Store className="size-4.5 text-muted" aria-hidden />{user.store ? "Seller centre" : "Sell on this site"}</Link>
          {can("overview.view") || user.permissions?.length ? <Link to="/admin" className={item}><ShieldCheck className="size-4.5 text-muted" aria-hidden />Admin</Link> : null}
          <button type="button" className={item} onClick={() => { setOpen(false); void signOut(); }}><LogOut className="size-4.5 text-muted" aria-hidden />Sign out</button>
        </div>
      )}
    </div>
  );
}

export const useDistrict = () => { const { user } = useSession(); const [saved, save] = useStored("iotclub:district"); return [saved || user?.preferredDistrict || "", save] as const; };

function CategoryDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const cats = useApi<Category[]>(open ? "/categories" : null);
  const { pathname } = useLocation();
  const first = useRef(pathname);
  useEffect(() => { if (pathname !== first.current) { first.current = pathname; onClose(); } }, [pathname, onClose]);
  const extra: [string, string][] = [["/products?discounted=1", "Offers"], ["/stores", "Stores"], ["/brands", "Brands"], ["/track-order", "Track an order"], ["/sell", "Sell on this site"], ["/help", "Help"]];
  return (
    <Dialog open={open} onClose={onClose} title="Browse" side>
      <ul className="-mx-2 -mt-2">
        {(cats.data ?? []).map((c) => (
          <li key={c.id}>
            <details className="group">
              <summary className="flex min-h-11 list-none items-center gap-3 rounded-ctl px-2 hover:bg-sunken [&::-webkit-details-marker]:hidden"><CategoryIcon name={c.icon} className="size-4.5 text-brand" /><span className="flex-1">{c.name}</span><ChevronDown className="size-4 text-muted transition-transform group-open:rotate-180" aria-hidden /></summary>
              <ul className="mb-2 ml-[2.35rem] border-l pl-3"><li><Link to={`/category/${c.slug}`} onClick={onClose} className="flex min-h-10 items-center font-medium hover:underline">All {c.name}</Link></li>{c.children?.map((k) => <li key={k.id}><Link to={`/category/${k.slug}`} onClick={onClose} className="flex min-h-10 items-center justify-between gap-3 hover:underline"><span>{k.name}</span>{k.count > 0 && <span className="text-sm text-muted">{k.count}</span>}</Link></li>)}</ul>
            </details>
          </li>
        ))}
      </ul>
      <ul className="-mx-2 mt-3 border-t pt-3">{extra.map(([to, label]) => <li key={to}><Link to={to} onClick={onClose} className="flex min-h-11 items-center rounded-ctl px-2 hover:bg-sunken">{label}</Link></li>)}</ul>
    </Dialog>
  );
}

function Header({ onMenu }: { onMenu: () => void }) {
  const { session, user } = useSession();
  const [district, setDistrict] = useDistrict();
  const counts = session?.counts;
  const link = ({ isActive }: { isActive: boolean }) => cx("flex h-10 items-center rounded-ctl border-b-2 px-2 whitespace-nowrap", isActive ? "border-brand font-semibold" : "border-transparent text-muted hover:text-ink");
  const { pathname, search } = useLocation();
  // One row on tablet and desktop: logo, main links, a long flexible search, delivery
  // district and the account icons. On phones the search drops to its own line below.
  // Appearance and Track order live in the profile menu; Brands stays in the drawer and footer.
  return (
    <header className="no-print sticky top-0 z-40 border-b bg-surface">
      <div className="page flex flex-wrap items-center gap-x-2 gap-y-2 py-2 sm:gap-x-3">
        <IconButton label="Browse categories" icon={Menu} onClick={onMenu} className="-ml-2 lg:hidden" />
        <Link to="/" className="flex shrink-0 items-center gap-2 text-lg font-semibold tracking-tight sm:text-xl" aria-label={`${session?.site.siteName ?? "IoTClub"} home`}><Mark className="size-8 shrink-0 text-brand" /><span>{session?.site.siteName ?? "IoTClub"}</span></Link>
        <nav aria-label="Main" className="hidden items-center gap-0.5 text-sm lg:flex">
          <button type="button" onClick={onMenu} className="flex h-10 items-center gap-1.5 rounded-ctl px-2 font-semibold whitespace-nowrap hover:bg-sunken"><LayoutGrid className="size-4 shrink-0" aria-hidden />All categories</button>
          <Link to="/products" aria-current={pathname === "/products" && !search.includes("discounted") ? "page" : undefined} className={link({ isActive: pathname === "/products" && !search.includes("discounted") })}>All products</Link>
          <Link to="/products?discounted=1" className={link({ isActive: pathname === "/products" && search.includes("discounted") })}>Offers</Link>
          <NavLink to="/stores" className={link}>Stores</NavLink>
        </nav>
        <div className="order-last w-full md:order-none md:w-auto md:min-w-0 md:flex-1"><HeaderSearch /></div>
        <label className="hidden shrink-0 items-center gap-1.5 text-sm text-muted md:flex"><MapPin className="size-4 shrink-0" aria-hidden /><span className="hidden xl:inline">Deliver to</span><Pick label="Delivery district" placeholder="Choose district" options={districtOptions} value={district} onChange={(e) => setDistrict(e.target.value)} className="h-8! w-28! border-transparent! bg-transparent! pl-1 text-sm font-medium xl:w-36!" /></label>
        <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          {user && <Link to="/account/notifications" aria-label={`Notifications${counts?.notifications ? `, ${counts.notifications} unread` : ""}`} className="relative grid size-10 shrink-0 place-items-center rounded-ctl hover:bg-sunken"><Bell className="size-[1.15rem]" aria-hidden /><Count n={counts?.notifications ?? 0} /></Link>}
          <AccountMenu />
          <Link to="/cart" aria-label={`Cart, ${counts?.cart ?? 0} items`} className="relative grid size-10 shrink-0 place-items-center rounded-ctl hover:bg-sunken"><ShoppingCart className="size-[1.15rem]" aria-hidden /><Count n={counts?.cart ?? 0} /></Link>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  const { session } = useSession();
  const site = session?.site;
  const groups: [string, [string, string][]][] = [
    ["Shop", [["/products", "All products"], ["/categories", "Categories"], ["/brands", "Brands"], ["/stores", "Stores"]]],
    ["Help", [["/track-order", "Track an order"], ["/help", "Help"], ["/shipping-policy", "Shipping"], ["/return-policy", "Returns"], ["/contact", "Contact"]]],
    ["Company", [["/company", "Company"], ["/about", "About"], ["/sell", "Sell with us"], ["/terms", "Terms"], ["/privacy", "Privacy"]]],
  ];
  return (
    <footer className="no-print mt-16 border-t bg-surface">
      <div className="page grid grid-cols-2 gap-8 py-10 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
        <div className="col-span-2 md:col-span-1"><p className="flex items-center gap-2 text-lg font-semibold"><Mark className="size-6 text-brand" />{site?.siteName ?? "IoTClub"}</p><p className="mt-2 max-w-xs text-muted">{site?.tagline}</p>{site?.supportEmail && <p className="mt-3"><a className="underline underline-offset-4" href={`mailto:${site.supportEmail}`}>{site.supportEmail}</a></p>}{site?.supportPhone && <p><a className="underline underline-offset-4" href={`tel:${site.supportPhone}`}>{site.supportPhone}</a></p>}{site?.officeAddress && <p className="mt-1 text-sm text-muted">{site.officeAddress}</p>}</div>
        {groups.map(([title, links]) => <nav key={title} aria-label={title}><h2 className="mb-2 text-sm">{title}</h2><ul>{links.map(([to, label]) => <li key={to}><Link to={to} className="inline-flex min-h-8 items-center text-muted hover:text-ink hover:underline">{label}</Link></li>)}</ul></nav>)}
      </div>
    </footer>
  );
}

/** Phone navigation: the five places people return to most. */
function BottomBar({ onMenu }: { onMenu: () => void }) {
  const { session, user } = useSession();
  const cls = ({ isActive }: { isActive: boolean }) => cx("relative flex flex-col items-center justify-center gap-0.5 text-[0.7rem]", isActive ? "font-semibold text-brand" : "text-muted");
  return (
    <nav aria-label="Quick links" className="no-print fixed inset-x-0 bottom-0 z-40 grid h-[calc(3.6rem+env(safe-area-inset-bottom))] grid-cols-5 border-t bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
      <NavLink to="/" end className={cls}><House className="size-5" aria-hidden />Home</NavLink>
      <button type="button" onClick={onMenu} className={cls({ isActive: false })}><LayoutGrid className="size-5" aria-hidden />Browse</button>
      <NavLink to="/cart" className={cls}><span className="relative"><ShoppingCart className="size-5" aria-hidden />{session?.counts.cart ? <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-copper px-1 text-center text-[0.62rem] leading-4 font-semibold text-surface">{session.counts.cart}</span> : null}</span>Cart</NavLink>
      <NavLink to={user ? "/account/orders" : "/track-order"} className={cls}><Package className="size-5" aria-hidden />Orders</NavLink>
      <NavLink to={user ? "/account" : "/login"} end className={cls}><User className="size-5" aria-hidden />{user ? "Account" : "Sign in"}</NavLink>
    </nav>
  );
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => { const set = () => setOnline(navigator.onLine); addEventListener("online", set); addEventListener("offline", set); return () => { removeEventListener("online", set); removeEventListener("offline", set); }; }, []);
  return online;
}
export function TopNotices() {
  const { session, error, refresh } = useSession();
  const online = useOnline();
  return (
    <>
      {!online && <div role="status" className="no-print flex items-center justify-center gap-2 bg-warn-soft px-4 py-2 text-sm"><WifiOff className="size-4" aria-hidden />You are offline. Pages you opened before may still work, but orders cannot be placed.</div>}
      {online && session?.site.maintenanceMessage && <div role="status" className="no-print bg-warn-soft px-4 py-2 text-center text-sm">{session.site.maintenanceMessage}</div>}
      {error && !session && online && <div className="page pt-4"><Note tone="warn" title={["NOT_CONFIGURED", "NOT_MIGRATED"].includes(error.code) ? "This shop is not set up yet" : "The shop could not be reached"} action={["NOT_CONFIGURED", "NOT_MIGRATED"].includes(error.code) ? <Link to="/setup" className={buttonClass("plain", "sm")}>Open setup</Link> : <Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{error.message}</Note></div>}
    </>
  );
}

interface AnnouncementModal { type: "promotion" | "warning"; title: string; message: string; image: string; link: string; frequency: "session" | "period"; periodHours: number }
/** Dismissal key per announcement content, so an edit shows the dialog again. */
const announceKey = (frequency: string, m: AnnouncementModal): string => {
  const raw = `${m.title}|${m.message}|${m.image}|${m.link}`;
  let h = 5381;
  for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
  return `iotclub:announce:${frequency}:${h.toString(36)}`;
};

/** The narrow scrolling announcement bar above the site header. */
function AnnouncementBar() {
  const { session } = useSession();
  const bar = session?.announcements?.bar;
  if (!bar?.text) return null;
  const copy = (
    <span className="marquee py-1.5 text-sm font-medium">
      {[0, 1].map((half) => (
        <span key={half} aria-hidden={half === 1 || undefined} className="flex shrink-0 items-center">
          {[0, 1, 2].map((n) => <span key={n} className="px-6">{bar.text}</span>)}
        </span>
      ))}
    </span>
  );
  const inner = <div className="overflow-hidden bg-brand text-brand-ink">{copy}</div>;
  if (!bar.link) return <div className="no-print">{inner}</div>;
  return bar.link.startsWith("http")
    ? <div className="no-print"><a href={bar.link} target="_blank" rel="noreferrer noopener" className="block">{inner}</a></div>
    : <div className="no-print"><Link to={bar.link} className="block">{inner}</Link></div>;
}

/** The promotional or warning dialog, shown once per session or once per visitor within a period. */
function AnnouncementDialog() {
  const { session } = useSession();
  const modal = session?.announcements?.modal ?? null;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!modal) return;
    const key = announceKey(modal.frequency, modal);
    if (modal.frequency === "session") { if (sessionStorage.getItem(key)) return; }
    else { const seen = Number(localStorage.getItem(key) || 0); if (seen && Date.now() - seen < modal.periodHours * 3_600_000) return; }
    const timer = window.setTimeout(() => setOpen(true), 500);
    return () => window.clearTimeout(timer);
  }, [modal]);
  if (!modal) return null;
  const dismiss = () => {
    setOpen(false);
    const key = announceKey(modal.frequency, modal);
    if (modal.frequency === "session") sessionStorage.setItem(key, "1");
    else localStorage.setItem(key, String(Date.now()));
  };
  return (
    <Dialog open={open} onClose={dismiss} title={modal.title} wide={Boolean(modal.image)}>
      <div className="flex flex-wrap gap-4">
        {modal.image && <img src={modal.image} alt="" className="h-44 w-full rounded-box object-cover sm:w-64" />}
        <div className="min-w-0 flex-1">
          <p className={cx("text-sm font-medium", modal.type === "warning" ? "text-copper" : "text-brand")}>{modal.type === "warning" ? "Notice" : "Promotion"}</p>
          <p className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{modal.message}</p>
          {modal.link && (
            <div className="mt-4">
              {modal.link.startsWith("http")
                ? <a href={modal.link} target="_blank" rel="noreferrer noopener" className={buttonClass("primary", "sm")} onClick={dismiss}>Open</a>
                : <Link to={modal.link} className={buttonClass("primary", "sm")} onClick={dismiss}>Open</Link>}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export const RouteFallback = () => <div className="page py-20 text-center text-muted" role="status">Loading</div>;

export function ShopLayout() {
  const [menu, setMenu] = useState(false);
  return (
    <div className="flex min-h-dvh flex-col max-lg:pb-[calc(3.6rem+env(safe-area-inset-bottom))]">
      <a href="#main" className="sr-only z-50 rounded-ctl bg-surface px-4 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2">Skip to content</a>
      <AnnouncementBar />
      <Header onMenu={() => setMenu(true)} />
      <TopNotices />
      <AnnouncementDialog />
      <main id="main" tabIndex={-1} className="flex-1 outline-none"><Suspense fallback={<RouteFallback />}><Outlet /></Suspense></main>
      <Footer />
      <BottomBar onMenu={() => setMenu(true)} />
      <CategoryDrawer open={menu} onClose={() => setMenu(false)} />
    </div>
  );
}

export interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean; badge?: number }
/** Shared frame for the seller centre and the admin area: a side menu that becomes a drawer on phones. */
export function WorkLayout({ title, home, groups, children }: { title: string; home: string; groups: { label?: string; items: NavItem[] }[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  const { user, signOut } = useSession();
  const menu = (
    <nav aria-label={title} className="space-y-4">
      {groups.filter((g) => g.items.length).map((g, i) => (
        <div key={i}>
          {g.label && <p className="mb-1 px-3 text-xs font-medium text-muted">{g.label}</p>}
          <ul>{g.items.map((n) => <li key={n.to}><NavLink to={n.to} end={n.end} className={({ isActive }) => cx("flex min-h-10 items-center gap-3 rounded-ctl px-3", isActive ? "bg-brand-soft font-semibold text-brand" : "hover:bg-sunken")}><n.icon className="size-4.5 shrink-0" aria-hidden /><span className="flex-1">{n.label}</span>{n.badge ? <span className="min-w-5 rounded-full bg-copper px-1.5 text-center text-xs leading-5 font-semibold text-surface">{n.badge > 99 ? "99+" : n.badge}</span> : null}</NavLink></li>)}</ul>
        </div>
      ))}
    </nav>
  );
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only z-50 rounded-ctl bg-surface px-4 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2">Skip to content</a>
      <header className="no-print sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-surface px-3 sm:px-5">
        <IconButton label="Open menu" icon={Menu} onClick={() => setOpen(true)} className="lg:hidden" />
        <Link to={home} className="flex min-w-0 items-center gap-2.5 font-semibold"><Mark className="size-7 shrink-0 text-brand" /><span className="truncate">{title}</span></Link>
        <div className="ml-auto flex items-center gap-1"><Link to="/" className={buttonClass("quiet", "sm", "max-sm:hidden")}>View shop</Link><ThemeButton /><Link to="/account" aria-label="My account" title={user?.email} className="grid size-10 place-items-center rounded-ctl hover:bg-sunken"><Settings className="size-[1.15rem]" aria-hidden /></Link><IconButton label="Sign out" icon={LogOut} onClick={() => void signOut()} /></div>
      </header>
      <TopNotices />
      <div className="mx-auto flex max-w-[1500px]">
        <aside className="no-print sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-60 shrink-0 overflow-y-auto border-r bg-surface p-3 lg:block">{menu}</aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 pb-16 outline-none sm:p-6 lg:p-8"><Suspense fallback={<RouteFallback />}>{children}</Suspense></main>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title={title} side><div className="-mx-2">{menu}<Link to="/" className="mt-4 flex min-h-10 items-center border-t px-3 pt-4">View shop</Link></div></Dialog>
    </div>
  );
}

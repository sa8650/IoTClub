import { BadgeCheck, Bell, ChartNoAxesColumn, ClipboardList, FileText, Flag, FolderTree, LayoutDashboard, LayoutTemplate, LifeBuoy, Megaphone, MapPinned, Package, ScrollText, Search, ServerCog, Settings, ShieldCheck, Star, Store, Tags, Ticket, Users } from "lucide-react";
import { Navigate, Outlet, useLocation } from "react-router";
import type { OrderStatus } from "../../../shared/domain";
import { Status } from "../../components/bits";
import { WorkLayout, type NavItem } from "../../components/shell";
import { Bars, Empty, LinkButton, Load, Loading, Note, PageHead, Panel, Stats, Table } from "../../components/ui";
import { ago, money, shortDate } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";

const MENU: { label?: string; items: (NavItem & { need: string })[] }[] = [
  { items: [{ to: "/admin", label: "Overview", icon: LayoutDashboard, end: true, need: "overview.view" }] },
  { label: "People", items: [{ to: "/admin/verification", label: "Seller applications", icon: BadgeCheck, need: "sellers.verify" }, { to: "/admin/stores", label: "Stores", icon: Store, need: "sellers.view" }, { to: "/admin/customers", label: "Customers", icon: Users, need: "customers.view" }] },
  { label: "Orders", items: [{ to: "/admin/orders", label: "Orders", icon: ClipboardList, need: "orders.view" }, { to: "/admin/shipping", label: "Delivery coverage", icon: MapPinned, need: "orders.view" }, { to: "/admin/coupons", label: "Coupons", icon: Ticket, need: "coupons.moderate" }] },
  { label: "Trust", items: [{ to: "/admin/support", label: "Support", icon: LifeBuoy, need: "support.manage" }, { to: "/admin/reports", label: "Reports", icon: Flag, need: "reports.manage" }, { to: "/admin/reviews", label: "Reviews and questions", icon: Star, need: "reviews.moderate" }] },
  { label: "Catalogue", items: [{ to: "/admin/products", label: "Products", icon: Package, need: "products.view" }, { to: "/admin/categories", label: "Categories", icon: FolderTree, need: "catalog.manage" }, { to: "/admin/brands", label: "Brands", icon: Tags, need: "catalog.manage" }, { to: "/admin/search", label: "Search words", icon: Search, need: "catalog.manage" }, { to: "/admin/ranking", label: "Ranking", icon: ChartNoAxesColumn, need: "ranking.manage" }] },
  { label: "Website", items: [{ to: "/admin/banners", label: "Homepage", icon: LayoutTemplate, need: "content.manage" }, { to: "/admin/notices", label: "Site notices", icon: Megaphone, need: "content.manage" }, { to: "/admin/pages", label: "Pages", icon: FileText, need: "content.manage" }, { to: "/admin/notifications", label: "Announcements", icon: Bell, need: "notifications.manage" }, { to: "/admin/settings", label: "Settings", icon: Settings, need: "settings.manage" }] },
  { label: "System", items: [{ to: "/admin/security", label: "Roles and access", icon: ShieldCheck, need: "roles.manage" }, { to: "/admin/audit", label: "Audit log", icon: ScrollText, need: "audit.view" }, { to: "/admin/setup", label: "Setup status", icon: ServerCog, need: "overview.view" }] },
];

export function AdminLayout() {
  const { user, session, can, error } = useSession();
  const { pathname, search } = useLocation();
  if (!session) return error ? null : <Loading />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  if (!user.permissions?.length) return <div className="page py-16"><Empty icon={ShieldCheck} title="You do not have access to this area" action={<LinkButton to="/">Back to the shop</LinkButton>} /></div>;
  const groups = MENU.map((g) => ({ ...g, items: g.items.filter((i) => can(i.need)) }));
  const all = groups.flatMap((g) => g.items);
  const here = MENU.flatMap((g) => g.items).find((i) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`)));
  if (pathname === "/admin" && !can("overview.view") && all[0]) return <Navigate to={all[0].to} replace />;
  return <WorkLayout title={`${session.site.siteName} admin`} home={all[0]?.to ?? "/admin"} groups={groups}>{here && !can(here.need) ? <Empty icon={ShieldCheck} title="Your role does not include this page">Ask a super administrator if you need it.</Empty> : <Outlet />}</WorkLayout>;
}

interface OverviewData { emailReady: boolean; counts: Record<string, number>; series: { day: number; orders: number; value: number }[]; recent: { id: string; invoiceId: string; status: OrderStatus; total: number; createdAt: number; storeName: string }[]; top: { id: string; name: string; slug: string; orders: number; value: number; score: number | null }[] }
export function Overview() {
  useTitle("Admin");
  const { can } = useSession();
  const data = useApi<OverviewData>("/admin/overview");
  return (
    <div>
      <PageHead title="Overview">The last 30 days</PageHead>
      <Load of={data}>
        {(d) => {
          const n = (k: string) => d.counts[k] ?? 0;
          const todo = [["Seller applications", "applications", "/admin/verification", "sellers.verify"], ["Listings to review", "productReviews", "/admin/products?status=pending_review", "products.view"], ["Open reports", "reports", "/admin/reports", "reports.manage"], ["Support requests", "tickets", "/admin/support", "support.manage"], ["Return disputes", "escalatedReturns", "/admin/support?category=return_dispute", "support.manage"], ["Failed emails, 7 days", "failedEmails", "/admin/notifications", "notifications.manage"]].filter(([, , , need]) => can(need!));
          return (
            <div className="space-y-6">
              {!d.emailReady && <Note tone="warn" title="Email is not set up" action={can("settings.manage") && <LinkButton size="sm" to="/admin/settings">Open settings</LinkButton>}>New customers cannot register, and nobody can reset a password.</Note>}
              {todo.length > 0 && <section><h2 className="mb-3 text-lg">Waiting for you</h2><Stats items={todo.map(([label, key, to]) => ({ label: label!, value: n(key!), to, alert: n(key!) > 0 }))} /></section>}
              <section><h2 className="mb-3 text-lg">Marketplace</h2><Stats items={[{ label: "Order value", value: money(n("orderValue")) }, { label: "Orders", value: n("orders"), note: `${n("delivered")} delivered` }, { label: "Customers", value: n("customers"), note: `${n("newCustomers")} new` }, { label: "Stores", value: n("sellers") }, { label: "Products", value: n("products") }]} /></section>
              <div className="grid gap-6 lg:grid-cols-2"><Panel><Bars label="Order value" data={d.series.map((s) => ({ label: shortDate(s.day), value: s.value }))} format={money} /></Panel><Panel><Bars label="Orders" data={d.series.map((s) => ({ label: shortDate(s.day), value: s.orders }))} format={String} /></Panel></div>
              <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <section className="min-w-0"><h2 className="mb-3 text-lg">Latest orders</h2><Table rows={d.recent} rowKey={(o) => o.id} to={can("orders.view") ? (o) => `/admin/orders/${o.id}` : undefined} empty={<Empty icon={ClipboardList} title="No orders yet" />} columns={[{ head: "Order", cell: (o) => <span className="font-mono whitespace-nowrap">{o.invoiceId}</span> }, { head: "Store", cell: (o) => o.storeName }, { head: "Status", cell: (o) => <Status kind="order" value={o.status} /> }, { head: "Placed", cell: (o) => <span className="whitespace-nowrap">{ago(o.createdAt)}</span>, wide: true }, { head: "Total", right: true, cell: (o) => money(o.total) }]} /></section>
                <section className="min-w-0"><h2 className="mb-3 text-lg">Stores by sales</h2><Table rows={d.top} rowKey={(s) => s.id} to={can("sellers.view") ? (s) => `/admin/stores/${s.id}` : undefined} empty={<Empty icon={Store} title="No sales yet" />} columns={[{ head: "Store", cell: (s) => s.name }, { head: "Orders", right: true, cell: (s) => s.orders }, { head: "Score", right: true, cell: (s) => (s.score === null ? "" : Math.round(s.score)) }, { head: "Sales", right: true, cell: (s) => money(s.value) }]} /></section>
              </div>
            </div>
          );
        }}
      </Load>
    </div>
  );
}

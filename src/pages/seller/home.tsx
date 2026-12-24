import { BadgeCheck, BarChart3, Bell, Boxes, CircleCheck, CircleDashed, CircleHelp, ClipboardList, CreditCard, LayoutDashboard, Megaphone, MessageSquare, Package, Settings, Star, Ticket, Truck } from "lucide-react";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import { ScoreBreakdown, Status, TIER_LABEL } from "../../components/bits";
import { WorkLayout } from "../../components/shell";
import { Empty, LinkButton, Load, Loading, Note, PageHead, Panel, Stats, Table } from "../../components/ui";
import { ago, count, money } from "../../lib/format";
import { useApi, useTitle } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import type { Breakdown } from "../../lib/types";
import type { OrderStatus } from "../../../shared/domain";

export function SellerLayout() {
  const { user, session, error } = useSession();
  const { pathname, search } = useLocation();
  if (!session) return error ? null : <Loading />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  const status = user.store?.status;
  const approved = status === "approved";
  // Suspended sellers still have to finish the orders they already took.
  const orders = approved || status === "suspended";
  if (!orders && pathname !== "/seller/verification" && pathname !== "/seller/notifications") return <Navigate to="/seller/verification" replace />;
  return (
    <WorkLayout title={user.store?.name || "Seller centre"} home="/seller" groups={[
      { items: orders ? [{ to: "/seller", label: "Overview", icon: LayoutDashboard, end: true }, { to: "/seller/orders", label: "Orders", icon: ClipboardList }] : [] },
      { label: "Catalogue", items: approved ? [{ to: "/seller/products", label: "Products", icon: Package }, { to: "/seller/inventory", label: "Stock", icon: Boxes }, { to: "/seller/coupons", label: "Coupons", icon: Ticket }, { to: "/seller/promotions", label: "Promotions", icon: Megaphone }] : [] },
      { label: "Customers", items: orders ? [{ to: "/seller/messages", label: "Messages", icon: MessageSquare, badge: session.counts.storeMessages }, { to: "/seller/questions", label: "Questions", icon: CircleHelp }, { to: "/seller/reviews", label: "Reviews", icon: Star }, { to: "/seller/analytics", label: "Analytics", icon: BarChart3 }] : [] },
      { label: "Store", items: [...(approved ? [{ to: "/seller/shipping", label: "Delivery areas", icon: Truck }, { to: "/seller/payments", label: "Payment methods", icon: CreditCard }, { to: "/seller/store", label: "Store page", icon: Settings }] : []), { to: "/seller/notifications", label: "Notifications", icon: Bell }, { to: "/seller/verification", label: "Verification", icon: BadgeCheck }] },
    ]}>
      {status === "suspended" && <Note tone="danger" className="mb-6" title="Your store is suspended" action={<LinkButton size="sm" to="/contact?category=account">Contact support</LinkButton>}>Customers cannot see your products. Finish your open orders. The reason is on the Verification page.</Note>}
      <Outlet />
    </WorkLayout>
  );
}

interface OverviewData {
  status: string; orders: Record<string, number>; setup: Record<string, number>;
  recent: { id: string; invoiceId: string; status: OrderStatus; customerName: string; total: number; createdAt: number; paymentMethod: string }[];
  reputation: { score: number; tier: string; confidence: number; completedOrders: number; breakdown: Breakdown } | null;
}
export function Dashboard() {
  useTitle("Seller centre");
  const { user } = useSession();
  const data = useApi<OverviewData>("/seller/overview");
  return (
    <Load of={data}>
      {(d) => {
        const o = d.orders, s = d.setup;
        const steps: [boolean, string, string, string][] = [[Boolean(s.zones), "Add a delivery area", "Customers can only order where you deliver.", "/seller/shipping"], [Boolean(s.published), "Publish your first product", "Add photos, a price and stock.", "/seller/products/new"], [Boolean(s.hasLogo), "Add a store logo", "It shows next to your products.", "/seller/store"], [Boolean(s.hasReturnPolicy), "Write your return rules", "Tell customers what you accept.", "/seller/store"], [(s.paymentMethods ?? 0) > 0, "Add a mobile wallet", "Cash on delivery is already on.", "/seller/payments"]];
        const left = steps.filter(([done]) => !done);
        return (
          <div className="space-y-6">
            <PageHead title="Overview" action={<>{user?.store?.slug && d.status === "approved" && <LinkButton to={`/store/${user.store.slug}`}>View my store</LinkButton>}{d.status === "approved" && <LinkButton to="/seller/products/new" tone="primary">Add product</LinkButton>}</>} />
            <Stats items={[
              { label: "New orders", value: o.newOrders ?? 0, to: "/seller/orders?group=new", alert: Boolean(o.newOrders) }, { label: "To send", value: o.toShip ?? 0, to: "/seller/orders?group=preparing" },
              { label: "Payments to check", value: o.paymentsToCheck ?? 0, to: "/seller/orders?group=payment", alert: Boolean(o.paymentsToCheck) }, { label: "Open returns", value: o.openReturns ?? 0, to: "/seller/orders?group=returns", alert: Boolean(o.openReturns) },
              { label: "Cancellation requests", value: o.cancelRequests ?? 0, to: "/seller/orders?group=cancel_requests", alert: Boolean(o.cancelRequests) }, { label: "Low stock", value: s.lowStock ?? 0, to: "/seller/inventory?level=low", alert: Boolean(s.lowStock) },
              { label: "Unread messages", value: s.unreadMessages ?? 0, to: "/seller/messages" }, { label: "Unanswered questions", value: s.unansweredQuestions ?? 0, to: "/seller/questions" },
            ]} />
            {d.status === "approved" && left.length > 0 && <Panel title="Set up your store"><ul className="divide-y">{steps.map(([done, title, text, to]) => <li key={title} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">{done ? <CircleCheck className="size-5 shrink-0 text-brand" aria-label="Done" /> : <CircleDashed className="size-5 shrink-0 text-muted" aria-label="Not done" />}<div className="min-w-0 flex-1"><p className={done ? "text-muted" : "font-medium"}>{title}</p>{!done && <p className="text-sm text-muted">{text}</p>}</div>{!done && <LinkButton size="sm" to={to}>Open</LinkButton>}</li>)}</ul></Panel>}
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
              <section className="min-w-0"><div className="mb-3 flex items-baseline justify-between"><h2 className="text-lg">Recent orders</h2><Link to="/seller/orders" className="font-medium text-brand hover:underline">See all</Link></div>
                <Table rows={d.recent} rowKey={(r) => r.id} to={(r) => `/seller/orders/${r.id}`} empty={<Empty icon={ClipboardList} title="No orders yet">New orders show up here and in your notifications.</Empty>} columns={[{ head: "Order", cell: (r) => <span className="font-mono whitespace-nowrap">{r.invoiceId}</span> }, { head: "Customer", cell: (r) => r.customerName }, { head: "Status", cell: (r) => <Status kind="order" value={r.status} /> }, { head: "Placed", cell: (r) => <span className="whitespace-nowrap">{ago(r.createdAt)}</span>, wide: true }, { head: "Total", cell: (r) => money(r.total), right: true }]} /></section>
              {d.reputation && <Panel title="Store score"><p className="mb-1"><span className="text-3xl font-semibold">{Math.round(d.reputation.score)}</span> <span className="text-muted">out of 100, {TIER_LABEL[d.reputation.tier] ?? d.reputation.tier}</span></p><p className="mb-5 text-sm text-muted">Based on {count(d.reputation.completedOrders, "delivered order")}. A higher score moves your products up in the search results.</p><ScoreBreakdown breakdown={d.reputation.breakdown} /></Panel>}
            </div>
            {o.orders ? <p className="text-sm text-muted">{count(o.orders, "order")} in total, {money(o.deliveredRevenue ?? 0)} delivered.</p> : null}
          </div>
        );
      }}
    </Load>
  );
}

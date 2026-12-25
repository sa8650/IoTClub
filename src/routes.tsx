import { useEffect, type ComponentType } from "react";
import { createBrowserRouter, Link, Outlet, ScrollRestoration, useRouteError, type RouteObject } from "react-router";
import { ShopLayout } from "./components/shell";
import { AskProvider, Button, buttonClass, Empty, Toaster } from "./components/ui";

/** After a release, old chunk names are gone. One reload picks up the new ones. */
async function fresh<T>(load: () => Promise<T>): Promise<T> {
  try { const m = await load(); sessionStorage.removeItem("iotclub:reloaded"); return m; } catch (err) {
    if (!sessionStorage.getItem("iotclub:reloaded") && navigator.onLine) { sessionStorage.setItem("iotclub:reloaded", "1"); location.reload(); return new Promise<T>(() => undefined); }
    throw err;
  }
}
type Module = Record<string, unknown>;
const page = (load: () => Promise<Module>, name: string) => ({ lazy: async () => ({ Component: (await fresh(load))[name] as ComponentType }) });
const shop = (name: string) => page(() => import("./pages/shop/index"), name);
const buy = (name: string) => page(() => import("./pages/shop/buy"), name);
const auth = (name: string) => page(() => import("./pages/auth"), name);
const info = (name: string) => page(() => import("./pages/info"), name);
const account = (name: string) => page(() => import("./pages/account/index"), name);
const seller = (name: string) => page(() => import("./pages/seller/index"), name);
const admin = (name: string) => page(() => import("./pages/admin/index"), name);

function Root() { return <Toaster><AskProvider><ScrollRestoration /><Outlet /></AskProvider></Toaster>; }

function Crash() {
  const error = useRouteError();
  useEffect(() => { console.error(error); }, [error]);
  return <div className="page py-20"><Empty title="This page stopped working" action={<><Button tone="primary" onClick={() => location.reload()}>Reload</Button><a href="/" className={buttonClass("plain")}>Go to the shop</a></>}>{navigator.onLine ? "Reload to try again. Your cart and orders are safe." : "You are offline and this page is not saved on your device yet."}</Empty></div>;
}
export function NotFound() { return <div className="page py-16"><Empty title="Page not found" action={<><Link to="/" className={buttonClass("primary")}>Go to the shop</Link><Link to="/products" className={buttonClass()}>Browse products</Link></>}>The address may be wrong, or the page may have moved.</Empty></div>; }

const routes: RouteObject[] = [{
  element: <Root />, errorElement: <Crash />, hydrateFallbackElement: <div className="page py-20 text-center text-muted" role="status">Loading</div>,
  children: [
    {
      element: <ShopLayout />, errorElement: <Crash />,
      children: [
        { errorElement: <Crash />, children: [
          { path: "/", ...shop("Home") }, { path: "/products", ...shop("Products") }, { path: "/search", ...shop("Products") }, { path: "/product/:slug", ...shop("Product") },
          { path: "/categories", ...shop("Categories") }, { path: "/category/:slug", ...shop("CategoryPage") }, { path: "/brands", ...shop("Brands") }, { path: "/brand/:slug", ...shop("BrandPage") },
          { path: "/stores", ...shop("Stores") }, { path: "/store/:slug", ...shop("StorePage") },
          { path: "/cart", ...buy("Cart") }, { path: "/checkout", ...buy("Checkout") }, { path: "/orders/:invoiceId", ...buy("OrderPage") }, { path: "/track-order", ...buy("TrackOrder") },
          { path: "/login", ...auth("Login") }, { path: "/register", ...auth("Register") }, { path: "/verify-email", ...auth("VerifyEmail") }, { path: "/forgot-password", ...auth("ForgotPassword") }, { path: "/setup", ...auth("Setup") },
          { path: "/about", ...info("About") }, { path: "/company", ...info("Company") }, { path: "/contact", ...info("Contact") }, { path: "/help", ...info("Help") }, { path: "/privacy", ...info("Privacy") }, { path: "/terms", ...info("Terms") }, { path: "/shipping-policy", ...info("ShippingPolicy") }, { path: "/return-policy", ...info("ReturnPolicy") }, { path: "/sell", ...info("Sell") },
          { path: "/account", ...account("AccountLayout"), children: [
            { index: true, ...account("Overview") }, { path: "orders", ...account("Orders") }, { path: "addresses", ...account("Addresses") }, { path: "wishlist", ...account("Wishlist") }, { path: "stores", ...account("Following") }, { path: "reviews", ...account("Reviews") },
            { path: "messages", ...account("Messages") }, { path: "messages/:id", ...account("Messages") }, { path: "notifications", ...account("Notifications") }, { path: "support", ...account("Support") }, { path: "support/:id", ...account("SupportTicket") }, { path: "security", ...account("Security") },
          ] },
          { path: "*", element: <NotFound /> },
        ] },
      ],
    },
    { path: "/seller", ...seller("SellerLayout"), children: [
      { errorElement: <Crash />, children: [
        { index: true, ...seller("Dashboard") }, { path: "verification", ...seller("Verification") }, { path: "products", ...seller("Products") }, { path: "products/new", ...seller("ProductEditor") }, { path: "products/:id", ...seller("ProductEditor") }, { path: "inventory", ...seller("Inventory") },
        { path: "orders", ...seller("Orders") }, { path: "orders/:id", ...seller("OrderDetail") }, { path: "messages", ...seller("Messages") }, { path: "messages/:id", ...seller("Messages") }, { path: "questions", ...seller("Questions") }, { path: "reviews", ...seller("Reviews") },
        { path: "coupons", ...seller("Coupons") }, { path: "promotions", ...seller("Promotions") }, { path: "shipping", ...seller("Shipping") }, { path: "payments", ...seller("Payments") }, { path: "store", ...seller("StoreSettings") }, { path: "analytics", ...seller("Analytics") }, { path: "notifications", ...seller("Notifications") },
        { path: "*", element: <NotFound /> },
      ] },
    ] },
    { path: "/admin", ...admin("AdminLayout"), children: [
      { errorElement: <Crash />, children: [
        { index: true, ...admin("Overview") }, { path: "customers", ...admin("Customers") }, { path: "customers/:id", ...admin("Customer") }, { path: "stores", ...admin("Stores") }, { path: "stores/:id", ...admin("StoreDetail") }, { path: "verification", ...admin("VerificationQueue") }, { path: "verification/:id", ...admin("VerificationReview") },
        { path: "ranking", ...admin("Ranking") }, { path: "products", ...admin("Products") }, { path: "categories", ...admin("Categories") }, { path: "brands", ...admin("Brands") }, { path: "search", ...admin("SearchTerms") }, { path: "reviews", ...admin("Reviews") }, { path: "reports", ...admin("Reports") },
        { path: "orders", ...admin("Orders") }, { path: "orders/:id", ...admin("OrderDetail") }, { path: "shipping", ...admin("Coverage") }, { path: "coupons", ...admin("Coupons") }, { path: "support", ...admin("SupportQueue") }, { path: "support/:id", ...admin("SupportDetail") },
        { path: "banners", ...admin("Homepage") }, { path: "notices", ...admin("SiteNotices") }, { path: "pages", ...admin("Pages") }, { path: "notifications", ...admin("Notifications") }, { path: "settings", ...admin("Settings") }, { path: "security", ...admin("Security") }, { path: "audit", ...admin("Audit") }, { path: "setup", ...admin("SetupStatus") },
        { path: "*", element: <NotFound /> },
      ] },
    ] },
  ],
}];

export const router = createBrowserRouter(routes);

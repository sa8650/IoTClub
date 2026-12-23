import { Mail, MapPin, Phone } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { TICKET_CATEGORY_LABEL } from "../../shared/domain";
import { ImagePicker } from "../components/bits";
import { Button, FormError, Input, LinkButton, Note, PageHead, Panel, Select, Textarea, useForm } from "../components/ui";
import { api } from "../lib/api";
import { count } from "../lib/format";
import { useTitle } from "../lib/hooks";
import { useSession } from "../lib/session";

const useSite = () => { const { session } = useSession(); return { name: session?.site.siteName ?? "IoTClub", site: session?.site, policy: session?.policy, user: session?.user ?? null }; };
function Article({ title, children, updated }: { title: string; children: ReactNode; updated?: string }) {
  useTitle(title);
  return <article className="page max-w-3xl! pt-8"><h1 className="text-3xl">{title}</h1>{updated && <p className="mt-1.5 text-sm text-muted">Last updated {updated}</p>}<div className="mt-6 space-y-4 [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-4 [&_h2]:pt-4 [&_h2]:text-xl [&_li]:ml-5 [&_li]:list-disc [&_li]:py-0.5">{children}</div></article>;
}
const UPDATED = "23 December 2026";

export function About() {
  const { name } = useSite();
  return (
    <Article title={`About ${name}`}>
      <p>{name} is a marketplace for microcontrollers, sensors, modules, components and tools in Bangladesh. Independent shops list their own stock here, set their own prices and send their own parcels.</p>
      <h2>How we choose who can sell</h2><p>Every seller sends proof of identity before opening a store. A person on our team reviews it. Sellers who cancel orders, send wrong items or ignore complaints fall in the search results, and we suspend stores that keep doing it.</p>
      <h2>How products are ordered</h2><p>Results depend on how well a product matches your search, on verified reviews, on the seller's delivery record and on whether the item is in stock. Sellers cannot pay to rank higher.</p>
      <h2>Reviews</h2><p>Only a customer who received a product can review it, once per order. We hide a review only when it breaks the rules, and the seller cannot remove it.</p>
      <p className="pt-3"><Link to="/sell">Open a store</Link> or <Link to="/contact">contact us</Link>.</p>
    </Article>
  );
}

export function Contact() {
  const { site, user } = useSite();
  const [params] = useSearchParams();
  const category = params.get("category") ?? "";
  const [sent, setSent] = useState<{ id: string; number: string } | null>(null);
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const form = useForm({ category: category in TICKET_CATEGORY_LABEL ? category : "general", subject: "", message: "", name: "", email: "", invoiceId: params.get("invoice") ?? "" });
  useTitle("Contact");
  return (
    <div className="page max-w-3xl! pt-8">
      <PageHead title="Contact support">For questions about one product or order, the seller usually answers fastest.</PageHead>
      {(site?.supportEmail || site?.supportPhone || site?.officeAddress) && <ul className="mb-6 flex flex-wrap gap-x-8 gap-y-2">{site.supportEmail && <li><a className="inline-flex items-center gap-2 hover:underline" href={`mailto:${site.supportEmail}`}><Mail className="size-4 text-muted" aria-hidden />{site.supportEmail}</a></li>}{site.supportPhone && <li><a className="inline-flex items-center gap-2 hover:underline" href={`tel:${site.supportPhone}`}><Phone className="size-4 text-muted" aria-hidden />{site.supportPhone}</a></li>}{site.officeAddress && <li className="inline-flex items-center gap-2"><MapPin className="size-4 text-muted" aria-hidden />{site.officeAddress}</li>}</ul>}
      {sent ? <Note tone="good" title={`Request ${sent.number} received`} action={user ? <LinkButton size="sm" to={`/account/support/${sent.id}`}>View request</LinkButton> : undefined}>We reply by email{user ? " and in your account" : ""}. Keep the request number.</Note> : (
        <Panel>
          <form className="space-y-4" onSubmit={form.submit(async (v) => { setSent(await api.post("/support/tickets", { category: v.category, subject: v.subject, message: v.message, invoiceId: v.invoiceId.trim() || null, returnId: params.get("return"), storeSlug: params.get("store"), evidenceAssetId: file?.id, ...(user ? {} : { name: v.name, email: v.email }) })); })}>
            <FormError message={form.message} />
            {!user && <div className="grid gap-4 sm:grid-cols-2"><Input label="Your name" autoComplete="name" {...form.text("name")} /><Input label="Email" type="email" autoComplete="email" {...form.text("email")} /></div>}
            <div className="grid gap-4 sm:grid-cols-2"><Select label="Topic" options={TICKET_CATEGORY_LABEL} {...form.text("category")} /><Input label="Invoice number" optional className="font-mono" {...form.text("invoiceId")} /></div>
            <Input label="Subject" {...form.text("subject")} /><Textarea label="Message" rows={6} hint="Say what happened, when, and what you expect. At least 15 characters." {...form.text("message")} />
            {user && <div><ImagePicker purpose="evidence" label="Attach a photo or PDF" accept="image/jpeg,image/png,image/webp,application/pdf" onUploaded={(u, f) => setFile({ id: u.id, name: f.name })} />{file && <p className="mt-1.5 text-sm text-muted">Attached: {file.name}</p>}</div>}
            <Button type="submit" tone="primary" busy={form.busy}>Send request</Button>
          </form>
        </Panel>
      )}
    </div>
  );
}

const FAQ: [string, [string, ReactNode][]][] = [
  ["Ordering", [
    ["Do I need an account?", "No. You can order as a guest with your name, mobile number and address. An account lets you review products, message sellers and see all your orders in one place."],
    ["Why can my cart only hold one store's items?", "Each seller packs and sends their own parcels, so one order belongs to one store. Finish the first order, then start the next."],
    ["How do I cancel an order?", "Open the order. Before the seller confirms it, you can cancel at once. After that, you can ask the seller to stop it until it is sent."],
  ]],
  ["Payment", [
    ["Which payment methods can I use?", "Every store takes cash on delivery. Many also take bKash, Nagad or Rocket. The store's number is shown at checkout and on the order."],
    ["What do I do with the transaction ID?", "Enter it at checkout or later on the order page. The seller compares it with their account and then confirms the payment. Until then the order says that the payment awaits checking."],
    ["Will anyone ask for my PIN?", "Never. Do not share a PIN or a one-time code with anyone, including a seller or our team."],
  ]],
  ["Delivery and returns", [
    ["Where is my order?", <>Open it from your account, or use <Link to="/track-order">Track an order</Link> with the invoice number and your mobile number.</>],
    ["How do I return something?", "Open the delivered order and choose Return next to the item. Say what is wrong and add a photo if you can. The seller answers there."],
    ["The seller refused my return. What now?", "Open the return on the order page and choose Get help from the marketplace. Our team reads both sides and decides."],
  ]],
  ["Safety", [
    ["How do I report a product, store or message?", "Use Report on that page. Reports are private. Our team reads each one."],
    ["Can the marketplace read my messages with sellers?", "Only when one of you reports the conversation, and only while that report is open. Each time is recorded."],
  ]],
];
export function Help() {
  return <Article title="Help">{FAQ.map(([group, items]) => <section key={group}><h2 className="mb-2">{group}</h2><div className="divide-y border-y">{items.map(([q, a]) => <details key={q} className="py-3"><summary className="min-h-8 font-medium">{q}</summary><p className="pt-1.5 pb-1 text-muted">{a}</p></details>)}</div></section>)}<p className="pt-2">Still stuck? <Link to="/contact">Contact support</Link>.</p></Article>;
}

export function Privacy() {
  const { name, site, policy } = useSite();
  return (
    <Article title="Privacy policy" updated={UPDATED}>
      <p>This page says what {name} keeps about you, why, who can see it and for how long.</p>
      <h2>What we keep</h2>
      <ul><li><strong>Account:</strong> name, email, optional mobile number and district, and a one-way hash of your password. We cannot read your password.</li><li><strong>Orders:</strong> what you bought, the delivery address, the payment method and, for mobile wallets, the transaction ID and the number you paid from.</li><li><strong>Messages, reviews, questions and support requests</strong> that you write.</li><li><strong>Security records:</strong> sign-in times, browser type and a scrambled form of your IP address, used to stop abuse.</li><li><strong>Sellers only:</strong> legal name, date of birth, addresses, NID number and documents.</li></ul>
      <h2>Who can see it</h2>
      <ul><li>The seller of an order sees your name, mobile number, address and payment reference for that order.</li><li>Reviews show your first name.</li><li>Our staff see only what their role allows. Opening a seller's identity record is logged every time.</li><li>We use Cloudflare to run the site and store files, and Brevo to send email. We do not sell your data and we show no advertising.</li></ul>
      <h2>Seller identity documents</h2>
      <p>These are encrypted before they are stored and are never public. They are deleted {count(policy?.kycRetentionDaysAfterRejection ?? 90, "day")} after a rejected application and {count(policy?.kycRetentionDaysAfterClosure ?? 365, "day")} after a store closes, unless the law requires us to keep them longer.</p>
      <h2>Cookies and storage on your device</h2>
      <p>We use one cookie to keep you signed in and one to remember a guest cart. Your browser also stores your theme, chosen district, recently viewed products and access to guest orders. None of it follows you to other websites.</p>
      <h2>Your choices</h2>
      <p>You can change your details and addresses in your account at any time. To get a copy of your data or to delete your account, <Link to="/contact?category=account">contact support</Link>{site?.supportEmail ? ` or write to ${site.supportEmail}` : ""}. We keep invoices as long as accounting rules require.</p>
    </Article>
  );
}

export function Terms() {
  const { name, policy } = useSite();
  return (
    <Article title="Terms of use" updated={UPDATED}>
      <h2>The marketplace</h2><p>{name} connects customers with independent sellers. When you place an order, the sale is between you and that seller. The seller is responsible for the product, the invoice and the delivery.</p>
      <h2>Your account</h2><p>Give correct information and keep your password private. You are responsible for what happens in your account. We may suspend accounts used for fraud, abuse or fake orders.</p>
      <h2>Orders and prices</h2><p>The price and delivery fee shown when you place the order are final. A seller may cancel an order they cannot supply. If you already paid, they must return the full amount.</p>
      <h2>Payment</h2><p>Cash on delivery is paid to the courier. Mobile wallet payments go directly to the seller, who checks them by hand. {name} does not hold the money.</p>
      <h2>Returns</h2><p>Each store sets its return period, normally {count(policy?.defaultReturnDays ?? 7, "day")} from delivery. Your rights under the Consumer Rights Protection Act 2009 are not affected. See the <Link to="/return-policy">return policy</Link>.</p>
      <h2>Reviews and messages</h2><p>Write honestly and about your own experience. We remove content that is abusive, false or unrelated.</p>
      <h2>Sellers</h2><p>Sellers must pass an identity check, describe items correctly, own the stock they list and send orders on time. Counterfeit, unsafe and illegal goods are not allowed. We may remove listings or suspend stores that break these rules.</p>
      <h2>Problems</h2><p>Contact the seller first, then <Link to="/contact">our support team</Link>. These terms follow the laws of Bangladesh.</p>
    </Article>
  );
}

export function ShippingPolicy() {
  return (
    <Article title="Shipping policy" updated={UPDATED}>
      <p>Sellers deliver with couriers they choose. Each store sets its own areas, fees and delivery times.</p>
      <h2>Fees and times</h2><p>Choose your district on a product page to see the fee and the expected time. The final fee is shown at checkout before you order. Some stores deliver free above a certain amount.</p>
      <h2>Following a parcel</h2><p>The order page shows each step from confirmation to delivery, with the courier and tracking number when the seller adds them.</p>
      <h2>When the parcel arrives</h2><p>Check the outside of the box before you pay the courier. If it is open or damaged, take a photo and refuse it, or accept it and request a return the same day.</p>
      <h2>Failed delivery</h2><p>If the courier cannot reach you, the seller tries again or takes the parcel back. Keep your phone reachable on the delivery day.</p>
    </Article>
  );
}
export function ReturnPolicy() {
  const { policy } = useSite();
  return (
    <Article title="Return policy" updated={UPDATED}>
      <p>The return period starts on the delivery day. Most stores accept returns for {count(policy?.defaultReturnDays ?? 7, "day")}. The exact period is on the product page and the store page.</p>
      <h2>What you can return</h2><ul><li>Items that do not work, arrived damaged, or are not what was described.</li><li>Unused items you no longer need, when the store allows it.</li></ul><p>Some items cannot be returned. The product page says so before you buy.</p>
      <h2>How it works</h2><ul><li>Open the order, choose Return next to the item and explain the problem.</li><li>The seller approves the request and tells you where to send the item, or explains why not.</li><li>After checking the item, the seller refunds you by the method you agree on.</li></ul>
      <h2>If you disagree</h2><p>Choose Get help from the marketplace on the return. Our team looks at the photos, the messages you share and the order history, then decides.</p>
    </Article>
  );
}

export function Sell() {
  const { name, site, user } = useSite();
  useTitle("Sell with us");
  const open = site?.allowSellerApplications !== false;
  const steps: [string, string][] = [["Create an account", "Use your own name and email address."], ["Send your store details and NID", "A person on our team reviews them. Your documents are encrypted."], ["Add delivery areas and payment numbers", "You set your own fees. Cash on delivery is always on."], ["Publish products", "Add photos, specifications and stock, then start taking orders."]];
  return (
    <div className="page max-w-4xl! pt-10">
      <h1 className="max-w-2xl text-3xl sm:text-4xl">Sell your electronics to makers across Bangladesh</h1>
      <p className="mt-3 max-w-2xl text-lg text-muted">Your store gets its own page, stock control, coupons, delivery zones and order tracking. Customers pay you directly.</p>
      <div className="mt-6 flex flex-wrap gap-2.5">{user?.store ? <LinkButton to="/seller" tone="primary" size="lg">Open seller centre</LinkButton> : open ? <LinkButton to={user ? "/seller/verification" : "/register?next=/seller/verification"} tone="primary" size="lg">Apply to sell</LinkButton> : <Note>New applications are closed at the moment.</Note>}<LinkButton to="/contact" size="lg">Ask a question</LinkButton></div>
      <ol className="mt-12 grid gap-x-10 gap-y-7 sm:grid-cols-2">{steps.map(([t, d], i) => <li key={t} className="flex gap-4"><span className="font-mono text-lg text-brand">{i + 1}</span><div><h2 className="text-lg">{t}</h2><p className="text-muted">{d}</p></div></li>)}</ol>
      <section className="mt-12 grid gap-8 border-t pt-8 sm:grid-cols-2"><div><h2 className="text-lg">What you need</h2><ul className="mt-2 list-disc space-y-1 pl-5"><li>A National ID card, photographed on both sides</li><li>A Bangladeshi mobile number</li><li>An address that couriers can collect from</li><li>A trade licence, if you have one</li></ul></div><div><h2 className="text-lg">How {name} ranks stores</h2><p className="mt-2 text-muted">By verified ratings, on-time delivery, few cancellations and few complaints. New stores start in the middle, so you are visible from the first day. Nobody can pay for a better place.</p></div></section>
    </div>
  );
}

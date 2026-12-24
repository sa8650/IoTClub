import { Mail, MapPin, Phone } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { TICKET_CATEGORY_LABEL } from "../../shared/domain";
import type { PageKey } from "../../shared/settings";
import { ImagePicker } from "../components/bits";
import { Button, FormError, Input, LinkButton, Note, PageHead, Panel, RichText, Select, Skeleton, Textarea, useForm } from "../components/ui";
import { api } from "../lib/api";
import { useApi, useTitle } from "../lib/hooks";
import { useSession } from "../lib/session";

const useSite = () => { const { session } = useSession(); return { name: session?.site.siteName ?? "IoTClub", site: session?.site, policy: session?.policy, user: session?.user ?? null }; };

interface PageCopy { title: string; content: string; updatedAt: number }

/**
 * One public page whose title and copy live in platform settings and are edited in the
 * Admin Console. Nothing about these pages is hardcoded in the frontend.
 */
function usePageCopy(slug: PageKey) {
  const page = useApi<PageCopy>(`/pages/${slug}`);
  return page.data ?? null;
}

function StaticPage({ slug, titleFallback }: { slug: PageKey; titleFallback: string }) {
  const copy = usePageCopy(slug);
  useTitle(copy?.title ?? titleFallback);
  if (!copy) return <div className="page max-w-3xl! pt-8"><Skeleton className="h-9 w-2/3" /><Skeleton className="mt-6 h-5 w-full" /><Skeleton className="mt-2 h-5 w-5/6" /><Skeleton className="mt-2 h-5 w-4/6" /></div>;
  return (
    <article className="page max-w-3xl! pt-8">
      <h1 className="text-3xl">{copy.title}</h1>
      {copy.updatedAt > 0 && <p className="mt-1.5 text-sm text-muted">Last updated {new Date(copy.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</p>}
      <div className="mt-6"><RichText text={copy.content} /></div>
    </article>
  );
}

export function About() { return <StaticPage slug="about" titleFallback="About" />; }
export function Company() { return <StaticPage slug="company" titleFallback="Company" />; }
export function Help() { return <StaticPage slug="help" titleFallback="Help" />; }
export function Privacy() { return <StaticPage slug="privacy" titleFallback="Privacy policy" />; }
export function Terms() { return <StaticPage slug="terms" titleFallback="Terms of use" />; }
export function ShippingPolicy() { return <StaticPage slug="shipping" titleFallback="Shipping policy" />; }
export function ReturnPolicy() { return <StaticPage slug="returns" titleFallback="Return policy" />; }

export function Contact() {
  const { site, user } = useSite();
  const copy = usePageCopy("contact");
  const [params] = useSearchParams();
  const category = params.get("category") ?? "";
  const [sent, setSent] = useState<{ id: string; number: string } | null>(null);
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const form = useForm({ category: category in TICKET_CATEGORY_LABEL ? category : "general", subject: "", message: "", name: "", email: "", invoiceId: params.get("invoice") ?? "" });
  useTitle(copy?.title ?? "Contact");
  return (
    <div className="page max-w-3xl! pt-8">
      <PageHead title={copy?.title ?? "Contact support"}>{copy && <RichText text={copy.content} className="max-w-[65ch]" />}</PageHead>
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

export function Sell() {
  const { site, user } = useSite();
  const copy = usePageCopy("sell");
  useTitle(copy?.title ?? "Sell with us");
  const open = site?.allowSellerApplications !== false;
  return (
    <div className="page max-w-4xl! pt-10">
      <h1 className="max-w-2xl text-3xl sm:text-4xl">{copy?.title ?? "Sell your electronics to makers across Bangladesh"}</h1>
      <div className="mt-6 flex flex-wrap gap-2.5">{user?.store ? <LinkButton to="/seller" tone="primary" size="lg">Open seller centre</LinkButton> : open ? <LinkButton to={user ? "/seller/verification" : "/register?next=/seller/verification"} tone="primary" size="lg">Apply to sell</LinkButton> : <Note>New applications are closed at the moment.</Note>}<LinkButton to="/contact" size="lg">Ask a question</LinkButton></div>
      <div className="mt-10">{copy ? <RichText text={copy.content} /> : <div className="space-y-3"><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-5/6" /><Skeleton className="h-5 w-4/6" /></div>}</div>
    </div>
  );
}

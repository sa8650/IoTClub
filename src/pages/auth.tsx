import { CheckCircle2, CircleAlert, CircleDashed, Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { Mark } from "../components/bits";
import { Badge, Button, cx, Field, FormError, Input, LinkButton, Load, Note, PageHead, Panel, Tick, useForm, useToast } from "../components/ui";
import { ApiError, api } from "../lib/api";
import { useApi, useTitle } from "../lib/hooks";
import { useSession } from "../lib/session";

/** Only paths on this site are followed after signing in. */
export const safeNext = (value: string | null): string => (value && /^\/(?![/\\])/.test(value) ? value : "/");
const useNext = () => { const [p] = useSearchParams(); const next = safeNext(p.get("next")); return { next, suffix: next === "/" ? "" : `?next=${encodeURIComponent(next)}`, and: next === "/" ? "" : `&next=${encodeURIComponent(next)}` }; };

function Card({ title, children, intro }: { title: string; intro?: ReactNode; children: ReactNode }) {
  useTitle(title);
  return <div className="page max-w-md! py-10"><Mark className="mb-5 size-10 text-brand" /><h1 className="text-2xl">{title}</h1>{intro && <div className="mt-1.5 text-muted">{intro}</div>}<div className="mt-6">{children}</div></div>;
}
export function Password({ label, error, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const [show, setShow] = useState(false);
  return <Field label={label} error={error} hint={hint}>{(ids) => <span className="relative block"><input type={show ? "text" : "password"} className="ctl h-10 pr-11" {...ids} {...rest} /><button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)} className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted hover:text-ink">{show ? <EyeOff className="size-4.5" aria-hidden /> : <Eye className="size-4.5" aria-hidden />}</button></span>}</Field>;
}
function CodeInput({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  return <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={value} error={error} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))} className="h-12! font-mono text-xl tracking-[0.35em]" />;
}
function Resend({ email, purpose }: { email: string; purpose: "verify_email" | "reset_password" }) {
  const [left, setLeft] = useState(60);
  const toast = useToast();
  useEffect(() => { if (left <= 0) return; const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t); }, [left]);
  return <button type="button" disabled={left > 0} onClick={async () => { try { await api.post("/auth/resend-code", { email, purpose }); toast("A new code is on its way"); setLeft(60); } catch (e) { toast((e as Error).message, "error"); setLeft(Number((e as ApiError).details?.retryAfterSeconds) || 30); } }} className="min-h-9 text-sm font-medium text-brand hover:underline disabled:text-muted disabled:no-underline">{left > 0 ? `Send a new code in ${left} s` : "Send a new code"}</button>;
}

export function Login() {
  const { user, refresh } = useSession();
  const { next, suffix, and } = useNext();
  const navigate = useNavigate();
  const form = useForm({ email: "", password: "" });
  if (user) return <Navigate to={next} replace />;
  return (
    <Card title="Sign in">
      <form className="space-y-4" onSubmit={form.submit(async (v) => {
        try { await api.post("/auth/login", v); } catch (err) {
          if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") { navigate(`/verify-email?email=${encodeURIComponent(v.email.trim())}${and}`); return; }
          throw err;
        }
        await refresh();
      })}>
        <FormError message={form.message} />
        <Input label="Email" type="email" autoComplete="email" required autoFocus {...form.text("email")} />
        <Password label="Password" autoComplete="current-password" required {...form.text("password")} />
        <div className="text-right"><Link to="/forgot-password" className="text-sm font-medium text-brand hover:underline">Forgot your password?</Link></div>
        <Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy}>Sign in</Button>
      </form>
      <p className="mt-6 border-t pt-5 text-muted">New here? <Link to={`/register${suffix}`} className="font-medium text-brand hover:underline">Create an account</Link></p>
    </Card>
  );
}

export function Register() {
  const { user } = useSession();
  const { next, suffix, and } = useNext();
  const navigate = useNavigate();
  const form = useForm({ fullName: "", email: "", phone: "", password: "", acceptTerms: false });
  if (user) return <Navigate to={next} replace />;
  return (
    <Card title="Create an account" intro="Track orders, save addresses, review what you bought and message sellers.">
      <form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post("/auth/register", v); navigate(`/verify-email?email=${encodeURIComponent(v.email.trim())}${and}`); })}>
        <FormError message={form.message} />
        <Input label="Full name" autoComplete="name" required {...form.text("fullName")} />
        <Input label="Email" type="email" autoComplete="email" required hint="We send a code to confirm it." {...form.text("email")} />
        <Input label="Mobile number" optional type="tel" inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" {...form.text("phone")} />
        <Password label="Password" autoComplete="new-password" required hint="At least 10 characters." {...form.text("password")} />
        <Tick checked={form.values.acceptTerms} onChange={(e) => form.set("acceptTerms", e.target.checked)}>I accept the <Link to="/terms" className="underline">terms</Link> and the <Link to="/privacy" className="underline">privacy policy</Link>.</Tick>
        {form.error("acceptTerms") && <p className="text-sm text-danger">{form.error("acceptTerms")}</p>}
        <Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy}>Create account</Button>
      </form>
      <p className="mt-6 border-t pt-5 text-muted">Already have an account? <Link to={`/login${suffix}`} className="font-medium text-brand hover:underline">Sign in</Link></p>
    </Card>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const email = params.get("email") ?? "";
  const { refresh, user } = useSession();
  const { next } = useNext();
  const form = useForm({ code: "" });
  if (user) return <Navigate to={next} replace />;
  if (!email) return <Navigate to="/login" replace />;
  return (
    <Card title="Check your email" intro={<>We sent a 6-digit code to <strong className="text-ink">{email}</strong>. It works for 10 minutes.</>}>
      <form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post("/auth/verify-email", { email, code: v.code }); await refresh(); })}>
        <FormError message={form.message} />
        <CodeInput value={form.values.code} onChange={(v) => form.set("code", v)} error={form.error("code")} />
        <Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy} disabled={form.values.code.length !== 6}>Confirm email</Button>
      </form>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2"><Resend email={email} purpose="verify_email" /><Link to="/register" className="text-sm text-muted hover:underline">Use another email</Link></div>
      <p className="mt-4 text-sm text-muted">No email? Look in the spam folder first. If you already have an account with this address, <Link to="/login" className="underline">sign in</Link> instead.</p>
    </Card>
  );
}

export function ForgotPassword() {
  const [step, setStep] = useState<"email" | "code" | "password">("email");
  const [resetToken, setResetToken] = useState("");
  const navigate = useNavigate();
  const toast = useToast();
  const form = useForm({ email: "", code: "", password: "" });
  const { email } = form.values;
  if (step === "email") return <Card title="Reset your password" intro="Enter your account email. We will send a code."><form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post("/auth/forgot-password", { email: v.email }); setStep("code"); })}><FormError message={form.message} /><Input label="Email" type="email" autoComplete="email" autoFocus {...form.text("email")} /><Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy}>Send code</Button></form><p className="mt-5"><Link to="/login" className="text-brand hover:underline">Back to sign in</Link></p></Card>;
  if (step === "code") return <Card title="Enter the code" intro={<>If an account uses <strong className="text-ink">{email}</strong>, a 6-digit code is on its way.</>}><form className="space-y-4" onSubmit={form.submit(async (v) => { const r = await api.post<{ resetToken: string }>("/auth/verify-reset-code", { email: v.email, code: v.code }); setResetToken(r.resetToken); setStep("password"); })}><FormError message={form.message} /><CodeInput value={form.values.code} onChange={(v) => form.set("code", v)} error={form.error("code")} /><Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy} disabled={form.values.code.length !== 6}>Continue</Button></form><div className="mt-4 flex justify-between gap-2"><Resend email={email} purpose="reset_password" /><button type="button" onClick={() => setStep("email")} className="text-sm text-muted hover:underline">Change email</button></div></Card>;
  return <Card title="Choose a new password" intro="This signs you out on every device."><form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post("/auth/reset-password", { email: v.email, resetToken, password: v.password }); toast("Password changed. Sign in with the new one."); navigate("/login"); })}><FormError message={form.message} /><Password label="New password" autoComplete="new-password" autoFocus hint="At least 10 characters." {...form.text("password")} /><Button type="submit" tone="primary" size="lg" className="w-full" busy={form.busy}>Save password</Button></form></Card>;
}

export interface ConfigItem { key: string; kind: string; required: boolean; state: string; message: string }
export function ConfigList({ items }: { items: ConfigItem[] }) {
  return <ul className="divide-y">{items.map((i) => { const ok = i.state === "ready"; const Icon = ok ? CheckCircle2 : i.required ? CircleAlert : CircleDashed; return <li key={i.key} className="flex gap-3 py-3 first:pt-0 last:pb-0"><Icon className={cx("mt-0.5 size-5 shrink-0", ok ? "text-brand" : i.required ? "text-danger" : "text-muted")} aria-hidden /><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2"><code className="font-mono text-sm [overflow-wrap:anywhere]">{i.key}</code><Badge tone={ok ? "good" : i.required ? "danger" : "neutral"}>{ok ? "Ready" : i.state === "missing" ? "Missing" : i.state}</Badge>{!i.required && <span className="text-xs text-muted">Optional</span>}</p><p className="text-sm text-muted">{i.message}</p></div></li>; })}</ul>;
}

/** First run: shows what is still missing and creates the first administrator. Works before email does. */
export function Setup() {
  useTitle("Setup");
  const status = useApi<{ complete: boolean; pendingMigrations: string[]; config: ConfigItem[] }>("/setup-status");
  const { user, refresh } = useSession();
  const form = useForm({ token: "", fullName: "", email: "", password: "" });
  const navigate = useNavigate();
  return (
    <div className="page max-w-2xl! py-8">
      <PageHead title="Setup" />
      <Load of={status}>
        {(s) => s.complete ? <Note tone="good" title="Setup is finished" action={<LinkButton size="sm" to="/admin">Open admin</LinkButton>}>An administrator exists. New administrators are added from Admin, Roles and access.</Note> : (
          <div className="space-y-6">
            <Panel title="1. Configuration">
              {s.pendingMigrations.length > 0 && <Note tone="danger" className="mb-4" title="Database tables are missing">In Cloudflare, open your D1 database, then Console. Run these files from the migrations folder on GitHub, one at a time and in this order. Then reload this page.<ol className="mt-2 list-decimal pl-5 font-mono text-sm [overflow-wrap:anywhere]">{s.pendingMigrations.map((f) => <li key={f}>{f}</li>)}</ol></Note>}
              <ConfigList items={s.config} />
            </Panel>
            <Panel title="2. First administrator">
              <form className="space-y-4" onSubmit={form.submit(async (v) => { await api.post("/auth/admin-setup", user ? { token: v.token } : v); await refresh(); navigate("/admin/setup"); })}>
                <p className="text-muted">{user ? `You are signed in as ${user.email}. This account becomes the administrator.` : "Create your administrator account. No email is needed for this step."}</p>
                <FormError message={form.message} />
                <Password label="Setup token" autoComplete="off" hint="The value of ADMIN_SETUP_TOKEN in your Cloudflare Pages secrets. It works once." {...form.text("token")} />
                {!user && <>
                  <Input label="Full name" autoComplete="name" {...form.text("fullName")} />
                  <Input label="Email" type="email" autoComplete="email" hint="You sign in with this address, and password resets go to it. Check it for typing mistakes." {...form.text("email")} />
                  <Password label="Password" autoComplete="new-password" hint="At least 10 characters, with letters and a number or symbol." {...form.text("password")} />
                </>}
                <Button type="submit" tone="primary" busy={form.busy}>{user ? "Make me the administrator" : "Create administrator"}</Button>
              </form>
              {!user && <p className="mt-4 text-sm text-muted">Already have a confirmed account? <Link to="/login?next=/setup" className="underline">Sign in</Link> first.</p>}
            </Panel>
          </div>
        )}
      </Load>
    </div>
  );
}

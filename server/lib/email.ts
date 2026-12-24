import { isProduction, siteOrigin, type Ctx } from "../env";
import { newId } from "./crypto";
import { getSettings } from "./settings";

const escapeHtml = (v: string): string => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
export const maskEmail = (email: string): string => email.replace(/^(.).*(@.*)$/, "$1***$2");

interface Template {
  subject: string;
  heading: string;
  /** Plain paragraphs. Escaped before rendering. */
  lines: string[];
  code?: string;
  rows?: [string, string][];
  action?: { label: string; path: string };
  footnote?: string;
}

function render(t: Template, siteName: string, origin: string): { html: string; text: string } {
  const url = t.action ? origin + t.action.path : "";
  const rows = t.rows?.map(([k, v]) => `<tr><td style="padding:7px 0;color:#5b6660;font-size:14px;border-bottom:1px solid #e4e8e5">${escapeHtml(k)}</td><td style="padding:7px 0;font-size:14px;text-align:right;border-bottom:1px solid #e4e8e5">${escapeHtml(v)}</td></tr>`).join("") ?? "";
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f4;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#17211c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #dde3df;border-radius:8px"><tr><td style="padding:28px">
<p style="margin:0 0 20px;font-size:15px;font-weight:700;color:#0b6b4b">${escapeHtml(siteName)}</p>
<h1 style="margin:0 0 14px;font-size:20px;line-height:1.35">${escapeHtml(t.heading)}</h1>
${t.lines.map((l) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6">${escapeHtml(l)}</p>`).join("")}
${t.code ? `<p style="margin:20px 0;font-size:32px;font-weight:700;letter-spacing:8px;font-family:Menlo,Consolas,monospace">${t.code}</p>` : ""}
${rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0">${rows}</table>` : ""}
${t.action ? `<p style="margin:22px 0 6px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0b6b4b;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:11px 20px;border-radius:6px">${escapeHtml(t.action.label)}</a></p>` : ""}
${t.footnote ? `<p style="margin:20px 0 0;font-size:13px;line-height:1.55;color:#5b6660">${escapeHtml(t.footnote)}</p>` : ""}
</td></tr></table></body></html>`;
  const text = [t.heading, "", ...t.lines, ...(t.code ? ["", t.code, ""] : []), ...(t.rows?.map(([k, v]) => `${k}: ${v}`) ?? []), ...(t.action ? ["", `${t.action.label}: ${url}`] : []), ...(t.footnote ? ["", t.footnote] : []), "", siteName].join("\n");
  return { html, text };
}

export const templates = {
  verifyEmail: (name: string, code: string, minutes: number): Template => ({
    subject: `${code} is your verification code`,
    heading: "Verify your email address",
    lines: [`Hello ${name},`, "Enter this code to finish creating your account."],
    code,
    footnote: `The code expires in ${minutes} minutes and works once. If you did not create an account, ignore this email.`,
  }),
  resetPassword: (name: string, code: string, minutes: number): Template => ({
    subject: `${code} is your password reset code`,
    heading: "Reset your password",
    lines: [`Hello ${name},`, "Enter this code to choose a new password."],
    code,
    footnote: `The code expires in ${minutes} minutes and works once. If you did not ask for this, your password is unchanged and you can ignore this email.`,
  }),
  passwordChanged: (name: string): Template => ({
    subject: "Your password was changed",
    heading: "Your password was changed",
    lines: [`Hello ${name},`, "Your password was changed and other devices were signed out."],
    footnote: "If this was not you, reset your password now and contact support.",
  }),
  orderPlaced: (name: string, invoice: string, rows: [string, string][], path: string): Template => ({
    subject: `Order received: ${invoice}`,
    heading: "We received your order",
    lines: [`Hello ${name},`, "The seller has been notified and will confirm your order soon. Keep the invoice number below."],
    rows: [["Invoice", invoice], ...rows],
    action: { label: "View your order", path },
  }),
  orderUpdate: (name: string, invoice: string, heading: string, line: string, rows: [string, string][], path: string): Template => ({
    subject: `${heading}: ${invoice}`,
    heading,
    lines: [`Hello ${name},`, line],
    rows: [["Invoice", invoice], ...rows],
    action: { label: "Track your order", path },
  }),
  newOrder: (store: string, invoice: string, rows: [string, string][], path: string): Template => ({
    subject: `New order for ${store}: ${invoice}`,
    heading: "You have a new order",
    lines: ["Confirm the order to let the customer know you are preparing it."],
    rows: [["Invoice", invoice], ...rows],
    action: { label: "Open the order", path },
  }),
  verificationUpdate: (store: string, heading: string, line: string): Template => ({
    subject: `${heading}: ${store}`,
    heading,
    lines: [line],
    action: { label: "Open your store", path: "/seller/verification" },
  }),
  test: (sender: string): Template => ({
    subject: "Test email",
    heading: "Email delivery works",
    lines: [`This test was sent from ${sender}.`, "Customers and sellers will receive their codes and order updates from this address."],
  }),
  ticketReply: (number: string, line: string, path: string): Template => ({
    subject: `Update on support request ${number}`,
    heading: "Your support request was updated",
    lines: [line],
    action: { label: "View the request", path },
  }),
};

const BREVO = "https://api.brevo.com/v3";
const apiKey = (c: Ctx): string => c.env.BREVO_API_KEY?.trim() ?? "";

/** What is still missing before email can be sent, or null when it is configured. */
export async function emailGap(c: Ctx): Promise<"key" | "sender" | null> {
  if (!apiKey(c)) return "key";
  return (await getSettings(c.var.db)).email.senderEmail ? null : "sender";
}
const GAPS = {
  key: "BREVO_API_KEY is missing. Add it as a secret in Cloudflare Pages and deploy again.",
  sender: "No sender address is set. Add one in Admin, Settings, Email configuration.",
};

const callBrevo = (c: Ctx, path: string, body?: unknown): Promise<Response> =>
  fetch(BREVO + path, {
    method: body ? "POST" : "GET",
    headers: { "api-key": apiKey(c), accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });

/** Turns a refusal into something an administrator can act on. Brevo's own text is not repeated, as it can hold addresses. */
async function refusal(res: Response): Promise<string> {
  const { code = "", message = "" } = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  if (/\bIP\b/.test(message)) return "Brevo blocked this site's IP address. In Brevo, open Settings, Security, Authorized IPs and deactivate blocking for API keys. Cloudflare has no fixed address to allow.";
  if (res.status === 401) return "Brevo did not accept the API key. Create a new API key in Brevo, save it in Cloudflare as BREVO_API_KEY and deploy again.";
  if (res.status === 402 || /credits/i.test(code)) return "The Brevo account has no emails left. The free plan has a daily limit.";
  if (res.status === 403 || ["permission_denied", "account_under_validation"].includes(code)) return "Brevo has not activated sending for this account. Sign in to Brevo and look for a message there.";
  if (/sender/i.test(message)) return "Brevo does not accept the sender address. Verify it in Brevo under Senders, Domains, IPs.";
  return `Brevo refused the request (${res.status}${/^[\w-]{1,40}$/.test(code) ? `, ${code}` : ""}).`;
}
const UNREACHABLE = "Brevo could not be reached. Try again in a few minutes.";

export interface EmailStatus { provider: "ready" | "missing" | "problem"; sender: "ready" | "missing" | "unverified" | "unknown"; message: string }

/** Asks Brevo whether the key works and the sender is verified. Brevo accepts mail from unverified senders and drops it later, so sending alone proves little. */
export async function checkEmail(c: Ctx): Promise<EmailStatus> {
  const { senderEmail } = (await getSettings(c.var.db)).email;
  const unchecked = senderEmail ? "unknown" : "missing";
  if (!apiKey(c)) return { provider: "missing", sender: unchecked, message: GAPS.key };
  try {
    const [senders, domains] = await Promise.all([callBrevo(c, "/senders"), callBrevo(c, "/senders/domains")]);
    const known = domains.ok ? (((await domains.json()) as { domains?: { domain_name: string; authenticated: boolean }[] }).domains ?? []) : (await domains.body?.cancel(), null);
    if (!senders.ok) return { provider: "problem", sender: unchecked, message: await refusal(senders) };
    const list = ((await senders.json()) as { senders?: { email: string; active: boolean }[] }).senders ?? [];
    if (!senderEmail) return { provider: "ready", sender: "missing", message: GAPS.sender };
    // Every address of an authenticated domain may send, listed or not.
    const authenticated = known?.some((d) => d.authenticated && d.domain_name.toLowerCase() === senderEmail.split("@")[1]);
    if (authenticated) return { provider: "ready", sender: "ready", message: "Email is ready." };
    if (list.some((s) => s.active && s.email.toLowerCase() === senderEmail)) return { provider: "ready", sender: "ready", message: known ? "Emails are sent, but Brevo replaces this address with one of its own until you authenticate your domain in Brevo." : "Email is ready." };
    if (!known) return { provider: "ready", sender: "unknown", message: "Brevo does not list this sender address. Send a test email and check that it arrives." };
    return { provider: "ready", sender: "unverified", message: `${senderEmail} is not verified in Brevo, so emails would not arrive. Verify it in Brevo under Senders, Domains, IPs, then check again.` };
  } catch {
    return { provider: "problem", sender: unchecked, message: UNREACHABLE };
  }
}

/** Sends through Brevo. Never throws; returns the problem, or null when sent. The outcome is recorded without the code or full address.
 *  `replyTo` is the other party of a marketplace conversation (the seller for a buyer, the buyer for a seller), so a reply reaches them instead of the platform sender. The From address is always the configured platform sender. */
export async function sendEmail(c: Ctx, to: string, name: string, templateName: keyof typeof templates, template: Template, replyTo?: { email: string; name?: string }): Promise<string | null> {
  const { db } = c.var;
  const { site, email } = await getSettings(db);
  const done = async (status: "sent" | "failed" | "not_configured", problem: string | null, detail = problem ?? "") => {
    await db.run("INSERT INTO email_log (id, template, recipient_masked, status, detail, created_at) VALUES (?,?,?,?,?,?)", newId("eml"), templateName, maskEmail(to), status, detail.slice(0, 250), Date.now());
    return problem;
  };
  const gap = await emailGap(c);
  if (gap) {
    // Development without Brevo: the code goes to the server console only.
    if (!isProduction(c.env) && template.code) {
      console.log(`[development email] ${templateName} for ${maskEmail(to)}: code ${template.code}`);
      return done("not_configured", null, "Printed to the development console");
    }
    return done("not_configured", GAPS[gap]);
  }
  const { html, text } = render(template, site.siteName, siteOrigin(c));
  try {
    const res = await callBrevo(c, "/smtp/email", {
      sender: { name: email.senderName || site.siteName, email: email.senderEmail },
      to: [{ email: to, name: name.slice(0, 70) }],
      ...(replyTo?.email ? { replyTo: { email: replyTo.email, name: (replyTo.name ?? "").slice(0, 70) } } : {}),
      subject: template.subject, htmlContent: html, textContent: text, tags: [templateName],
    });
    if (!res.ok) return done("failed", await refusal(res));
    await res.body?.cancel();
    return done("sent", null);
  } catch {
    return done("failed", UNREACHABLE);
  }
}

/** Runs work after the response is sent; failures are logged and never surface to the user. */
export function background(c: Ctx, work: () => Promise<unknown>): void {
  c.executionCtx.waitUntil(work().catch((err: unknown) => console.error("background task failed", err instanceof Error ? err.message : "unknown")));
}

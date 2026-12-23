import { baseUrl, brevoReady, isProduction, type Ctx } from "../env";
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
  ticketReply: (number: string, line: string, path: string): Template => ({
    subject: `Update on support request ${number}`,
    heading: "Your support request was updated",
    lines: [line],
    action: { label: "View the request", path },
  }),
};

/** Sends through Brevo. Never throws; the outcome is recorded without the code or full address. */
export async function sendEmail(c: Ctx, to: string, name: string, templateName: keyof typeof templates, template: Template): Promise<boolean> {
  const { db } = c.var;
  const settings = await getSettings(db);
  const log = (status: "sent" | "failed" | "not_configured", detail = "") =>
    db.run("INSERT INTO email_log (id, template, recipient_masked, status, detail, created_at) VALUES (?,?,?,?,?,?)", newId("eml"), templateName, maskEmail(to), status, detail.slice(0, 200), Date.now());

  if (!brevoReady(c.env)) {
    // Development without Brevo: the code goes to the server console only.
    if (!isProduction(c.env) && template.code) {
      console.log(`[development email] ${templateName} for ${maskEmail(to)}: code ${template.code}`);
      await log("not_configured", "Printed to the development console");
      return true;
    }
    await log("not_configured", "BREVO_API_KEY or BREVO_SENDER_EMAIL is missing");
    return false;
  }
  const { html, text } = render(template, settings.site.siteName, baseUrl(c.env, c.req.url));
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": c.env.BREVO_API_KEY!.trim(), "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: c.env.BREVO_SENDER_NAME?.trim() || settings.site.siteName, email: c.env.BREVO_SENDER_EMAIL!.trim() },
        to: [{ email: to, name: name.slice(0, 70) }],
        subject: template.subject, htmlContent: html, textContent: text, tags: [templateName],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel();
    await log(res.ok ? "sent" : "failed", res.ok ? "" : `Brevo answered ${res.status}`);
    return res.ok;
  } catch {
    await log("failed", "Brevo could not be reached");
    return false;
  }
}

/** Runs work after the response is sent; failures are logged and never surface to the user. */
export function background(c: Ctx, work: () => Promise<unknown>): void {
  c.executionCtx.waitUntil(work().catch((err: unknown) => console.error("background task failed", err instanceof Error ? err.message : "unknown")));
}

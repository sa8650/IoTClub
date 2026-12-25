import { Hono } from "hono";
import { PERMISSIONS } from "../../../shared/domain";
import { DEFAULT_SETTINGS, PAGE_KEYS, type AllSettings, type PageKey } from "../../../shared/settings";
import { inspectConfig, type AppEnv, type Ctx } from "../../env";
import { newId } from "../../lib/crypto";
import { likeTerm, paged, readPage } from "../../lib/db";
import { checkEmail, emailGap, sendEmail, templates } from "../../lib/email";
import { badRequest, conflict, forbidden, isConstraintError, notFound } from "../../lib/errors";
import { assertOwnAssets } from "../../lib/media";
import { pendingMigrations } from "../../lib/migrations";
import { auditStmt } from "../../lib/notify";
import { limit } from "../../lib/ratelimit";
import { requirePermission } from "../../lib/session";
import { getSettings, saveSettings } from "../../lib/settings";
import { email, optionalEmail, optionalText, optionalUrl, readBody, text, z } from "../../lib/validate";
import { maintenanceTick } from "../../services/maintenance";
import { dayIndex, dayStart } from "../../services/ranking";

export const platform = new Hono<AppEnv>();

platform.get("/overview", async (c) => {
  requirePermission(c, "overview.view");
  const now = Date.now();
  const first = dayIndex(now) - 29;
  const month = dayStart(first);
  const [counts, series, recent, top] = await c.var.db.many<[Record<string, number>, { day: number; orders: number; value: number }, Record<string, unknown>, Record<string, unknown>]>(
    c.var.db.stmt(
      `SELECT (SELECT COUNT(*) FROM users WHERE email_verified_at IS NOT NULL) customers, (SELECT COUNT(*) FROM users WHERE created_at >= ?1 AND email_verified_at IS NOT NULL) newCustomers, (SELECT COUNT(*) FROM seller_stores WHERE status = 'approved') sellers, (SELECT COUNT(*) FROM products WHERE status = 'published') products,
        (SELECT COUNT(*) FROM orders WHERE created_at >= ?1) orders, (SELECT COALESCE(SUM(total_minor), 0) FROM orders WHERE created_at >= ?1 AND status NOT IN ('cancelled', 'returned')) orderValue, (SELECT COUNT(*) FROM orders WHERE status = 'delivered' AND delivered_at >= ?1) delivered,
        (SELECT COUNT(*) FROM seller_stores WHERE status IN ('submitted', 'under_review')) applications, (SELECT COUNT(*) FROM products WHERE status = 'pending_review') productReviews, (SELECT COUNT(*) FROM content_reports WHERE status IN ('open', 'reviewing')) reports,
        (SELECT COUNT(*) FROM support_tickets WHERE status NOT IN ('resolved', 'closed')) tickets, (SELECT COUNT(*) FROM return_requests WHERE status = 'escalated') escalatedReturns, (SELECT COUNT(*) FROM email_log WHERE status <> 'sent' AND created_at >= ?2) failedEmails`, month, now - 7 * 86_400_000),
    c.var.db.stmt("SELECT CAST((created_at + 21600000) / 86400000 AS INTEGER) day, COUNT(*) orders, COALESCE(SUM(CASE WHEN status NOT IN ('cancelled', 'returned') THEN total_minor END), 0) value FROM orders WHERE created_at >= ? GROUP BY day", month),
    c.var.db.stmt("SELECT o.id, i.id invoiceId, o.status, o.total_minor total, o.created_at createdAt, s.name storeName FROM orders o JOIN invoices i ON i.order_id = o.id JOIN seller_stores s ON s.id = o.store_id ORDER BY o.created_at DESC LIMIT 8"),
    c.var.db.stmt("SELECT s.id, s.name, s.slug, COUNT(o.id) orders, COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled', 'returned') THEN o.total_minor END), 0) value, r.score FROM seller_stores s JOIN orders o ON o.store_id = s.id AND o.created_at >= ? LEFT JOIN seller_rankings r ON r.store_id = s.id GROUP BY s.id ORDER BY value DESC LIMIT 6", month),
  );
  const byDay = new Map(series.map((s) => [s.day, s]));
  return c.json({ emailReady: !(await emailGap(c)), counts: counts[0], series: Array.from({ length: 30 }, (_, i) => ({ day: (first + i) * 86_400_000, orders: byDay.get(first + i)?.orders ?? 0, value: byDay.get(first + i)?.value ?? 0 })), recent, top });
});

// ------------------------------------------------------------ setup status

platform.get("/setup", async (c) => {
  requirePermission(c, "overview.view");
  const storage = await c.env.STORAGE.head("setup-check").then(() => true, () => false);
  const [counts, job, emails] = await c.var.db.many<[Record<string, number>, { last_run_at: number; detail: string }, { status: string; n: number; last: number }]>(
    c.var.db.stmt("SELECT (SELECT COUNT(*) FROM admin_members WHERE role_id = 'role_super_admin') superAdmins, (SELECT COUNT(*) FROM homepage_banners WHERE is_active = 1) banners"),
    c.var.db.stmt("SELECT last_run_at, detail FROM job_runs WHERE job = 'maintenance'"), c.var.db.stmt("SELECT status, COUNT(*) n, MAX(created_at) last FROM email_log WHERE created_at > ? GROUP BY status", Date.now() - 7 * 86_400_000),
  );
  const { site, email: sender } = await getSettings(c.var.db, true);
  const pending = await pendingMigrations(c.var.db);
  return c.json({
    config: inspectConfig(c.env, (counts[0]?.superAdmins ?? 0) > 0),
    services: [
      { name: "D1 database", ok: !pending.length, detail: pending.length ? `These files from the migrations folder still have to run in the D1 Console, in this order: ${pending.join(", ")}` : "All migrations are applied." },
      { name: "R2 storage", ok: storage, detail: storage ? "Reachable." : "Could not be reached." },
    ],
    checklist: [
      { label: "Email sender is set", done: Boolean(sender.senderEmail), link: "/admin/settings" }, { label: "At least two super administrators", done: (counts[0]?.superAdmins ?? 0) >= 2, link: "/admin/security" }, { label: "Support email is set", done: Boolean(site.supportEmail), link: "/admin/settings" }, { label: "A homepage banner is active", done: (counts[0]?.banners ?? 0) > 0, link: "/admin/banners" },
      { label: "ADMIN_SETUP_TOKEN is removed from the Cloudflare secrets", done: !c.env.ADMIN_SETUP_TOKEN, link: "" },
    ],
    maintenance: job[0] ? { lastRunAt: job[0].last_run_at, detail: job[0].detail } : null, emails,
  });
});
platform.post("/setup/maintenance", async (c) => {
  requirePermission(c, "settings.manage");
  const detail = await maintenanceTick(c, true);
  if (!detail) throw conflict("Maintenance is already running.");
  await c.var.db.batch([auditStmt(c, "maintenance.run", "job", "maintenance", detail)]);
  return c.json({ detail });
});

// ---------------------------------------------------------------- settings

platform.get("/settings", async (c) => {
  requirePermission(c, "settings.manage");
  const { site, email: sender, seo, policy, verification } = await getSettings(c.var.db, true);
  return c.json({ site, email: sender, seo, policy, verification, defaults: { site: DEFAULT_SETTINGS.site, seo: DEFAULT_SETTINGS.seo } });
});
const SETTINGS = {
  site: z.object({ siteName: text("Site name", 2, 40), tagline: optionalText(120), supportEmail: optionalEmail, supportPhone: optionalText(30), officeAddress: optionalText(200), requireProductReview: z.boolean(), allowGuestCheckout: z.boolean(), allowSellerApplications: z.boolean(), maintenanceMessage: optionalText(200) }),
  email: z.object({ senderEmail: email, senderName: optionalText(70) }),
  seo: z.object({ titleSuffix: text("Title suffix", 1, 40), homeTitle: text("Homepage title", 5, 120), homeDescription: text("Homepage description", 20, 300), socialImageUrl: optionalUrl, allowIndexing: z.boolean() }),
  policy: z.object({ defaultReturnDays: z.number().int().min(0).max(60), maxReturnDays: z.number().int().min(0).max(90), kycRetentionDaysAfterRejection: z.number().int().min(7).max(730), kycRetentionDaysAfterClosure: z.number().int().min(30).max(2555), notificationRetentionDays: z.number().int().min(30).max(730) }),
  verification: z.object({
    requireIdentity: z.boolean(), requirePersonal: z.boolean(), requireNidNumber: z.boolean(), requireNidFront: z.boolean(), requireNidBack: z.boolean(),
    requireSelfie: z.boolean(), requireTradeLicense: z.boolean(), requireExtraDocuments: z.boolean(),
  }),
} as const;

// ------------------------------------------------- site-wide announcements

const siteLink = z.string().trim().max(300).refine((v) => v === "" || v.startsWith("/") || /^https?:\/\//.test(v), "Use a link on this site that starts with /, or a full https address.");
const ANNOUNCEMENTS = z.object({
  bar: z.object({ enabled: z.boolean(), text: z.string().trim().max(300), link: siteLink }),
  modal: z.object({
    enabled: z.boolean(), type: z.enum(["promotion", "warning"]), title: z.string().trim().max(90), message: z.string().trim().max(2000),
    imageAssetId: z.string().trim().max(60), link: siteLink, frequency: z.enum(["session", "period"]),
    periodHours: z.number().int().min(1).max(720), startsAt: z.number().int().min(0), endsAt: z.number().int().min(0),
  }),
});
platform.get("/announcements", async (c) => {
  requirePermission(c, "content.manage");
  return c.json((await getSettings(c.var.db, true)).announcements);
});
platform.put("/announcements", async (c) => {
  const user = requirePermission(c, "content.manage");
  const body = await readBody(c, ANNOUNCEMENTS);
  if (body.modal.enabled && (!body.modal.title || !body.modal.message)) throw badRequest("Give the popup a title and a message, or switch it off.");
  if (body.bar.enabled && !body.bar.text) throw badRequest("Write the bar text, or switch it off.");
  if (body.modal.imageAssetId) await assertOwnAssets(c, [body.modal.imageAssetId], ["banner"]);
  await saveSettings(c.var.db, "announcements", body, user.id);
  await c.var.db.batch([auditStmt(c, "settings.announcements", "settings", "announcements", "Changed site announcements", { keys: Object.keys(body) })]);
  return c.json({ ok: true });
});

// -------------------------------------------------------- public page editor

platform.get("/pages", async (c) => {
  requirePermission(c, "content.manage");
  return c.json((await getSettings(c.var.db, true)).pages);
});
const PAGE_DRAFT = z.object({ title: text("Page title", 1, 120), content: z.string().trim().max(60_000, "Keep the page under 60,000 characters.").min(1, "Write the page content.") });
const pageKey = (raw: string): PageKey => {
  if (!PAGE_KEYS.includes(raw as PageKey)) throw notFound("Page");
  return raw as PageKey;
};
platform.put("/pages/:slug", async (c) => {
  const user = requirePermission(c, "content.manage");
  const slug = pageKey(c.req.param("slug"));
  const body = await readBody(c, PAGE_DRAFT);
  await saveSettings(c.var.db, "pages", { [slug]: { ...body, updatedAt: Date.now() } } as Partial<AllSettings["pages"]>, user.id);
  await c.var.db.batch([auditStmt(c, "settings.page_draft", "page", slug, `Edited the ${slug} page draft`)]);
  return c.json({ ok: true });
});
platform.post("/pages/:slug/publish", async (c) => {
  const user = requirePermission(c, "content.manage");
  const slug = pageKey(c.req.param("slug"));
  const page = (await getSettings(c.var.db, true)).pages[slug];
  if (!page.title.trim() || !page.content.trim()) throw badRequest("Write the title and content before publishing.");
  await saveSettings(c.var.db, "pages", { [slug]: { publishedTitle: page.title, publishedContent: page.content, updatedAt: Date.now() } } as Partial<AllSettings["pages"]>, user.id);
  await c.var.db.batch([auditStmt(c, "settings.page_published", "page", slug, `Published the ${slug} page`)]);
  return c.json({ ok: true });
});
platform.put("/settings/:group", async (c) => {
  const user = requirePermission(c, "settings.manage");
  const group = c.req.param("group") as keyof typeof SETTINGS;
  if (!(group in SETTINGS)) throw notFound("Settings group");
  const body = await readBody(c, SETTINGS[group]);
  await saveSettings(c.var.db, group, body as Partial<AllSettings[typeof group]>, user.id);
  await c.var.db.batch([auditStmt(c, `settings.${group}`, "settings", group, `Changed ${group} settings`, { keys: Object.keys(body) })]);
  return c.json({ ok: true });
});

platform.get("/settings/email/status", async (c) => {
  requirePermission(c, "settings.manage");
  await getSettings(c.var.db, true);
  return c.json(await checkEmail(c));
});
platform.post("/settings/email/test", async (c) => {
  const user = requirePermission(c, "settings.manage");
  await limit(c, "post", `test-email:${user.id}`);
  const { email: sender } = await getSettings(c.var.db, true);
  const problem = await sendEmail(c, user.email, user.fullName, "test", templates.test(sender.senderEmail));
  if (problem) throw badRequest(problem, "EMAIL_FAILED");
  return c.json({ to: user.email });
});

// ----------------------------------------------------------- notifications

platform.get("/notifications", async (c) => {
  requirePermission(c, "notifications.manage");
  const p = readPage(c.req.query(), 25, 100);
  const [emails, count, sent] = await c.var.db.many<[Record<string, unknown>, { n: number }, Record<string, unknown>]>(
    c.var.db.stmt("SELECT id, template, recipient_masked recipient, status, detail, created_at createdAt FROM email_log ORDER BY created_at DESC LIMIT ? OFFSET ?", p.pageSize, p.offset), c.var.db.stmt("SELECT COUNT(*) n FROM email_log"),
    c.var.db.stmt("SELECT a.summary, a.metadata, a.created_at createdAt, u.full_name actor FROM admin_audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE a.action = 'notification.broadcast' ORDER BY a.created_at DESC LIMIT 20"),
  );
  return c.json({ emails: paged(emails, count[0]?.n ?? 0, p), announcements: sent.map((s) => ({ ...s, metadata: JSON.parse(s.metadata as string) as unknown })) });
});
platform.post("/notifications", async (c) => {
  requirePermission(c, "notifications.manage");
  const b = await readBody(c, z.object({ audience: z.enum(["customers", "sellers"]), title: text("Title", 4, 120), body: text("Message", 5, 400), link: z.union([z.literal(""), z.string().trim().max(200).regex(/^\/(?!\/)/, "Use a link on this site that starts with /.")]).default("") }));
  const now = Date.now();
  const seller = b.audience === "sellers";
  const changes = await c.var.db.run(
    `INSERT INTO notifications (id, user_id, audience, kind, title, body, link, created_at) SELECT 'ntf_' || lower(hex(randomblob(11))), u.id, ?, 'announcement', ?, ?, ?, ? FROM users u ${seller ? "JOIN seller_stores s ON s.owner_id = u.id AND s.status = 'approved'" : ""} WHERE u.status = 'active' AND u.email_verified_at IS NOT NULL`, seller ? "seller" : "customer", b.title, b.body, b.link, now);
  await c.var.db.batch([auditStmt(c, "notification.broadcast", "notification", b.audience, b.title, { audience: b.audience, recipients: changes })]);
  return c.json({ recipients: changes }, 201);
});

// ---------------------------------------------------- roles and audit logs

platform.get("/security", async (c) => {
  requirePermission(c, "roles.manage");
  const [roles, members] = await c.var.db.many<[{ permissions: string }, Record<string, unknown>]>(
    c.var.db.stmt("SELECT r.id, r.name, r.description, r.permissions, r.is_system isSystem, (SELECT COUNT(*) FROM admin_members m WHERE m.role_id = r.id) members FROM admin_roles r ORDER BY r.is_system DESC, r.name"),
    c.var.db.stmt("SELECT u.id, u.full_name fullName, u.email, u.last_login_at lastLoginAt, m.role_id roleId, r.name role, m.created_at createdAt, g.full_name grantedBy FROM admin_members m JOIN users u ON u.id = m.user_id JOIN admin_roles r ON r.id = m.role_id LEFT JOIN users g ON g.id = m.granted_by ORDER BY m.created_at"),
  );
  return c.json({ roles: roles.map((r) => ({ ...r, permissions: JSON.parse(r.permissions) as string[] })), members, permissions: PERMISSIONS });
});
/** Nobody can grant a permission they do not hold themselves. */
function assertGrantable(c: Ctx, wanted: string[]): void {
  const mine = c.var.user!.permissions ?? [];
  if (!mine.includes("*") && wanted.some((w) => !mine.includes(w))) throw forbidden("You can only grant permissions that you have yourself.", "GRANT_DENIED");
}
async function saveRole(c: Ctx, roleId: string | null) {
  requirePermission(c, "roles.manage");
  const b = await readBody(c, z.object({ name: text("Role name", 2, 40), description: optionalText(200), permissions: z.array(z.enum(Object.keys(PERMISSIONS) as [string, ...string[]])).min(1, "Choose at least one permission.") }));
  assertGrantable(c, b.permissions);
  if (roleId) {
    const old = await c.var.db.one<{ permissions: string }>("SELECT permissions FROM admin_roles WHERE id = ?", roleId);
    if (!old) throw notFound("Role");
    if (roleId === "role_super_admin") throw conflict("The super administrator role cannot be changed.");
    assertGrantable(c, JSON.parse(old.permissions) as string[]);
  }
  const target = roleId ?? newId("rol");
  const now = Date.now();
  try {
    await c.var.db.batch([
      c.var.db.stmt("INSERT INTO admin_roles (id, name, description, permissions, created_at, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description, permissions = excluded.permissions, updated_at = excluded.updated_at", target, b.name, b.description, JSON.stringify(b.permissions), now, now),
      auditStmt(c, roleId ? "role.updated" : "role.created", "role", target, b.name, { permissions: b.permissions }),
    ]);
  } catch (err) {
    if (isConstraintError(err, "name")) throw conflict("A role with this name already exists.");
    throw err;
  }
  return target;
}
platform.post("/security/roles", async (c) => c.json({ id: await saveRole(c, null) }, 201));
platform.put("/security/roles/:id", async (c) => c.json({ id: await saveRole(c, c.req.param("id")) }));
platform.delete("/security/roles/:id", async (c) => {
  requirePermission(c, "roles.manage");
  const role = await c.var.db.one<{ is_system: number; members: number; name: string }>("SELECT is_system, name, (SELECT COUNT(*) FROM admin_members WHERE role_id = admin_roles.id) members FROM admin_roles WHERE id = ?", c.req.param("id"));
  if (!role) throw notFound("Role");
  if (role.is_system || role.members) throw conflict(role.is_system ? "Built-in roles cannot be deleted." : "Move its members to another role first.");
  await c.var.db.batch([c.var.db.stmt("DELETE FROM admin_roles WHERE id = ?", c.req.param("id")), auditStmt(c, "role.deleted", "role", c.req.param("id"), role.name)]);
  return c.json({ ok: true });
});
platform.put("/security/members", async (c) => {
  const admin = requirePermission(c, "roles.manage");
  const b = await readBody(c, z.object({ email, roleId: text("Role", 3, 60) }));
  const { db } = c.var;
  const role = await db.one<{ name: string; permissions: string }>("SELECT name, permissions FROM admin_roles WHERE id = ?", b.roleId);
  if (!role) throw notFound("Role");
  assertGrantable(c, JSON.parse(role.permissions) as string[]);
  const target = await db.one<{ id: string; role_id: string | null }>("SELECT u.id, m.role_id FROM users u LEFT JOIN admin_members m ON m.user_id = u.id WHERE u.email = ? AND u.status = 'active' AND u.email_verified_at IS NOT NULL", b.email);
  if (!target) throw badRequest("No verified account uses this email. Ask the person to register first.", "NO_ACCOUNT");
  if (target.id === admin.id) throw badRequest("You cannot change your own role.");
  await assertNotLastSuper(c, target.id, b.roleId);
  await db.batch([
    db.stmt("INSERT INTO admin_members (user_id, role_id, granted_by, created_at) VALUES (?,?,?,?) ON CONFLICT (user_id) DO UPDATE SET role_id = excluded.role_id, granted_by = excluded.granted_by", target.id, b.roleId, admin.id, Date.now()),
    auditStmt(c, target.role_id ? "member.role_changed" : "member.added", "user", target.id, `${b.email}: ${role.name}`),
  ]);
  return c.json({ ok: true });
});
async function assertNotLastSuper(c: Ctx, userId: string, nextRole: string | null): Promise<void> {
  if (nextRole === "role_super_admin") return;
  const row = await c.var.db.one<{ is_super: number; others: number }>("SELECT EXISTS (SELECT 1 FROM admin_members WHERE user_id = ?1 AND role_id = 'role_super_admin') is_super, (SELECT COUNT(*) FROM admin_members WHERE role_id = 'role_super_admin' AND user_id <> ?1) others", userId);
  if (row?.is_super && !c.var.user!.permissions?.includes("*")) throw forbidden("Only a super administrator can change another super administrator.", "GRANT_DENIED");
  if (row?.is_super && !row.others) throw conflict("The marketplace needs at least one super administrator.", "LAST_SUPER_ADMIN");
}
platform.delete("/security/members/:userId", async (c) => {
  const admin = requirePermission(c, "roles.manage");
  const userId = c.req.param("userId");
  if (userId === admin.id) throw badRequest("You cannot remove yourself.");
  await assertNotLastSuper(c, userId, null);
  if (!(await c.var.db.run("DELETE FROM admin_members WHERE user_id = ?", userId))) throw notFound("Administrator");
  await c.var.db.batch([c.var.db.stmt("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", Date.now(), userId), auditStmt(c, "member.removed", "user", userId, "Admin access removed")]);
  return c.json({ ok: true });
});

platform.get("/audit", async (c) => {
  requirePermission(c, "audit.view");
  const q = c.req.query();
  const p = readPage(q, 40, 100);
  const where = ["1 = 1"];
  const params: string[] = [];
  if (q.action) { where.push("a.action LIKE ? ESCAPE '\\'"); params.push(`${q.action.replace(/[\\%_]/g, (m) => `\\${m}`)}%`); }
  if (q.q) { where.push("(a.summary LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\' OR a.target_id = ?)"); params.push(likeTerm(q.q), likeTerm(q.q), q.q); }
  const from = `FROM admin_audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE ${where.join(" AND ")}`;
  const [rows, count, groups] = await c.var.db.many<[Record<string, unknown>, { n: number }, { name: string }]>(
    c.var.db.stmt(`SELECT a.id, a.action, a.target_type targetType, a.target_id targetId, a.summary, a.created_at createdAt, u.full_name actor ${from} ORDER BY a.created_at DESC, a.id LIMIT ? OFFSET ?`, ...params, p.pageSize, p.offset),
    c.var.db.stmt(`SELECT COUNT(*) n ${from}`, ...params), c.var.db.stmt("SELECT DISTINCT substr(action, 1, instr(action, '.') - 1) name FROM admin_audit_logs ORDER BY name"),
  );
  return c.json({ ...paged(rows, count[0]?.n ?? 0, p), groups: groups.map((g) => g.name).filter(Boolean) });
});

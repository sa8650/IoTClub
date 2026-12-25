import type { Db } from "./db";

const created = (name: string) => `SELECT 1 FROM sqlite_master WHERE name = '${name}'`;

/**
 * Finds what the last statement of each migration leaves behind, so a file that stopped halfway
 * counts as not applied. A new migration needs a line here; a test compares the list with the files.
 */
const APPLIED: Record<string, string> = {
  "0001_core_schema.sql": created("wishlists"),
  "0002_orders_and_interaction.sql": created("idx_reports_target"),
  "0003_discovery_and_platform.sql": created("job_runs"),
  "0004_reference_data.sql": "SELECT 1 FROM admin_roles WHERE id = 'role_support_agent'",
  "0005_seller_banners_and_categories.sql": "SELECT 1 FROM categories WHERE id = 'cat_3d_printing'",
  "0006_cod_advance.sql": "SELECT 1 FROM pragma_table_info('payments') WHERE name = 'advance_verified_at'",
  "0007_banner_overlay_and_sensor_categories.sql": "SELECT 1 FROM categories WHERE id = 'cat_flow_and_level_sensors'",
};

/** Migration files that the connected database still needs, in the order they must run. */
export async function pendingMigrations(db: Db): Promise<string[]> {
  const pending: string[] = [];
  for (const [file, sql] of Object.entries(APPLIED)) {
    if (!(await db.one(sql).catch(() => null))) pending.push(file);
  }
  return pending;
}

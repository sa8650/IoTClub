import { DEFAULT_SETTINGS, type AllSettings } from "../../shared/settings";
import type { Db } from "./db";

let cache: { value: AllSettings; expires: number } | null = null;

function merge<T extends object>(base: T, override: unknown): T {
  if (!override || typeof override !== "object") return base;
  const out = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(override)) {
    if (!(key in base)) continue;
    const current = out[key];
    out[key] = current && typeof current === "object" ? merge(current, value) : typeof value === typeof current ? value : current;
  }
  return out as T;
}

/** Cached for a few seconds. Pass fresh to see a change that another instance of the site just saved. */
export async function getSettings(db: Db, fresh = false): Promise<AllSettings> {
  if (!fresh && cache && cache.expires > Date.now()) return cache.value;
  const rows = await db.all<{ key: string; value: string }>("SELECT key, value FROM platform_settings");
  const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]));
  const value = merge(DEFAULT_SETTINGS, stored);
  cache = { value, expires: Date.now() + 15_000 };
  return value;
}

export async function saveSettings<K extends keyof AllSettings>(db: Db, key: K, patch: Partial<AllSettings[K]>, actorId: string): Promise<AllSettings> {
  const next = merge((await getSettings(db, true))[key], patch);
  await db.run(
    "INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
    key, JSON.stringify(next), actorId, Date.now(),
  );
  cache = null;
  return getSettings(db);
}

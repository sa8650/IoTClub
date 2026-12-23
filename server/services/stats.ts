import type { Db } from "../lib/db";
import { dayIndex } from "./ranking";

export const bumpStat = (db: Db, productId: string, column: "views" | "cart_adds"): D1PreparedStatement =>
  db.stmt(`INSERT INTO product_daily_stats (product_id, day, ${column}) VALUES (?, ?, 1) ON CONFLICT (product_id, day) DO UPDATE SET ${column} = ${column} + 1`, productId, dayIndex());

import { formatMoney } from "../../shared/domain";

export const money = formatMoney;
const ZONE = "Asia/Dhaka";
const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...options });
const DATE = fmt({ day: "numeric", month: "short", year: "numeric" });
const DATE_TIME = fmt({ day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
const SHORT = fmt({ day: "numeric", month: "short" });
export const date = (ms: number | null | undefined): string => (ms ? DATE.format(ms) : "");
export const dateTime = (ms: number | null | undefined): string => (ms ? DATE_TIME.format(ms) : "");
export const shortDate = (ms: number): string => SHORT.format(ms);
export function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return s < 7 * 86_400 ? `${Math.floor(s / 86_400)} d ago` : date(ms);
}
export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
export const days = (min: number, max: number): string => (max === 0 ? "Same day" : min === max ? count(max, "day") : `${min} to ${max} days`);

/** Taka typed by a person to integer paisa, and back. */
export const toMinor = (taka: string | number | null | undefined): number | null => {
  const text = String(taka ?? "").replace(/[,\s৳]/g, "");
  return text === "" || !/^\d+(\.\d{1,2})?$/.test(text) ? null : Math.round(Number(text) * 100);
};
export const fromMinor = (minor: number | null | undefined): string => (minor === null || minor === undefined ? "" : String(minor / 100));

/** Date inputs hold Bangladesh dates; the API stores instants. */
export const dayToMs = (day: string, endOfDay = false): number | null => (day ? Date.parse(`${day}T${endOfDay ? "23:59:59" : "00:00:00"}+06:00`) : null);
export const msToDay = (ms: number | null | undefined): string => (ms ? new Date(ms + 6 * 3_600_000).toISOString().slice(0, 10) : "");

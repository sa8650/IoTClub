import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, cache, remember } from "./api";

export interface Loaded<T> { data: T | undefined; error: ApiError | null; loading: boolean; reload: () => Promise<void>; setData: (v: T) => void }

/** Loads one GET address. Shows the last answer at once when there is one, then refreshes it. */
export function useApi<T>(path: string | null): Loaded<T> {
  const [state, setState] = useState<{ path: string | null; data?: T; error: ApiError | null; loading: boolean }>(() => ({ path, data: path ? (cache.get(path) as T | undefined) : undefined, error: null, loading: Boolean(path) }));
  const latest = useRef(path);
  latest.current = path;
  const load = useCallback(async () => {
    const target = path;
    if (!target) return;
    setState((s) => ({ path: target, data: s.path === target ? s.data : ((cache.get(target) as T | undefined) ?? s.data), error: null, loading: true }));
    try {
      const data = await api.get<T>(target);
      remember(target, data);
      if (latest.current === target) setState({ path: target, data, error: null, loading: false });
    } catch (err) {
      if (latest.current === target) setState((s) => ({ path: target, data: s.path === target ? s.data : undefined, error: err as ApiError, loading: false }));
    }
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  const setData = useCallback((data: T) => { if (path) remember(path, data); setState({ path, data, error: null, loading: false }); }, [path]);
  return { data: path ? state.data : undefined, error: state.error, loading: state.loading, reload: load, setData };
}

export function useTitle(title: string | undefined): void {
  useEffect(() => { if (title) document.title = `${title} | ${document.documentElement.dataset.site ?? "IoTClub"}`; }, [title]);
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useStored(key: string, initial = ""): [string, (v: string) => void] {
  const [value, setValue] = useState(() => { try { return localStorage.getItem(key) ?? initial; } catch { return initial; } });
  const set = useCallback((v: string) => { setValue(v); try { localStorage.setItem(key, v); } catch { /* storage can be blocked */ } }, [key]);
  return [value, set];
}

const RECENT = "iotclub:recent";
/** Copies text to the clipboard, with the older textarea method as a fallback. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through to the textarea method */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove(); return ok;
  } catch { return false; }
}

export const recentProducts = (): string[] => { try { return (localStorage.getItem(RECENT) ?? "").split(",").filter(Boolean); } catch { return []; } };
export const rememberProduct = (id: string): void => { try { localStorage.setItem(RECENT, [id, ...recentProducts().filter((x) => x !== id)].slice(0, 16).join(",")); } catch { /* storage can be blocked */ } };

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { hasPermission } from "../../shared/domain";
import { ApiError, api, cache, onSignedOut, setCsrf } from "./api";
import type { Session, SessionUser } from "./types";

interface SessionValue { session: Session | null; user: SessionUser | null; error: ApiError | null; refresh: () => Promise<Session | null>; signOut: () => Promise<void>; can: (permission: string) => boolean; bump: (key: keyof Session["counts"], value: number) => void }
const Context = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await api.get<Session>("/session");
      setCsrf(s.csrfToken);
      document.documentElement.dataset.site = s.site.titleSuffix || s.site.siteName;
      setSession(s);
      setError(null);
      return s;
    } catch (err) {
      setError(err as ApiError);
      return null;
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  // A session can end elsewhere: another device signs it out, or it expires.
  useEffect(() => onSignedOut(() => { setSession((s) => { if (s?.user) void refresh(); return s; }); }), [refresh]);
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [refresh]);

  const value = useMemo<SessionValue>(() => ({
    session, error, refresh, user: session?.user ?? null,
    can: (permission) => hasPermission(session?.user?.permissions, permission),
    signOut: async () => { await api.post("/auth/logout"); cache.clear(); await refresh(); },
    bump: (key, n) => setSession((s) => (s ? { ...s, counts: { ...s.counts, [key]: n } } : s)),
  }), [session, error, refresh]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(Context);
  if (!value) throw new Error("useSession needs SessionProvider");
  return value;
}

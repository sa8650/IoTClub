import { Bell } from "lucide-react";
import { useNavigate } from "react-router";
import { api, query } from "../lib/api";
import { ago } from "../lib/format";
import { useApi, useTitle } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { Notice, Page } from "../lib/types";
import { Button, cx, Empty, Load, PageHead, Pager, useAction, useFilters } from "./ui";

export function NoticeList({ audience, title = "Notifications" }: { audience?: "customer" | "seller" | "admin"; title?: string }) {
  useTitle(title);
  const { get } = useFilters();
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [busy, run] = useAction();
  const list = useApi<Page<Notice>>(`/account/notifications${query({ audience, page: get("page") })}`);
  const open = async (n: Notice) => { if (!n.readAt) { await api.post("/account/notifications/read", { ids: [n.id] }).catch(() => undefined); void refresh(); } if (n.link) navigate(n.link); else await list.reload(); };
  return (
    <div>
      <PageHead title={title} action={list.data?.items.some((n) => !n.readAt) && <Button busy={busy} onClick={() => void run(async () => { await api.post("/account/notifications/read", audience ? { audience } : {}); await Promise.all([refresh(), list.reload()]); })}>Mark all as read</Button>} />
      <Load of={list}>
        {(d) => d.items.length === 0 ? <Empty icon={Bell} title="Nothing here yet">Order updates, messages and replies show up here.</Empty> : (
          <>
            <ul className="box divide-y overflow-hidden">{d.items.map((n) => <li key={n.id}><button type="button" onClick={() => void open(n)} className="flex w-full gap-3 px-4 py-3.5 text-left hover:bg-sunken/60"><span aria-hidden className={cx("mt-2 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-copper")} /><span className="min-w-0 flex-1"><span className={cx("block", !n.readAt && "font-semibold")}>{n.title}{!n.readAt && <span className="sr-only"> (unread)</span>}</span>{n.body && <span className="line-clamp-2 text-sm text-muted">{n.body}</span>}</span><span className="shrink-0 text-sm text-muted">{ago(n.createdAt)}</span></button></li>)}</ul>
            <Pager page={d.page} pages={d.pages} total={d.total} noun="notification" />
          </>
        )}
      </Load>
    </div>
  );
}

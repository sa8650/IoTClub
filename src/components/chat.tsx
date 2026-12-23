import { ArrowLeft, Ban, MessageSquare, SendHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { api, query } from "../lib/api";
import { ago, dateTime, money } from "../lib/format";
import { useApi, useTitle } from "../lib/hooks";
import { useSession } from "../lib/session";
import { Photo } from "./bits";
import { ReportButton } from "./social";
import { Button, cx, Empty, LinkButton, Load, Note, PageHead, useAction, useAsk } from "./ui";

interface Row { id: string; title: string; storeSlug: string; unread: number; lastMessage: string; lastMessageAt: number; blockedBy: string | null }
interface Message { seq: number; id: string; side: "buyer" | "seller"; body: string; createdAt: number; productName: string | null; productSlug: string | null; productPrice: number | null; productImage: string | null; invoiceId: string | null; orderId: string | null }
interface Thread { id: string; side: "buyer" | "seller"; title: string; blockedBy: string | null; hasMore: boolean; messages: Message[] }

function ThreadView({ id, base, onRead }: { id: string; base: string; onRead: () => void }) {
  const thread = useApi<Thread>(`/conversations/${id}`);
  const [older, setOlder] = useState<Message[]>([]);
  const [more, setMore] = useState<boolean | null>(null);
  const [body, setBody] = useState("");
  const [busy, run] = useAction();
  const ask = useAsk();
  const end = useRef<HTMLDivElement>(null);
  const { reload } = thread;
  const t = thread.data?.id === id ? thread.data : undefined;
  const last = t?.messages.at(-1)?.seq;
  useLayoutEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [last]);
  useEffect(() => { if (t) onRead(); }, [last]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const timer = setInterval(() => { if (document.visibilityState === "visible" && navigator.onLine) void reload(); }, 15_000); return () => clearInterval(timer); }, [reload]);
  const send = () => { const text = body.trim(); if (!text || busy) return; void run(async () => { await api.post(`/conversations/${id}/messages`, { body: text }); setBody(""); await reload(); }); };
  return (
    <Load of={{ ...thread, data: t }}>
      {(c) => {
        const all = [...older, ...c.messages];
        const mine = c.side;
        return (
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex min-h-14 items-center gap-2 border-b px-3 sm:px-4">
              <Link to={base} aria-label="All conversations" className="grid size-10 place-items-center rounded-ctl hover:bg-sunken lg:hidden"><ArrowLeft className="size-4.5" aria-hidden /></Link>
              <h2 className="min-w-0 flex-1 truncate text-base">{c.title}</h2>
              <ReportButton targetType="conversation" targetId={c.id} />
              {(!c.blockedBy || c.blockedBy === mine) && <Button size="sm" tone="quiet" icon={Ban} busy={busy} onClick={async () => { const blocked = !c.blockedBy; if (blocked && (await ask({ title: `Block ${c.title}?`, body: "Neither of you can send messages here until you unblock.", confirm: "Block", danger: true })) === null) return; await run(() => api.post(`/conversations/${id}/block`, { blocked })); await reload(); }}>{c.blockedBy ? "Unblock" : "Block"}</Button>}
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              {(more ?? c.hasMore) && <div className="text-center"><Button size="sm" busy={busy} onClick={() => void run(async () => { const r = await api.get<Thread>(`/conversations/${id}${query({ before: all[0]!.seq })}`); setOlder((o) => [...r.messages, ...o]); setMore(r.hasMore); })}>Load older messages</Button></div>}
              {all.map((m) => (
                <div key={m.id} className={cx("flex", m.side === mine ? "justify-end" : "justify-start")}>
                  <div className={cx("max-w-[85%] rounded-box px-3.5 py-2.5 sm:max-w-[70%]", m.side === mine ? "bg-brand-soft" : "bg-sunken")}>
                    {m.productSlug && <Link to={`/product/${m.productSlug}`} className="mb-2 flex items-center gap-2.5 rounded-ctl bg-surface p-2 text-sm hover:underline"><Photo src={m.productImage} alt="" contain className="size-10 shrink-0 rounded-[4px]" /><span className="min-w-0"><span className="line-clamp-1 font-medium">{m.productName}</span>{money(m.productPrice ?? 0)}</span></Link>}
                    {m.invoiceId && <Link to={mine === "seller" ? `/seller/orders/${m.orderId}` : `/orders/${m.invoiceId}`} className="mb-1.5 inline-block font-mono text-sm underline">{m.invoiceId}</Link>}
                    <p className="[overflow-wrap:anywhere] whitespace-pre-line">{m.body}</p>
                    <p className="mt-1 text-xs text-muted"><time dateTime={new Date(m.createdAt).toISOString()}>{dateTime(m.createdAt)}</time></p>
                  </div>
                </div>
              ))}
              <div ref={end} />
            </div>
            {c.blockedBy ? <Note className="m-3">{c.blockedBy === mine ? "You blocked this conversation." : "This conversation is blocked."}</Note> : (
              <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2 border-t p-3">
                <textarea aria-label="Message" rows={Math.min(5, Math.max(1, body.split("\n").length))} maxLength={2000} placeholder="Write a message" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && matchMedia("(pointer: fine)").matches) { e.preventDefault(); send(); } }} className="ctl min-h-11 resize-none py-2.5" />
                <Button type="submit" tone="primary" className="h-11" busy={busy} disabled={!body.trim()} icon={SendHorizontal}>Send</Button>
              </form>
            )}
          </div>
        );
      }}
    </Load>
  );
}

export function MessageCentre({ side, base }: { side: "buyer" | "seller"; base: string }) {
  useTitle("Messages");
  const { id } = useParams();
  const list = useApi<Row[]>(`/conversations${side === "seller" ? "?side=seller" : ""}`);
  const { refresh } = useSession();
  const { reload } = list;
  useEffect(() => { const timer = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 30_000); return () => clearInterval(timer); }, [reload]);
  return (
    <div>
      <div className={cx(id && "max-lg:hidden")}><PageHead title="Messages" /></div>
      <Load of={list}>
        {(rows) => rows.length === 0 && !id ? <Empty icon={MessageSquare} title="No messages yet" action={side === "buyer" ? <LinkButton to="/products">Browse products</LinkButton> : undefined}>{side === "buyer" ? "Use Message seller on a product, store or order page to start." : "Customers can write to you from your store, product and order pages."}</Empty> : (
          <div className="box grid h-[calc(100dvh-13.5rem)] min-h-96 overflow-hidden lg:grid-cols-[18rem_minmax(0,1fr)]">
            <ul className={cx("divide-y overflow-y-auto lg:border-r", id && "max-lg:hidden")}>
              {rows.map((r) => <li key={r.id}><Link to={`${base}/${r.id}`} aria-current={r.id === id ? "page" : undefined} className={cx("block px-4 py-3", r.id === id ? "bg-brand-soft" : "hover:bg-sunken/60")}><span className="flex items-baseline justify-between gap-2"><span className={cx("truncate", r.unread ? "font-semibold" : "font-medium")}>{r.title}</span><span className="shrink-0 text-xs text-muted">{ago(r.lastMessageAt)}</span></span><span className="flex items-center gap-2 text-sm text-muted"><span className={cx("flex-1 truncate", r.unread > 0 && "text-ink")}>{r.lastMessage}</span>{r.unread > 0 && <span className="rounded-full bg-copper px-1.5 text-xs leading-5 font-semibold text-surface">{r.unread}<span className="sr-only"> unread</span></span>}</span></Link></li>)}
            </ul>
            <div className={cx("min-h-0", !id && "max-lg:hidden")}>{id ? <ThreadView key={id} id={id} base={base} onRead={() => { void refresh(); void reload(); }} /> : <div className="grid h-full place-items-center p-6 text-muted">Choose a conversation</div>}</div>
          </div>
        )}
      </Load>
    </div>
  );
}

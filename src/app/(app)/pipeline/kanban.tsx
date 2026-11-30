"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import { CalendarClock, Loader2 } from "lucide-react";
import { useToast } from "@/components/client";
import { ScorePill } from "@/components/ui";
import { cn, formatMoney } from "@/lib/utils";
import { moveLead } from "@/server/actions";

export interface BoardLead {
  id: string; name: string; location: string; leadScore: number | null; service: string | null; websiteStatus: string | null;
  nextFollowUp: string | null; followUpOverdue: boolean; emailStatus: string; valueCents: number | null;
}
export interface BoardColumn { key: string; name: string; kind: string; count: number; valueCents: number; leads: BoardLead[] }

const EMAIL_DOT: Record<string, [string, string]> = {
  none: ["bg-border-strong", "No email drafted"],
  drafted: ["bg-info", "Email drafted, awaiting approval"],
  approved: ["bg-info", "Email approved"],
  sent: ["bg-success", "Email sent"],
  replied: ["bg-accent", "Prospect replied"],
  bounced: ["bg-danger", "Email bounced"],
  opted_out: ["bg-danger", "Opted out"],
};
const DNC = "do_not_contact";
const DNC_CONFIRM = "Move this lead to Do Not Contact? Its email addresses are added to the suppression list and scheduled follow-ups are cancelled. No further emails will be sent.";

export function Kanban({ columns, compact, canWrite, moreQuery }: { columns: BoardColumn[]; compact: boolean; canWrite: boolean; moreQuery: string }) {
  const toast = useToast();
  const router = useRouter();
  /** Optimistic moves not yet confirmed by fresh server data: leadId → target stage. */
  const [moves, setMoves] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  // Fresh server data replaces optimistic state, except for moves still in flight.
  useEffect(() => {
    setMoves((prev) => {
      const keep = Object.fromEntries(Object.entries(prev).filter(([id]) => pending.has(id)));
      return Object.keys(keep).length === Object.keys(prev).length ? prev : keep;
    });
    // Only server data arriving should reconcile; `pending` is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns]);

  const view = useMemo(() => {
    const origin = new Map<string, { lead: BoardLead; stage: string }>();
    for (const c of columns) for (const l of c.leads) origin.set(l.id, { lead: l, stage: c.key });
    const moved = Object.entries(moves).flatMap(([id, to]) => { const o = origin.get(id); return o && o.stage !== to ? [{ ...o, to }] : []; });
    return columns.map((c) => {
      const out = moved.filter((m) => m.stage === c.key), inn = moved.filter((m) => m.to === c.key);
      const outIds = new Set(out.map((m) => m.lead.id));
      const sum = (xs: typeof moved) => xs.reduce((s, m) => s + (m.lead.valueCents ?? 0), 0);
      return {
        ...c, leads: [...inn.map((m) => m.lead), ...c.leads.filter((l) => !outIds.has(l.id))],
        count: c.count - out.length + inn.length, valueCents: c.valueCents - sum(out) + sum(inn), shown: c.leads.length,
      };
    });
  }, [columns, moves]);

  const stageOf = (id: string) => view.find((c) => c.leads.some((l) => l.id === id))?.key;

  const move = async (id: string, to: string) => {
    const from = stageOf(id);
    if (!canWrite || !from || from === to || pending.has(id)) return;
    if (to === DNC && !window.confirm(DNC_CONFIRM)) return;
    const previous = moves[id];
    setMoves((m) => ({ ...m, [id]: to }));
    setPending((p) => new Set(p).add(id));
    const rollback = (message: string) => {
      setMoves((m) => { const n = { ...m }; if (previous) n[id] = previous; else delete n[id]; return n; });
      toast(message, "error");
    };
    try {
      const r = await moveLead(id, to);
      if (!r.ok) rollback(`Move undone: ${r.error}`);
      else { toast(`Moved to ${columns.find((c) => c.key === to)?.name ?? to}.`); router.refresh(); }
    } catch (e) {
      rollback(`Move undone: ${(e as Error).message || "the request failed."}`);
    } finally {
      setPending((p) => { const n = new Set(p); n.delete(id); return n; });
    }
  };

  const onDrop = (e: DragEvent, key: string) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragging;
    setDragging(null); setOver(null);
    if (id) void move(id, key);
  };

  const visible = view.filter((c) => !compact || c.count > 0);
  const hidden = view.length - visible.length;

  return (
    <div>
      {!canWrite ? <p className="mb-2 text-xs text-muted">Your role is read-only, so cards cannot be moved.</p> : null}
      {compact && hidden > 0 ? <p className="mb-2 text-xs text-muted">{hidden} empty stage{hidden === 1 ? " is" : "s are"} hidden. Use the stage menu on a card to move a lead into one of them.</p> : null}
      <div className="scroll-thin flex items-start gap-3 overflow-x-auto pb-3">
        {visible.map((c) => (
          <section key={c.key} aria-label={`${c.name}, ${c.count} leads`}
            onDragOver={(e) => { if (!dragging) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== c.key) setOver(c.key); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === c.key ? null : o)); }}
            onDrop={(e) => onDrop(e, c.key)}
            className={cn("flex w-64 shrink-0 flex-col rounded-xl border bg-surface-2/50 transition-colors", over === c.key && dragging && "border-accent bg-accent-soft")}>
            <header className="border-b px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className={cn("truncate text-sm font-semibold", c.kind === "won" && "text-success", (c.kind === "lost" || c.kind === "parked") && "text-muted")}>{c.name}</h3>
                <span className="rounded-full bg-surface px-1.5 text-[11px] font-medium tabular-nums text-muted">{c.count.toLocaleString()}</span>
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-subtle" title="Sum of estimated values for every lead in this stage">{c.valueCents > 0 ? `${formatMoney(c.valueCents)} est.` : "No estimated value"}</div>
            </header>
            <div className="scroll-thin flex max-h-[68vh] min-h-20 flex-col gap-2 overflow-y-auto p-2">
              {c.leads.length === 0 ? (
                <div className="rounded-lg border border-dashed px-2 py-5 text-center text-xs text-subtle">{canWrite ? "Drop a lead here" : "No leads"}</div>
              ) : c.leads.map((l) => {
                const busy = pending.has(l.id);
                const [dot, dotLabel] = EMAIL_DOT[l.emailStatus] ?? ["bg-border-strong", l.emailStatus.replace(/_/g, " ")];
                return (
                  <article key={l.id} draggable={canWrite && !busy}
                    onDragStart={(e) => { e.dataTransfer.setData("text/plain", l.id); e.dataTransfer.effectAllowed = "move"; setDragging(l.id); }}
                    onDragEnd={() => { setDragging(null); setOver(null); }}
                    className={cn("rounded-lg border bg-surface p-2.5 shadow-sm", canWrite && "cursor-grab active:cursor-grabbing", dragging === l.id && "opacity-50", busy && "opacity-70")}>
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/leads/${l.id}`} draggable={false} className="min-w-0 text-sm font-medium leading-snug text-fg hover:text-accent hover:underline">{l.name}</Link>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {busy ? <Loader2 className="size-3.5 animate-spin text-muted" /> : null}
                        <ScorePill value={l.leadScore} kind="lead" />
                      </div>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                      <span className={cn("size-2 shrink-0 rounded-full", dot)} title={dotLabel} role="img" aria-label={dotLabel} />
                      <span className="truncate">{l.location || "Location unknown"}</span>
                    </div>
                    <div className="mt-1.5 space-y-0.5 text-xs">
                      <div className="truncate text-fg">{l.service ?? <span className="text-subtle">No service recommended yet</span>}</div>
                      <div className="truncate text-subtle">{l.websiteStatus ?? "Pending analysis"}</div>
                      {l.nextFollowUp ? (
                        <div className={cn("flex items-center gap-1", l.followUpOverdue ? "text-danger" : "text-muted")} title={l.followUpOverdue ? "Follow-up overdue" : "Next follow-up"}>
                          <CalendarClock className="size-3" />{l.nextFollowUp}
                        </div>
                      ) : null}
                    </div>
                    <select aria-label={`Change stage for ${l.name}`} value={c.key} disabled={!canWrite || busy}
                      onChange={(e) => void move(l.id, e.target.value)}
                      className="mt-2 h-7 w-full rounded-md border bg-surface px-1.5 text-xs text-muted focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-60">
                      {columns.map((s) => <option key={s.key} value={s.key}>{s.key === c.key ? `Stage: ${s.name}` : `Move to ${s.name}`}</option>)}
                    </select>
                  </article>
                );
              })}
              {c.count > c.leads.length ? (
                <Link href={`/leads?stage=${c.key}${moreQuery ? `&${moreQuery}` : ""}`} className="rounded-md px-2 py-1.5 text-center text-xs font-medium text-accent hover:bg-surface hover:underline">
                  +{(c.count - c.leads.length).toLocaleString()} more
                </Link>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

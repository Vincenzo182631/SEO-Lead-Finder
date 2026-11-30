import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, ScorePill, Stat, StatusBadge, Tabs } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { FOLLOW_UP_SEQUENCE, stageName } from "@/lib/constants";
import { cn, formatDate, timeAgo, titleCase, truncate } from "@/lib/utils";
import { followUpCalendar } from "@/server/queries";
import { FollowUpControls, TaskPanel } from "./controls";

const DAY = 86400_000;
const STEP_LABEL: Record<string, string> = Object.fromEntries(FOLLOW_UP_SEQUENCE.map((s) => [s.step, s.label]));
const stepLabel = (s: string) => STEP_LABEL[s] ?? titleCase(s);
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const leadHref = (id: string) => `/leads/${id}?tab=outreach`;

type Item =
  | { kind: "followup"; key: string; id: string; leadId: string; name: string; place: string; leadScore: number | null; stageKey: string; step: string; type: string; status: string; due: Date }
  | { kind: "manual"; key: string; leadId: string; name: string; stageKey: string; due: Date };

const GROUPS = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "week", label: "This week" },
  { key: "later", label: "Later" },
] as const;

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const view = sp.view === "month" ? "month" : "agenda";
  const data = await followUpCalendar(user.orgId);
  const canAct = can(user.role, "outreach.approve");
  const canWrite = can(user.role, "leads.write");

  const now = new Date();
  const today = startOfDay(now).getTime();
  const groupOf = (d: Date) => { const t = d.getTime(); return t < today ? "overdue" : t < today + DAY ? "today" : t < today + 2 * DAY ? "tomorrow" : t < today + 7 * DAY ? "week" : "later"; };

  const items: Item[] = [
    ...data.scheduled.map((r): Item => ({ kind: "followup", key: `f-${r.f.id}`, id: r.f.id, leadId: r.leadId, name: r.name, place: [r.city, r.state].filter(Boolean).join(", "), leadScore: r.leadScore, stageKey: r.stageKey, step: r.f.step, type: r.f.type, status: r.f.status, due: r.f.dueAt })),
    ...data.manual.filter((m) => m.due).map((m): Item => ({ kind: "manual", key: `m-${m.leadId}`, leadId: m.leadId, name: m.name, stageKey: m.stageKey, due: m.due! })),
  ].sort((a, b) => a.due.getTime() - b.due.getTime());

  const openTasks = data.tasks.filter((t) => t.t.status === "open");
  const count = (g: string) => items.filter((i) => groupOf(i.due) === g).length;
  const thisWeek = items.filter((i) => { const t = i.due.getTime(); return t >= today && t < today + 7 * DAY; }).length;

  return (
    <>
      <PageHeader title="Follow-up calendar" description="Every scheduled follow-up, manual reminder and task in one place. Follow-up emails are drafted when due and still go through approval unless the sequence says otherwise."
        actions={<LinkButton href="/email/inbox?tab=approvals">Approval queue</LinkButton>} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Due today" value={count("today")} />
        <Stat label="Overdue" value={count("overdue")} tone={count("overdue") ? "danger" : undefined} />
        <Stat label="Scheduled this week" value={thisWeek} sub="Next 7 days, including today" />
        <Stat label="Open tasks" value={openTasks.length} href="#tasks" />
      </div>
      <Tabs tabs={[{ key: "agenda", label: "Agenda" }, { key: "month", label: "Month" }]} active={view} baseHref="/follow-ups" param="view" />

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          {view === "agenda" ? (
            items.length ? (
              <div className="space-y-5">
                {GROUPS.map((g) => {
                  const rows = items.filter((i) => groupOf(i.due) === g.key);
                  if (!rows.length) return null;
                  return (
                    <Card key={g.key}>
                      <CardHeader title={<span className={g.key === "overdue" ? "text-danger" : undefined}>{g.label} <span className="ml-1 font-normal tabular-nums text-subtle">{rows.length}</span></span>} />
                      <ul className="divide-y">
                        {rows.map((i) => (
                          <li key={i.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <Link href={leadHref(i.leadId)} className="text-sm font-medium text-fg hover:text-accent hover:underline">{i.name}</Link>
                                {i.kind === "followup" ? <ScorePill value={i.leadScore} kind="lead" /> : null}
                                {i.kind === "followup" ? <StatusBadge status={i.status} /> : <Badge tone="info">Manual reminder</Badge>}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                                <span>{i.kind === "followup" ? `${stepLabel(i.step)}${i.type !== "email" ? ` (${i.type})` : ""}` : `Stage: ${stageName(i.stageKey)}`}</span>
                                {i.kind === "followup" && i.place ? <span className="text-subtle">{i.place}</span> : null}
                                <span className={cn("tabular-nums", g.key === "overdue" && "text-danger")} title={timeAgo(i.due)}>Due {formatDate(i.due, true)}</span>
                              </div>
                            </div>
                            {i.kind === "followup" ? (
                              <div className="flex flex-wrap items-center gap-2">
                                {i.status === "drafted" ? <LinkButton size="sm" variant="primary" href="/email/inbox?tab=approvals">Review draft</LinkButton> : null}
                                <FollowUpControls id={i.id} status={i.status} due={i.due} name={i.name} canAct={canAct} />
                              </div>
                            ) : <LinkButton size="sm" href={leadHref(i.leadId)}>Open lead</LinkButton>}
                          </li>
                        ))}
                      </ul>
                    </Card>
                  );
                })}
              </div>
            ) : (
              <Card><EmptyState title="No follow-ups scheduled" description="Follow-ups are scheduled automatically when a first email is sent, and stop on any reply, opt-out or bounce. Approve a first email to start a sequence, or set a reminder date on any lead." action={<LinkButton href="/email/inbox?tab=approvals">Open approval queue</LinkButton>} /></Card>
            )
          ) : (
            <MonthGrid month={sp.month} now={now} items={items} tasks={openTasks.filter((t) => t.t.dueAt).map((t) => ({ id: t.t.id, title: t.t.title, leadId: t.t.leadId, due: t.t.dueAt! }))} />
          )}
        </div>

        <div id="tasks" className="min-w-0 scroll-mt-20">
          <TaskPanel canWrite={canWrite} tasks={data.tasks.map((t) => ({ id: t.t.id, title: t.t.title, notes: t.t.notes, dueAt: t.t.dueAt, status: t.t.status, leadId: t.t.leadId, leadName: t.name, overdue: t.t.status === "open" && t.t.dueAt != null && t.t.dueAt.getTime() < today }))} />
        </div>
      </div>
    </>
  );
}

function MonthGrid({ month, now, items, tasks }: { month: string | undefined; now: Date; items: Item[]; tasks: Array<{ id: string; title: string; leadId: string | null; due: Date }> }) {
  const m = /^(\d{4})-(\d{2})$/.exec(month ?? "");
  const mi = m ? Number(m[2]) - 1 : now.getMonth();
  const first = new Date(m ? Number(m[1]) : now.getFullYear(), mi >= 0 && mi <= 11 ? mi : now.getMonth(), 1);
  const next = new Date(first.getFullYear(), first.getMonth() + 1, 1);
  const prev = new Date(first.getFullYear(), first.getMonth() - 1, 1);
  const gridStart = new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay());
  const weeks = Math.ceil((first.getDay() + new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i));

  type Chip = { key: string; label: string; title: string; href: string; tone: string; at: number };
  const byDay = new Map<string, Chip[]>();
  const add = (d: Date, c: Chip) => { const k = dayKey(d); byDay.set(k, [...(byDay.get(k) ?? []), c]); };
  for (const i of items) {
    if (i.kind === "followup") add(i.due, { key: i.key, label: i.name, title: `${i.name}: ${stepLabel(i.step)} (${i.status}), ${formatDate(i.due, true)}`, href: leadHref(i.leadId), tone: "bg-accent-soft text-accent", at: i.due.getTime() });
    else add(i.due, { key: i.key, label: i.name, title: `${i.name}: manual reminder, ${formatDate(i.due, true)}`, href: leadHref(i.leadId), tone: "bg-info-soft text-info", at: i.due.getTime() });
  }
  for (const t of tasks) add(t.due, { key: `t-${t.id}`, label: t.title, title: `Task: ${t.title}, due ${formatDate(t.due)}`, href: t.leadId ? leadHref(t.leadId) : "/follow-ups?view=agenda#tasks", tone: "bg-warning-soft text-warning", at: t.due.getTime() });

  const inMonth = days.filter((d) => d.getMonth() === first.getMonth()).reduce((n, d) => n + (byDay.get(dayKey(d))?.length ?? 0), 0);
  const todayKey = dayKey(now);
  const MAX = 4;

  return (
    <Card>
      <CardHeader title={first.toLocaleString("en-US", { month: "long", year: "numeric" })}
        description={inMonth ? `${inMonth} item${inMonth === 1 ? "" : "s"} this month` : "Nothing is scheduled this month. Follow-ups appear here when a first email is sent, and tasks when they have a due date."}
        action={
          <>
            <LinkButton size="icon" href={`/follow-ups?view=month&month=${monthKey(prev)}`} aria-label="Previous month" scroll={false}><ChevronLeft className="size-4" /></LinkButton>
            <LinkButton size="sm" href={`/follow-ups?view=month&month=${monthKey(now)}`} scroll={false}>Today</LinkButton>
            <LinkButton size="icon" href={`/follow-ups?view=month&month=${monthKey(next)}`} aria-label="Next month" scroll={false}><ChevronRight className="size-4" /></LinkButton>
          </>
        } />
      <div className="scroll-thin overflow-x-auto">
        <div className="min-w-[700px]">
          <div className="grid grid-cols-7 border-b bg-surface-2/60">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{d}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d, idx) => {
              const k = dayKey(d);
              const chips = (byDay.get(k) ?? []).sort((a, b) => a.at - b.at);
              const outside = d.getMonth() !== first.getMonth();
              return (
                <div key={k} className={cn("min-h-28 border-b p-1.5", idx % 7 !== 6 && "border-r", outside && "bg-surface-2/40")}>
                  <div className={cn("mb-1 flex size-6 items-center justify-center rounded-full text-xs tabular-nums", k === todayKey ? "bg-accent font-semibold text-accent-fg" : outside ? "text-subtle" : "text-muted")}>{d.getDate()}</div>
                  <div className="space-y-1">
                    {chips.slice(0, MAX).map((c) => (
                      <Link key={c.key} href={c.href} title={c.title} className={cn("block truncate rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 hover:opacity-80", c.tone)}>{truncate(c.label, 28)}</Link>
                    ))}
                    {chips.length > MAX ? <Link href="/follow-ups?view=agenda" className="block px-1.5 text-[11px] text-muted hover:text-fg hover:underline">+{chips.length - MAX} more in agenda</Link> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4 px-5 py-3 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-accent-soft ring-1 ring-accent/30" />Sequence follow-up</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-info-soft ring-1 ring-info/30" />Manual reminder</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-warning-soft ring-1 ring-warning/30" />Task due</span>
      </div>
    </Card>
  );
}

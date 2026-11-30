import type { ComponentType } from "react";
import { ArrowRightLeft, Bot, Gauge, ListChecks, MailOpen, PhoneCall, Search, Send, ShieldOff, StickyNote, Users } from "lucide-react";
import { Badge, DataBadge, EmptyState, Markdown, StatusBadge, Table, Td, Th, Tr } from "@/components/ui";
import { MODELS } from "@/agents/definitions";
import { SERVICES, type ServiceKey } from "@/lib/constants";
import { cn, formatCost, formatDate, formatMoney, timeAgo, titleCase } from "@/lib/utils";
import { DealButton, MeetingForm, NoteForm, ProposalButton, TaskForm, TaskToggle } from "./activity-client";
import { Section, agentName, type TabProps } from "./parts";

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  stage_change: ArrowRightLeft, note: StickyNote, email_sent: Send, email_received: MailOpen, audit: Search, score: Gauge, task: ListChecks, call: PhoneCall, meeting: Users, system: Bot, opt_out: ShieldOff,
};
const ICON_TONE: Record<string, string> = { note: "text-info", email_sent: "text-accent", email_received: "text-success", opt_out: "text-danger", meeting: "text-accent" };

const fmtDuration = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);
const fmtValue = (v: unknown): string => (v == null ? "—" : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v));

function Detail({ detail }: { detail: Record<string, unknown> | null }) {
  const entries = Object.entries(detail ?? {}).filter(([, v]) => v != null && v !== "");
  if (!entries.length) return null;
  return (
    <details className="mt-1.5 text-xs">
      <summary className="cursor-pointer text-muted hover:text-fg">Details</summary>
      <dl className="mt-1.5 space-y-1.5 rounded-lg border bg-surface-2/50 p-3">
        {entries.map(([k, v]) => (
          <div key={k}>
            <dt className="font-medium text-muted">{titleCase(k.replace(/([a-z])([A-Z])/g, "$1 $2"))}</dt>
            <dd className="whitespace-pre-wrap break-words text-fg">{fmtValue(v)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function ActivityTab({ d, canWrite }: TabProps) {
  const { lead, biz } = d;
  const team = d.team.map((m) => ({ id: m.id, name: m.name }));
  const member = (id: string | null) => d.team.find((m) => m.id === id)?.name ?? null;
  const service = lead.recommendedService ? SERVICES[lead.recommendedService as ServiceKey] ?? null : null;
  const open = d.tasks.filter((t) => t.status === "open");
  const done = d.tasks.filter((t) => t.status !== "open");
  const now = Date.now();

  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-5 lg:col-span-3">
        <Section title="Tasks" description={`${open.length} open${done.length ? ` · ${done.length} completed` : ""}`} flush>
          <div className="border-b p-5"><TaskForm leadId={lead.id} team={team} canWrite={canWrite} /></div>
          {d.tasks.length ? (
            <ul className="divide-y">
              {[...open, ...done].map((t) => {
                const overdue = t.status === "open" && t.dueAt != null && t.dueAt.getTime() < now;
                return (
                  <li key={t.id} className="flex items-start gap-3 px-5 py-3">
                    <TaskToggle taskId={t.id} done={t.status !== "open"} canWrite={canWrite} label={t.title} />
                    <div className="min-w-0 flex-1 text-sm">
                      <div className={cn("break-words", t.status !== "open" && "text-muted line-through")}>{t.title}</div>
                      {t.notes ? <p className="mt-0.5 break-words text-xs text-muted">{t.notes}</p> : null}
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-subtle">
                        <span className={cn(overdue && "font-medium text-danger")}>{t.dueAt ? `${overdue ? "Overdue · " : "Due "}${formatDate(t.dueAt)}` : "No due date"}</span>
                        <span>{member(t.assignedTo) ?? "Unassigned"}</span>
                        {t.completedAt ? <span>Completed {formatDate(t.completedAt)}</span> : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState title="No tasks for this lead" description="Add a task above to track a call, a meeting to book or anything else that needs a person." />}
        </Section>

        <Section title="Deals" flush
          action={<DealButton leadId={lead.id} canWrite={canWrite} defaults={{ name: `${biz.name}${service ? ` — ${service}` : ""}`, service: lead.recommendedService, valueCents: lead.estimatedValueCents }} />}>
          {d.deals.length ? (
            <Table>
              <thead><tr><Th>Deal</Th><Th>Service</Th><Th className="text-right">Value</Th><Th>Status</Th><Th className="text-right">Probability</Th><Th>Expected close</Th><Th /></tr></thead>
              <tbody>
                {d.deals.map((x) => (
                  <Tr key={x.id}>
                    <Td className="min-w-48 font-medium">{x.name}{x.recurring ? <Badge className="ml-2">Recurring</Badge> : null}</Td>
                    <Td className="text-muted">{x.service ? SERVICES[x.service as ServiceKey] ?? titleCase(x.service) : "—"}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(x.valueCents)}</Td>
                    <Td><StatusBadge status={x.status} /></Td>
                    <Td className="text-right tabular-nums text-muted">{x.probability != null ? `${x.probability}%` : "—"}</Td>
                    <Td className="whitespace-nowrap text-muted">{x.closedAt ? `Closed ${formatDate(x.closedAt)}` : formatDate(x.expectedCloseAt)}</Td>
                    <Td className="text-right"><DealButton leadId={lead.id} canWrite={canWrite} deal={{ id: x.id, name: x.name, service: x.service, valueCents: x.valueCents, status: x.status, probability: x.probability, expectedCloseAt: x.expectedCloseAt, recurring: x.recurring }} /></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="No deals yet" description="Add a deal when this lead starts talking numbers. Its value feeds the pipeline and revenue reports." />}
        </Section>

        <Section title="Proposals" flush
          action={<ProposalButton leadId={lead.id} canWrite={canWrite} defaults={{ title: `${service ?? "Proposal"} for ${biz.name}`, content: "", amountCents: lead.estimatedValueCents }} />}>
          {d.proposals.length ? (
            <ul className="divide-y">
              {d.proposals.map((p) => (
                <li key={p.id} className="px-5 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{p.title}</span>
                    <StatusBadge status={p.status} />
                    <DataBadge status={p.generatedBy} />
                    <span className="text-sm tabular-nums text-muted">{formatMoney(p.amountCents)}</span>
                    <span className="ml-auto text-xs text-subtle">{p.sentAt ? `Sent ${formatDate(p.sentAt)}` : `Updated ${formatDate(p.updatedAt)}`}</span>
                    <ProposalButton leadId={lead.id} canWrite={canWrite} proposal={{ id: p.id, title: p.title, content: p.content, amountCents: p.amountCents, status: p.status }} />
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-muted hover:text-fg">Show proposal</summary>
                    <div className="mt-2 rounded-lg border p-4"><Markdown text={p.content} /></div>
                  </details>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No proposals yet" description="Create a proposal in Markdown, then mark it sent to move the lead to Proposal Sent." />}
        </Section>

        <Section title="Agent execution history" description="Every agent run for this lead, with its model, token use and cost." flush>
          {d.executions.length ? (
            <Table>
              <thead><tr><Th>Agent</Th><Th>Model</Th><Th>Status</Th><Th className="text-right">Tokens</Th><Th className="text-right">Cost</Th><Th className="text-right">Duration</Th><Th>When</Th></tr></thead>
              <tbody>
                {d.executions.map((e) => (
                  <Tr key={e.id}>
                    <Td className="min-w-44"><div className="font-medium">{agentName(e.agentKey)}</div>{e.inputSummary ? <div className="max-w-72 truncate text-xs text-muted" title={e.inputSummary}>{e.inputSummary}</div> : null}{e.error ? <div className="mt-0.5 max-w-72 break-words text-xs text-danger">{e.error}</div> : null}</Td>
                    <Td className="whitespace-nowrap">{e.model ? <span className="text-muted">{MODELS.find((m) => m.id === e.model)?.name ?? e.model}{e.promptVersion != null ? <span className="text-subtle"> · prompt v{e.promptVersion}</span> : null}</span> : <DataBadge status="rules" />}</Td>
                    <Td><StatusBadge status={e.status} /></Td>
                    <Td className="text-right tabular-nums text-muted">{e.model ? (e.inputTokens + e.outputTokens).toLocaleString() : "—"}</Td>
                    <Td className="text-right tabular-nums text-muted">{e.model ? formatCost(e.costMicros) : "—"}</Td>
                    <Td className="text-right tabular-nums text-muted">{fmtDuration(e.durationMs)}</Td>
                    <Td className="whitespace-nowrap text-muted" title={formatDate(e.createdAt, true)}>{timeAgo(e.createdAt)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="No agent runs yet" description="Agent runs are recorded here once this lead has been analysed or prepared for outreach." />}
        </Section>
      </div>

      <div className="space-y-5 lg:col-span-2">
        <Section title="Add a note"><NoteForm leadId={lead.id} canWrite={canWrite} /></Section>
        <Section title="Log a meeting"><MeetingForm leadId={lead.id} canWrite={canWrite} /></Section>
        <Section title="Timeline" description={d.activities.length >= 100 ? "Showing the 100 most recent events" : `${d.activities.length} event${d.activities.length === 1 ? "" : "s"}`} flush>
          {d.activities.length ? (
            <ol className="divide-y">
              {d.activities.map((a) => {
                const Icon = ICONS[a.type] ?? Bot;
                const isNote = a.type === "note";
                return (
                  <li key={a.id} className="flex gap-3 px-5 py-3">
                    <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-2", ICON_TONE[a.type] ?? "text-muted")}><Icon className="size-4" /></span>
                    <div className="min-w-0 flex-1">
                      <p className={cn("break-words text-sm", isNote && "whitespace-pre-line")}>{a.title}</p>
                      <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-subtle">
                        <span>{a.actorType === "agent" ? agentName(a.actor) : a.actor ?? "System"}</span>
                        <span>·</span>
                        <span title={formatDate(a.createdAt, true)}>{timeAgo(a.createdAt)}</span>
                        {isNote ? <><span>·</span><span>Note</span></> : null}
                      </div>
                      <Detail detail={a.detail} />
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : <EmptyState title="No activity yet" description="Stage changes, audits, emails, notes and meetings for this lead appear here in order." />}
        </Section>
      </div>
    </div>
  );
}

import Link from "next/link";
import { Bot, ListChecks } from "lucide-react";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, CardHeader, DataBadge, EmptyState, LinkButton, PageHeader, Stat, StatusBadge, Table, Td, Th, Tr } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { formatCost, formatDate, formatMoney, timeAgo, titleCase } from "@/lib/utils";
import { commandCenter } from "@/server/queries";
import { CampaignApproval, TaskControls } from "../_components/controls";
import { ExecutionRow, agentName } from "../_components/execution";
import { CommandBox } from "./command-box";

const EXAMPLES = [
  "Find 50 roofing companies in Orlando, Florida",
  "Find dental clinics in Dallas that have websites but poor local SEO",
  "Re-analyze all leads with an SEO score below 50",
  "Prepare personalized emails for all qualified leads in Miami",
  "Show me the leads that need follow-up today",
  "Which cities have the highest concentration of potential SEO clients?",
  "Compare the SEO opportunities of all qualified law firms in California",
];

type TaskRow = Awaited<ReturnType<typeof commandCenter>>["active"][number];
const LeadLink = ({ t }: { t: TaskRow }) => (t.leadId ? <Link href={`/leads/${t.leadId}`} className="text-xs text-accent hover:underline">View lead</Link> : null);

export default async function CommandCenterPage() {
  const user = await requireUser();
  const d = await commandCenter(user.orgId);
  const canLaunch = can(user.role, "campaigns.launch");
  const canControl = can(user.role, "agents.control");
  const inProgress = d.workflows.filter((w) => ["running", "paused", "awaiting_approval"].includes(w.status));
  const active = Math.max(d.counts.running ?? 0, d.active.length);
  const recent = d.workflows.filter((w) => !inProgress.includes(w)).slice(0, 3);

  return (
    <>
      <AutoRefresh seconds={4} />
      <PageHeader title="AI Command Center" description="Direct the agent team in plain English and watch the work happen. This page refreshes every few seconds."
        actions={<><LinkButton href="/agents/activity">Full activity log</LinkButton><LinkButton href="/workflows">Workflows</LinkButton></>} />

      {user.orgPaused ? <div className="mb-5 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">The agent team is paused. Commands are accepted, but no task runs and no email sends until you resume from the top bar.</div> : null}

      <CommandBox examples={EXAMPLES} allowed={canLaunch} />

      {d.awaiting.length ? (
        <Card className="mt-5">
          <CardHeader title="Campaigns awaiting approval" description="Planned, costed and waiting for a person. Nothing runs until you approve." />
          <Table>
            <thead><tr><Th>Campaign</Th><Th>Mode</Th><Th>Planned</Th><Th className="text-right">Estimated cost</Th><Th /></tr></thead>
            <tbody>
              {d.awaiting.map((c) => (
                <Tr key={c.id}>
                  <Td className="font-medium text-fg">{c.name}</Td>
                  <Td className="text-muted">{titleCase(c.mode)}</Td>
                  <Td className="whitespace-nowrap text-muted">{timeAgo(c.createdAt)}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{formatMoney(c.estimatedCostCents)} {c.estimatedCostCents != null ? <DataBadge status="estimated" /> : null}</Td>
                  <Td><div className="flex justify-end"><CampaignApproval campaignId={c.id} allowed={canLaunch} /></div></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active tasks" value={active} sub="Running right now" tone={active ? "accent" : undefined} href="/agents/activity?status=running" />
        <Stat label="Queued" value={(d.counts.queued ?? 0) + (d.counts.paused ?? 0)} sub={d.counts.paused ? `${d.counts.paused} paused · created in the last 7 days` : "Created in the last 7 days"} href="/agents/activity?status=queued" />
        <Stat label="Completed (7d)" value={d.counts.succeeded ?? 0} tone="success" sub="Tasks created in the last 7 days" href="/agents/activity?status=succeeded" />
        <Stat label="Failed (7d)" value={d.counts.failed ?? 0} tone={d.counts.failed ? "danger" : undefined} sub="Tasks created in the last 7 days" href="/agents/activity?status=failed" />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Card>
          <CardHeader title="API usage & cost" description="Recorded usage. AI is metered per token; other providers are estimated from their list prices." />
          <dl className="grid grid-cols-3 divide-x border-b text-center">
            <div className="px-3 py-3"><dt className="text-xs text-muted">Today</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{formatCost(d.usage.todayMicros)}</dd></div>
            <div className="px-3 py-3"><dt className="text-xs text-muted">This month</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{formatCost(d.usage.monthMicros)}</dd></div>
            <div className="px-3 py-3"><dt className="text-xs text-muted">AI tokens (month)</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{d.usage.monthTokens.toLocaleString()}</dd></div>
          </dl>
          {d.byProvider.length ? (
            <Table>
              <thead><tr><Th>Provider</Th><Th className="text-right">Calls</Th><Th className="text-right">Cost</Th><Th>Basis</Th></tr></thead>
              <tbody>
                {d.byProvider.map((p) => (
                  <Tr key={p.provider}>
                    <Td className="font-medium text-fg">{titleCase(p.provider)}</Td>
                    <Td className="text-right tabular-nums">{p.calls.toLocaleString()}</Td>
                    <Td className="text-right tabular-nums">{formatCost(p.cost)}</Td>
                    <Td>{p.estimated ? <DataBadge status="estimated" /> : <Badge tone="success" title="Billed from actual usage reported by the provider">Metered</Badge>}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="No usage this month" description="Costs are recorded per provider as agents call them." action={<LinkButton size="sm" href="/integrations">Manage integrations</LinkButton>} />}
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title="Workflows in progress" description="Per-step progress across each running workflow." action={<LinkButton size="sm" href="/workflows">History</LinkButton>} />
          {inProgress.length ? inProgress.map((w) => <ExecutionRow key={w.id} w={w} allowed={canControl} />) : (
            <>
              <EmptyState icon={<ListChecks className="size-5" />} title="No workflow is running" description="Run a command above or launch a discovery campaign to start one." action={<LinkButton size="sm" href="/discovery">Launch discovery</LinkButton>} />
              {recent.length ? <div className="border-t"><div className="px-5 pt-3 text-xs font-semibold uppercase tracking-wide text-muted">Most recent</div>{recent.map((w) => <ExecutionRow key={w.id} w={w} allowed={canControl} />)}</div> : null}
            </>
          )}
        </Card>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title="Active agents & current tasks" description="What each agent is working on now." />
          {d.active.length ? (
            <Table>
              <thead><tr><Th>Agent</Th><Th>Task</Th><Th>Started</Th><Th>Attempt</Th></tr></thead>
              <tbody>
                {d.active.map((t) => (
                  <Tr key={t.id}>
                    <Td className="whitespace-nowrap font-medium text-fg">{agentName(t.agentKey)}</Td>
                    <Td><div className="text-fg">{t.title}</div><LeadLink t={t} /></Td>
                    <Td className="whitespace-nowrap text-muted">{timeAgo(t.startedAt)}</Td>
                    <Td className="tabular-nums text-muted">{t.attempts}/{t.maxAttempts}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState icon={<Bot className="size-5" />} title="All agents are idle" description={user.orgPaused ? "The team is paused. Resume it from the top bar." : "Agents pick up queued tasks automatically while the worker is running."} />}
        </Card>

        <Card>
          <CardHeader title="Queue" description="Next tasks in priority order. Pause or cancel any of them." />
          {d.queue.length ? (
            <Table>
              <thead><tr><Th>Agent</Th><Th>Task</Th><Th>Status</Th><Th>Runs</Th><Th /></tr></thead>
              <tbody>
                {d.queue.map((t) => (
                  <Tr key={t.id}>
                    <Td className="whitespace-nowrap font-medium text-fg">{agentName(t.agentKey)}</Td>
                    <Td><div className="text-fg">{t.title}</div><LeadLink t={t} /></Td>
                    <Td><StatusBadge status={t.status} /></Td>
                    <Td className="whitespace-nowrap text-muted">{t.status === "paused" ? "—" : t.runAfter.getTime() > Date.now() ? timeAgo(t.runAfter) : "next"}</Td>
                    <Td><div className="flex justify-end"><TaskControls id={t.id} status={t.status} allowed={canControl} /></div></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="The queue is empty" description="Tasks are queued when a workflow starts or a lead is re-analysed." />}
        </Card>

        <Card>
          <CardHeader title="Failed tasks" description="Tasks that ran out of attempts. Retry re-queues them from scratch." action={<LinkButton size="sm" href="/agents/activity?status=failed">All failed</LinkButton>} />
          {d.failed.length ? (
            <Table>
              <thead><tr><Th>Agent</Th><Th>Task</Th><Th>Error</Th><Th>Failed</Th><Th /></tr></thead>
              <tbody>
                {d.failed.map((t) => (
                  <Tr key={t.id}>
                    <Td className="whitespace-nowrap font-medium text-fg">{agentName(t.agentKey)}</Td>
                    <Td><div className="text-fg">{t.title}</div><LeadLink t={t} /></Td>
                    <Td className="min-w-56 max-w-sm text-xs text-danger">{t.error ?? "No error message was recorded."}</Td>
                    <Td className="whitespace-nowrap text-muted">{timeAgo(t.finishedAt)}</Td>
                    <Td><div className="flex justify-end"><TaskControls id={t.id} status={t.status} allowed={canControl} /></div></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="No failed tasks" description="Failures are listed here with the error the agent or provider returned." />}
        </Card>

        <Card>
          <CardHeader title="Recently completed" description="Latest tasks that finished successfully." />
          {d.completed.length ? (
            <Table>
              <thead><tr><Th>Agent</Th><Th>Task</Th><Th>Finished</Th><Th className="text-right">Duration</Th></tr></thead>
              <tbody>
                {d.completed.map((t) => (
                  <Tr key={t.id}>
                    <Td className="whitespace-nowrap font-medium text-fg">{agentName(t.agentKey)}</Td>
                    <Td><div className="text-fg">{t.title}</div><LeadLink t={t} /></Td>
                    <Td className="whitespace-nowrap text-muted" title={formatDate(t.finishedAt, true)}>{timeAgo(t.finishedAt)}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums text-muted">{t.startedAt && t.finishedAt ? `${((t.finishedAt.getTime() - t.startedAt.getTime()) / 1000).toFixed(1)}s` : "—"}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="Nothing completed yet" description="Finished tasks show up here as agents work through the queue." />}
        </Card>

        <Card>
          <CardHeader title="Recent findings" description="Audits, scores, replies and opt-outs logged against leads." />
          {d.findings.length ? (
            <ul className="divide-y">
              {d.findings.map((f) => (
                <li key={f.id} className="px-5 py-2.5 text-sm">
                  <div className="text-fg">{f.title}</div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                    {f.leadId && f.name ? <Link href={`/leads/${f.leadId}`} className="text-accent hover:underline">{f.name}</Link> : null}
                    {f.actor ? <span>{f.actor}</span> : null}
                    <span className="text-subtle">{timeAgo(f.at)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No findings yet" description="Findings appear once agents have audited and scored at least one lead." />}
        </Card>

        <Card>
          <CardHeader title="Agent-to-agent messages" description="Hand-offs, challenges and decisions between agents." action={<LinkButton size="sm" href="/agents/activity?tab=messages">All messages</LinkButton>} />
          {d.messages.length ? (
            <ul className="divide-y">
              {d.messages.map(({ m, name }) => (
                <li key={m.id} className="px-5 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium text-fg">{agentName(m.fromAgent)}</span>
                    <span className="text-subtle">→</span>
                    <span className="font-medium text-fg">{m.toAgent ? agentName(m.toAgent) : "Team"}</span>
                    <Badge className="capitalize">{m.kind}</Badge>
                    <span className="text-subtle">{timeAgo(m.createdAt)}</span>
                  </div>
                  <p className="mt-1 leading-relaxed text-muted">{m.content}</p>
                  {m.leadId && name ? <Link href={`/leads/${m.leadId}`} className="mt-0.5 inline-block text-xs text-accent hover:underline">{name}</Link> : null}
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No messages yet" description="When agents review a qualified lead together, their exchange is recorded here." />}
        </Card>
      </div>
    </>
  );
}

import Link from "next/link";
import { AGENTS } from "@/agents/definitions";
import { AutoRefresh } from "@/components/client";
import { Badge, Button, Card, DataBadge, EmptyState, Field, LinkButton, PageHeader, Pagination, Select, StatusBadge, Table, Tabs, Td, Th, Tr } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { formatCost, formatDate, timeAgo, titleCase } from "@/lib/utils";
import { agentActivity } from "@/server/queries";
import { TaskControls } from "../../_components/controls";
import { agentName } from "../../_components/execution";

const STATUSES = ["queued", "running", "succeeded", "failed", "paused", "cancelled"];
const TABS = ["tasks", "executions", "messages"];
const secs = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)}m` : `${(ms / 1000).toFixed(1)}s`);

export default async function AgentActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const agent = AGENTS.some((a) => a.key === sp.agent) ? sp.agent : undefined;
  const status = STATUSES.includes(sp.status ?? "") ? sp.status : undefined;
  const tab = TABS.includes(sp.tab ?? "") ? sp.tab! : "tasks";
  const d = await agentActivity(user.orgId, { agent, status, page: Number(sp.page) || 1 });
  const canControl = can(user.role, "agents.control");

  const qs = (extra: Record<string, string | number | undefined> = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ agent, status, ...extra })) if (v != null && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `/agents/activity?${s}` : "/agents/activity";
  };
  const filtered = Boolean(agent || status);
  const LeadCell = ({ id, name }: { id: string | null; name: string | null }) => (id && name ? <Link href={`/leads/${id}`} className="text-accent hover:underline">{name}</Link> : <span className="text-subtle">—</span>);

  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader title="Agent Activity" description="Every task the agents were given, every execution they ran and every message they exchanged. Refreshes every 5 seconds."
        actions={<LinkButton href="/command">Command center</LinkButton>} />

      <form method="get" className="mb-5 flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value={tab} />
        <Field label="Agent" className="w-56">
          <Select name="agent" defaultValue={agent ?? ""}>
            <option value="">All agents</option>
            {AGENTS.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="Task status" className="w-44">
          <Select name="status" defaultValue={status ?? ""}>
            <option value="">Any status</option>
            {STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
        </Field>
        <Button type="submit" variant="primary">Apply</Button>
        {filtered ? <LinkButton href={`/agents/activity?tab=${tab}`} variant="ghost">Clear</LinkButton> : null}
      </form>

      <Tabs active={tab} baseHref={qs()} tabs={[{ key: "tasks", label: "Tasks", count: d.total }, { key: "executions", label: "Executions", count: d.executions.length }, { key: "messages", label: "Messages", count: d.messages.length }]} />

      {tab === "tasks" ? (
        <Card>
          {d.tasks.length ? (
            <>
              <Table>
                <thead><tr><Th>Agent</Th><Th>Task</Th><Th>Lead</Th><Th>Status</Th><Th>Attempts</Th><Th>Created</Th><Th className="text-right">Duration</Th><Th>Error</Th><Th /></tr></thead>
                <tbody>
                  {d.tasks.map(({ t, name }) => (
                    <Tr key={t.id}>
                      <Td className="whitespace-nowrap font-medium text-fg">{agentName(t.agentKey)}</Td>
                      <Td className="min-w-48 text-fg">{t.title}</Td>
                      <Td className="whitespace-nowrap"><LeadCell id={t.leadId} name={name} /></Td>
                      <Td><StatusBadge status={t.status} /></Td>
                      <Td className="tabular-nums text-muted">{t.attempts}/{t.maxAttempts}</Td>
                      <Td className="whitespace-nowrap text-muted" title={formatDate(t.createdAt, true)}>{timeAgo(t.createdAt)}</Td>
                      <Td className="whitespace-nowrap text-right tabular-nums text-muted">{t.startedAt && t.finishedAt ? secs(t.finishedAt.getTime() - t.startedAt.getTime()) : "—"}</Td>
                      <Td className="min-w-48 max-w-xs text-xs text-danger">{t.error ?? <span className="text-subtle">—</span>}</Td>
                      <Td><div className="flex justify-end"><TaskControls id={t.id} status={t.status} allowed={canControl} /></div></Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={d.page} pageSize={d.pageSize} total={d.total} hrefFor={(p) => qs({ tab: "tasks", page: p })} />
            </>
          ) : (
            <EmptyState title={filtered ? "No tasks match these filters" : "No agent tasks yet"}
              description={filtered ? "Try a different agent or status." : "Tasks are created when a workflow starts. Launch a discovery campaign or run a command to give the team work."}
              action={filtered ? <LinkButton href="/agents/activity?tab=tasks">Clear filters</LinkButton> : <LinkButton href="/command" variant="primary">Open command center</LinkButton>} />
          )}
        </Card>
      ) : null}

      {tab === "executions" ? (
        <Card>
          {status ? <p className="border-b px-5 py-2 text-xs text-subtle">The status filter applies to tasks only. Showing the latest 60 executions{agent ? ` for ${agentName(agent)}` : ""}.</p> : null}
          {d.executions.length ? (
            <Table>
              <thead><tr><Th>Agent</Th><Th>Model</Th><Th>Prompt</Th><Th>Status</Th><Th className="text-right">Tokens in / out</Th><Th className="text-right">Cost</Th><Th className="text-right">Duration</Th><Th>Input</Th><Th>Output</Th><Th>When</Th></tr></thead>
              <tbody>
                {d.executions.map(({ e, name }) => (
                  <Tr key={e.id}>
                    <Td className="whitespace-nowrap"><div className="font-medium text-fg">{agentName(e.agentKey)}</div><div className="text-xs"><LeadCell id={e.leadId} name={name} /></div></Td>
                    <Td className="whitespace-nowrap">{e.model ? <span className="font-mono text-xs text-muted">{e.model}</span> : <DataBadge status="rules" />}</Td>
                    <Td className="tabular-nums text-muted">{e.promptVersion != null ? `v${e.promptVersion}` : "—"}</Td>
                    <Td><StatusBadge status={e.status} /></Td>
                    <Td className="whitespace-nowrap text-right tabular-nums text-muted">{e.model ? `${e.inputTokens.toLocaleString()} / ${e.outputTokens.toLocaleString()}` : "—"}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums text-muted">{e.model ? formatCost(e.costMicros) : "—"}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums text-muted">{secs(e.durationMs)}</Td>
                    <Td className="min-w-48 max-w-xs text-xs text-muted">{e.inputSummary ?? "—"}</Td>
                    <Td className="min-w-56 max-w-md text-xs">
                      {e.error ? <p className="mb-1 text-danger">{e.error}</p> : null}
                      {e.output ? (
                        <details>
                          <summary className="cursor-pointer text-accent">View JSON output</summary>
                          <pre className="scroll-thin mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-3 font-mono text-[11px] leading-relaxed text-muted">{JSON.stringify(e.output, null, 2)}</pre>
                        </details>
                      ) : e.error ? null : <span className="text-subtle">No output recorded</span>}
                    </Td>
                    <Td className="whitespace-nowrap text-muted" title={formatDate(e.createdAt, true)}>{timeAgo(e.createdAt)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="No executions yet" description="Each time an agent analyses something, the run is logged here with its model, prompt version, tokens, cost and full output."
              action={agent ? <LinkButton href="/agents/activity?tab=executions">Show all agents</LinkButton> : <LinkButton href="/command" variant="primary">Open command center</LinkButton>} />
          )}
        </Card>
      ) : null}

      {tab === "messages" ? (
        <Card>
          {d.messages.length ? (
            <Table>
              <thead><tr><Th>From</Th><Th>To</Th><Th>Round</Th><Th>Kind</Th><Th>Message</Th><Th>Evidence</Th><Th>Lead</Th><Th>When</Th></tr></thead>
              <tbody>
                {d.messages.map(({ m, name }) => {
                  const evidence = Array.isArray(m.evidence) ? m.evidence.map((x) => (typeof x === "string" || typeof x === "number" ? String(x) : JSON.stringify(x))) : [];
                  return (
                    <Tr key={m.id}>
                      <Td className="whitespace-nowrap font-medium text-fg">{agentName(m.fromAgent)}</Td>
                      <Td className="whitespace-nowrap text-muted">{m.toAgent ? agentName(m.toAgent) : "Team"}</Td>
                      <Td className="tabular-nums text-muted">{m.round}</Td>
                      <Td><Badge className="capitalize">{m.kind}</Badge></Td>
                      <Td className="min-w-72 max-w-xl whitespace-pre-wrap text-sm leading-relaxed text-muted">{m.content}</Td>
                      <Td className="max-w-56">{evidence.length ? <div className="flex flex-wrap gap-1">{evidence.map((x, i) => <Badge key={`${x}-${i}`} className="max-w-52 truncate font-mono" title={x}>{x}</Badge>)}</div> : <span className="text-xs text-subtle">—</span>}</Td>
                      <Td className="whitespace-nowrap"><LeadCell id={m.leadId} name={name} /></Td>
                      <Td className="whitespace-nowrap text-muted" title={formatDate(m.createdAt, true)}>{timeAgo(m.createdAt)}</Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="No agent messages yet" description="When agents hand work to each other or debate a qualified lead, each message is recorded here with its round and the evidence it cites."
              action={agent ? <LinkButton href="/agents/activity?tab=messages">Show all agents</LinkButton> : <LinkButton href="/leads?minScore=60">View qualified leads</LinkButton>} />
          )}
        </Card>
      ) : null}
    </>
  );
}

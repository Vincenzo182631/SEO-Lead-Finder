import { Bot } from "lucide-react";
import { MODELS } from "@/agents/definitions";
import { Badge, Card, CardBody, EmptyState, LinkButton, Notice, PageHeader } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { formatCost, pct, timeAgo } from "@/lib/utils";
import { listAgents } from "@/server/queries";
import { AgentSettings, PromptManager } from "./agent-config";

const duration = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)}m` : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);
const schemaRows = (schema: Record<string, unknown>) => Object.entries(schema).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)] as const);

function Schema({ title, schema }: { title: string; schema: Record<string, unknown> }) {
  const rows = schemaRows(schema);
  return (
    <div>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h4>
      {rows.length ? (
        <dl className="mt-1.5 space-y-1 text-xs">
          {rows.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="shrink-0 font-mono text-fg">{k}</dt><dd className="text-muted">{v}</dd></div>)}
        </dl>
      ) : <p className="mt-1.5 text-xs text-subtle">Not defined.</p>}
    </div>
  );
}

export default async function AgentsPage() {
  const user = await requireUser();
  const agents = (await listAgents(user.orgId)).sort((a, b) => Number(b.key === "orchestrator") - Number(a.key === "orchestrator"));
  const canEdit = can(user.role, "agents.configure");
  const models = MODELS.map((m) => ({ id: m.id, name: m.name, tier: m.tier }));

  return (
    <>
      <PageHeader title="Agent Management" description="The specialists on your AI team: what each one does, how it is configured and how it has performed over the last 30 days."
        actions={<LinkButton href="/agents/activity">Agent activity</LinkButton>} />

      <div className="mb-5">
        <Notice tone="info" title="Agents never stop working when AI is unavailable" action={<LinkButton size="sm" href="/integrations">Integrations</LinkButton>}>
          When no AI key is connected, or an AI call fails, each agent falls back to deterministic rule-based analysis. Those runs are counted separately below and their output is labelled rule-based wherever it appears.
        </Notice>
      </div>

      {agents.length === 0 ? (
        <Card><EmptyState icon={<Bot className="size-5" />} title="No agents are provisioned" description="Agents are created with the workspace. If this list is empty the workspace was not fully provisioned — check your workspace settings." action={<LinkButton href="/settings">Open settings</LinkButton>} /></Card>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {agents.map((a) => {
            const s = a.stats;
            const metrics: Array<[string, string]> = [
              ["Runs", s.runs.toLocaleString()],
              ["AI runs", s.aiRuns.toLocaleString()],
              ["Rule-based runs", (s.runs - s.aiRuns).toLocaleString()],
              ["Failures", s.failed.toLocaleString()],
              ["Success rate", s.runs ? `${pct(s.runs - s.failed, s.runs)}%` : "—"],
              ["Avg duration", s.runs ? duration(s.avgMs) : "—"],
              ["Tokens", s.tokens.toLocaleString()],
              ["Cost", formatCost(s.costMicros)],
              ["Last run", s.last ? timeAgo(s.last) : "Never"],
            ];
            return (
              <Card key={a.id} className={a.enabled ? undefined : "opacity-80"}>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-fg">{a.name}</h2>
                    <p className="mt-0.5 text-xs text-muted">{a.role}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!a.enabled ? <Badge tone="neutral">Disabled</Badge> : null}
                    {a.running ? <Badge tone="accent" className="tabular-nums">Running {a.running}</Badge> : null}
                    {a.queued ? <Badge tone="info" className="tabular-nums">Queued {a.queued}</Badge> : null}
                    {a.enabled && !a.running && !a.queued ? <Badge>Idle</Badge> : null}
                    <PromptManager agentKey={a.key} name={a.name} prompts={a.prompts.map((p) => ({ id: p.id, version: p.version, content: p.content, isActive: p.isActive, notes: p.notes, createdAt: p.createdAt }))} canEdit={canEdit} />
                  </div>
                </div>
                <CardBody className="space-y-5">
                  <AgentSettings agentKey={a.key} name={a.name} model={a.model} effort={a.effort} enabled={a.enabled} models={models} canEdit={canEdit} />

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Responsibilities</h4>
                    {a.responsibilities.length ? <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm text-muted">{a.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="mt-1.5 text-xs text-subtle">None listed.</p>}
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Tools</h4>
                    {a.tools.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{a.tools.map((t) => <Badge key={t} className="font-mono">{t}</Badge>)}</div> : <p className="mt-1.5 text-xs text-subtle">No tools.</p>}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <Schema title="Input" schema={a.inputSchema} />
                    <Schema title="Output" schema={a.outputSchema} />
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Performance · last 30 days</h4>
                    <dl className="mt-2 grid grid-cols-3 gap-x-4 gap-y-3">
                      {metrics.map(([label, value]) => (
                        <div key={label}><dt className="text-[11px] text-subtle">{label}</dt><dd className="text-sm font-medium tabular-nums text-fg">{value}</dd></div>
                      ))}
                    </dl>
                    {s.runs === 0 ? <p className="mt-2 text-xs text-subtle">This agent has not run in the last 30 days.</p> : null}
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

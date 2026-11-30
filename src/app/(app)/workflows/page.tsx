import Link from "next/link";
import { inArray } from "drizzle-orm";
import { GitBranch } from "lucide-react";
import { AGENTS } from "@/agents/definitions";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { db } from "@/db";
import { locations } from "@/db/schema";
import { can, requireUser } from "@/lib/auth";
import { INDUSTRIES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { DEFAULT_STEPS, type WorkflowStep } from "@/queue/workflow";
import { workflowData } from "@/server/queries";
import { ExecutionRow } from "../_components/execution";
import { NewWorkflowButton, WorkflowEditor } from "./workflow-editor";

/** Saved steps merged onto the canonical list, so new steps appear and locked steps stay on. */
function mergeSteps(saved: unknown): WorkflowStep[] {
  const rows = (Array.isArray(saved) ? saved : []) as Array<Partial<WorkflowStep>>;
  return DEFAULT_STEPS.map((d) => {
    const s = rows.find((x) => x?.key === d.key);
    return { ...d, enabled: d.locked ? true : typeof s?.enabled === "boolean" ? s.enabled : d.enabled, config: { ...(d.config ?? {}), ...(s?.config ?? {}) } };
  });
}

const triggerLabel = (t: Record<string, unknown>) => (t.type === "schedule" ? `Scheduled ${t.every === "weekly" ? "weekly" : "daily"}` : t.type === "condition" ? "Condition" : "Manual");

export default async function WorkflowsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const d = await workflowData(user.orgId);
  const canEdit = can(user.role, "agents.configure");
  const canControl = can(user.role, "agents.control");
  const selected = d.definitions.find((w) => w.id === sp.wf) ?? d.definitions[0] ?? null;

  const savedIds = ((selected?.trigger as { campaign?: { locationIds?: unknown } } | undefined)?.campaign?.locationIds as unknown[] | undefined)?.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)) ?? [];
  const cityRows = savedIds.length ? await db.select({ id: locations.id, city: locations.city, state: locations.state }).from(locations).where(inArray(locations.id, savedIds)) : [];
  const defaultSteps = DEFAULT_STEPS.map((s) => ({ ...s }));

  return (
    <>
      <AutoRefresh seconds={6} />
      <PageHeader title="Workflows" description="Design the pipeline your agents follow for every lead, decide what triggers it, and review every execution."
        actions={<NewWorkflowButton steps={defaultSteps} count={d.definitions.length} canEdit={canEdit} />} />

      {selected ? (
        <>
          <div className="scroll-thin mb-5 flex gap-2 overflow-x-auto">
            {d.definitions.map((w) => (
              <Link key={w.id} href={`/workflows?wf=${w.id}`} scroll={false}
                className={cn("flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors", w.id === selected.id ? "border-accent/40 bg-accent-soft font-medium text-accent" : "bg-surface text-muted hover:text-fg")}>
                <GitBranch className="size-4" />{w.name}
                {w.isDefault ? <Badge>Default</Badge> : null}
                <Badge tone={w.enabled ? "success" : "neutral"}>{w.enabled ? triggerLabel(w.trigger) : "Disabled"}</Badge>
              </Link>
            ))}
          </div>
          <WorkflowEditor key={selected.id} canEdit={canEdit}
            definition={{ id: selected.id, name: selected.name, description: selected.description ?? "", steps: mergeSteps(selected.steps), trigger: selected.trigger, enabled: selected.enabled, isDefault: selected.isDefault, lastTriggeredAt: selected.lastTriggeredAt }}
            agentNames={Object.fromEntries(AGENTS.map((a) => [a.key, a.name]))}
            industries={INDUSTRIES.map((i) => ({ key: i.key, name: i.name }))}
            initialCities={savedIds.flatMap((id) => cityRows.filter((c) => c.id === id))} />
        </>
      ) : (
        <Card><EmptyState icon={<GitBranch className="size-5" />} title="No workflow is defined" description="Create one from the default 17-step pipeline, then switch steps on or off and choose a trigger." action={<NewWorkflowButton steps={defaultSteps} count={0} canEdit={canEdit} />} /></Card>
      )}

      <Card className="mt-5">
        <CardHeader title="Execution history" description="The 30 most recent workflow runs with per-step progress and any failures." action={<LinkButton size="sm" href="/agents/activity">Task log</LinkButton>} />
        {d.executions.length ? d.executions.map((w) => <ExecutionRow key={w.id} w={w} allowed={canControl} />) : (
          <EmptyState title="No workflow has run yet" description="Executions appear here when a discovery campaign launches, a command starts work, or a trigger fires." action={<LinkButton href="/discovery" variant="primary">Launch discovery</LinkButton>} />
        )}
      </Card>
    </>
  );
}

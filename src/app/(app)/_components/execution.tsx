import { AlertTriangle } from "lucide-react";
import { AGENTS } from "@/agents/definitions";
import { Badge, ProgressBar, StatusBadge } from "@/components/ui";
import { formatDate, formatMoney, timeAgo, titleCase } from "@/lib/utils";
import { LEAD_CHAIN, taskMeta } from "@/queue/workflow";
import { WorkflowControls } from "./controls";

export const agentName = (key: string | null | undefined) => (key ? AGENTS.find((a) => a.key === key)?.name ?? titleCase(key) : "—");

export interface ProgressRow { type: string; status: string; n: number }
const ORDER: string[] = ["discover", ...LEAD_CHAIN];

/** Groups `{type,status,n}` task counts into ordered per-step totals. */
export function summarise(progress: ProgressRow[]) {
  const types = [...ORDER.filter((t) => progress.some((p) => p.type === t)), ...[...new Set(progress.map((p) => p.type))].filter((t) => !ORDER.includes(t))];
  const steps = types.map((type) => {
    const rows = progress.filter((p) => p.type === type);
    const of = (s: string) => rows.filter((r) => r.status === s).reduce((a, r) => a + r.n, 0);
    return { type, title: taskMeta(type).title === type ? titleCase(type) : taskMeta(type).title, agent: taskMeta(type).agent, total: rows.reduce((a, r) => a + r.n, 0), succeeded: of("succeeded"), failed: of("failed"), running: of("running"), cancelled: of("cancelled") };
  });
  return { steps, failed: steps.reduce((a, s) => a + s.failed, 0), total: steps.reduce((a, s) => a + s.total, 0), succeeded: steps.reduce((a, s) => a + s.succeeded, 0) };
}

export function StepProgress({ progress }: { progress: ProgressRow[] }) {
  const { steps } = summarise(progress);
  if (!steps.length) return <p className="text-xs text-subtle">No tasks have been created for this workflow yet.</p>;
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
      {steps.map((s) => (
        <div key={s.type} className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="truncate font-medium text-fg" title={agentName(s.agent)}>{s.title}</span>
            <span className="shrink-0 tabular-nums text-muted">{s.succeeded}/{s.total}</span>
          </div>
          <ProgressBar className="mt-1.5" value={s.succeeded} max={s.total} tone={s.succeeded === s.total ? "success" : "accent"} />
          <div className="mt-1 flex gap-3 text-[11px] text-subtle">
            {s.running ? <span className="text-accent">{s.running} running</span> : null}
            {s.failed ? <span className="text-danger">{s.failed} failed</span> : null}
            {s.cancelled ? <span>{s.cancelled} cancelled</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

export interface ExecutionView {
  id: string; name: string; command: string | null; status: string; startedAt: Date; finishedAt: Date | null; estimatedCostCents: number | null; error: string | null;
  progress: ProgressRow[]; errors?: Array<{ id: string; type: string; title: string; error: string | null; at: Date | null }>;
}

/** One workflow execution: status, timing, per-step progress, failures and the controls valid for its status. */
export function ExecutionRow({ w, allowed }: { w: ExecutionView; allowed: boolean }) {
  const sum = summarise(w.progress);
  return (
    <div className="space-y-3 border-b px-5 py-4 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-fg">{w.name}</span>
            <StatusBadge status={w.status} />
            {w.estimatedCostCents != null ? <Badge title="Pre-launch cost estimate">est. {formatMoney(w.estimatedCostCents)}</Badge> : null}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
            <span title={formatDate(w.startedAt, true)}>Started {timeAgo(w.startedAt)}</span>
            <span>{w.finishedAt ? `Finished ${formatDate(w.finishedAt, true)}` : "Not finished"}</span>
            <span className="tabular-nums">{sum.succeeded}/{sum.total} tasks done</span>
          </div>
          {w.command ? <p className="mt-1 text-xs text-subtle">Command: “{w.command}”</p> : null}
        </div>
        <WorkflowControls id={w.id} status={w.status} failed={sum.failed} allowed={allowed} />
      </div>
      <StepProgress progress={w.progress} />
      {w.error ? <p className="flex items-start gap-1.5 text-xs text-danger"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{w.error}</p> : null}
      {w.errors?.length ? (
        <details className="rounded-lg border bg-surface-2/40 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-danger">{w.errors.length} failed task{w.errors.length === 1 ? "" : "s"}</summary>
          <ul className="mt-2 space-y-1.5">
            {w.errors.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2">
                <span className="font-medium text-fg">{e.title}</span>
                <span className="text-muted">{e.error ?? "No error message was recorded."}</span>
                {e.at ? <span className="text-subtle">{timeAgo(e.at)}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

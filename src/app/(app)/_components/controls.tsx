"use client";

import { Check, Pause, Play, RotateCcw, X } from "lucide-react";
import { ActionButton } from "@/components/client";
import { cn } from "@/lib/utils";
import { approveCampaign, cancelCampaign, completeTask, taskControl, workflowControl } from "@/server/actions";

const NO_ROLE = "Your role cannot control agents";

/** Pause / resume / cancel / retry-failed for one workflow execution, limited to what its status allows. */
export function WorkflowControls({ id, status, failed, allowed }: { id: string; status: string; failed: number; allowed: boolean }) {
  const title = allowed ? undefined : NO_ROLE;
  const canCancel = status === "running" || status === "paused" || status === "awaiting_approval";
  const canRetry = failed > 0 && status !== "awaiting_approval";
  if (status !== "running" && status !== "paused" && !canCancel && !canRetry) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status === "running" ? <ActionButton size="sm" disabled={!allowed} title={title} action={() => workflowControl(id, "pause")} success="Workflow paused."><Pause className="size-3.5" />Pause</ActionButton> : null}
      {status === "paused" ? <ActionButton size="sm" variant="primary" disabled={!allowed} title={title} action={() => workflowControl(id, "resume")} success="Workflow resumed."><Play className="size-3.5" />Resume</ActionButton> : null}
      {canRetry ? <ActionButton size="sm" disabled={!allowed} title={title} action={() => workflowControl(id, "retry_failed")} success={`Re-queued ${failed} failed task${failed === 1 ? "" : "s"}.`}><RotateCcw className="size-3.5" />Retry failed</ActionButton> : null}
      {canCancel ? <ActionButton size="sm" variant="danger" disabled={!allowed} title={title} action={() => workflowControl(id, "cancel")} success="Workflow cancelled." confirm="Cancel this workflow? Queued tasks will be cancelled; finished work is kept."><X className="size-3.5" />Cancel</ActionButton> : null}
    </div>
  );
}

/** Per-task queue controls, limited to what the task status allows. */
export function TaskControls({ id, status, allowed }: { id: string; status: string; allowed: boolean }) {
  const title = allowed ? undefined : NO_ROLE;
  if (!["queued", "paused", "failed", "cancelled"].includes(status)) return <span className="text-xs text-subtle">—</span>;
  return (
    <div className="flex items-center gap-1.5">
      {status === "queued" ? <ActionButton size="sm" disabled={!allowed} title={title} action={() => taskControl(id, "pause")} success="Task paused."><Pause className="size-3.5" />Pause</ActionButton> : null}
      {status === "paused" ? <ActionButton size="sm" disabled={!allowed} title={title} action={() => taskControl(id, "resume")} success="Task resumed."><Play className="size-3.5" />Resume</ActionButton> : null}
      {status === "queued" || status === "paused" ? <ActionButton size="sm" variant="ghost" disabled={!allowed} title={title} action={() => taskControl(id, "cancel")} success="Task cancelled."><X className="size-3.5" />Cancel</ActionButton> : null}
      {status === "failed" || status === "cancelled" ? <ActionButton size="sm" disabled={!allowed} title={title} action={() => taskControl(id, "retry")} success="Task re-queued."><RotateCcw className="size-3.5" />Retry</ActionButton> : null}
    </div>
  );
}

export function CampaignApproval({ campaignId, allowed }: { campaignId: string; allowed: boolean }) {
  const title = allowed ? undefined : "Your role cannot launch campaigns";
  return (
    <div className="flex items-center gap-1.5">
      <ActionButton size="sm" variant="primary" disabled={!allowed} title={title} action={() => approveCampaign(campaignId)} success="Campaign approved — agents are starting."><Check className="size-3.5" />Approve &amp; launch</ActionButton>
      <ActionButton size="sm" variant="ghost" disabled={!allowed} title={title} action={() => cancelCampaign(campaignId)} success="Campaign cancelled." confirm="Cancel this planned campaign?">Cancel</ActionButton>
    </div>
  );
}

export function CompleteTaskButton({ taskId, allowed }: { taskId: string; allowed: boolean }) {
  return (
    <ActionButton size="sm" disabled={!allowed} title={allowed ? "Mark as done" : "Your role cannot edit tasks"} action={() => completeTask(taskId)} success="Task completed.">
      <Check className="size-3.5" />Done
    </ActionButton>
  );
}

export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} title={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50", checked ? "border-accent bg-accent" : "bg-surface-2")}>
      <span className={cn("inline-block size-3.5 rounded-full transition-transform", checked ? "translate-x-[18px] bg-accent-fg" : "translate-x-0.5 bg-subtle")} />
    </button>
  );
}

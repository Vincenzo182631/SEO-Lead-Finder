"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Ban, FileDown, Loader2, RefreshCw, Send } from "lucide-react";
import { AutoRefresh, useAction } from "@/components/client";
import { Select, buttonClass, type ButtonVariant } from "@/components/ui";
import { PIPELINE_STAGES } from "@/lib/constants";
import { bulkLeads, moveLead, updateLead } from "@/server/actions";

const PRIORITIES = [["low", "Low"], ["normal", "Normal"], ["high", "High"], ["urgent", "Urgent"]] as const;
const NO_WRITE = "Your role cannot edit leads";

export function StageSelect({ leadId, stageKey, canWrite }: { leadId: string; stageKey: string; canWrite: boolean }) {
  const { pending, run } = useAction();
  return (
    <Select aria-label="Pipeline stage" value={stageKey} disabled={pending || !canWrite} title={canWrite ? undefined : NO_WRITE} className="h-8 w-auto min-w-40 text-xs"
      onChange={(e) => {
        const next = e.target.value;
        if (next === stageKey) return;
        if (next === "do_not_contact" && !window.confirm("Mark this lead Do Not Contact? Its email addresses are added to the suppression list and all scheduled follow-ups are cancelled.")) return;
        run(() => moveLead(leadId, next), { success: `Moved to ${PIPELINE_STAGES.find((s) => s.key === next)?.name ?? next}.` });
      }}>
      {PIPELINE_STAGES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
    </Select>
  );
}

export function PrioritySelect({ leadId, priority, canWrite }: { leadId: string; priority: string; canWrite: boolean }) {
  const { pending, run } = useAction();
  const known = PRIORITIES.some(([k]) => k === priority);
  return (
    <Select aria-label="Priority" value={priority} disabled={pending || !canWrite} title={canWrite ? undefined : NO_WRITE} className="h-8 w-auto min-w-28 text-xs"
      onChange={(e) => run(() => updateLead(leadId, { priority: e.target.value }), { success: "Priority updated." })}>
      {known ? null : <option value={priority}>{priority}</option>}
      {PRIORITIES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
    </Select>
  );
}

export function AssigneeSelect({ leadId, assignedTo, team, canWrite }: { leadId: string; assignedTo: string | null; team: Array<{ id: string; name: string }>; canWrite: boolean }) {
  const { pending, run } = useAction();
  return (
    <Select aria-label="Assignee" value={assignedTo ?? ""} disabled={pending || !canWrite} title={canWrite ? undefined : NO_WRITE} className="h-8 w-auto min-w-36 text-xs"
      onChange={(e) => run(() => updateLead(leadId, { assignedTo: e.target.value || null }), { success: e.target.value ? "Lead assigned." : "Lead unassigned." })}>
      <option value="">Unassigned</option>
      {team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
    </Select>
  );
}

/** Queues analysis or outreach preparation for this lead, then keeps the page fresh while agents work. */
export function QueueButton({ leadId, action, children, variant = "secondary", size = "md", canWrite, icon }: { leadId: string; action: "analyze" | "reanalyze" | "draft"; children: ReactNode; variant?: ButtonVariant; size?: "sm" | "md"; canWrite: boolean; icon?: ReactNode }) {
  const { pending, run } = useAction();
  const [watching, setWatching] = useState(false);
  useEffect(() => {
    if (!watching) return;
    const t = setTimeout(() => setWatching(false), 4 * 60_000);
    return () => clearTimeout(t);
  }, [watching]);
  return (
    <>
      <AutoRefresh seconds={5} active={watching} />
      <button type="button" disabled={pending || !canWrite} title={canWrite ? undefined : NO_WRITE} className={buttonClass(variant, size)}
        onClick={() => run(() => bulkLeads([leadId], action), { success: (r) => (r.ok ? r.message : "Queued."), onDone: () => setWatching(true) })}>
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : icon}
        {children}
      </button>
    </>
  );
}

export function LeadActions({ leadId, canWrite, isDnc }: { leadId: string; canWrite: boolean; isDnc: boolean }) {
  const { pending, run } = useAction();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <QueueButton leadId={leadId} action="reanalyze" canWrite={canWrite} size="sm" icon={<RefreshCw className="size-3.5" />}>Re-analyze</QueueButton>
      <QueueButton leadId={leadId} action="draft" canWrite={canWrite && !isDnc} size="sm" variant="primary" icon={<Send className="size-3.5" />}>Prepare outreach</QueueButton>
      <a href={`/api/reports/${leadId}/pdf`} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}><FileDown className="size-3.5" />Download PDF report</a>
      <button type="button" disabled={pending || !canWrite || isDnc} title={isDnc ? "Already marked Do Not Contact" : canWrite ? undefined : NO_WRITE} className={buttonClass("danger", "sm")}
        onClick={() => {
          if (!window.confirm("Mark this lead Do Not Contact? Its email addresses are added to the suppression list and all scheduled follow-ups are cancelled.")) return;
          run(() => moveLead(leadId, "do_not_contact"), { success: "Lead marked Do Not Contact." });
        }}>
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Ban className="size-3.5" />}
        Do Not Contact
      </button>
    </div>
  );
}

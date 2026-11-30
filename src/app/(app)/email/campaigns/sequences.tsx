"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ActionButton, useAction } from "@/components/client";
import { Button, Card, CardBody, CardHeader, Field, Input, Select, StatusBadge } from "@/components/ui";
import { cn } from "@/lib/utils";
import { saveEmailCampaign } from "@/server/actions";
import { restoreDefaultSequence } from "./actions";

export interface SequenceStep { step: string; label: string; day: number; enabled: boolean }
export interface SequenceView { id: string; name: string; status: string; approvalMode: string; dailyLimit: number; steps: SequenceStep[] }

const MODES = [
  { key: "require_approval", title: "Require approval for every email", badge: "Recommended", text: "Every email, including each follow-up, waits in the approval queue until a person approves it." },
  { key: "auto_send_followups", title: "Auto-send follow-ups", badge: null, text: "The first email needs approval. Once a person has approved it, later follow-ups in that same conversation send automatically on schedule." },
  { key: "auto_send_all", title: "Auto-send everything", badge: null, text: "Only applies when the workspace is in Autonomous mode, and only to contacts marked eligible. In any other mode, emails still wait for approval." },
];

export function RestoreSequenceButton({ disabled }: { disabled?: boolean }) {
  return <ActionButton variant="primary" disabled={disabled} title={disabled ? "Only owners and admins can restore the sequence" : undefined} action={() => restoreDefaultSequence()} success="Default sequence restored.">Restore default sequence</ActionButton>;
}

export function SequenceEditor({ sequence, canManage }: { sequence: SequenceView; canManage: boolean }) {
  const { pending, run } = useAction();
  const [name, setName] = useState(sequence.name);
  const [status, setStatus] = useState(sequence.status);
  const [mode, setMode] = useState(sequence.approvalMode);
  const [dailyLimit, setDailyLimit] = useState(String(sequence.dailyLimit));
  const [steps, setSteps] = useState(sequence.steps);
  const patch = (i: number, p: Partial<SequenceStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => saveEmailCampaign({
      id: sequence.id, name, approvalMode: mode, dailyLimit: Number(dailyLimit) || 30, status,
      sequence: steps.map((s) => (s.step === "initial" ? { ...s, day: 0, enabled: true } : { ...s, day: Number(s.day) || 0 })),
    }), { success: "Sequence saved." });
  };

  return (
    <Card>
      <CardHeader title={sequence.name} description="Timing is counted in days after the first email is sent." action={<StatusBadge status={sequence.status} />} />
      <CardBody>
        <form onSubmit={save} className="space-y-5">
          <fieldset disabled={!canManage} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
              <Field label="Daily limit" hint="Emails per day for this sequence (1 to 500)."><Input type="number" min={1} max={500} value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} /></Field>
              <Field label="Status" hint="Paused sequences prepare and send nothing.">
                <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  {status !== "active" && status !== "paused" ? <option value={status}>{status}</option> : null}
                </Select>
              </Field>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-muted">Steps</div>
              <ul className="divide-y rounded-lg border">
                {steps.map((s, i) => {
                  const fixed = s.step === "initial";
                  return (
                    <li key={s.step} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className={cn("text-sm font-medium", s.enabled ? "text-fg" : "text-subtle")}>{s.label}</div>
                        <div className="text-xs text-subtle">{fixed ? "Always sent first, on day 0." : s.step === "re_engage" ? "Optional. Off unless you enable it." : "Skipped when disabled."}</div>
                      </div>
                      <div className="flex items-center gap-4">
                        <label className="flex items-center gap-2 text-xs text-muted">
                          Day
                          <Input type="number" min={0} className="w-20 tabular-nums" value={fixed ? 0 : s.day} disabled={fixed} onChange={(e) => patch(i, { day: Number(e.target.value) })} aria-label={`${s.label} day offset`} />
                        </label>
                        <label className="flex items-center gap-2 text-xs text-muted">
                          <input type="checkbox" role="switch" className="size-4 accent-[var(--accent)]" checked={fixed ? true : s.enabled} disabled={fixed} onChange={(e) => patch(i, { enabled: e.target.checked })} aria-label={`${s.label} enabled`} />
                          {fixed || s.enabled ? "Enabled" : "Disabled"}
                        </label>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs text-muted">The sequence stops immediately on any reply, opt-out or bounce, whatever the approval mode.</p>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-muted">Approval mode</div>
              <div className="grid gap-2 lg:grid-cols-3">
                {MODES.map((m) => (
                  <label key={m.key} className={cn("flex cursor-pointer gap-3 rounded-lg border p-3.5 transition-colors", mode === m.key ? "border-accent bg-accent-soft" : "hover:bg-surface-2")}>
                    <input type="radio" name={`mode-${sequence.id}`} className="mt-0.5 size-4 accent-[var(--accent)]" checked={mode === m.key} onChange={() => setMode(m.key)} />
                    <span>
                      <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">{m.title}{m.badge ? <span className="text-[11px] font-medium text-accent">{m.badge}</span> : null}</span>
                      <span className="mt-1 block text-xs leading-relaxed text-muted">{m.text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </fieldset>
          <div className="flex items-center justify-end gap-3">
            {!canManage ? <span className="text-xs text-subtle">Only owners and admins can change sequences.</span> : null}
            <Button type="submit" variant="primary" disabled={pending || !canManage}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save sequence</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

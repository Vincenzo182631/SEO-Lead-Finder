"use client";

import { useState } from "react";
import { History, Loader2 } from "lucide-react";
import { Modal, useAction } from "@/components/client";
import { Badge, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { activatePrompt, savePrompt, updateAgent } from "@/server/actions";
import { Switch } from "../_components/controls";

export interface PromptVersion { id: string; version: number; content: string; isActive: boolean; notes: string | null; createdAt: Date }
interface ModelOption { id: string; name: string; tier: string }

const EFFORTS = ["low", "medium", "high"];

export function AgentSettings({ agentKey, name, model, effort, enabled, models, canEdit }: { agentKey: string; name: string; model: string; effort: string; enabled: boolean; models: ModelOption[]; canEdit: boolean }) {
  const { pending, run } = useAction();
  const known = models.some((m) => m.id === model);
  const reason = canEdit ? undefined : "Only owners and admins can configure agents";
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
      <Field label="Model">
        <Select value={model} disabled={!canEdit || pending} title={reason} onChange={(e) => run(() => updateAgent(agentKey, { model: e.target.value }), { success: `${name} model updated.` })}>
          {known ? null : <option value={model}>{model}</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.name} — {m.tier}</option>)}
        </Select>
      </Field>
      <Field label="Effort">
        <Select value={effort} disabled={!canEdit || pending} title={reason} className="capitalize" onChange={(e) => run(() => updateAgent(agentKey, { effort: e.target.value }), { success: `${name} effort updated.` })}>
          {EFFORTS.includes(effort) ? null : <option value={effort}>{effort}</option>}
          {EFFORTS.map((x) => <option key={x} value={x}>{x}</option>)}
        </Select>
      </Field>
      <div className="flex h-9 items-center gap-2 text-sm text-muted">
        <Switch checked={enabled} disabled={!canEdit || pending} label={reason ?? (enabled ? `Disable ${name}` : `Enable ${name}`)}
          onChange={(next) => run(() => updateAgent(agentKey, { enabled: next }), { success: next ? `${name} enabled.` : `${name} disabled — its tasks will not run.` })} />
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : enabled ? "Enabled" : "Disabled"}
      </div>
    </div>
  );
}

export function PromptManager({ agentKey, name, prompts, canEdit }: { agentKey: string; name: string; prompts: PromptVersion[]; canEdit: boolean }) {
  const active = prompts.find((p) => p.isActive) ?? null;
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState(active?.content ?? "");
  const [notes, setNotes] = useState("");
  const [viewing, setViewing] = useState<string | null>(null);
  const { pending, run } = useAction();

  const show = () => { setContent(active?.content ?? ""); setNotes(""); setViewing(null); setOpen(true); };
  const dirty = content.trim() !== (active?.content ?? "").trim();
  const tooShort = content.trim().length < 40;

  return (
    <>
      <Button size="sm" onClick={show}><History className="size-3.5" />Prompt{active ? ` · v${active.version}` : ""}</Button>
      <Modal open={open} onClose={() => setOpen(false)} wide title={`${name} — prompt`}
        description="Saving creates a new version and makes it active. Earlier versions are kept and can be re-activated at any time.">
        <div className="space-y-4">
          {!canEdit ? <p className="rounded-lg border bg-surface-2/60 px-3 py-2 text-xs text-muted">Read-only: only owners and admins can change prompts.</p> : null}
          {!active ? <p className="rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-xs text-warning">No prompt version is active for this agent. Save one below or activate an earlier version.</p> : null}
          <Field label={active ? `Active prompt (version ${active.version})` : "Prompt"} hint={`${content.trim().length.toLocaleString()} characters · minimum 40`}>
            <Textarea value={content} onChange={(e) => setContent(e.target.value)} readOnly={!canEdit} rows={14} className="font-mono text-xs" spellCheck={false} />
          </Field>
          {canEdit ? (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Change note" className="min-w-56 flex-1"><Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} placeholder="What changed and why" /></Field>
              <Button variant="primary" disabled={pending || !dirty || tooShort} title={!dirty ? "No changes to save" : tooShort ? "Prompt is too short" : undefined}
                onClick={() => run(() => savePrompt(agentKey, content, notes), { success: "Saved as a new active version.", onDone: () => setNotes("") })}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : null}Save as new version
              </Button>
            </div>
          ) : null}

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Version history</h3>
            {prompts.length ? (
              <ul className="divide-y rounded-lg border">
                {prompts.map((p) => (
                  <li key={p.id} className="px-3 py-2.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="font-medium tabular-nums text-fg">v{p.version}</span>
                        {p.isActive ? <Badge tone="success">Active</Badge> : null}
                        <span className="text-xs text-muted">{formatDate(p.createdAt, true)}</span>
                        <span className="text-xs text-subtle">{p.notes ?? "No change note"}</span>
                      </div>
                      <div className="flex gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => setViewing(viewing === p.id ? null : p.id)}>{viewing === p.id ? "Hide" : "View"}</Button>
                        {canEdit ? <Button size="sm" variant="ghost" onClick={() => setContent(p.content)} title="Copy this version into the editor above">Load in editor</Button> : null}
                        {canEdit && !p.isActive ? <Button size="sm" disabled={pending} onClick={() => run(() => activatePrompt(p.id), { success: `Version ${p.version} is now active.`, onDone: () => setContent(p.content) })}>Activate</Button> : null}
                      </div>
                    </div>
                    {viewing === p.id ? <pre className="scroll-thin mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 font-mono text-xs leading-relaxed text-muted">{p.content}</pre> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-subtle">No versions saved yet. Saving the prompt above creates version 1.</p>}
          </div>
        </div>
      </Modal>
    </>
  );
}

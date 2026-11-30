"use client";

import Link from "next/link";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ActionButton, CopyButton, useAction } from "@/components/client";
import { Badge, Button, Card, DataBadge, Field, Input, Notice, ScorePill, Textarea, type Tone } from "@/components/ui";
import { timeAgo, titleCase } from "@/lib/utils";
import { approveMessages, discardMessage, regenerateDraft, scheduleMessage, updateDraft } from "@/server/actions";
import { STEP_LABELS } from "./labels";

export interface DraftVariants {
  altSubjects?: string[]; shortVersion?: string;
  followUp?: { subject: string; body: string }; finalFollowUp?: { subject: string; body: string };
  linkedinMessage?: string; observations?: Array<{ id: string; evidence: string }>;
  eligibility?: string; eligibilityReason?: string | null;
}
export interface DraftView {
  id: string; leadId: string; name: string; place: string; leadScore: number | null; step: string; to: string;
  hasContact: boolean; eligibility: string | null; eligibilityReason: string | null;
  generatedBy: string; subject: string; body: string; variants: DraftVariants | null; createdAt: Date;
}
type Edit = { subject: string; body: string };
type Res = { ok: true; approved: number; blocked: Array<{ id: string; reason: string }> } | { ok: false; error: string };

const ELIGIBILITY_TONE: Record<string, Tone> = { eligible: "success", needs_review: "warning", ineligible: "danger" };
const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

export function ApprovalQueue({ drafts, canApprove, footer, footerComplete }: { drafts: DraftView[]; canApprove: boolean; footer: string; footerComplete: boolean }) {
  const { pending, run } = useAction();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [blocked, setBlocked] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<{ approved: number; blocked: number } | null>(null);

  const byId = new Map(drafts.map((d) => [d.id, d]));
  const value = (d: DraftView): Edit => edits[d.id] ?? { subject: d.subject, body: d.body };
  const dirty = (d: DraftView) => { const v = value(d); return v.subject !== d.subject || v.body !== d.body; };
  const visible = [...selected].filter((id) => byId.has(id));
  const allSelected = drafts.length > 0 && visible.length === drafts.length;

  /** Saves any unsaved edits first, so what is approved is exactly what the reviewer sees. */
  const saveThenApprove = async (ids: string[]): Promise<Res> => {
    for (const id of ids) {
      const d = byId.get(id);
      if (!d || !dirty(d)) continue;
      const s = await updateDraft(id, value(d));
      if (!s.ok) return { ok: false, error: `${d.name}: ${s.error}` };
    }
    return approveMessages(ids);
  };
  const record = (ids: string[], r: { approved: number; blocked: Array<{ id: string; reason: string }> }) => {
    setBlocked((b) => { const n = { ...b }; for (const id of ids) delete n[id]; for (const x of r.blocked) n[x.id] = x.reason; return n; });
    setSummary({ approved: r.approved, blocked: r.blocked.length });
    setSelected((s) => { const n = new Set(s); for (const id of ids) if (!r.blocked.some((x) => x.id === id)) n.delete(id); return n; });
  };
  const approve = (ids: string[]) => run(() => saveThenApprove(ids), {
    success: (r) => !r.ok ? "" : `${r.approved} email${r.approved === 1 ? "" : "s"} approved and queued to send${r.blocked.length ? `, ${r.blocked.length} blocked` : ""}.`,
    onDone: (r) => { if (r.ok) record(ids, r); },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-surface px-4 py-3">
        <label className="flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={allSelected} onChange={(e) => setSelected(e.target.checked ? new Set(drafts.map((d) => d.id)) : new Set())} />
          {visible.length ? `${visible.length} selected` : `Select all ${drafts.length}`}
        </label>
        <div className="flex items-center gap-3">
          {!canApprove ? <span className="text-xs text-subtle">Your role can read drafts but not approve them.</span> : null}
          <Button variant="primary" disabled={pending || !canApprove || !visible.length} onClick={() => approve(visible)}>
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Approve selected
          </Button>
        </div>
      </div>

      {summary ? (
        <Notice tone={summary.blocked ? "warning" : "success"} title={`${summary.approved} approved${summary.blocked ? `, ${summary.blocked} blocked` : ""}`}>
          {summary.blocked ? "Blocked drafts were not sent. The reason is shown on each one below." : "Approved emails are sent within your daily limit and the minimum gap between sends. Track them under Scheduled."}
        </Notice>
      ) : null}
      {!footerComplete ? (
        <Notice tone="warning" title="Sender identity is incomplete" action={<Link href="/settings" className="shrink-0 text-xs font-medium underline">Open settings</Link>}>
          Approval is blocked until your sender name and physical postal address are set. Both appear in the footer of every email.
        </Notice>
      ) : null}

      {drafts.map((d) => (
        <DraftCard key={d.id} draft={d} value={value(d)} dirty={dirty(d)} canApprove={canApprove} busy={pending} footer={footer}
          selected={selected.has(d.id)} blockedReason={blocked[d.id] ?? null}
          onSelect={(on) => setSelected((s) => { const n = new Set(s); if (on) n.add(d.id); else n.delete(d.id); return n; })}
          onChange={(p) => setEdits((e) => ({ ...e, [d.id]: { ...value(d), ...p } }))} onApprove={() => approve([d.id])} />
      ))}
    </div>
  );
}

function DraftCard({ draft: d, value, dirty, canApprove, busy, footer, selected, blockedReason, onSelect, onChange, onApprove }: {
  draft: DraftView; value: Edit; dirty: boolean; canApprove: boolean; busy: boolean; footer: string; selected: boolean; blockedReason: string | null;
  onSelect: (on: boolean) => void; onChange: (p: Partial<Edit>) => void; onApprove: () => void;
}) {
  const { pending, run } = useAction();
  const [when, setWhen] = useState("");
  const v = d.variants;
  const notEligible = d.hasContact && d.eligibility !== "eligible";

  const save = () => run(() => updateDraft(d.id, value), { success: "Draft saved." });
  const schedule = () => {
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) return;
    run(async () => {
      if (dirty) { const s = await updateDraft(d.id, value); if (!s.ok) return s; }
      return scheduleMessage(d.id, at.toISOString());
    }, { success: `Approved and scheduled for ${at.toLocaleString()}.` });
  };

  return (
    <Card className={selected ? "border-accent" : undefined}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-3.5">
        <div className="flex min-w-0 items-start gap-3">
          <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select draft for ${d.name}`} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/leads/${d.leadId}?tab=outreach`} className="text-sm font-semibold text-fg hover:text-accent hover:underline">{d.name}</Link>
              <span className="text-xs text-subtle">{d.place}</span>
              <ScorePill value={d.leadScore} kind="lead" />
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
              <Badge>{STEP_LABELS[d.step] ?? titleCase(d.step)}</Badge>
              <DataBadge status={d.generatedBy} />
              <span>To {d.to}</span>
              {d.hasContact
                ? <Badge tone={ELIGIBILITY_TONE[d.eligibility ?? ""] ?? "neutral"} title={d.eligibilityReason ?? undefined}>{titleCase(d.eligibility ?? "unknown")}</Badge>
                : <Badge title="This conversation has no linked contact record, so no eligibility review is recorded.">No contact record</Badge>}
              <span className="text-subtle">Drafted {timeAgo(d.createdAt)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4 p-5">
        {blockedReason ? <Notice tone="danger" title="Not approved">{blockedReason}</Notice> : null}
        {notEligible ? (
          <Notice tone="warning" title={`Contact is ${titleCase(d.eligibility ?? "not reviewed").toLowerCase()}`} action={<Link href={`/leads/${d.leadId}?tab=outreach`} className="shrink-0 text-xs font-medium underline">Review contact</Link>}>
            {d.eligibilityReason ? `${d.eligibilityReason} ` : ""}Approval is blocked until this contact is reviewed and marked eligible on the lead page.
          </Notice>
        ) : d.eligibilityReason ? <p className="text-xs text-subtle">Eligibility: {d.eligibilityReason}</p> : null}

        <fieldset disabled={!canApprove} className="space-y-3">
          <Field label="Subject"><Input value={value.subject} onChange={(e) => onChange({ subject: e.target.value })} /></Field>
          <Field label="Body"><Textarea value={value.body} onChange={(e) => onChange({ body: e.target.value })} rows={Math.min(18, Math.max(8, value.body.split("\n").length + 2))} /></Field>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-subtle">
          <span className="tabular-nums">{words(value.body)} words{dirty ? " · unsaved changes (saved automatically when you approve)" : ""}</span>
          <Button size="sm" disabled={!canApprove || !dirty || pending} onClick={save}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save</Button>
        </div>

        <details className="rounded-lg border">
          <summary className="cursor-pointer px-3.5 py-2.5 text-xs font-medium text-muted hover:text-fg">Footer added automatically when sent</summary>
          <div className="border-t px-3.5 py-3">
            <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-muted">{footer}</pre>
            <p className="mt-2 text-xs text-subtle">Your signature, sender name, company, postal address and a working unsubscribe link are appended to every email. Edit them under Settings.</p>
          </div>
        </details>

        {v ? (
          <details className="rounded-lg border">
            <summary className="cursor-pointer px-3.5 py-2.5 text-xs font-medium text-muted hover:text-fg">Alternatives and evidence used</summary>
            <div className="space-y-4 border-t px-3.5 py-3 text-sm">
              {v.altSubjects?.length ? (
                <section>
                  <h4 className="text-xs font-medium text-muted">Alternative subjects</h4>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {v.altSubjects.map((s) => <Button key={s} size="sm" disabled={!canApprove} onClick={() => onChange({ subject: s })} title="Use this subject">{s}</Button>)}
                  </div>
                </section>
              ) : null}
              {v.shortVersion ? (
                <section>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-medium text-muted">Short version <span className="tabular-nums text-subtle">({words(v.shortVersion)} words)</span></h4>
                    <Button size="sm" disabled={!canApprove} onClick={() => onChange({ body: v.shortVersion! })}>Use short version</Button>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-muted">{v.shortVersion}</p>
                </section>
              ) : null}
              {[["Planned follow-up", v.followUp] as const, ["Planned final follow-up", v.finalFollowUp] as const].map(([label, m]) => m?.body ? (
                <section key={label}>
                  <h4 className="text-xs font-medium text-muted">{label}</h4>
                  <p className="mt-1 text-xs text-subtle">Subject: {m.subject}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted">{m.body}</p>
                </section>
              ) : null)}
              {v.linkedinMessage ? (
                <section>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-medium text-muted">LinkedIn message</h4>
                    <CopyButton text={v.linkedinMessage} />
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted">{v.linkedinMessage}</p>
                  <p className="mt-1 text-xs text-subtle">Not sent by Lead Engine. Copy it if you want to reach out by hand.</p>
                </section>
              ) : null}
              <section>
                <h4 className="text-xs font-medium text-muted">Evidence used</h4>
                {v.observations?.length ? (
                  <ul className="mt-1.5 space-y-1.5">
                    {v.observations.map((o) => <li key={o.id} className="flex gap-2 text-sm text-muted"><Badge className="shrink-0 self-start">{o.id}</Badge><span>{o.evidence}</span></li>)}
                  </ul>
                ) : <p className="mt-1 text-sm text-muted">No audit observations are recorded for this draft. Check any specific claim against the lead page before approving.</p>}
                <p className="mt-1.5 text-xs text-subtle">Every claim in the email should trace back to one of these findings. If something is not listed here, verify or remove it.</p>
              </section>
            </div>
          </details>
        ) : null}

        <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton size="sm" disabled={!canApprove} action={() => regenerateDraft(d.leadId)} success="A new draft is being written. It will replace this one shortly." confirm="Regenerate this draft? Your edits to the current one will be lost.">Regenerate</ActionButton>
            <ActionButton size="sm" variant="danger" disabled={!canApprove} action={() => discardMessage(d.id)} success="Draft discarded." confirm={`Discard the draft for ${d.name}? Nothing will be sent.`}>Discard</ActionButton>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex items-center gap-2 text-xs text-muted">
              Schedule…
              <Input type="datetime-local" className="h-8 w-52 text-xs" value={when} onChange={(e) => setWhen(e.target.value)} disabled={!canApprove} aria-label="Send time" />
            </label>
            <Button size="sm" disabled={!canApprove || !when || pending || busy} onClick={schedule} title="Approves the email and sends it at the chosen time">Approve & schedule</Button>
            <Button size="sm" variant="primary" disabled={!canApprove || pending || busy} onClick={onApprove}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : null}Approve & send</Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

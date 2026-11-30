"use client";

import { useState } from "react";
import { CalendarClock, Loader2, RotateCw, Send, Trash2 } from "lucide-react";
import { CopyButton, useAction, useToast } from "@/components/client";
import { Badge, Button, Field, Input, Notice, Textarea, type Tone } from "@/components/ui";
import { approveMessages, discardMessage, followUpControl, logReply, regenerateDraft, scheduleMessage, updateDraft } from "@/server/actions";
import { INTENT_LABELS } from "./labels";

const NO_OUTREACH = "Your role cannot approve outreach";
const ELIGIBILITY: Record<string, [string, Tone]> = { eligible: ["Eligible for outreach", "success"], needs_review: ["Needs eligibility review", "warning"], ineligible: ["Ineligible", "danger"] };

export interface DraftVariants {
  altSubjects?: string[]; shortVersion?: string; followUp?: { subject?: string; body?: string }; finalFollowUp?: { subject?: string; body?: string }; linkedinMessage?: string;
  observations?: Array<{ id: string; evidence?: string }>; eligibility?: string; eligibilityReason?: string | null;
}

function Variant({ title, subject, body }: { title: string; subject?: string; body?: string }) {
  if (!body?.trim()) return null;
  return (
    <details className="rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{title}</summary>
      <div className="space-y-1.5 border-t px-3 py-2.5 text-sm">
        {subject ? <div className="text-xs text-muted">Subject: <span className="text-fg">{subject}</span></div> : null}
        <p className="whitespace-pre-line break-words leading-relaxed">{body}</p>
        <div className="flex justify-end"><CopyButton text={subject ? `${subject}\n\n${body}` : body} /></div>
      </div>
    </details>
  );
}

export function DraftEditor({ messageId, leadId, subject, body, variants, canOutreach, failed }: { messageId: string; leadId: string; subject: string; body: string; variants: DraftVariants | null; canOutreach: boolean; failed: boolean }) {
  const [s, setS] = useState(subject);
  const [b, setB] = useState(body);
  const [when, setWhen] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const { pending, run } = useAction();
  const toast = useToast();
  const dirty = s !== subject || b !== body;
  const v = variants ?? {};
  const alt = (v.altSubjects ?? []).filter((x) => typeof x === "string" && x.trim());
  const [eLabel, eTone] = ELIGIBILITY[v.eligibility ?? ""] ?? [null, "neutral" as Tone];
  const words = b.trim() ? b.trim().split(/\s+/).length : 0;
  // Approving or scheduling always sends what is on screen, so unsaved edits are saved first.
  const saveFirst = async () => (dirty ? updateDraft(messageId, { subject: s, body: b }) : ({ ok: true } as const));

  return (
    <div className="space-y-3">
      <Field label="Subject"><Input value={s} disabled={!canOutreach} onChange={(e) => setS(e.target.value)} /></Field>
      {alt.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span>Alternative subjects</span>
          {alt.map((a, i) => (
            <button key={i} type="button" disabled={!canOutreach} onClick={() => setS(a)} title="Use this subject" className="rounded-full border bg-surface px-2 py-0.5 text-left text-fg transition-colors hover:bg-surface-2 disabled:opacity-50">
              {a} <span className="text-accent">use</span>
            </button>
          ))}
        </div>
      ) : null}
      <Field label="Body" hint={`${words} words${dirty ? " · unsaved changes" : ""}. Your signature, postal address and unsubscribe link are added when the email is sent.`}>
        <Textarea value={b} disabled={!canOutreach} onChange={(e) => setB(e.target.value)} className="min-h-48" />
      </Field>

      {blocked ? <Notice tone="danger" title="Not sent — blocked by a compliance check">{blocked}</Notice> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={pending || !canOutreach} title={canOutreach ? undefined : NO_OUTREACH}
          onClick={() => {
            if (!window.confirm("Approve this email and queue it to send now?")) return;
            setBlocked(null);
            run(async () => { const saved = await saveFirst(); return saved.ok ? approveMessages([messageId]) : saved; }, {
              onDone: (r) => {
                if (!("blocked" in r)) return;
                if (r.blocked.length) { setBlocked(r.blocked[0].reason); toast(r.blocked[0].reason, "error"); }
                else toast("Approved — the email is queued to send.");
              },
            });
          }}>
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}{failed ? "Approve & retry" : "Approve & send"}
        </Button>
        <Button disabled={pending || !canOutreach || !dirty} onClick={() => run(() => updateDraft(messageId, { subject: s, body: b }), { success: "Draft saved." })}>Save edits</Button>
        <Button disabled={pending || !canOutreach} onClick={() => setScheduling((x) => !x)}><CalendarClock className="size-3.5" />Schedule…</Button>
        <Button disabled={pending || !canOutreach} title="Have the email agent write a fresh draft from the current strategy"
          onClick={() => { if (window.confirm("Regenerate this draft? The email agent writes a new version; your edits to this one are not kept.")) run(() => regenerateDraft(leadId), { success: "A new draft is being written." }); }}>
          <RotateCw className="size-3.5" />Regenerate
        </Button>
        <Button variant="danger" disabled={pending || !canOutreach}
          onClick={() => { if (window.confirm("Discard this draft? It will not be sent.")) run(() => discardMessage(messageId), { success: "Draft discarded." }); }}>
          <Trash2 className="size-3.5" />Discard
        </Button>
      </div>

      {scheduling ? (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-surface-2/50 p-3">
          <Field label="Send at (your local time)" className="min-w-56"><Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          <Button variant="primary" disabled={pending || !when || !canOutreach}
            onClick={() => {
              setBlocked(null);
              run(async () => { const saved = await saveFirst(); return saved.ok ? scheduleMessage(messageId, new Date(when).toISOString()) : saved; }, { success: "Approved and scheduled.", onDone: () => setScheduling(false) });
            }}>
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Approve & schedule
          </Button>
          <p className="basis-full text-xs text-subtle">Scheduling approves the email. The same compliance checks apply as for sending now.</p>
        </div>
      ) : null}

      <div className="space-y-2 border-t pt-3">
        <div className="text-xs font-medium text-muted">What this draft relies on</div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">Recipient</span>
          {eLabel ? <Badge tone={eTone}>{eLabel}</Badge> : <Badge>Eligibility not recorded</Badge>}
          {v.eligibilityReason ? <span className="break-words text-subtle">{v.eligibilityReason}</span> : null}
        </div>
        {v.observations?.length ? (
          <ul className="divide-y rounded-lg border">
            {v.observations.map((o) => (
              <li key={o.id} className="flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-start sm:gap-3">
                <code className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">{o.id}</code>
                <span className="break-words text-muted">{o.evidence ?? "—"}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-subtle">No audit observations were recorded for this draft. Check every claim in the email before approving.</p>}
        <div className="grid gap-2 md:grid-cols-2">
          <Variant title="Short version" body={v.shortVersion} />
          <Variant title="Follow-up (day 3)" subject={v.followUp?.subject} body={v.followUp?.body} />
          <Variant title="Final follow-up" subject={v.finalFollowUp?.subject} body={v.finalFollowUp?.body} />
          <Variant title="LinkedIn message" body={v.linkedinMessage} />
        </div>
      </div>
    </div>
  );
}

export function ReplyLogger({ threadId, canOutreach }: { threadId: string; canOutreach: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [intent, setIntent] = useState<string | null>(null);
  const { pending, run } = useAction();
  return (
    <div className="space-y-2">
      {intent ? <Notice tone="info" title={`Reply logged — classified as “${INTENT_LABELS[intent] ?? intent.replace(/_/g, " ")}”`}>The pipeline stage and follow-up schedule were updated to match.</Notice> : null}
      {open ? (
        <div className="space-y-2">
          <Textarea aria-label="Reply text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the prospect's reply here. It is classified and the lead is updated accordingly." className="min-h-28" />
          <div className="flex justify-end gap-2">
            <Button size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" disabled={pending || !text.trim()} onClick={() => run(() => logReply(threadId, text), { onDone: (r) => { if (r.ok) { setIntent(r.intent); setText(""); setOpen(false); } } })}>
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Log reply
            </Button>
          </div>
        </div>
      ) : (
        <Button size="sm" disabled={!canOutreach} title={canOutreach ? "For replies received outside the connected inbox (phone, another mailbox)" : NO_OUTREACH} onClick={() => { setIntent(null); setOpen(true); }}>Log a reply manually</Button>
      )}
    </div>
  );
}

export function FollowUpControls({ id, status, canOutreach }: { id: string; status: string; canOutreach: boolean }) {
  const [editing, setEditing] = useState(false);
  const [when, setWhen] = useState("");
  const { pending, run } = useAction();
  if (status !== "scheduled" && status !== "drafted") return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {editing ? (
        <>
          <Input type="datetime-local" aria-label="New due time" value={when} onChange={(e) => setWhen(e.target.value)} className="h-7 w-auto text-xs" />
          <Button size="sm" variant="primary" disabled={pending || !when} onClick={() => run(() => followUpControl(id, "reschedule", new Date(when).toISOString()), { success: "Follow-up rescheduled.", onDone: () => setEditing(false) })}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
        </>
      ) : (
        <>
          {status === "scheduled" ? <Button size="sm" disabled={pending || !canOutreach} title={canOutreach ? "Make this follow-up due immediately so the agent drafts it on its next run" : NO_OUTREACH} onClick={() => run(() => followUpControl(id, "now"), { success: "Follow-up is due now — a draft will be prepared for approval." })}>Prepare now</Button> : null}
          {status === "scheduled" ? <Button size="sm" disabled={pending || !canOutreach} onClick={() => setEditing(true)}>Reschedule</Button> : null}
          <Button size="sm" variant="ghost" disabled={pending || !canOutreach} onClick={() => { if (window.confirm("Cancel this follow-up?")) run(() => followUpControl(id, "cancel"), { success: "Follow-up cancelled." }); }}>Cancel</Button>
        </>
      )}
    </div>
  );
}

export function RegenerateButton({ leadId, canOutreach }: { leadId: string; canOutreach: boolean }) {
  const { pending, run } = useAction();
  return (
    <Button size="sm" disabled={pending || !canOutreach} title={canOutreach ? undefined : NO_OUTREACH} onClick={() => run(() => regenerateDraft(leadId), { success: "A new draft is being written." })}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCw className="size-3.5" />}Regenerate draft
    </Button>
  );
}

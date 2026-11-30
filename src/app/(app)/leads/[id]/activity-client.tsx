"use client";

import { useState } from "react";
import { Loader2, Pencil, Plus } from "lucide-react";
import { Modal, useAction } from "@/components/client";
import { Button, Field, Input, Markdown, Select, Textarea } from "@/components/ui";
import { SERVICES } from "@/lib/constants";
import { addNote, addTask, completeTask, logMeeting, saveDeal, saveProposal } from "@/server/actions";
import { toLocalInput } from "./labels";

const NO_WRITE = "Your role cannot edit leads";
const Spinner = ({ on }: { on: boolean }) => (on ? <Loader2 className="size-3.5 animate-spin" /> : null);
const dollars = (cents: number | null | undefined) => (cents == null ? "" : String(cents / 100));
/** Dollars typed by a person → integer cents; null when blank or not a number. */
const toCents = (v: string): number | null => {
  const n = Number(v.replace(/[$,\s]/g, ""));
  return v.trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

export function NoteForm({ leadId, canWrite }: { leadId: string; canWrite: boolean }) {
  const [text, setText] = useState("");
  const { pending, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => addNote(leadId, text), { success: "Note added to the timeline.", onDone: () => setText("") }); }}>
      <Textarea aria-label="Note" value={text} disabled={!canWrite} title={canWrite ? undefined : NO_WRITE} onChange={(e) => setText(e.target.value)} placeholder="Add a note to the timeline…" className="min-h-20" />
      <div className="flex justify-end"><Button type="submit" size="sm" variant="primary" disabled={pending || !text.trim() || !canWrite}><Spinner on={pending} />Add note</Button></div>
    </form>
  );
}

export function MeetingForm({ leadId, canWrite }: { leadId: string; canWrite: boolean }) {
  const [date, setDate] = useState("");
  const [notes, setNotes] = useState("");
  const { pending, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => logMeeting(leadId, notes, date), { success: "Meeting logged — lead moved to Meeting Scheduled.", onDone: () => { setDate(""); setNotes(""); } }); }}>
      <Field label="Meeting date"><Input type="date" required value={date} disabled={!canWrite} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Notes"><Textarea value={notes} disabled={!canWrite} onChange={(e) => setNotes(e.target.value)} placeholder="Who attended, what was discussed, agreed next steps…" className="min-h-20" /></Field>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-subtle">Logging a meeting moves the lead to Meeting Scheduled.</span>
        <Button type="submit" size="sm" variant="primary" disabled={pending || !date || !canWrite} title={canWrite ? undefined : NO_WRITE}><Spinner on={pending} />Log meeting</Button>
      </div>
    </form>
  );
}

export function TaskForm({ leadId, team, canWrite }: { leadId: string; team: Array<{ id: string; name: string }>; canWrite: boolean }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [who, setWho] = useState("");
  const { pending, run } = useAction();
  return (
    <form className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]" onSubmit={(e) => {
      e.preventDefault();
      run(() => addTask({ leadId, title, dueAt: due ? new Date(`${due}T09:00:00`).toISOString() : undefined, assignedTo: who || null }), { success: "Task added.", onDone: () => { setTitle(""); setDue(""); } });
    }}>
      <Input aria-label="Task title" value={title} disabled={!canWrite} onChange={(e) => setTitle(e.target.value)} placeholder="Call the owner, send case study…" />
      <Input aria-label="Due date" type="date" value={due} disabled={!canWrite} onChange={(e) => setDue(e.target.value)} className="sm:w-40" />
      <Select aria-label="Assign to" value={who} disabled={!canWrite} onChange={(e) => setWho(e.target.value)} className="sm:w-40">
        <option value="">Unassigned</option>
        {team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </Select>
      <Button type="submit" variant="primary" disabled={pending || !title.trim() || !canWrite} title={canWrite ? undefined : NO_WRITE}><Spinner on={pending} /><Plus className="size-3.5" />Add task</Button>
    </form>
  );
}

export function TaskToggle({ taskId, done, canWrite, label }: { taskId: string; done: boolean; canWrite: boolean; label: string }) {
  const { pending, run } = useAction();
  return (
    <input type="checkbox" aria-label={done ? `Reopen: ${label}` : `Complete: ${label}`} checked={done} disabled={pending || !canWrite} title={canWrite ? undefined : NO_WRITE}
      className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" onChange={() => run(() => completeTask(taskId, !done), { success: done ? "Task reopened." : "Task completed." })} />
  );
}

export interface DealInput { id: string; name: string; service: string | null; valueCents: number; status: string; probability: number | null; expectedCloseAt: Date | null; recurring: boolean }

export function DealButton({ leadId, deal, defaults, canWrite }: { leadId: string; deal?: DealInput; defaults?: { name: string; service: string | null; valueCents: number | null }; canWrite: boolean }) {
  const [open, setOpen] = useState(false);
  const initial = () => ({
    name: deal?.name ?? defaults?.name ?? "", service: deal?.service ?? defaults?.service ?? "", value: dollars(deal?.valueCents ?? defaults?.valueCents), status: deal?.status ?? "open",
    probability: deal?.probability == null ? "" : String(deal.probability), close: toLocalInput(deal?.expectedCloseAt ?? null, false), recurring: deal?.recurring ?? false,
  });
  const [f, setF] = useState(initial);
  const { pending, run } = useAction();
  const cents = toCents(f.value);
  const set = (k: "name" | "service" | "value" | "status" | "probability" | "close") => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <>
      <Button size="sm" variant={deal ? "ghost" : "secondary"} disabled={!canWrite} title={canWrite ? undefined : NO_WRITE} onClick={() => { setF(initial()); setOpen(true); }}>
        {deal ? <Pencil className="size-3.5" /> : <Plus className="size-3.5" />}{deal ? "Edit" : "Add deal"}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={deal ? "Edit deal" : "Add deal"} description="Saving an open deal moves the lead to Negotiation; marking it won moves the lead to Won.">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          if (cents == null) return;
          const p = f.probability.trim() ? Math.max(0, Math.min(100, Math.round(Number(f.probability)))) : undefined;
          run(() => saveDeal({ id: deal?.id, leadId, name: f.name, service: f.service || undefined, valueCents: cents, status: f.status, probability: p != null && Number.isFinite(p) ? p : undefined, expectedCloseAt: f.close ? new Date(`${f.close}T12:00:00`).toISOString() : undefined, recurring: f.recurring }), { success: "Deal saved.", onDone: () => setOpen(false) });
        }}>
          <Field label="Deal name"><Input required value={f.name} onChange={set("name")} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Service">
              <Select value={f.service} onChange={set("service")}>
                <option value="">Not specified</option>
                {Object.entries(SERVICES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Value (USD)" hint={f.value.trim() && cents == null ? "Enter a number, for example 4500" : "Entered in dollars"}><Input required inputMode="decimal" value={f.value} onChange={set("value")} placeholder="4500" /></Field>
            <Field label="Status">
              <Select value={f.status} onChange={set("status")}><option value="open">Open</option><option value="won">Won</option><option value="lost">Lost</option></Select>
            </Field>
            <Field label="Probability (%)"><Input type="number" min={0} max={100} value={f.probability} onChange={set("probability")} /></Field>
            <Field label="Expected close"><Input type="date" value={f.close} onChange={set("close")} /></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--accent)]" checked={f.recurring} onChange={(e) => setF((x) => ({ ...x, recurring: e.target.checked }))} />Recurring revenue</label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={pending || cents == null || !f.name.trim()}><Spinner on={pending} />Save deal</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export interface ProposalInput { id: string; title: string; content: string; amountCents: number | null; status: string }

export function ProposalButton({ leadId, proposal, defaults, canWrite }: { leadId: string; proposal?: ProposalInput; defaults?: { title: string; content: string; amountCents: number | null }; canWrite: boolean }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const initial = () => ({ title: proposal?.title ?? defaults?.title ?? "", content: proposal?.content ?? defaults?.content ?? "", amount: dollars(proposal?.amountCents ?? defaults?.amountCents), status: proposal?.status ?? "draft" });
  const [f, setF] = useState(initial);
  const { pending, run } = useAction();
  const cents = toCents(f.amount);
  const badAmount = Boolean(f.amount.trim()) && cents == null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <>
      <Button size="sm" variant={proposal ? "ghost" : "secondary"} disabled={!canWrite} title={canWrite ? undefined : NO_WRITE} onClick={() => { setF(initial()); setPreview(false); setOpen(true); }}>
        {proposal ? <Pencil className="size-3.5" /> : <Plus className="size-3.5" />}{proposal ? "Edit" : "Create proposal"}
      </Button>
      <Modal wide open={open} onClose={() => setOpen(false)} title={proposal ? "Edit proposal" : "Create proposal"} description="Marking a proposal as sent moves the lead to Proposal Sent. It does not email the prospect.">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          if (badAmount) return;
          run(() => saveProposal({ id: proposal?.id, leadId, title: f.title, content: f.content, amountCents: cents ?? undefined, status: f.status }), { success: "Proposal saved.", onDone: () => setOpen(false) });
        }}>
          <div className="grid gap-4 sm:grid-cols-[1fr_10rem_10rem]">
            <Field label="Title"><Input required value={f.title} onChange={set("title")} /></Field>
            <Field label="Amount (USD)" hint={badAmount ? "Enter a number" : undefined}><Input inputMode="decimal" value={f.amount} onChange={set("amount")} placeholder="9600" /></Field>
            <Field label="Status">
              <Select value={f.status} onChange={set("status")}><option value="draft">Draft</option><option value="sent">Sent</option><option value="accepted">Accepted</option><option value="declined">Declined</option></Select>
            </Field>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted">Content (Markdown)</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setPreview((x) => !x)}>{preview ? "Edit" : "Preview"}</Button>
            </div>
            {preview ? <div className="min-h-72 rounded-md border p-4">{f.content.trim() ? <Markdown text={f.content} /> : <p className="text-sm text-muted">Nothing to preview yet.</p>}</div>
              : <Textarea aria-label="Proposal content" required value={f.content} onChange={set("content")} className="min-h-72 font-mono text-xs" placeholder={"## Scope\n- …\n\n## Investment\n| Item | Price |\n|---|---|\n| … | … |"} />}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={pending || badAmount || !f.title.trim() || !f.content.trim()}><Spinner on={pending} />Save proposal</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Loader2, Pencil, Plus } from "lucide-react";
import { Modal, useAction } from "@/components/client";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { saveContact, updateLead } from "@/server/actions";
import { toLocalInput } from "./labels";

const NO_WRITE = "Your role cannot edit leads";

export interface ContactInput { id: string; name: string | null; position: string | null; email: string | null; phone: string | null; linkedin: string | null; emailEligibility: string }

export function ContactButton({ leadId, contact, canWrite }: { leadId: string; contact?: ContactInput; canWrite: boolean }) {
  const [open, setOpen] = useState(false);
  const blank = { name: "", position: "", email: "", phone: "", linkedin: "", emailEligibility: "needs_review" };
  const initial = contact ? { name: contact.name ?? "", position: contact.position ?? "", email: contact.email ?? "", phone: contact.phone ?? "", linkedin: contact.linkedin ?? "", emailEligibility: contact.emailEligibility } : blank;
  const [f, setF] = useState(initial);
  const { pending, run } = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <>
      <Button size="sm" variant={contact ? "ghost" : "secondary"} disabled={!canWrite} title={canWrite ? undefined : NO_WRITE} onClick={() => { setF(initial); setOpen(true); }}>
        {contact ? <Pencil className="size-3.5" /> : <Plus className="size-3.5" />}{contact ? "Edit" : "Add contact"}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={contact ? "Edit contact" : "Add contact"} description="Only record publicly listed business contact details.">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          run(() => saveContact({ id: contact?.id, leadId, name: f.name.trim() || undefined, position: f.position.trim() || undefined, email: f.email.trim() || undefined, phone: f.phone.trim() || undefined, linkedin: f.linkedin.trim() || undefined, emailEligibility: contact ? f.emailEligibility : undefined }), { success: contact ? "Contact updated." : "Contact added.", onDone: () => setOpen(false) });
        }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><Input value={f.name} onChange={set("name")} autoComplete="off" /></Field>
            <Field label="Position"><Input value={f.position} onChange={set("position")} placeholder="Owner, Office manager…" /></Field>
            <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} autoComplete="off" /></Field>
            <Field label="Phone"><Input type="tel" value={f.phone} onChange={set("phone")} /></Field>
          </div>
          <Field label="LinkedIn URL"><Input type="url" value={f.linkedin} onChange={set("linkedin")} placeholder="https://www.linkedin.com/in/…" /></Field>
          {contact ? (
            <Field label="Outreach eligibility" hint="Changing this records that you set it manually. Only eligible contacts can be emailed.">
              <Select value={f.emailEligibility} onChange={set("emailEligibility")}>
                <option value="eligible">Eligible</option>
                <option value="needs_review">Needs review</option>
                <option value="ineligible">Ineligible</option>
              </Select>
            </Field>
          ) : <p className="text-xs text-subtle">Eligibility for a new email address is assessed automatically when the contact is saved. You can override it afterwards.</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={pending}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save contact</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function NotesEditor({ leadId, notes, canWrite }: { leadId: string; notes: string | null; canWrite: boolean }) {
  const [value, setValue] = useState(notes ?? "");
  const { pending, run } = useAction();
  const dirty = value !== (notes ?? "");
  return (
    <div className="space-y-2">
      <Textarea aria-label="Notes" value={value} onChange={(e) => setValue(e.target.value)} disabled={!canWrite} title={canWrite ? undefined : NO_WRITE} placeholder="Context for your team: who you spoke to, objections, what to try next…" className="min-h-32" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-subtle">{dirty ? "Unsaved changes" : "Saved"}</span>
        <Button size="sm" variant="primary" disabled={pending || !dirty || !canWrite} onClick={() => run(() => updateLead(leadId, { notes: value }), { success: "Notes saved." })}>
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save notes
        </Button>
      </div>
    </div>
  );
}

export function CustomFieldsForm({ leadId, defs, values, canWrite }: { leadId: string; defs: Array<{ key: string; label: string; type: "text" | "number" | "date" }>; values: Record<string, unknown>; canWrite: boolean }) {
  const start = Object.fromEntries(defs.map((d) => [d.key, values[d.key] == null ? "" : String(values[d.key])]));
  const [f, setF] = useState<Record<string, string>>(start);
  const { pending, run } = useAction();
  const dirty = defs.some((d) => f[d.key] !== start[d.key]);
  return (
    <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault();
      const next: Record<string, unknown> = { ...values };
      for (const d of defs) {
        const raw = (f[d.key] ?? "").trim();
        if (!raw) next[d.key] = null;
        else if (d.type === "number") next[d.key] = Number.isFinite(Number(raw)) ? Number(raw) : null;
        else next[d.key] = raw;
      }
      run(() => updateLead(leadId, { customFields: next }), { success: "Custom fields saved." });
    }}>
      {defs.map((d) => (
        <Field key={d.key} label={d.label}>
          <Input type={d.type} value={f[d.key] ?? ""} disabled={!canWrite} onChange={(e) => setF((x) => ({ ...x, [d.key]: e.target.value }))} />
        </Field>
      ))}
      <div className="flex justify-end">
        <Button type="submit" size="sm" variant="primary" disabled={pending || !dirty || !canWrite} title={canWrite ? undefined : NO_WRITE}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save fields</Button>
      </div>
    </form>
  );
}

export function FollowUpPicker({ leadId, nextFollowUpAt, canWrite }: { leadId: string; nextFollowUpAt: Date | null; canWrite: boolean }) {
  const [value, setValue] = useState("");
  const stamp = nextFollowUpAt ? new Date(nextFollowUpAt).getTime() : 0;
  // Formatted on the client so the date matches the viewer's timezone.
  useEffect(() => setValue(stamp ? toLocalInput(new Date(stamp), false) : ""), [stamp]);
  const { pending, run } = useAction();
  return (
    <div className="space-y-2">
      <Input type="date" aria-label="Next follow-up date" value={value} disabled={!canWrite} title={canWrite ? undefined : NO_WRITE} onChange={(e) => setValue(e.target.value)} />
      <div className="flex justify-end gap-2">
        {stamp ? <Button size="sm" disabled={pending || !canWrite} onClick={() => run(() => updateLead(leadId, { nextFollowUpAt: null }), { success: "Follow-up date cleared." })}>Clear</Button> : null}
        <Button size="sm" variant="primary" disabled={pending || !value || !canWrite} onClick={() => run(() => updateLead(leadId, { nextFollowUpAt: new Date(`${value}T09:00:00`).toISOString() }), { success: "Follow-up date saved." })}>
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save date
        </Button>
      </div>
    </div>
  );
}

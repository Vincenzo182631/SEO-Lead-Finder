"use client";

import { useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { ActionButton, useAction } from "@/components/client";
import { Badge, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { SCORING_FACTORS, SERVICES, type OrgSettings, type ScoringFactor, type ServiceKey } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { addMember, removeMember, updateSettings } from "@/server/actions";

const Row = ({ children }: { children: ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
function SaveBar({ pending, disabled, note }: { pending: boolean; disabled?: boolean; note?: string }) {
  return <div className="flex items-center justify-between gap-3 border-t pt-4"><span className="text-xs text-muted">{note}</span><Button variant="primary" disabled={pending || disabled}>{pending ? "Saving…" : "Save changes"}</Button></div>;
}

const MODES: Array<{ key: OrgSettings["autonomyMode"]; name: string; text: string }> = [
  { key: "manual", name: "Manual", text: "You start every operation. Campaigns only discover; analysis, outreach prep and every send are triggered and approved by you." },
  { key: "semi_autonomous", name: "Semi-autonomous", text: "Agents research, analyse, qualify and draft emails automatically. Nothing is sent until you approve it. Recommended." },
  { key: "autonomous", name: "Autonomous", text: "Agents also send approved-sequence emails to eligible contacts — within budgets, sending limits and suppression rules. Replies to real conversations always need your approval." },
];

export function GeneralForm({ settings, canEdit }: { settings: OrgSettings; canEdit: boolean }) {
  const [mode, setMode] = useState(settings.autonomyMode);
  const [l, setL] = useState(settings.limits);
  const [aiChecks, setAiChecks] = useState(settings.aiVisibilityChecks);
  const { pending, run } = useAction();
  const num = (k: keyof OrgSettings["limits"], scale = 1) => ({ type: "number", min: 0, value: Number(l[k]) / scale, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setL((v) => ({ ...v, [k]: Math.max(0, Number(e.target.value) * scale) })), disabled: !canEdit });
  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); run(() => updateSettings({ autonomyMode: mode, limits: l, aiVisibilityChecks: aiChecks }), { success: "Settings saved." }); }}>
      <div>
        <div className="mb-2 text-xs font-medium text-muted">Execution mode</div>
        <div className="grid gap-3 md:grid-cols-3">
          {MODES.map((m) => (
            <button type="button" key={m.key} disabled={!canEdit} onClick={() => setMode(m.key)} className={cn("rounded-lg border p-4 text-left transition-colors", mode === m.key ? "border-accent bg-accent-soft" : "hover:bg-surface-2")}>
              <div className="flex items-center justify-between text-sm font-semibold">{m.name}{mode === m.key ? <Badge tone="accent">Active</Badge> : null}</div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{m.text}</p>
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-subtle">In every mode: suppressed contacts are never emailed, sending limits and the monthly budget are enforced, and the Pause switch stops the whole team.</p>
      </div>
      <Row>
        <Field label="Monthly budget (USD)" hint="Research tasks pause automatically when month-to-date spend reaches this. 0 = no cap."><Input {...num("monthlyBudgetCents", 100)} step="1" /></Field>
        <Field label="Approval threshold (USD)" hint="Operations estimated above this always wait for your approval."><Input {...num("approvalThresholdCents", 100)} step="0.5" /></Field>
        <Field label="Daily email sending limit" hint="Across all accounts. Each account also has its own limit."><Input {...num("dailySendLimit")} /></Field>
        <Field label="Maximum leads per campaign"><Input {...num("maxLeadsPerCampaign")} /></Field>
        <Field label="Qualification threshold (lead score)" hint="Leads at or above this get sales review and an email draft."><Input {...num("qualifyMinScore")} max={100} /></Field>
        <Field label="Audit cache (days)" hint="Unchanged websites are not re-crawled or re-analysed inside this window."><Input {...num("auditCacheDays")} /></Field>
        <Field label="Multi-agent review rounds (max)" hint="Limits agent-to-agent debate per lead (1–3)."><Input {...num("maxReviewRounds")} min={1} max={3} /></Field>
        <Field label="Day-30 re-engagement email">
          <Select value={l.reEngageEnabled ? "on" : "off"} disabled={!canEdit} onChange={(e) => setL((v) => ({ ...v, reEngageEnabled: e.target.value === "on" }))}><option value="off">Off</option><option value="on">On</option></Select>
        </Field>
        <Field label="AI search visibility tests" hint="Runs one documented Claude web-search test per city × industry and reports whether each business was recommended. Uses AI credit.">
          <Select value={aiChecks ? "on" : "off"} disabled={!canEdit} onChange={(e) => setAiChecks(e.target.value === "on")}><option value="off">Off — platforms shown as “not tested”</option><option value="on">On</option></Select>
        </Field>
      </Row>
      <SaveBar pending={pending} disabled={!canEdit} />
    </form>
  );
}

export function ScoringForm({ settings, canEdit }: { settings: OrgSettings; canEdit: boolean }) {
  const [w, setW] = useState<Record<ScoringFactor, number>>(settings.weights);
  const { pending, run } = useAction();
  const total = Object.values(w).reduce((s, v) => s + (Number(v) || 0), 0);
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); run(() => updateSettings({ weights: w }), { success: "Weights saved. Re-analyze leads to apply them to existing scores." }); }}>
      <p className="text-sm text-muted">Each factor is scored 0–100 for opportunity and multiplied by its weight. Weights are normalised, so they do not need to add up to exactly 100.</p>
      <div className="space-y-3">
        {SCORING_FACTORS.map((f) => (
          <div key={f.key} className="grid grid-cols-[1fr_auto] items-center gap-4 sm:grid-cols-[220px_1fr_70px]">
            <label htmlFor={`w-${f.key}`} className="text-sm">{f.label}</label>
            <input id={`w-${f.key}`} type="range" min={0} max={40} step={1} value={w[f.key]} disabled={!canEdit} onChange={(e) => setW((v) => ({ ...v, [f.key]: Number(e.target.value) }))} className="hidden accent-[var(--accent)] sm:block" />
            <Input type="number" min={0} max={100} value={w[f.key]} disabled={!canEdit} onChange={(e) => setW((v) => ({ ...v, [f.key]: Math.max(0, Number(e.target.value)) }))} className="w-[70px] text-right tabular-nums" aria-label={`${f.label} weight`} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">Total</span><span className={cn("font-semibold tabular-nums", total === 100 ? "text-success" : "text-warning")}>{total}</span>
        {total !== 100 ? <span className="text-xs text-muted">Will be normalised to 100.</span> : null}
        <Button type="button" size="sm" variant="ghost" disabled={!canEdit} onClick={() => setW(Object.fromEntries(SCORING_FACTORS.map((f) => [f.key, f.weight])) as Record<ScoringFactor, number>)}>Reset to defaults</Button>
      </div>
      <div className="rounded-lg border bg-surface-2 p-3 text-xs text-muted">Categories: 90–100 Hot Lead · 75–89 High Priority · 60–74 Qualified · 40–59 Nurture · 0–39 Low Priority. Revenue, budget and buying intent are never inferred.</div>
      <SaveBar pending={pending} disabled={!canEdit || total === 0} />
    </form>
  );
}

export function PricingForm({ settings, canEdit }: { settings: OrgSettings; canEdit: boolean }) {
  const [p, setP] = useState<Record<ServiceKey, number>>(settings.priceBook);
  const { pending, run } = useAction();
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); run(() => updateSettings({ priceBook: p }), { success: "Price book saved." }); }}>
      <p className="text-sm text-muted">Your typical first-year value per service. “Estimated deal value” on a lead is simply the price-book value of its recommended service — it is your pricing, not a guess about the prospect's budget.</p>
      <Row>
        {(Object.keys(SERVICES) as ServiceKey[]).map((k) => (
          <Field key={k} label={`${SERVICES[k]} (USD)`}><Input type="number" min={0} step={50} value={p[k] / 100} disabled={!canEdit} onChange={(e) => setP((v) => ({ ...v, [k]: Math.max(0, Math.round(Number(e.target.value) * 100)) }))} /></Field>
        ))}
      </Row>
      <SaveBar pending={pending} disabled={!canEdit} />
    </form>
  );
}

export function BrandingForm({ settings, canEdit }: { settings: OrgSettings; canEdit: boolean }) {
  const [b, setB] = useState(settings.branding);
  const [err, setErr] = useState<string | null>(null);
  const { pending, run } = useAction();
  const set = (k: keyof OrgSettings["branding"]) => (e: React.ChangeEvent<HTMLInputElement>) => setB((v) => ({ ...v, [k]: e.target.value }));
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); run(() => updateSettings({ branding: b }), { success: "Branding saved." }); }}>
      <Row>
        <Field label="Company name"><Input value={b.companyName} onChange={set("companyName")} disabled={!canEdit} required /></Field>
        <Field label="Accent colour" hint="Used on report covers and headings."><div className="flex gap-2"><input type="color" value={b.accentColor} onChange={set("accentColor")} disabled={!canEdit} className="h-9 w-12 rounded-md border bg-surface p-1" aria-label="Accent colour" /><Input value={b.accentColor} onChange={set("accentColor")} disabled={!canEdit} pattern="#[0-9a-fA-F]{6}" /></div></Field>
        <Field label="Website"><Input value={b.website ?? ""} onChange={set("website")} disabled={!canEdit} placeholder="https://youragency.com" /></Field>
        <Field label="Contact email"><Input type="email" value={b.email ?? ""} onChange={set("email")} disabled={!canEdit} /></Field>
        <Field label="Phone"><Input value={b.phone ?? ""} onChange={set("phone")} disabled={!canEdit} /></Field>
        <Field label="Logo" hint="PNG or JPG under 300 KB. Shown on PDF reports.">
          <div className="flex items-center gap-3">
            {b.logoDataUrl ? <img src={b.logoDataUrl} alt="Logo preview" className="h-9 max-w-28 rounded border bg-white object-contain p-1" /> : null}
            <input type="file" accept="image/png,image/jpeg" disabled={!canEdit} className="text-xs text-muted file:mr-3 file:rounded-md file:border file:bg-surface file:px-2.5 file:py-1.5 file:text-xs file:text-fg"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                if (f.size > 300_000) { setErr("Logo must be under 300 KB."); return; }
                setErr(null);
                const r = new FileReader();
                r.onload = () => setB((v) => ({ ...v, logoDataUrl: String(r.result) }));
                r.readAsDataURL(f);
              }} />
            {b.logoDataUrl ? <Button type="button" size="sm" variant="ghost" disabled={!canEdit} onClick={() => setB((v) => ({ ...v, logoDataUrl: undefined }))}>Remove</Button> : null}
          </div>
          {err ? <span className="block text-xs text-danger">{err}</span> : null}
        </Field>
      </Row>
      <SaveBar pending={pending} disabled={!canEdit} />
    </form>
  );
}

export function SenderForm({ settings, canEdit }: { settings: OrgSettings; canEdit: boolean }) {
  const [s, setS] = useState(settings.sender);
  const { pending, run } = useAction();
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); run(() => updateSettings({ sender: s }), { success: "Sender identity saved." }); }}>
      <p className="text-sm text-muted">Every outreach email is sent under this identity and ends with your postal address and an unsubscribe link. CAN-SPAM requires an accurate sender and a valid physical postal address; emails cannot be sent until both are set.</p>
      <Row>
        <Field label="Sender name" hint="A real person's name."><Input value={s.name} disabled={!canEdit} onChange={(e) => setS((v) => ({ ...v, name: e.target.value }))} required /></Field>
        <Field label="Title (optional)"><Input value={s.title ?? ""} disabled={!canEdit} onChange={(e) => setS((v) => ({ ...v, title: e.target.value }))} placeholder="Founder" /></Field>
      </Row>
      <Field label="Physical postal address" hint="Street address or registered PO box — appears in every email footer."><Textarea value={s.postalAddress} disabled={!canEdit} onChange={(e) => setS((v) => ({ ...v, postalAddress: e.target.value }))} rows={2} className="min-h-16" required /></Field>
      <Field label="Signature (optional)" hint="Added after the email body, before the legal footer."><Textarea value={s.signature ?? ""} disabled={!canEdit} onChange={(e) => setS((v) => ({ ...v, signature: e.target.value }))} rows={3} /></Field>
      <SaveBar pending={pending} disabled={!canEdit} note="Changing the sender identity is recorded in the audit log." />
    </form>
  );
}

export function CustomFieldsForm({ settings, canEdit }: { settings: OrgSettings; canEdit: boolean }) {
  const [fields, setFields] = useState(settings.customFields);
  const { pending, run } = useAction();
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const clean = fields.filter((f) => f.label.trim()).map((f) => ({ ...f, key: f.key || slug(f.label) })); run(() => updateSettings({ customFields: clean }), { success: "Custom fields saved." }); }}>
      <p className="text-sm text-muted">Extra fields shown on every lead profile.</p>
      {fields.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted">No custom fields yet.</p> : null}
      {fields.map((f, i) => (
        <div key={i} className="flex items-end gap-3">
          <Field label="Label" className="flex-1"><Input value={f.label} disabled={!canEdit} onChange={(e) => setFields((v) => v.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></Field>
          <Field label="Type" className="w-36"><Select value={f.type} disabled={!canEdit} onChange={(e) => setFields((v) => v.map((x, j) => (j === i ? { ...x, type: e.target.value as "text" | "number" | "date" } : x)))}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option></Select></Field>
          <Button type="button" variant="ghost" size="icon" disabled={!canEdit} aria-label="Remove field" onClick={() => setFields((v) => v.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
        </div>
      ))}
      <Button type="button" size="sm" disabled={!canEdit} onClick={() => setFields((v) => [...v, { key: "", label: "", type: "text" }])}>Add field</Button>
      <SaveBar pending={pending} disabled={!canEdit} />
    </form>
  );
}

export function TeamManager({ team, currentUserId, canManage }: { team: Array<{ id: string; name: string; email: string; role: string }>; currentUserId: string; canManage: boolean }) {
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "member" });
  const { pending, run } = useAction();
  return (
    <div className="space-y-5">
      <div className="divide-y rounded-lg border">
        {team.map((m) => (
          <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0"><div className="truncate text-sm font-medium">{m.name}{m.id === currentUserId ? <span className="ml-2 text-xs text-subtle">you</span> : null}</div><div className="truncate text-xs text-muted">{m.email}</div></div>
            <div className="flex items-center gap-2"><Badge className="capitalize">{m.role}</Badge>
              {canManage && m.id !== currentUserId && m.role !== "owner" ? <ActionButton size="sm" variant="ghost" confirm={`Remove ${m.name} from the workspace?`} action={() => removeMember(m.id)} success="Member removed.">Remove</ActionButton> : null}</div>
          </div>
        ))}
      </div>
      <div className="rounded-lg border bg-surface-2 p-3 text-xs text-muted"><span className="font-medium text-fg">Roles. </span>Owner: everything incl. team. Admin: settings, integrations, agent configuration. Member: campaigns, leads, approving outreach, pausing agents. Viewer: read-only.</div>
      {canManage ? (
        <form className="space-y-4 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); run(() => addMember(form), { success: "Member added. Share the temporary password securely.", onDone: () => setForm({ name: "", email: "", password: "", role: "member" }) }); }}>
          <div className="text-sm font-semibold">Add a team member</div>
          <Row>
            <Field label="Name"><Input value={form.name} onChange={(e) => setForm((v) => ({ ...v, name: e.target.value }))} required /></Field>
            <Field label="Email"><Input type="email" value={form.email} onChange={(e) => setForm((v) => ({ ...v, email: e.target.value }))} required /></Field>
            <Field label="Temporary password" hint="At least 10 characters."><Input type="text" minLength={10} value={form.password} onChange={(e) => setForm((v) => ({ ...v, password: e.target.value }))} required /></Field>
            <Field label="Role"><Select value={form.role} onChange={(e) => setForm((v) => ({ ...v, role: e.target.value }))}><option value="admin">Admin</option><option value="member">Member</option><option value="viewer">Viewer</option></Select></Field>
          </Row>
          <div className="flex justify-end"><Button variant="primary" disabled={pending}>{pending ? "Adding…" : "Add member"}</Button></div>
        </form>
      ) : <p className="text-sm text-muted">Only the workspace owner can add or remove members.</p>}
    </div>
  );
}

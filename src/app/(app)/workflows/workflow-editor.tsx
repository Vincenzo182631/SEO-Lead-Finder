"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, Loader2, Lock, Plus, Save, Trash2, X } from "lucide-react";
import { useAction, useToast } from "@/components/client";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Select } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { WorkflowStep } from "@/queue/workflow";
import { deleteWorkflow, saveWorkflow, searchLocations } from "@/server/actions";
import { Switch } from "../_components/controls";

export interface City { id: string; city: string; state: string }
export interface EditorDefinition { id: string; name: string; description: string; steps: WorkflowStep[]; trigger: Record<string, unknown>; enabled: boolean; isDefault: boolean; lastTriggeredAt: Date | null }
interface IndustryOption { key: string; name: string }

type TriggerType = "manual" | "schedule" | "condition";
const FIELDS = [{ key: "lead_score", label: "Lead score" }, { key: "seo_score", label: "SEO score" }, { key: "website_score", label: "Website score" }];
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const num = (v: unknown, fallback: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : fallback; };
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;

export function NewWorkflowButton({ steps, count, canEdit }: { steps: WorkflowStep[]; count: number; canEdit: boolean }) {
  const { pending, run } = useAction();
  const router = useRouter();
  return (
    <Button variant="primary" disabled={!canEdit || pending} title={canEdit ? undefined : "Only owners and admins can create workflows"}
      onClick={() => run(() => saveWorkflow({ name: `Custom workflow ${count + 1}`, description: "", steps, trigger: { type: "manual" }, enabled: true }), {
        success: "Workflow created from the default steps.", onDone: (r) => { if (r.ok) router.push(`/workflows?wf=${r.id}`); },
      })}>
      {pending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}New workflow
    </Button>
  );
}

export function WorkflowEditor({ definition, agentNames, industries, initialCities, canEdit }: { definition: EditorDefinition; agentNames: Record<string, string>; industries: IndustryOption[]; initialCities: City[]; canEdit: boolean }) {
  const t = definition.trigger as { type?: unknown; every?: unknown; hour?: unknown; action?: unknown; campaign?: { locationIds?: unknown; industries?: unknown; leadsPerTarget?: unknown }; condition?: { field?: unknown; op?: unknown; value?: unknown } };
  const [name, setName] = useState(definition.name);
  const [description, setDescription] = useState(definition.description);
  const [enabled, setEnabled] = useState(definition.enabled);
  const [steps, setSteps] = useState(definition.steps);
  const [type, setType] = useState<TriggerType>(pick(t.type, ["manual", "schedule", "condition"] as const, "manual"));
  const [every, setEvery] = useState(pick(t.every, ["daily", "weekly"] as const, "daily"));
  const [hour, setHour] = useState(num(t.hour, 8, 0, 23));
  const [cities, setCities] = useState<City[]>(initialCities);
  const [picked, setPicked] = useState<string[]>(Array.isArray(t.campaign?.industries) ? t.campaign.industries.filter((x): x is string => typeof x === "string") : []);
  const [leadsPerTarget, setLeadsPerTarget] = useState(num(t.campaign?.leadsPerTarget, 25, 1, 500));
  const [field, setField] = useState(pick(t.condition?.field, ["lead_score", "seo_score", "website_score"] as const, "lead_score"));
  const [op, setOp] = useState(pick(t.condition?.op, ["gte", "lt"] as const, "gte"));
  const [value, setValue] = useState(num(t.condition?.value, 60, 0, 100));
  const [action, setAction] = useState(pick(t.action, ["draft_outreach", "reanalyze"] as const, "draft_outreach"));
  const { pending, run } = useAction();
  const toast = useToast();
  const router = useRouter();
  const ro = !canEdit;

  const save = () => {
    if (!name.trim()) return toast("Give the workflow a name.", "error");
    if (type === "schedule" && (!cities.length || !picked.length)) return toast("A scheduled workflow needs at least one city and one industry to research.", "error");
    const trigger: Record<string, unknown> = type === "manual" ? { type }
      : type === "schedule" ? { type, every, hour, campaign: { locationIds: cities.map((c) => c.id), industries: picked, leadsPerTarget } }
      : { type, condition: { field, op, value }, action };
    run(() => saveWorkflow({ id: definition.id, name, description, steps, trigger, enabled }), { success: "Workflow saved." });
  };

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <Card>
        <CardHeader title="Steps" description="The pipeline every lead moves through, top to bottom. Locked steps keep data correct and compliant, so they cannot be switched off." />
        <CardBody>
          <ol>
            {steps.map((s, i) => (
              <li key={s.key}>
                <div className={cn("flex items-start gap-3 rounded-xl border px-4 py-3", s.enabled ? "bg-surface" : "border-dashed bg-surface-2/40")}>
                  <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums", s.enabled ? "bg-accent-soft text-accent" : "bg-surface-2 text-subtle")}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn("text-sm font-medium", s.enabled ? "text-fg" : "text-muted line-through")}>{s.name}</span>
                      <Badge>{s.agent ? agentNames[s.agent] ?? s.agent : "System"}</Badge>
                      {s.config?.qualifiedOnly ? <Badge tone="info">Qualified leads only</Badge> : null}
                      {!s.enabled ? <Badge tone="warning">Skipped</Badge> : null}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{s.description}</p>
                  </div>
                  {s.locked ? (
                    <span className="mt-0.5 flex shrink-0 items-center gap-1 text-xs text-subtle" title="Required step — cannot be disabled"><Lock className="size-4" />Required</span>
                  ) : (
                    <div className="mt-0.5 shrink-0">
                      <Switch checked={s.enabled} disabled={ro} label={ro ? "Only owners and admins can edit workflows" : s.enabled ? `Disable ${s.name}` : `Enable ${s.name}`}
                        onChange={(next) => setSteps((prev) => prev.map((x) => (x.key === s.key ? { ...x, enabled: next } : x)))} />
                    </div>
                  )}
                </div>
                {i < steps.length - 1 ? <div className="flex h-6 items-center pl-[1.6rem] text-subtle" aria-hidden><ArrowDown className="size-4" /></div> : null}
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>

      <div className="space-y-5 xl:sticky xl:top-4 xl:self-start">
        <Card>
          <CardHeader title="Workflow" description={definition.isDefault ? "Default workflow — used by campaigns and commands unless another is chosen." : "Custom workflow."} />
          <CardBody className="space-y-4">
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} disabled={ro} /></Field>
            <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} disabled={ro} placeholder="What this workflow is for" /></Field>
            <div className="flex items-center justify-between gap-3 text-sm">
              <div><div className="font-medium text-fg">Enabled</div><div className="text-xs text-muted">Disabled workflows are never triggered by a schedule or condition.</div></div>
              <Switch checked={enabled} onChange={setEnabled} disabled={ro} label={enabled ? "Disable workflow" : "Enable workflow"} />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Trigger" description="When this workflow starts." />
          <CardBody className="space-y-4">
            <Field label="Start">
              <Select value={type} onChange={(e) => setType(e.target.value as TriggerType)} disabled={ro}>
                <option value="manual">Manually — from a campaign or command</option>
                <option value="schedule">On a schedule</option>
                <option value="condition">When a lead meets a condition</option>
              </Select>
            </Field>

            {type === "manual" ? <p className="text-xs leading-relaxed text-muted">Runs only when a person launches a discovery campaign or types a command.</p> : null}

            {type === "schedule" ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Every"><Select value={every} onChange={(e) => setEvery(e.target.value as "daily" | "weekly")} disabled={ro}><option value="daily">Day</option><option value="weekly">Week (Monday)</option></Select></Field>
                  <Field label="At" hint="Server time"><Select value={hour} onChange={(e) => setHour(Number(e.target.value))} disabled={ro}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select></Field>
                </div>
                <div className="space-y-3 rounded-lg border bg-surface-2/40 p-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted">Campaign template</div>
                  <CityPicker cities={cities} onChange={setCities} disabled={ro} />
                  <Field label={`Industries · ${picked.length} selected`}>
                    <div className="scroll-thin flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-md border bg-surface p-2">
                      {industries.map((ind) => {
                        const on = picked.includes(ind.key);
                        return (
                          <button key={ind.key} type="button" disabled={ro} aria-pressed={on} onClick={() => setPicked((p) => (on ? p.filter((k) => k !== ind.key) : [...p, ind.key]))}
                            className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-60", on ? "border-accent/30 bg-accent-soft text-accent" : "text-muted hover:text-fg")}>{ind.name}</button>
                        );
                      })}
                    </div>
                  </Field>
                  <Field label="Leads per city × industry" hint={`Up to ${(cities.length * picked.length * leadsPerTarget).toLocaleString()} businesses per run. Budget and approval limits still apply.`}>
                    <Input type="number" min={1} max={500} value={leadsPerTarget} disabled={ro} onChange={(e) => setLeadsPerTarget(num(e.target.value, 25, 1, 500))} />
                  </Field>
                </div>
              </>
            ) : null}

            {type === "condition" ? (
              <>
                <div className="grid grid-cols-[1fr_auto_5rem] gap-2">
                  <Field label="When"><Select value={field} onChange={(e) => setField(e.target.value as typeof field)} disabled={ro}>{FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</Select></Field>
                  <Field label="Is"><Select value={op} onChange={(e) => setOp(e.target.value as typeof op)} disabled={ro}><option value="gte">at least</option><option value="lt">below</option></Select></Field>
                  <Field label="Value"><Input type="number" min={0} max={100} value={value} disabled={ro} onChange={(e) => setValue(num(e.target.value, 0, 0, 100))} /></Field>
                </div>
                <Field label="Then" hint="Checked periodically by the worker, at most every 15 minutes.">
                  <Select value={action} onChange={(e) => setAction(e.target.value as typeof action)} disabled={ro}>
                    <option value="draft_outreach">Draft outreach for matching leads</option>
                    <option value="reanalyze">Re-analyse matching leads</option>
                  </Select>
                </Field>
              </>
            ) : null}

            {definition.lastTriggeredAt ? <p className="text-xs text-subtle">Last triggered {definition.lastTriggeredAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.</p> : null}
          </CardBody>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="primary" onClick={save} disabled={ro || pending} title={ro ? "Only owners and admins can edit workflows" : undefined}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}Save workflow
          </Button>
          {!definition.isDefault ? (
            <Button variant="danger" disabled={ro || pending} onClick={() => { if (window.confirm(`Delete “${definition.name}”? Past executions are kept.`)) run(() => deleteWorkflow(definition.id), { success: "Workflow deleted.", onDone: () => router.push("/workflows") }); }}>
              <Trash2 className="size-4" />Delete
            </Button>
          ) : <span className="text-xs text-subtle">The default workflow cannot be deleted.</span>}
        </div>
      </div>
    </div>
  );
}

function CityPicker({ cities, onChange, disabled }: { cities: City[]; onChange: (c: City[]) => void; disabled: boolean }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<City[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const seq = useRef(0);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults([]); setState("idle"); return; }
    const mine = ++seq.current;
    setState("loading");
    const id = setTimeout(async () => {
      try {
        const rows = await searchLocations(term);
        if (seq.current === mine) { setResults(rows); setState("done"); }
      } catch {
        if (seq.current === mine) { setResults([]); setState("error"); }
      }
    }, 250);
    return () => clearTimeout(id);
  }, [q]);

  const available = results.filter((r) => !cities.some((c) => c.id === r.id));
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-muted">Cities · {cities.length} selected</span>
      {cities.length ? (
        <div className="flex flex-wrap gap-1.5">
          {cities.map((c) => (
            <Badge key={c.id} tone="accent">
              {c.city}, {c.state}
              {disabled ? null : <button type="button" aria-label={`Remove ${c.city}`} onClick={() => onChange(cities.filter((x) => x.id !== c.id))} className="rounded-full hover:opacity-70"><X className="size-3" /></button>}
            </Badge>
          ))}
        </div>
      ) : null}
      <Input value={q} onChange={(e) => setQ(e.target.value)} disabled={disabled} placeholder="Type a city name…" aria-label="Search cities" />
      {state === "loading" ? <p className="flex items-center gap-1.5 text-xs text-subtle"><Loader2 className="size-3 animate-spin" />Searching…</p> : null}
      {state === "error" ? <p className="text-xs text-danger">City search failed. Your role may not allow it, or you are signed out.</p> : null}
      {state === "done" && !available.length ? <p className="text-xs text-subtle">{results.length ? "All matches are already selected." : "No US city matches that name."}</p> : null}
      {state === "done" && available.length ? (
        <ul className="scroll-thin max-h-44 overflow-y-auto rounded-md border bg-surface">
          {available.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => { onChange([...cities, { id: r.id, city: r.city, state: r.state }]); setQ(""); }} className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-surface-2">
                <span>{r.city}, {r.state}</span><Plus className="size-3.5 text-subtle" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

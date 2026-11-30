"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, MapPin, Search, X } from "lucide-react";
import { useAction, useToast } from "@/components/client";
import { Button, Card, CardBody, CardHeader, Field, Input, Notice, Select } from "@/components/ui";
import { INDUSTRIES, SERVICES, US_STATES, WEBSITE_STATUSES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { approveCampaign, cancelCampaign, planCampaign, searchLocations } from "@/server/actions";
import type { PickedCity } from "./labels";

interface Estimate { totalCents: number; aiCents: number; providerCents: number; perLeadCents: number; leads: number; lines: Array<{ label: string; cents: number; note: string }>; assumptions: string[] }
interface Plan { campaignId: string; estimate: Estimate; targets: number; alreadyCovered: number }

/** Estimate lines can be fractions of a cent, so show cents precisely instead of rounding to whole dollars. */
const money = (cents: number) => (cents === 0 ? "$0.00" : cents < 100 ? `$${(cents / 100).toFixed(cents < 1 ? 4 : 2)}` : `$${(cents / 100).toFixed(2)}`);

const toggle = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

function CheckGrid({ options, selected, onChange, disabled, columns = "sm:grid-cols-3 lg:grid-cols-4" }: { options: Array<[string, string]>; selected: string[]; onChange: (next: string[]) => void; disabled?: boolean; columns?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-1.5", columns)}>
      {options.map(([key, label]) => {
        const on = selected.includes(key);
        return (
          <label key={key} className={cn("flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors", on ? "border-accent/40 bg-accent-soft text-accent" : "bg-surface text-fg hover:bg-surface-2", disabled && "pointer-events-none opacity-60")}>
            <input type="checkbox" className="accent-[var(--accent)]" checked={on} disabled={disabled} onChange={() => onChange(toggle(selected, key))} />
            <span className="min-w-0 truncate">{label}</span>
          </label>
        );
      })}
    </div>
  );
}

export function CampaignBuilder({ canLaunch, initialCities, initialState }: { canLaunch: boolean; initialCities: PickedCity[]; initialState: string }) {
  const toast = useToast();
  const { pending, run } = useAction();

  const [state, setState] = useState(initialState);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PickedCity[]>([]);
  const [searching, setSearching] = useState(false);
  const [cities, setCities] = useState<PickedCity[]>(initialCities);
  const [industries, setIndustries] = useState<string[]>([]);
  const [perTarget, setPerTarget] = useState("25");
  const [zip, setZip] = useState("");
  const [radius, setRadius] = useState("");
  const [statuses, setStatuses] = useState<string[]>([]);
  const [services, setServices] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);

  // Debounced typeahead. A state with an empty query lists that state's largest cities.
  const seq = useRef(0);
  useEffect(() => {
    if (!canLaunch) return;
    const term = query.trim();
    if (term.length < 2 && !state) { setResults([]); return; }
    const mine = ++seq.current;
    const id = setTimeout(async () => {
      setSearching(true);
      try {
        const rows = await searchLocations(term.length >= 2 ? term : "", state || undefined);
        if (mine === seq.current) setResults(rows);
      } catch (e) {
        if (mine === seq.current) { setResults([]); toast((e as Error).message || "City search failed.", "error"); }
      } finally {
        if (mine === seq.current) setSearching(false);
      }
    }, 250);
    return () => clearTimeout(id);
  }, [query, state, canLaunch, toast]);

  const locked = plan !== null;
  const per = Math.max(1, Math.floor(Number(perTarget) || 0));
  const pairs = cities.length * industries.length;
  const ready = cities.length > 0 && industries.length > 0 && Number(perTarget) >= 1;
  const picked = new Set(cities.map((c) => c.id));

  const estimate = () => run(() => planCampaign({
    name: name.trim() || undefined,
    locationIds: cities.map((c) => c.id),
    industries,
    leadsPerTarget: per,
    zip: zip.trim() || undefined,
    radiusKm: Number(radius) > 0 ? Number(radius) : undefined,
    filters: statuses.length ? { websiteStatus: statuses } : {},
    services,
  }), { onDone: (r) => { if (r.ok) setPlan({ campaignId: r.campaignId, estimate: r.estimate, targets: r.targets, alreadyCovered: r.alreadyCovered }); } });

  const reset = () => { setPlan(null); setCities([]); setIndustries([]); setName(""); setZip(""); setRadius(""); setStatuses([]); setServices([]); setQuery(""); };

  return (
    <Card>
      <CardHeader title="New discovery campaign" description="Step 1: choose targets and get a cost estimate. Step 2: approve to launch. Nothing runs before you approve." />
      <CardBody className="space-y-6">
        {!canLaunch ? <Notice tone="warning">Your role can view campaigns but cannot create or launch them.</Notice> : null}

        <fieldset disabled={locked || !canLaunch} className="space-y-6 disabled:opacity-70">
          <section className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Cities</h4>
            <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
              <Field label="State (optional)" hint="Pick a state to list its largest cities.">
                <Select value={state} onChange={(e) => setState(e.target.value)}>
                  <option value="">All states</option>
                  {Object.entries(US_STATES).sort((a, b) => a[1].localeCompare(b[1])).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Search cities" hint="Type at least two letters.">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-subtle" />
                  <Input className="pl-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={state ? `City in ${US_STATES[state]}` : "e.g. Orlando"} autoComplete="off" />
                  {searching ? <Loader2 className="absolute right-2.5 top-2.5 size-4 animate-spin text-subtle" /> : null}
                </div>
              </Field>
            </div>

            {results.length > 0 ? (
              <div className="rounded-lg border">
                <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs text-muted">
                  <span>{query.trim().length >= 2 ? `Matches for "${query.trim()}"` : `Largest cities in ${US_STATES[state] ?? state}`}</span>
                  <button type="button" className="text-accent hover:underline disabled:opacity-50" disabled={results.every((r) => picked.has(r.id))}
                    onClick={() => setCities((prev) => [...prev, ...results.filter((r) => !prev.some((p) => p.id === r.id))])}>
                    Add all {results.length}
                  </button>
                </div>
                <ul className="scroll-thin grid max-h-56 gap-px overflow-y-auto p-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {results.map((r) => {
                    const on = picked.has(r.id);
                    return (
                      <li key={r.id}>
                        <label className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2", on && "bg-accent-soft")}>
                          <input type="checkbox" className="accent-[var(--accent)]" checked={on}
                            onChange={() => setCities((prev) => (on ? prev.filter((p) => p.id !== r.id) : [...prev, r]))} />
                          <span className="min-w-0 flex-1 truncate">{r.city}, {r.state}</span>
                          <span className="text-xs tabular-nums text-subtle">{r.population != null ? r.population.toLocaleString() : "—"}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (query.trim().length >= 2 || state) && !searching && canLaunch && !locked ? (
              <p className="text-xs text-subtle">No cities match. Check the spelling or clear the state filter.</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              {cities.length === 0 ? <span className="text-xs text-subtle">No cities selected yet.</span> : cities.map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1 rounded-full border bg-surface-2 py-0.5 pl-2 pr-1 text-xs">
                  <MapPin className="size-3 text-subtle" />{c.city}, {c.state}
                  <button type="button" aria-label={`Remove ${c.city}, ${c.state}`} className="rounded-full p-0.5 text-muted hover:bg-surface hover:text-fg" onClick={() => setCities((prev) => prev.filter((p) => p.id !== c.id))}>
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              {cities.length > 1 ? <button type="button" className="ml-1 text-xs text-muted hover:text-fg hover:underline" onClick={() => setCities([])}>Clear all</button> : null}
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Industries</h4>
              <span className="text-xs text-subtle">{industries.length} selected</span>
            </div>
            <CheckGrid options={INDUSTRIES.map((i) => [i.key, i.name])} selected={industries} onChange={setIndustries} />
          </section>

          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Leads per city × industry" hint="Capped by the campaign limit in Settings.">
              <Input type="number" min={1} max={500} step={1} value={perTarget} onChange={(e) => setPerTarget(e.target.value)} />
            </Field>
            <Field label="ZIP code (optional)" hint="Centres the search on this ZIP.">
              <Input value={zip} onChange={(e) => setZip(e.target.value)} inputMode="numeric" maxLength={10} placeholder="e.g. 32801" />
            </Field>
            <Field label="Radius in km (optional)">
              <Input type="number" min={1} max={200} step={1} value={radius} onChange={(e) => setRadius(e.target.value)} placeholder="e.g. 25" />
            </Field>
            <Field label="Campaign name (optional)" hint="Left blank, a name is generated.">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
            </Field>
          </section>

          <details className="rounded-lg border px-4 py-3" open={statuses.length > 0 || services.length > 0}>
            <summary className="cursor-pointer text-sm font-medium">Optional focus: website status and services to pitch</summary>
            <div className="mt-3 space-y-4">
              <Notice tone="info">
                Discovery sources cannot pre-filter by website condition. Every discovered business is audited, and you can then filter the results by website status in the Lead Database. These choices are stored on the campaign as your intended focus.
              </Notice>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted">Website status of interest</div>
                <CheckGrid options={Object.entries(WEBSITE_STATUSES)} selected={statuses} onChange={setStatuses} columns="sm:grid-cols-2 lg:grid-cols-3" />
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted">Services to pitch</div>
                <CheckGrid options={Object.entries(SERVICES)} selected={services} onChange={setServices} columns="sm:grid-cols-2 lg:grid-cols-3" />
              </div>
            </div>
          </details>
        </fieldset>

        {!plan ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="text-xs text-muted">
              {pairs > 0
                ? <><span className="tabular-nums">{cities.length}</span> {cities.length === 1 ? "city" : "cities"} × <span className="tabular-nums">{industries.length}</span> {industries.length === 1 ? "industry" : "industries"} = <span className="tabular-nums">{pairs}</span> target{pairs === 1 ? "" : "s"}, up to <span className="tabular-nums">{(pairs * per).toLocaleString()}</span> businesses requested.</>
                : "Select at least one city and one industry."}
            </p>
            <Button variant="primary" disabled={!ready || pending || !canLaunch} onClick={estimate}>
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Estimate cost
            </Button>
          </div>
        ) : (
          <div className="space-y-4 rounded-xl border bg-surface-2/40 p-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-muted">Estimated total</div>
                <div className="text-2xl font-semibold tabular-nums tracking-tight">{money(plan.estimate.totalCents)}</div>
                <div className="mt-0.5 text-xs text-muted">
                  <span className="tabular-nums">{money(plan.estimate.perLeadCents)}</span> per lead · up to <span className="tabular-nums">{plan.estimate.leads.toLocaleString()}</span> leads across <span className="tabular-nums">{plan.targets}</span> target{plan.targets === 1 ? "" : "s"}
                </div>
              </div>
              <div className="flex gap-6 text-xs text-muted">
                <div><div>AI</div><div className="text-sm font-medium tabular-nums text-fg">{money(plan.estimate.aiCents)}</div></div>
                <div><div>Data providers</div><div className="text-sm font-medium tabular-nums text-fg">{money(plan.estimate.providerCents)}</div></div>
              </div>
            </div>

            <ul className="divide-y rounded-lg border bg-surface text-sm">
              {plan.estimate.lines.map((l) => (
                <li key={l.label} className="flex items-start justify-between gap-4 px-3 py-2">
                  <div className="min-w-0"><div>{l.label}</div><div className="text-xs text-subtle">{l.note}</div></div>
                  <div className="shrink-0 tabular-nums">{money(l.cents)}</div>
                </li>
              ))}
            </ul>

            {plan.alreadyCovered > 0 ? (
              <Notice tone="info">
                {plan.alreadyCovered} of these city × industry pairs {plan.alreadyCovered === 1 ? "was" : "were"} researched before; known businesses are skipped as duplicates.
              </Notice>
            ) : null}

            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">
              {plan.estimate.assumptions.map((a) => <li key={a}>{a}</li>)}
            </ul>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
              <span className="mr-auto text-xs text-muted">Discard to change the selection, or approve to queue discovery now.</span>
              <Button disabled={pending} onClick={() => run(() => cancelCampaign(plan.campaignId), { success: "Plan discarded.", onDone: () => setPlan(null) })}>Discard</Button>
              <Button variant="primary" disabled={pending} onClick={() => run(() => approveCampaign(plan.campaignId), { success: "Campaign launched. Discovery is queued.", onDone: reset })}>
                {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Approve &amp; launch
              </Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

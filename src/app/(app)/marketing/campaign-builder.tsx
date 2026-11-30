"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { Modal, useAction } from "@/components/client";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { cn } from "@/lib/utils";
import { createMarketingCampaign, searchLocations } from "@/server/actions";

type Loc = { id: string; city: string; state: string; population: number | null };
type Option = { key: string; name: string };

export function CampaignBuilder({ services, industries, canLaunch }: { services: Option[]; industries: Option[]; canLaunch: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" disabled={!canLaunch} title={canLaunch ? undefined : "Your role cannot create campaigns"} onClick={() => setOpen(true)}><Plus className="size-4" />New campaign</Button>
      {open ? <BuilderModal services={services} industries={industries} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function BuilderModal({ services, industries, onClose }: { services: Option[]; industries: Option[]; onClose: () => void }) {
  const { pending, run } = useAction();
  const [name, setName] = useState("");
  const [service, setService] = useState(services[0]?.key ?? "");
  const [picked, setPicked] = useState<string[]>([]);
  const [cities, setCities] = useState<Loc[]>([]);
  const [brief, setBrief] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ term: string; rows: Loc[]; error: string | null }>({ term: "", rows: [], error: null });
  const term = q.trim();
  const results = found.term === term ? found.rows : [];
  const searchError = found.term === term ? found.error : null;
  const searching = term.length >= 2 && found.term !== term;

  useEffect(() => {
    if (term.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      try { const rows = await searchLocations(term); if (live) setFound({ term, rows, error: null }); }
      catch { if (live) setFound({ term, rows: [], error: "City search failed. Try again." }); }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [term]);

  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => createMarketingCampaign({ name, service, industries: picked, locationIds: cities.map((c) => c.id), brief }), { success: "Campaign created. Strategy, messaging and an email sequence are being generated.", onDone: onClose });
  };
  const shown = results.filter((r) => !cities.some((c) => c.id === r.id));

  return (
    <Modal open onClose={onClose} wide title="New marketing campaign" description="Creating a campaign queues three assets: a strategy, a messaging framework and an email sequence.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Campaign name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Spring roofing websites" required autoFocus /></Field>
          <Field label="Service"><Select value={service} onChange={(e) => setService(e.target.value)}>{services.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</Select></Field>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-muted">Industries</span>
            <span className="text-subtle">{picked.length ? `${picked.length} selected` : "None selected means all industries"}</span>
          </div>
          <div className="scroll-thin flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-lg border p-2.5">
            {industries.map((i) => {
              const on = picked.includes(i.key);
              return <button key={i.key} type="button" aria-pressed={on} onClick={() => toggle(i.key)} className={cn("rounded-full border px-2.5 py-1 text-xs transition-colors", on ? "border-accent/30 bg-accent-soft font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-fg")}>{i.name}</button>;
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <Field label="Cities (optional)" hint="Type at least two letters. Leave empty to cover every city in your pipeline.">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for a city" autoComplete="off" />
          </Field>
          {cities.length ? (
            <div className="flex flex-wrap gap-1.5">
              {cities.map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1 rounded-full border bg-surface-2 py-0.5 pl-2.5 pr-1 text-xs text-fg">
                  {c.city}, {c.state}
                  <button type="button" onClick={() => setCities((p) => p.filter((x) => x.id !== c.id))} className="rounded-full p-0.5 text-muted hover:bg-surface hover:text-fg" aria-label={`Remove ${c.city}`}><X className="size-3" /></button>
                </span>
              ))}
            </div>
          ) : null}
          {term.length >= 2 ? (
            <div className="rounded-lg border">
              {searching ? <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" />Searching…</div>
                : searchError ? <div className="px-3 py-2 text-xs text-danger">{searchError}</div>
                : shown.length ? (
                  <ul className="scroll-thin max-h-44 divide-y overflow-y-auto">
                    {shown.map((r) => (
                      <li key={r.id}>
                        <button type="button" onClick={() => { setCities((p) => [...p, r]); setQ(""); }} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2">
                          <span>{r.city}, {r.state}</span>
                          <span className="text-xs tabular-nums text-subtle">{r.population != null ? `Pop. ${r.population.toLocaleString()}` : "Population —"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <div className="px-3 py-2 text-xs text-muted">No matching cities{results.length ? " that are not already added" : ""}.</div>}
            </div>
          ) : null}
        </div>

        <Field label="Brief" hint="The angle, the offer and anything the agent should know. Optional, but it makes the assets more specific.">
          <Textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={4} placeholder="Target roofers with no website before storm season. Lead with a fixed-price starter site." />
        </Field>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={pending || !name.trim()}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Create campaign</Button>
        </div>
      </form>
    </Modal>
  );
}

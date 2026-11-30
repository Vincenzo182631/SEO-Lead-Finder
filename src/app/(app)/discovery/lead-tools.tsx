"use client";

import Link from "next/link";
import { useState } from "react";
import { FileUp, Loader2, Plus } from "lucide-react";
import { Modal, useAction, useToast } from "@/components/client";
import { Button, Field, Input, Notice, Select } from "@/components/ui";
import { INDUSTRIES, US_STATES } from "@/lib/constants";
import { createLeadManual, importCsv } from "@/server/actions";

const STATE_OPTIONS = Object.entries(US_STATES).sort((a, b) => a[1].localeCompare(b[1]));

export function LeadTools({ canWrite }: { canWrite: boolean }) {
  const [open, setOpen] = useState<"manual" | "csv" | null>(null);
  const title = canWrite ? undefined : "Your role cannot add leads";
  return (
    <>
      <Button disabled={!canWrite} title={title} onClick={() => setOpen("manual")}><Plus className="size-4" />Add business manually</Button>
      <Button disabled={!canWrite} title={title} onClick={() => setOpen("csv")}><FileUp className="size-4" />Import CSV</Button>
      <Modal open={open === "manual"} onClose={() => setOpen(null)} title="Add business manually" description="Adds one business to the lead database. Duplicates are detected before anything is created.">
        <ManualForm onClose={() => setOpen(null)} />
      </Modal>
      <Modal open={open === "csv"} onClose={() => setOpen(null)} title="Import CSV" description="Bring in a list of businesses you already have. Up to 2,000 rows per file.">
        <CsvForm onClose={() => setOpen(null)} />
      </Modal>
    </>
  );
}

function AnalyzeToggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>Analyze after adding<span className="block text-xs text-subtle">Queues website verification, audits and qualification. Uses AI and provider credits if connected.</span></span>
    </label>
  );
}

function ManualForm({ onClose }: { onClose: () => void }) {
  const { pending, run } = useAction();
  const toast = useToast();
  const [f, setF] = useState({ name: "", website: "", phone: "", email: "", address: "", city: "", state: "", zip: "", industry: "" });
  const [analyze, setAnalyze] = useState(true);
  const [result, setResult] = useState<{ duplicate?: string; leadId?: string } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((p) => ({ ...p, [k]: e.target.value })); setResult(null); };

  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      run(() => createLeadManual({ ...f, analyze }), {
        onDone: (r) => {
          if (!r.ok) return;
          setResult({ duplicate: r.duplicate, leadId: r.leadId });
          if (r.leadId) { toast(analyze ? "Business added and queued for analysis." : "Business added."); setF((p) => ({ ...p, name: "", website: "", phone: "", email: "", address: "", zip: "" })); }
        },
      });
    }}>
      <Field label="Business name"><Input required value={f.name} onChange={set("name")} maxLength={200} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Website (optional)" hint="Leave blank if the business has none."><Input value={f.website} onChange={set("website")} placeholder="example.com" /></Field>
        <Field label="Industry">
          <Select value={f.industry} onChange={set("industry")}>
            <option value="">Not specified</option>
            {INDUSTRIES.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}
          </Select>
        </Field>
        <Field label="Phone (optional)"><Input value={f.phone} onChange={set("phone")} type="tel" /></Field>
        <Field label="Email (optional)"><Input value={f.email} onChange={set("email")} type="email" /></Field>
      </div>
      <Field label="Street address (optional)"><Input value={f.address} onChange={set("address")} /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="City"><Input required value={f.city} onChange={set("city")} /></Field>
        <Field label="State">
          <Select required value={f.state} onChange={set("state")}>
            <option value="">Select</option>
            {STATE_OPTIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </Select>
        </Field>
        <Field label="ZIP (optional)"><Input value={f.zip} onChange={set("zip")} maxLength={10} /></Field>
      </div>
      <AnalyzeToggle checked={analyze} onChange={setAnalyze} />

      {result?.duplicate ? <Notice tone="warning" title="Not added — duplicate">{result.duplicate}</Notice> : null}
      {result?.leadId ? <Notice tone="success" title="Business added" action={<Link href={`/leads/${result.leadId}`} className="text-sm font-medium underline">Open lead</Link>}>You can add another or close this window.</Notice> : null}

      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" onClick={onClose}>Close</Button>
        <Button type="submit" variant="primary" disabled={pending}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Add business</Button>
      </div>
    </form>
  );
}

function CsvForm({ onClose }: { onClose: () => void }) {
  const { pending, run } = useAction();
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; text: string; lines: number } | null>(null);
  const [industry, setIndustry] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [analyze, setAnalyze] = useState(false);
  const [result, setResult] = useState<{ created: number; duplicates: number; skipped: number } | null>(null);

  const read = (f: File | undefined) => {
    setResult(null);
    if (!f) { setFile(null); return; }
    // Server actions accept request bodies up to 1 MB by default.
    if (f.size > 900 * 1024) { setFile(null); toast("That file is larger than 900 KB. Split it into smaller files.", "error"); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      setFile({ name: f.name, text, lines: Math.max(0, text.split(/\r?\n/).filter((l) => l.trim()).length - 1) });
    };
    reader.onerror = () => { setFile(null); toast("Could not read that file.", "error"); };
    reader.readAsText(f);
  };

  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      if (!file) return;
      run(() => importCsv(file.text, { industry, city: city.trim() || undefined, state: state || undefined, analyze }), {
        onDone: (r) => { if (r.ok) setResult({ created: r.created, duplicates: r.duplicates, skipped: r.skipped }); },
      });
    }}>
      <div className="rounded-lg border bg-surface-2/50 px-3 py-2.5 text-xs text-muted">
        The first line must be a header row. Accepted headers:{" "}
        <code className="text-fg">name, website, phone, email, address, city, state, zip, industry</code>.
        Each row needs a name, city and state — rows missing them are skipped unless you set defaults below.
      </div>
      <Field label="CSV file" hint={file ? `${file.name} — about ${file.lines.toLocaleString()} data row${file.lines === 1 ? "" : "s"}${file.lines > 2000 ? " (only the first 2,000 are imported)" : ""}` : "Choose a .csv file from your computer."}>
        <input type="file" accept=".csv,text/csv" required onChange={(e) => read(e.target.files?.[0])}
          className="block w-full text-sm text-muted file:mr-3 file:h-9 file:rounded-md file:border file:border-solid file:bg-surface file:px-3 file:text-sm file:font-medium file:text-fg hover:file:bg-surface-2" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Default industry" hint="Used when a row has none.">
          <Select value={industry} onChange={(e) => setIndustry(e.target.value)}>
            <option value="">Not specified</option>
            {INDUSTRIES.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}
          </Select>
        </Field>
        <Field label="Default city"><Input value={city} onChange={(e) => setCity(e.target.value)} /></Field>
        <Field label="Default state">
          <Select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">None</option>
            {STATE_OPTIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </Select>
        </Field>
      </div>
      <AnalyzeToggle checked={analyze} onChange={setAnalyze} />

      {result ? (
        <Notice tone={result.created > 0 ? "success" : "warning"} title="Import finished">
          <span className="tabular-nums">{result.created}</span> created · <span className="tabular-nums">{result.duplicates}</span> duplicates skipped · <span className="tabular-nums">{result.skipped}</span> rows skipped (missing name, city or state).
        </Notice>
      ) : null}

      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" onClick={onClose}>Close</Button>
        <Button type="submit" variant="primary" disabled={pending || !file}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Import</Button>
      </div>
    </form>
  );
}

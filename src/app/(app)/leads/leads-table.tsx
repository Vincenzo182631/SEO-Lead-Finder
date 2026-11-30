"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { useAction } from "@/components/client";
import { Badge, Button, ScorePill, Select, StatusBadge, Table, Td, Th, Tr } from "@/components/ui";
import { PIPELINE_STAGES } from "@/lib/constants";
import { bulkLeads } from "@/server/actions";

/** Plain, pre-formatted row (dates are formatted on the server so client and server render identically). */
export interface LeadTableRow {
  id: string; name: string; domain: string | null; hasWebsite: boolean; location: string; industry: string;
  websiteStatus: string | null; websiteStatusLabel: string; websiteStatusTone: "neutral" | "success" | "warning" | "danger" | "info" | "accent";
  websiteScore: number | null; seoScore: number | null; aeoScore: number | null; geoScore: number | null;
  leadScore: number | null; category: string | null; service: string | null; stage: string; emailStatus: string;
  nextFollowUp: string | null; followUpOverdue: boolean; source: string;
}

export function LeadsTable({ rows, canWrite }: { rows: LeadTableRow[]; canWrite: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { pending, run } = useAction();
  const allRef = useRef<HTMLInputElement>(null);

  // Drop selections that are no longer on this page (after delete, filter or page change).
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(rows.map((r) => r.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [rows]);

  const all = rows.length > 0 && selected.size === rows.length;
  useEffect(() => { if (allRef.current) allRef.current.indeterminate = selected.size > 0 && !all; }, [selected, all]);

  const toggle = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulk = (action: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    run(() => bulkLeads([...selected], action), { success: (r) => (r.ok ? r.message : "Done."), onDone: () => setSelected(new Set()) });
  };
  const n = selected.size;

  return (
    <div>
      {n > 0 ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-accent-soft px-5 py-2.5" role="toolbar" aria-label="Bulk actions">
          <span className="mr-1 text-sm font-medium text-accent tabular-nums">{n} selected</span>
          {pending ? <Loader2 className="size-4 animate-spin text-accent" /> : null}
          <Button size="sm" disabled={pending || !canWrite} onClick={() => bulk("analyze")} title="Run the audit and qualification agents on leads that have not been analysed">Analyze</Button>
          <Button size="sm" disabled={pending || !canWrite} onClick={() => bulk("reanalyze")} title="Ignore cached audits and analyse again">Re-analyze</Button>
          <Button size="sm" disabled={pending || !canWrite} onClick={() => bulk("draft")} title="Run the sales review and draft an outreach email for approval">Prepare outreach</Button>
          <Select aria-label="Move to stage" className="h-7 w-44 text-xs" value="" disabled={pending || !canWrite}
            onChange={(e) => {
              const key = e.target.value;
              if (!key) return;
              bulk(`stage:${key}`, `Move ${n} lead(s) to "${PIPELINE_STAGES.find((s) => s.key === key)?.name}"?`);
            }}>
            <option value="">Move to stage…</option>
            {PIPELINE_STAGES.filter((s) => s.key !== "do_not_contact").map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </Select>
          <Button size="sm" disabled={pending || !canWrite}
            onClick={() => bulk("stage:do_not_contact", `Mark ${n} lead(s) as Do Not Contact? Their email addresses are added to the suppression list and scheduled follow-ups are cancelled.`)}>
            Mark Do Not Contact
          </Button>
          <Button size="sm" variant="danger" disabled={pending || !canWrite}
            onClick={() => bulk("delete", `Permanently delete ${n} lead(s) with their audits, emails and history? This cannot be undone.`)}>
            Delete
          </Button>
          {!canWrite ? <span className="text-xs text-muted">Your role is read-only.</span> : null}
          <button type="button" className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-fg" onClick={() => setSelected(new Set())}><X className="size-3.5" />Clear selection</button>
        </div>
      ) : null}

      <Table>
        <thead>
          <tr>
            <Th className="w-8"><input ref={allRef} type="checkbox" aria-label="Select all leads on this page" className="accent-[var(--accent)]" checked={all} onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))} /></Th>
            <Th>Business</Th><Th>Location</Th><Th>Industry</Th><Th>Website status</Th>
            <Th title="Website quality score">Web</Th><Th>SEO</Th><Th title="Answer engine optimisation">AEO</Th><Th title="Generative engine optimisation">GEO</Th>
            <Th>Lead score</Th><Th>Recommended service</Th><Th>Stage</Th><Th>Email</Th><Th>Next follow-up</Th><Th>Source</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Tr key={r.id} className={selected.has(r.id) ? "bg-accent-soft/50" : undefined}>
              <Td><input type="checkbox" aria-label={`Select ${r.name}`} className="accent-[var(--accent)]" checked={selected.has(r.id)} onChange={() => toggle(r.id)} /></Td>
              <Td className="min-w-52">
                <Link href={`/leads/${r.id}`} className="font-medium text-fg hover:text-accent hover:underline">{r.name}</Link>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-subtle">
                  {r.domain ? <span className="truncate">{r.domain}</span> : null}
                  {!r.hasWebsite ? <Badge tone="warning">No website</Badge> : null}
                </div>
              </Td>
              <Td className="whitespace-nowrap text-muted">{r.location}</Td>
              <Td className="whitespace-nowrap text-muted">{r.industry}</Td>
              <Td>{r.websiteStatus ? <Badge tone={r.websiteStatusTone}>{r.websiteStatusLabel}</Badge> : <Badge title="This lead has not been analysed yet">Pending analysis</Badge>}</Td>
              <Td><ScorePill value={r.websiteScore} /></Td>
              <Td><ScorePill value={r.seoScore} /></Td>
              <Td><ScorePill value={r.aeoScore} /></Td>
              <Td><ScorePill value={r.geoScore} /></Td>
              <Td className="whitespace-nowrap">
                <div className="flex items-center gap-1.5"><ScorePill value={r.leadScore} kind="lead" />{r.category ? <span className="text-xs text-muted">{r.category}</span> : null}</div>
              </Td>
              <Td className="whitespace-nowrap">{r.service ?? <span className="text-xs text-subtle">—</span>}</Td>
              <Td><Badge tone="info">{r.stage}</Badge></Td>
              <Td>{r.emailStatus === "none" ? <span className="text-xs text-subtle">—</span> : <StatusBadge status={r.emailStatus} />}</Td>
              <Td className="whitespace-nowrap">{r.nextFollowUp ? <span className={r.followUpOverdue ? "text-danger" : "text-muted"} title={r.followUpOverdue ? "Overdue" : undefined}>{r.nextFollowUp}</span> : <span className="text-xs text-subtle">—</span>}</Td>
              <Td className="whitespace-nowrap text-xs text-muted">{r.source}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

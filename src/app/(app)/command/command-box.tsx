"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, Loader2, Play, X } from "lucide-react";
import type { CommandResult } from "@/agents/orchestrator";
import { useAction } from "@/components/client";
import { Badge, Button, Card, CardBody, CardHeader, DataBadge, Table, Td, Textarea, Th, Tr } from "@/components/ui";
import { WEBSITE_STATUSES, industryName } from "@/lib/constants";
import { cn, formatMoney, titleCase } from "@/lib/utils";
import { approveCampaign, cancelCampaign, runCommand } from "@/server/actions";

interface Entry { id: number; text: string; result: CommandResult; decision?: "approved" | "cancelled" }

const KIND: Record<CommandResult["kind"], { label: string; tone: "success" | "warning" | "info" | "danger" }> = {
  workflow: { label: "Workflow started", tone: "success" }, approval: { label: "Needs approval", tone: "warning" }, answer: { label: "Answer", tone: "info" }, error: { label: "Not understood", tone: "danger" },
};

function chips(c: CommandResult["command"]): string[] {
  const out = [`Intent: ${titleCase(c.intent)}`];
  for (const x of c.cities) out.push(`City: ${x.city}${x.state ? `, ${x.state}` : ""}`);
  for (const s of c.states) out.push(`State: ${s}`);
  for (const i of c.industries) out.push(`Industry: ${industryName(i)}`);
  if (c.count) out.push(`Count: ${c.count}`);
  for (const w of c.websiteStatus) out.push(`Website: ${WEBSITE_STATUSES[w]}`);
  if (c.seoScoreBelow) out.push(`SEO score below ${c.seoScoreBelow}`);
  if (c.leadScoreMin) out.push(`Lead score ${c.leadScoreMin}+`);
  return out;
}

export function CommandBox({ examples, allowed }: { examples: string[]; allowed: boolean }) {
  const [text, setText] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const { pending, run } = useAction();

  const submit = () => {
    const value = text.trim();
    if (!value || pending) return;
    run(() => runCommand(value), {
      onDone: (r) => {
        if (!r.ok) return;
        setEntries((prev) => [{ id: Date.now(), text: value, result: r.result }, ...prev].slice(0, 5));
        setText("");
      },
    });
  };
  const decide = (id: number, decision: Entry["decision"]) => setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, decision } : e)));

  return (
    <Card>
      <CardHeader title="Tell the agent team what to do" description="Plain English. The orchestrator turns it into a workflow or a query; anything above your approval threshold waits for you." />
      <CardBody className="space-y-4">
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={3} disabled={!allowed || pending} aria-label="Command"
            placeholder={allowed ? "e.g. Find 50 roofing companies in Orlando, Florida" : "Your role cannot run commands"}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-subtle">Press Ctrl/⌘ + Enter to run.</span>
            <Button type="submit" variant="primary" disabled={!allowed || pending || !text.trim()} title={allowed ? undefined : "Your role cannot run commands"}>
              {pending ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}{pending ? "Working…" : "Run"}
            </Button>
          </div>
        </form>

        <div>
          <div className="mb-2 text-xs font-medium text-muted">Examples — click to load</div>
          <div className="flex flex-wrap gap-2">
            {examples.map((ex) => (
              <button key={ex} type="button" disabled={!allowed} onClick={() => setText(ex)}
                className="rounded-full border bg-surface-2/60 px-3 py-1 text-left text-xs text-muted transition-colors hover:border-border-strong hover:text-fg disabled:opacity-50">{ex}</button>
            ))}
          </div>
        </div>

        {entries.length ? (
          <div className="space-y-3 border-t pt-4">
            {entries.map((e, i) => <ResultCard key={e.id} entry={e} latest={i === 0} allowed={allowed} onDecision={decide} />)}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

function ResultCard({ entry, latest, allowed, onDecision }: { entry: Entry; latest: boolean; allowed: boolean; onDecision: (id: number, d: Entry["decision"]) => void }) {
  const { result: r } = entry;
  const { pending, run } = useAction();
  const kind = KIND[r.kind];
  return (
    <div className={cn("rounded-lg border", latest ? "bg-surface" : "bg-surface-2/40")}>
      <div className="space-y-2.5 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={kind.tone}>{kind.label}</Badge>
          <DataBadge status={r.parsedBy === "ai" ? "ai" : "rules"} />
          <span className="text-xs text-subtle">Parsed by {r.parsedBy === "ai" ? "the orchestrator model" : "keyword rules"}</span>
        </div>
        <p className="text-xs text-muted">“{entry.text}”</p>
        <p className="text-sm leading-relaxed text-fg">{r.message}</p>
        <div className="flex flex-wrap gap-1.5">{chips(r.command).map((c) => <Badge key={c}>{c}</Badge>)}</div>
        {r.command.notes ? <p className="text-xs text-subtle">Note: {r.command.notes}</p> : null}
        {r.estimateCents != null ? <p className="flex items-center gap-2 text-xs text-muted">Estimated cost <span className="font-medium tabular-nums text-fg">{formatMoney(r.estimateCents)}</span><DataBadge status="estimated" /></p> : null}

        {r.kind === "approval" && r.campaignId ? (
          entry.decision ? (
            <p className="text-xs font-medium text-muted">{entry.decision === "approved" ? "Approved — the workflow is running below." : "Cancelled — nothing was launched."}</p>
          ) : (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="primary" disabled={pending || !allowed} onClick={() => run(() => approveCampaign(r.campaignId!), { success: "Campaign approved — agents are starting.", onDone: () => onDecision(entry.id, "approved") })}>
                {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}Approve &amp; launch
              </Button>
              <Button size="sm" disabled={pending || !allowed} onClick={() => run(() => cancelCampaign(r.campaignId!), { success: "Campaign cancelled.", onDone: () => onDecision(entry.id, "cancelled") })}>
                <X className="size-3.5" />Cancel
              </Button>
            </div>
          )
        ) : null}
        {r.kind === "workflow" ? <p className="text-xs text-muted">Progress appears under “Workflows in progress” below.</p> : null}
      </div>

      {r.table ? (
        r.table.rows.length ? (
          <div className="border-t">
            <Table>
              <thead><tr>{r.table.columns.map((c) => <Th key={c}>{c}</Th>)}</tr></thead>
              <tbody>
                {r.table.rows.map((row, ri) => {
                  const leadId = r.table?.leadIds?.[ri];
                  return (
                    <Tr key={ri}>
                      {row.map((cell, ci) => (
                        <Td key={ci} className={typeof cell === "number" ? "tabular-nums" : undefined}>
                          {ci === 0 && leadId ? <Link href={`/leads/${leadId}`} className="font-medium text-fg hover:text-accent">{cell ?? "—"}</Link> : cell ?? "—"}
                        </Td>
                      ))}
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        ) : <p className="border-t px-4 py-3 text-xs text-subtle">No rows matched.</p>
      ) : null}
    </div>
  );
}

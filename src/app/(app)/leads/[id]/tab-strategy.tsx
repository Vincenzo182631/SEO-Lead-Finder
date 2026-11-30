import type { StrategyReportT } from "@/agents/sales";
import { CopyButton } from "@/components/client";
import { Badge, Card, DataBadge, EmptyState, Notice, StatusBadge, type Tone } from "@/components/ui";
import { SERVICES, type ServiceKey } from "@/lib/constants";
import { formatDate, titleCase } from "@/lib/utils";
import { QueueButton } from "./lead-controls";
import { Bullets, Prose, Section, agentName, list, str, type TabProps } from "./parts";

type Strategy = Partial<StrategyReportT> & { finalRecommendation?: string; reasoningSummary?: string; rounds?: number; generatedBy?: string; approvedAt?: string };

const KIND_TONE: Record<string, Tone> = { finding: "info", challenge: "warning", evidence: "neutral", revision: "accent", decision: "success", handoff: "neutral", note: "neutral" };
const evidenceIds = (e: unknown[] | null): string[] => (e ?? []).map((x) => (typeof x === "string" ? x : x && typeof x === "object" && "id" in x ? String((x as { id: unknown }).id) : "")).filter(Boolean);

export function StrategyTab({ d, canWrite }: TabProps) {
  const s = (d.lead.salesStrategy ?? null) as Strategy | null;
  const review = d.review;
  const isDnc = d.lead.stageKey === "do_not_contact";

  if (!s && !review) {
    return (
      <Card>
        <EmptyState title="No sales strategy yet" description="Preparing outreach runs the multi-agent review: the Sales Strategy agent drafts a recommendation, the specialist agents challenge it with evidence, and the Orchestrator rules on the final pitch. An email is then drafted for your approval — nothing is sent."
          action={<QueueButton leadId={d.lead.id} action="draft" canWrite={canWrite && !isDnc} variant="primary">Prepare outreach</QueueButton>} />
      </Card>
    );
  }

  const rounds = [...new Set(d.debate.map((m) => m.round))].sort((a, b) => a - b);
  const aiReview = (review?.generatedBy ?? s?.generatedBy) === "ai";
  const evidence = Array.isArray(s?.evidence) ? s.evidence : [];

  return (
    <div className="space-y-5">
      {s ? (
        <Section title="Sales intelligence report" description={s.approvedAt ? `Approved ${formatDate(s.approvedAt, true)}` : undefined} action={<DataBadge status={s.generatedBy ?? "rules"} />}>
          <div className="space-y-5">
            {str(s.finalRecommendation) ? <Notice tone="accent" title="Final recommendation">{s.finalRecommendation}</Notice> : null}
            <div className="grid gap-5 md:grid-cols-2">
              <Prose label="Biggest problem">{str(s.biggestProblem)}</Prose>
              <Prose label="Why it matters to the owner">{str(s.whyItMatters)}</Prose>
              <Prose label="Commercial impact">{str(s.commercialImpact)}</Prose>
              <Prose label="Recommended service">{s.recommendedService ? SERVICES[s.recommendedService as ServiceKey] ?? titleCase(s.recommendedService) : null}</Prose>
              <Prose label="Why our offer is relevant">{str(s.whyRelevant)}</Prose>
              <div><div className="mb-1 text-xs font-medium text-muted">What to avoid pitching</div><Bullets items={list(s.avoidPitching)} empty="Nothing flagged." /></div>
            </div>
            <div className="rounded-lg border bg-surface-2/50 p-4">
              <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-muted">Best opening message</span>{str(s.openingMessage) ? <CopyButton text={s.openingMessage!} /> : null}</div>
              <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed">{str(s.openingMessage) ?? "—"}</p>
            </div>
            <div>
              <div className="mb-2 text-xs font-medium text-muted">Supporting evidence</div>
              {evidence.length ? (
                <ul className="divide-y rounded-lg border">
                  {evidence.map((e, i) => (
                    <li key={`${e.id}-${i}`} className="flex flex-col gap-1.5 px-4 py-2.5 text-sm sm:flex-row sm:items-start sm:gap-3">
                      <code className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">{e.id}</code>
                      <span className="break-words">{e.point}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">No evidence items were cited.</p>}
              <p className="mt-2 text-xs text-subtle">Each id refers to a check on the Website, SEO or AEO / GEO tab, so every claim can be verified against the audit.</p>
            </div>
          </div>
        </Section>
      ) : (
        <Notice tone="info" title="Review in progress">The agents are still reviewing this lead. The final report appears here when the Orchestrator issues its recommendation.</Notice>
      )}

      <Section title="Multi-agent review transcript" flush
        description={review ? `${review.rounds} of ${review.maxRounds} round${review.maxRounds === 1 ? "" : "s"} used · started ${formatDate(review.createdAt, true)}` : "No review recorded"}
        action={review ? <><StatusBadge status={review.status} /><Badge tone={aiReview ? "accent" : "neutral"}>{aiReview ? "AI agents" : "Rule-based"}</Badge></> : undefined}>
        {review && !aiReview ? (
          <div className="border-b p-5"><Notice tone="neutral">This review was produced by deterministic rules because no AI key was connected, so there was no agent debate. Connect an AI key under Integrations and prepare outreach again for a full review.</Notice></div>
        ) : null}
        {d.debate.length ? (
          <div className="divide-y">
            {rounds.map((r) => (
              <section key={r}>
                <div className="bg-surface-2/60 px-5 py-2 text-xs font-semibold uppercase tracking-wide text-muted">{r === 0 ? "Opening" : `Round ${r}`}</div>
                <ol className="divide-y">
                  {d.debate.filter((m) => m.round === r).map((m) => {
                    const ids = evidenceIds(m.evidence);
                    return (
                      <li key={m.id} className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-medium">{agentName(m.fromAgent)}</span>
                          {m.toAgent ? <span className="text-xs text-subtle">to {agentName(m.toAgent)}</span> : null}
                          <Badge tone={KIND_TONE[m.kind] ?? "neutral"} className="capitalize">{m.kind}</Badge>
                          <span className="ml-auto text-xs tabular-nums text-subtle">{formatDate(m.createdAt, true)}</span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-line break-words text-sm leading-relaxed text-fg">{m.content}</p>
                        {ids.length ? <div className="mt-2 flex flex-wrap items-center gap-1.5"><span className="text-xs text-subtle">Evidence</span>{ids.map((id) => <code key={id} className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">{id}</code>)}</div> : null}
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
        ) : <p className="px-5 py-6 text-center text-sm text-muted">No messages were exchanged in this review.</p>}
        {str(s?.reasoningSummary) ? <div className="border-t px-5 py-3.5"><Prose label="How the disagreement was resolved">{s!.reasoningSummary}</Prose></div> : null}
      </Section>
    </div>
  );
}

import type { WebsiteAuditResult } from "@/engine/audits";
import { ChecksTable, SourcesRow, checksOf } from "@/components/audit";
import { ScoreRadar } from "@/components/charts";
import { Badge, Card, DataBadge, EmptyState, ProgressBar, ScoreRing, Table, Td, Th, Tr, scoreTone } from "@/components/ui";
import { WEBSITE_STATUSES } from "@/lib/constants";
import { formatDate, titleCase } from "@/lib/utils";
import { QueueButton } from "./lead-controls";
import { Bullets, ExtLink, KV, Prose, Section, list, safeUrl, str, type TabProps } from "./parts";

interface WebsiteFindings {
  areaScores?: Record<string, number | null>;
  facts?: Partial<WebsiteAuditResult["facts"]>;
  assessment?: { summary?: string; design?: string; ux?: string; content?: string; conversion?: string[]; trust?: string; topIssueIds?: string[] } | null;
  pages?: Array<{ url: string; kind?: string; title?: string | null; wordCount?: number | null; h1?: string | null }>;
  verification?: Array<Record<string, unknown>>;
}

const AREA_ORDER = ["Design", "Mobile", "Performance", "Security", "Navigation & UX", "Conversion", "Content", "Trust"];

export function WebsiteTab({ d, canWrite }: TabProps) {
  const a = d.websiteAudit;
  if (!a) {
    return (
      <Card>
        <EmptyState title="No website audit yet" description="The Website Intelligence Agent verifies the site, crawls the homepage and key pages, and scores design, mobile, speed, navigation, conversion, content and trust."
          action={<QueueButton leadId={d.lead.id} action="analyze" canWrite={canWrite} variant="primary">Analyze</QueueButton>} />
      </Card>
    );
  }
  const f = (a.findings ?? {}) as WebsiteFindings;
  const checks = checksOf(a.findings);
  const areas = Object.entries(f.areaScores ?? {});
  const scored = areas.filter((x): x is [string, number] => x[1] != null);
  const facts = f.facts ?? {};
  const as = f.assessment ?? null;
  const pages = Array.isArray(f.pages) ? f.pages : [];
  const top = checks.filter((c) => as?.topIssueIds?.includes(c.id));
  const finalUrl = safeUrl(facts.finalUrl);

  return (
    <div className="space-y-5">
      <Section title="Website assessment" description={`Audited ${formatDate(a.createdAt, true)} · ${a.pagesAnalyzed} page${a.pagesAnalyzed === 1 ? "" : "s"} analysed`}
        action={<><Badge tone={a.category === "strong" ? "success" : a.category === "needs_investigation" ? "neutral" : "warning"}>{WEBSITE_STATUSES[a.category as keyof typeof WEBSITE_STATUSES] ?? titleCase(a.category)}</Badge><DataBadge status={a.generatedBy} /></>}>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <ScoreRing value={a.score} label="Website score" size={92} />
          <div className="min-w-0 flex-1 space-y-3">
            <p className="whitespace-pre-line break-words text-sm leading-relaxed">{a.summary ?? "No summary was written for this audit."}</p>
            {a.score == null ? <p className="text-xs text-subtle">No score was assigned because there was no reachable website to measure.</p> : null}
            <SourcesRow sources={a.dataSources} />
          </div>
        </div>
      </Section>

      {as ? (
        <Section title="AI assessment" description="Written by the Website Intelligence Agent from the checks below. It cannot see the visual design, so design is judged from structural evidence." action={<DataBadge status="ai" />}>
          <div className="grid gap-5 md:grid-cols-2">
            <Prose label="Design">{str(as.design)}</Prose>
            <Prose label="Navigation and usability">{str(as.ux)}</Prose>
            <Prose label="Content">{str(as.content)}</Prose>
            <Prose label="Trust and credibility">{str(as.trust)}</Prose>
            <div><div className="mb-1 text-xs font-medium text-muted">Conversion problems</div><Bullets items={list(as.conversion)} empty="None called out." /></div>
            <div><div className="mb-1 text-xs font-medium text-muted">Most commercially important findings</div><Bullets items={top.map((c) => `${c.label} — ${c.evidence}`)} empty="None highlighted." /></div>
          </div>
        </Section>
      ) : checks.length ? (
        <p className="text-xs text-subtle">No AI-written assessment for this audit — the findings below are rule-based. Connect an AI key under Integrations to add a written interpretation.</p>
      ) : null}

      {areas.length ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Section title="Area scores" description="Share of weighted checks passed in each area.">
            <ScoreRadar data={scored.map(([name, value]) => ({ name, value }))} />
          </Section>
          <Section title="Score by area">
            <ul className="space-y-3">
              {[...areas].sort((x, y) => AREA_ORDER.indexOf(x[0]) - AREA_ORDER.indexOf(y[0])).map(([name, value]) => (
                <li key={name} className="grid grid-cols-[9rem_1fr_3rem] items-center gap-3 text-sm">
                  <span className="truncate text-muted">{name}</span>
                  {value != null ? <ProgressBar value={value} tone={scoreTone(value)} /> : <span className="text-xs text-subtle">Unavailable — no measurable checks</span>}
                  <span className="text-right font-medium tabular-nums">{value ?? "—"}</span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      ) : null}

      {f.facts ? (
        <Section title="Site facts" description="Extracted directly from the crawled pages.">
          <KV cols={3} rows={[
            ["Platform", facts.platform ?? "Not detected"],
            ["Final URL", finalUrl ? <ExtLink href={finalUrl}>{facts.finalUrl}</ExtLink> : null],
            ["Fetched via", facts.via ? `${facts.via}${facts.cached ? " (cached)" : ""}` : null],
            ["Homepage word count", facts.wordCountHome?.toLocaleString() ?? null],
            ["Footer copyright year", facts.copyrightYear ?? "Not found"],
            ["Pages analysed", facts.pagesAnalyzed ?? a.pagesAnalyzed],
            ["Calls to action found", list(facts.ctas).length ? <span className="flex flex-wrap gap-1.5">{list(facts.ctas).map((c, i) => <Badge key={i}>{c}</Badge>)}</span> : "None found"],
            ["Phone numbers on site", list(facts.phones).join(", ") || "None found"],
            ["Emails on site", list(facts.emails).join(", ") || "None found"],
          ]} />
        </Section>
      ) : null}

      {pages.length ? (
        <Section title="Pages analysed" flush>
          <Table>
            <thead><tr><Th>Page</Th><Th>Type</Th><Th>Title</Th><Th>First H1</Th><Th className="text-right">Words</Th></tr></thead>
            <tbody>
              {pages.map((p) => {
                const url = safeUrl(p.url);
                let path = p.url;
                try { path = new URL(p.url).pathname || "/"; } catch { /* keep the raw value */ }
                return (
                  <Tr key={p.url}>
                    <Td className="max-w-64 truncate">{url ? <ExtLink href={url}>{path}</ExtLink> : path}</Td>
                    <Td><Badge className="capitalize">{p.kind ?? "other"}</Badge></Td>
                    <Td className="min-w-48 max-w-80 text-muted">{p.title ?? "—"}</Td>
                    <Td className="min-w-40 max-w-72 text-muted">{p.h1 ?? "—"}</Td>
                    <Td className="text-right tabular-nums">{p.wordCount?.toLocaleString() ?? "—"}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </Section>
      ) : null}

      <Section title="All checks" description="Every automated check with its evidence. Unavailable checks could not be measured and are not counted as failures." flush>
        <ChecksTable checks={checks} areaOrder={AREA_ORDER} emptyLabel={a.category === "no_website" ? "There is no website to check. See the verification evidence on the Overview tab." : "No checks could be run because the site was not reachable."} />
      </Section>
    </div>
  );
}

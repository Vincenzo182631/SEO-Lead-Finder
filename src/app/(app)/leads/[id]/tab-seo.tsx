import { ChecksTable, IssueGroups, SourcesRow, checksOf } from "@/components/audit";
import { Badge, Card, DataBadge, EmptyState, Notice, ScoreRing, Table, Td, Th, Tr, type Tone } from "@/components/ui";
import { formatDate, titleCase } from "@/lib/utils";
import { QueueButton } from "./lead-controls";
import { Bullets, KV, Prose, Section, list, str, type TabProps } from "./parts";

interface SeoFindings {
  contentGaps?: string[];
  searchPosition?: { query: string; position: number | null; status: string } | null;
  narrative?: { summary?: string; strategy?: string; quickWins?: string[]; keywordThemes?: string[] } | null;
  backlinks?: { domainRating: number | null; referringDomains: number | null; backlinks: number | null } | null;
}

const COMPLEXITY: Record<string, [Tone, string]> = {
  low: ["success", "Mostly configuration and content fixes on the existing site."],
  medium: ["warning", "A mix of technical fixes and new content — a few weeks of focused work."],
  high: ["danger", "Structural problems that need development work before content can perform."],
};

export function NoAuditCard({ d, canWrite, what, detail }: TabProps & { what: string; detail: string }) {
  const noSite = d.lead.websiteStatus === "no_website";
  return (
    <Card>
      {noSite ? (
        <EmptyState title={`No ${what} audit — there is no website to audit`} description="This business has no website of its own (see the verification evidence on the Overview tab), so there is nothing to measure. That absence is the opportunity." />
      ) : d.lead.websiteStatus === "needs_investigation" ? (
        <EmptyState title={`No ${what} audit — the website could not be loaded`} description="The site was unreachable or disallows crawling, so it was not assessed. Re-analyze to try again."
          action={<QueueButton leadId={d.lead.id} action="reanalyze" canWrite={canWrite} variant="primary">Re-analyze</QueueButton>} />
      ) : (
        <EmptyState title={`No ${what} audit yet`} description={detail} action={<QueueButton leadId={d.lead.id} action="analyze" canWrite={canWrite} variant="primary">Analyze</QueueButton>} />
      )}
    </Card>
  );
}

export function SeoTab(props: TabProps) {
  const { d } = props;
  const a = d.seoAudit;
  if (!a) return <NoAuditCard {...props} what="SEO" detail="The SEO Intelligence Agent checks technical, on-page, local and off-page signals, then prioritises the issues and recommends a strategy." />;
  const f = (a.findings ?? {}) as SeoFindings;
  const checks = checksOf(a.findings);
  const n = f.narrative ?? null;
  const sources = (a.dataSources ?? {}) as Record<string, { status?: string; reason?: string } | undefined>;
  const bl = d.backlinks;
  const sp = f.searchPosition ?? null;
  const [cTone, cText] = COMPLEXITY[a.complexity ?? ""] ?? ["neutral" as Tone, "Not estimated."];

  return (
    <div className="space-y-5">
      <Section title="SEO health" description={`Audited ${formatDate(a.createdAt, true)}`} action={<DataBadge status={a.generatedBy} />}>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <div className="flex flex-wrap items-start gap-5">
            <ScoreRing value={a.score} label="Overall" size={92} />
            <ScoreRing value={a.technicalScore} label="Technical" />
            <ScoreRing value={a.onPageScore} label="On-page" />
            <ScoreRing value={a.localScore} label="Local" />
            {a.offPageScore != null ? <ScoreRing value={a.offPageScore} label="Off-page" /> : (
              <div className="flex flex-col items-center gap-1.5" title={sources.backlinks?.reason ?? "No backlink data provider connected"}>
                <div className="flex size-[76px] items-center justify-center rounded-full border-[6px] border-dashed text-[10px] font-medium text-subtle">Unavailable</div>
                <div className="text-xs text-muted">Off-page</div>
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <p className="whitespace-pre-line break-words text-sm leading-relaxed">{str(n?.summary) ?? a.summary ?? "No summary was written for this audit."}</p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">Estimated implementation complexity</span>
              <Badge tone={cTone} className="capitalize">{a.complexity ?? "Unknown"}</Badge>
              <span className="text-xs text-subtle">{cText}</span>
            </div>
            <SourcesRow sources={a.dataSources} />
          </div>
        </div>
      </Section>

      <Section title="Issues by priority" description="Failing and warning checks only. Anything that could not be measured is listed as unavailable under All checks, not here.">
        <IssueGroups checks={checks} titles={{ critical: "Critical issues", high: "High-priority opportunities", medium: "Medium priority", low: "Low priority" }} />
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Recommended strategy" action={<DataBadge status={n ? "ai" : "rules"} />}>
          {n ? (
            <div className="space-y-4">
              <Prose label="First 90 days">{str(n.strategy)}</Prose>
              {list(n.keywordThemes).length ? <div><div className="mb-1.5 text-xs font-medium text-muted">Keyword themes to target</div><div className="flex flex-wrap gap-1.5">{list(n.keywordThemes).map((k, i) => <Badge key={i}>{k}</Badge>)}</div><p className="mt-1.5 text-xs text-subtle">Themes only — no search volumes are implied.</p></div> : null}
            </div>
          ) : <p className="text-sm text-muted">No written strategy for this audit. Connect an AI key under Integrations and re-analyze to have the SEO agent write one; the prioritised issues above are the rule-based plan.</p>}
        </Section>
        <Section title="Quick wins" action={<DataBadge status={n ? "ai" : "rules"} />}>
          {n ? <Bullets items={list(n.quickWins)} empty="None identified." />
            : <Bullets items={checks.filter((c) => c.status === "fail" && c.recommendation && (c.severity === "critical" || c.severity === "high")).slice(0, 6).map((c) => c.recommendation!)} empty="No high-severity failures with a direct fix were found." />}
        </Section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Content gaps">
          <Bullets items={list(f.contentGaps)} empty="No content gaps were detected on the pages analysed." />
        </Section>
        <Section title="Search position" action={<DataBadge status={sp?.status ?? "unavailable"} />}>
          {sp ? (
            <div className="space-y-3">
              <KV rows={[["Query sampled", <span key="q" className="font-mono text-xs">{sp.query}</span>], ["Position in sample", sp.position != null ? `#${sp.position}` : sp.status === "unavailable" ? "Unavailable" : "Not found in the sampled results"]]} />
              <Notice tone="neutral">This is one web search sample for one query — not Google rank tracking. Results vary by location, device and time, so treat it as a signal, not a ranking.</Notice>
            </div>
          ) : <Notice tone="neutral">Unavailable — {sources.search?.reason ?? "no search sample exists for this lead. Search samples are taken when a discovery campaign scans a city with a search provider connected."}</Notice>}
        </Section>
      </div>

      <Section title="Keywords" description="Keywords the site targets and opportunities derived from its industry and location." flush>
        {d.keywords.length ? (
          <Table>
            <thead><tr><Th>Keyword</Th><Th>Intent</Th><Th>Kind</Th><Th>Monthly volume</Th><Th>Difficulty</Th><Th>Position</Th><Th>Source</Th></tr></thead>
            <tbody>
              {d.keywords.map((k) => (
                <Tr key={k.id}>
                  <Td className="font-medium">{k.keyword}</Td>
                  <Td className="capitalize text-muted">{k.intent ?? "—"}</Td>
                  <Td><Badge tone={k.kind === "targeted" ? "info" : k.kind === "competitor" ? "warning" : "accent"} className="capitalize">{k.kind}</Badge></Td>
                  <Td>{k.searchVolume != null ? <span className="flex items-center gap-2 tabular-nums">{k.searchVolume.toLocaleString()}<DataBadge status={k.dataStatus} /></span> : <span className="flex items-center gap-2 text-subtle">Unavailable<DataBadge status={k.dataStatus === "live" || k.dataStatus === "cached" ? "unavailable" : k.dataStatus} /></span>}</Td>
                  <Td className="tabular-nums text-muted">{k.difficulty ?? "—"}</Td>
                  <Td className="tabular-nums text-muted">{k.position != null ? `#${k.position}` : "—"}</Td>
                  <Td className="capitalize text-muted">{k.source.replace(/_/g, " ")}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : <p className="px-5 py-6 text-center text-sm text-muted">No keyword ideas were generated for this business.</p>}
        {d.keywords.some((k) => k.searchVolume == null) ? <p className="border-t px-5 py-2.5 text-xs text-subtle">{sources.keywordVolumes?.reason ?? "No keyword data provider connected"} — volumes are shown as unavailable rather than estimated.</p> : null}
      </Section>

      <Section title="Backlinks" action={<DataBadge status={bl ? bl.dataStatus : "unavailable"} />}>
        {bl ? (
          <KV cols={3} rows={[
            ["Domain", bl.domain],
            ["Domain rating", bl.domainRating != null ? Math.round(bl.domainRating * 10) / 10 : null],
            ["Referring domains", bl.referringDomains?.toLocaleString() ?? null],
            ["Backlinks", bl.backlinks?.toLocaleString() ?? null],
            ["Source", titleCase(bl.source)],
            ["Fetched", formatDate(bl.fetchedAt, true)],
          ]} />
        ) : <Notice tone="neutral">Unavailable — {sources.backlinks?.reason ?? "no backlink data provider is connected"}. Off-page SEO is left unscored instead of being guessed.</Notice>}
      </Section>

      <Section title="All checks" description="Grouped by Technical, On-Page, Local and Off-Page SEO, with the evidence behind each result." flush>
        <ChecksTable checks={checks} areaOrder={["Technical SEO", "On-Page SEO", "Local SEO", "Off-Page SEO"]} />
      </Section>
    </div>
  );
}

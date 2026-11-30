import type { CompetitorRow } from "@/agents/intelligence";
import { SourcesRow } from "@/components/audit";
import { GroupedBars } from "@/components/charts";
import { Badge, Card, DataBadge, EmptyState, ScorePill, Stat, Table, Td, Th, Tr } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { QueueButton } from "./lead-controls";
import { Bullets, ExtLink, Section, list, num, safeUrl, str, type TabProps } from "./parts";

type Scores = { websiteScore?: number | null; seoScore?: number | null; aeoScore?: number | null; geoScore?: number | null; searchPosition?: number | null };
interface CompetitorFindings {
  prospect?: Scores;
  averages?: Scores;
  gaps?: string[];
  backlinkTargets?: string[];
  narrative?: { summary?: string; competitorAdvantages?: string[]; prospectGaps?: string[]; reasonsToEngage?: string[] } | null;
  query?: string | null;
}

const Flag = ({ on }: { on: boolean }) => (on ? <Badge tone="success">Yes</Badge> : <span className="text-xs text-subtle">No</span>);

export function CompetitorsTab({ d, canWrite }: TabProps) {
  const a = d.competitorAnalysis;
  if (!a) {
    return (
      <Card>
        <EmptyState title="No competitor analysis yet" description="The Competitor agent finds the businesses that sit beside this one in local search, runs the same audit on each and shows where the prospect is behind."
          action={<QueueButton leadId={d.lead.id} action="analyze" canWrite={canWrite} variant="primary">Analyze</QueueButton>} />
      </Card>
    );
  }
  const f = (a.findings ?? {}) as CompetitorFindings;
  const rows = (Array.isArray(a.competitors) ? a.competitors : []) as unknown as CompetitorRow[];
  const analyzed = rows.filter((r) => r.status === "analyzed");
  const mine = f.prospect ?? { websiteScore: d.lead.websiteScore, seoScore: d.lead.seoScore, aeoScore: d.lead.aeoScore, geoScore: d.lead.geoScore, searchPosition: null };
  const avg = f.averages ?? {};
  const n = f.narrative ?? null;
  const landing = analyzed.flatMap((r) => (r.landingPages ?? []).map((p) => ({ ...p, competitor: r.name })));
  const chart = ([["Website", "websiteScore"], ["SEO", "seoScore"], ["AEO", "aeoScore"], ["GEO", "geoScore"]] as const).map(([name, k]) => ({ name, prospect: num(mine[k]), average: num(avg[k]) }));

  return (
    <div className="space-y-5">
      <Section title="Competitive position" description={`Analysed ${formatDate(a.createdAt, true)}${f.query ? ` · search sample: “${f.query}”` : ""}`} action={<DataBadge status={a.generatedBy} />}>
        <div className="space-y-3">
          <p className="whitespace-pre-line break-words text-sm leading-relaxed">{str(n?.summary) ?? a.summary ?? "No summary was written."}</p>
          <SourcesRow sources={a.dataSources} />
        </div>
      </Section>

      {rows.length ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Competitors analysed" value={analyzed.length} sub={rows.length > analyzed.length ? `${rows.length - analyzed.length} could not be loaded` : "Same automated audit applied to each"} />
            <Stat label="Gap score" value={a.score != null ? (a.score > 0 ? `+${a.score}` : a.score) : "—"} tone={a.score == null ? undefined : a.score > 0 ? "warning" : "success"} sub="Competitor average minus prospect (website + SEO). Positive means competitors are ahead." />
            <Stat label="Prospect position in sample" value={mine.searchPosition != null ? `#${mine.searchPosition}` : "—"} sub={mine.searchPosition != null ? "One web search sample, not rank tracking" : "Not found in the sample, or no sample available"} />
          </div>

          <Section title="Comparison" description="Scores come from the same automated audit applied to every site. Search positions come from one web search sample, not Google rank tracking." flush>
            <Table>
              <thead><tr><Th>Business</Th><Th className="text-right">Search pos.</Th><Th>Website</Th><Th>SEO</Th><Th>AEO</Th><Th>GEO</Th><Th className="text-right">Domain rating</Th><Th className="text-right">Sitemap pages</Th><Th>Blog</Th><Th>FAQ</Th><Th>Location pages</Th><Th>Schema types</Th></tr></thead>
              <tbody>
                <tr className="bg-accent-soft/60">
                  <Td className="min-w-52"><div className="font-semibold">{d.biz.name}</div><div className="text-xs text-muted">This prospect{d.biz.domain ? ` · ${d.biz.domain}` : " · no website"}</div></Td>
                  <Td className="text-right tabular-nums">{mine.searchPosition != null ? `#${mine.searchPosition}` : "—"}</Td>
                  <Td><ScorePill value={num(mine.websiteScore)} /></Td><Td><ScorePill value={num(mine.seoScore)} /></Td><Td><ScorePill value={num(mine.aeoScore)} /></Td><Td><ScorePill value={num(mine.geoScore)} /></Td>
                  <Td className="text-right tabular-nums">{d.backlinks?.domainRating != null ? Math.round(d.backlinks.domainRating) : "—"}</Td>
                  <Td className="text-right text-subtle" colSpan={5}>See the Website and SEO tabs for this business's own structure</Td>
                </tr>
                {rows.map((r) => {
                  const url = safeUrl(r.url);
                  return (
                    <Tr key={r.domain}>
                      <Td className="min-w-52"><div className="font-medium">{r.name}</div><div className="text-xs">{url ? <ExtLink href={url}>{r.domain}</ExtLink> : r.domain}{r.status === "unreachable" ? <span className="ml-2 text-subtle">could not be loaded</span> : null}</div></Td>
                      <Td className="text-right tabular-nums">{r.searchPosition != null ? `#${r.searchPosition}` : "—"}</Td>
                      <Td><ScorePill value={r.websiteScore} /></Td><Td><ScorePill value={r.seoScore} /></Td><Td><ScorePill value={r.aeoScore} /></Td><Td><ScorePill value={r.geoScore} /></Td>
                      <Td className="text-right tabular-nums">{r.domainRating != null ? Math.round(r.domainRating) : "—"}</Td>
                      <Td className="text-right tabular-nums">{r.pagesInSitemap?.toLocaleString() ?? "—"}</Td>
                      {r.status === "analyzed" ? <><Td><Flag on={r.hasBlog} /></Td><Td><Flag on={r.hasFaq} /></Td><Td><Flag on={r.hasLocationPages} /></Td></> : <><Td>—</Td><Td>—</Td><Td>—</Td></>}
                      <Td className="min-w-40">{r.schemaTypes?.length ? <span className="flex flex-wrap gap-1">{r.schemaTypes.map((s) => <Badge key={s}>{s}</Badge>)}</span> : <span className="text-xs text-subtle">{r.status === "analyzed" ? "None" : "—"}</span>}</Td>
                    </Tr>
                  );
                })}
                {analyzed.length ? (
                  <tr className="bg-surface-2/50">
                    <Td className="font-medium text-muted">Competitor average</Td><Td />
                    <Td><ScorePill value={num(avg.websiteScore)} /></Td><Td><ScorePill value={num(avg.seoScore)} /></Td><Td><ScorePill value={num(avg.aeoScore)} /></Td><Td><ScorePill value={num(avg.geoScore)} /></Td>
                    <Td colSpan={6} />
                  </tr>
                ) : null}
              </tbody>
            </Table>
            <p className="border-t px-5 py-2.5 text-xs text-subtle">Domain rating shows “—” when no backlink data provider is connected. It is never estimated.</p>
          </Section>

          {analyzed.length ? (
            <div className="grid gap-5 lg:grid-cols-2">
              <Section title="Prospect vs competitor average">
                <GroupedBars data={chart} keys={[{ key: "prospect", label: d.biz.name }, { key: "average", label: "Competitor average" }]} />
                {chart.some((c) => c.prospect == null) ? <p className="mt-2 text-xs text-subtle">Bars are missing where this business has no measurable score (for example, no website).</p> : null}
              </Section>
              <Section title="Structural gaps" description="Things several competitors have, counted from their sites.">
                <Bullets items={list(f.gaps)} empty="No structural pattern was shared by two or more competitors." />
                {n ? <div className="mt-4 space-y-4 border-t pt-4"><div><div className="mb-1 text-xs font-medium text-muted">What competitors do better</div><Bullets items={list(n.competitorAdvantages)} empty="None written." /></div><div><div className="mb-1 text-xs font-medium text-muted">Where this prospect falls short</div><Bullets items={list(n.prospectGaps)} empty="None written." /></div></div> : null}
              </Section>
            </div>
          ) : null}

          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Competitor landing pages" description="Service and location pages found on competitor sites." flush>
              {landing.length ? (
                <ul className="divide-y">
                  {landing.slice(0, 24).map((p, i) => {
                    const url = safeUrl(p.url);
                    return <li key={`${p.url}-${i}`} className="px-5 py-2.5 text-sm"><div className="break-words">{url ? <ExtLink href={url}>{p.title ?? p.url}</ExtLink> : p.title ?? p.url}</div><div className="text-xs text-subtle">{p.competitor}</div></li>;
                  })}
                </ul>
              ) : <p className="px-5 py-6 text-center text-sm text-muted">No dedicated service or location pages were found on the competitor pages crawled.</p>}
            </Section>
            <div className="space-y-5">
              <Section title="Backlink opportunities" description="Competitors with measured authority, strongest first.">
                <Bullets items={list(f.backlinkTargets)} empty="Unavailable — no backlink data provider is connected, so competitor authority was not measured." />
              </Section>
              <Section title="Reasons to engage" action={<DataBadge status={n ? "ai" : "rules"} />}>
                {n ? <Bullets items={list(n.reasonsToEngage)} empty="None written." />
                  : <Bullets items={list(f.gaps)} empty="No written reasons for this analysis. Connect an AI key under Integrations and re-analyze to generate them." />}
              </Section>
            </div>
          </div>
        </>
      ) : (
        <Card>
          <EmptyState title="No competitors could be identified" description="Competitors come from a search sample for this business's service and city, or from other businesses in the same city and industry already in your database. Connect a search provider or discover more local businesses, then re-analyze."
            action={<QueueButton leadId={d.lead.id} action="reanalyze" canWrite={canWrite}>Re-analyze</QueueButton>} />
        </Card>
      )}
    </div>
  );
}

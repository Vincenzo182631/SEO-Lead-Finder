import Link from "next/link";
import type { competitorAnalyses } from "@/db/schema";
import type { CompetitorRow } from "@/agents/intelligence";
import { Badge, Card, DataBadge, EmptyState, LinkButton, Notice, PageHeader, Pagination, ScorePill, Table, Td, Th, Tr } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { industryName } from "@/lib/constants";
import { timeAgo } from "@/lib/utils";
import { auditList } from "@/server/queries";
import { SearchBar, hrefWith, location, pageOf, type SearchParams } from "../_shared";

const BASE = "/audits/competitors";
type Scores = { websiteScore?: number | null; seoScore?: number | null };
type Findings = { prospect?: Scores; averages?: Scores; gaps?: string[] };

const Versus = ({ mine, theirs }: { mine: number | null | undefined; theirs: number | null | undefined }) => (
  <span className="flex items-center gap-1.5 whitespace-nowrap"><ScorePill value={mine} /><span className="text-xs text-subtle">vs</span><ScorePill value={theirs} /></span>
);

export default async function CompetitorAnalysisPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const list = await auditList(user.orgId, "competitor", { q, page: pageOf(sp.page) });

  return (
    <div>
      <PageHeader title="Competitor Analysis" description="How each prospect compares with the local businesses that sit beside it in search. The same automated audit is applied to the prospect and to every competitor." />

      <div className="mb-5">
        <Notice tone="neutral" title="How to read the gap score">
          Gap score is the competitor average minus the prospect, using the mean of website and SEO scores. A positive number means competitors are ahead, which is the opening for your pitch. It shows “—” when no competitor could be analysed. The list is sorted by gap score, lowest first.
        </Notice>
      </div>

      <Card>
        <SearchBar action={BASE} q={q} active={Boolean(q)} />
        {list.rows.length ? (
          <>
            <Table>
              <thead><tr><Th>Business</Th><Th>Location</Th><Th className="text-right">Competitors analysed</Th><Th>Website: prospect vs avg</Th><Th>SEO: prospect vs avg</Th><Th className="text-right">Gap score</Th><Th>Top gap</Th><Th>Generated</Th><Th>Analysed</Th></tr></thead>
              <tbody>
                {list.rows.map((r) => {
                  const a = r.audit as typeof competitorAnalyses.$inferSelect;
                  const f = (a.findings ?? {}) as Findings;
                  const rows = (Array.isArray(a.competitors) ? a.competitors : []) as unknown as CompetitorRow[];
                  const analysed = rows.filter((c) => c.status === "analyzed").length;
                  const gap = Array.isArray(f.gaps) ? f.gaps[0] : undefined;
                  return (
                    <Tr key={a.id}>
                      <Td className="min-w-52"><Link href={`/leads/${r.leadId}?tab=competitors`} className="font-medium hover:text-accent">{r.name}</Link><div className="text-xs text-muted">{r.domain ?? "No website"} · {industryName(r.industry)}</div></Td>
                      <Td className="whitespace-nowrap text-muted">{location(r.city, r.state)}</Td>
                      <Td className="text-right tabular-nums">{analysed}{rows.length > analysed ? <span className="text-xs text-subtle"> of {rows.length}</span> : null}</Td>
                      <Td>{analysed ? <Versus mine={f.prospect?.websiteScore} theirs={f.averages?.websiteScore} /> : <span className="text-xs text-subtle">—</span>}</Td>
                      <Td>{analysed ? <Versus mine={f.prospect?.seoScore} theirs={f.averages?.seoScore} /> : <span className="text-xs text-subtle">—</span>}</Td>
                      <Td className="text-right">{a.score != null ? <Badge tone={a.score > 10 ? "warning" : a.score > 0 ? "info" : "success"} className="tabular-nums" title="Competitor average minus prospect">{a.score > 0 ? `+${a.score}` : a.score}</Badge> : <span className="text-xs text-subtle">—</span>}</Td>
                      <Td className="min-w-64 text-muted">{gap ?? (analysed ? "No shared structural gap found" : "No competitors could be analysed")}</Td>
                      <Td><DataBadge status={a.generatedBy} /></Td>
                      <Td className="whitespace-nowrap text-muted">{timeAgo(a.createdAt)}</Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} hrefFor={(p) => hrefWith(BASE, { q, page: p })} />
          </>
        ) : q ? (
          <EmptyState title="No competitor analyses match this search" description="Try a different business name." action={<LinkButton href={BASE}>Clear search</LinkButton>} />
        ) : (
          <EmptyState title="No competitor analyses yet" description="A competitor analysis runs as part of lead analysis. Competitors come from a search sample for the lead's service and city, or from other local businesses already in your database."
            action={<LinkButton variant="primary" href="/leads">Go to leads</LinkButton>} />
        )}
      </Card>
    </div>
  );
}

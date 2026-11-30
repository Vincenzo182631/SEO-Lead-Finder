import Link from "next/link";
import type { seoAudits } from "@/db/schema";
import { checksOf, topIssue } from "@/components/audit";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Pagination, ScorePill, SeverityBadge, Stat, Table, Td, Th, Tr, type Tone } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { industryName } from "@/lib/constants";
import { timeAgo } from "@/lib/utils";
import { auditList, commonIssues } from "@/server/queries";
import { CommonIssues, SearchBar, avg, hrefWith, location, pageOf, type SearchParams } from "../_shared";

const BASE = "/audits/seo";
const COMPLEXITY: Record<string, Tone> = { low: "success", medium: "warning", high: "danger" };

export default async function SeoIntelligencePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const [list, issues] = await Promise.all([auditList(user.orgId, "seo", { q, page: pageOf(sp.page) }), commonIssues(user.orgId, "seo")]);
  const audits = list.rows.map((r) => r.audit as typeof seoAudits.$inferSelect);
  const offPage = avg(audits.map((a) => a.offPageScore));
  const scope = list.total > list.rows.length ? `Average of the ${list.rows.length} audits on this page` : `Average of ${list.rows.length} audit${list.rows.length === 1 ? "" : "s"}`;

  return (
    <div>
      <PageHeader title="SEO Intelligence" description="Technical, on-page, local and off-page SEO health for every audited business, weakest first. Off-page is only scored when a backlink data provider is connected." />

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Overall SEO" value={avg(audits.map((a) => a.score)) ?? "—"} sub={scope} />
        <Stat label="Technical" value={avg(audits.map((a) => a.technicalScore)) ?? "—"} sub={scope} />
        <Stat label="On-page" value={avg(audits.map((a) => a.onPageScore)) ?? "—"} sub={scope} />
        <Stat label="Local" value={avg(audits.map((a) => a.localScore)) ?? "—"} sub={scope} />
        <Stat label="Off-page" value={offPage ?? "—"} sub={offPage == null ? "Unavailable — no backlink data" : `Only the ${audits.filter((a) => a.offPageScore != null).length} audits with backlink data`} />
      </div>

      <div className="mb-5">
        <CommonIssues title="Most common SEO issues" description="Failing checks across the latest SEO audit of each business." issues={issues} emptyLabel="No failing SEO checks yet. Issues appear here once sites have been audited." />
      </div>

      <Card>
        <SearchBar action={BASE} q={q} active={Boolean(q)} />
        {list.rows.length ? (
          <>
            <Table>
              <thead><tr><Th>Business</Th><Th>Location</Th><Th>Overall</Th><Th>Technical</Th><Th>On-page</Th><Th>Local</Th><Th>Off-page</Th><Th>Complexity</Th><Th>Top issue</Th><Th>Audited</Th></tr></thead>
              <tbody>
                {list.rows.map((r) => {
                  const a = r.audit as typeof seoAudits.$inferSelect;
                  const top = topIssue(checksOf(a.findings));
                  return (
                    <Tr key={a.id}>
                      <Td className="min-w-52"><Link href={`/leads/${r.leadId}?tab=seo`} className="font-medium hover:text-accent">{r.name}</Link><div className="text-xs text-muted">{r.domain ?? "—"} · {industryName(r.industry)}</div></Td>
                      <Td className="whitespace-nowrap text-muted">{location(r.city, r.state)}</Td>
                      <Td><ScorePill value={a.score} /></Td>
                      <Td><ScorePill value={a.technicalScore} /></Td>
                      <Td><ScorePill value={a.onPageScore} /></Td>
                      <Td><ScorePill value={a.localScore} /></Td>
                      <Td>{a.offPageScore != null ? <ScorePill value={a.offPageScore} /> : <span className="text-xs text-subtle" title="No backlink data provider connected">Unavailable</span>}</Td>
                      <Td>{a.complexity ? <Badge tone={COMPLEXITY[a.complexity] ?? "neutral"} className="capitalize">{a.complexity}</Badge> : <span className="text-xs text-subtle">—</span>}</Td>
                      <Td className="min-w-56">{top ? <span className="flex items-center gap-2"><SeverityBadge severity={top.severity} /><span className="text-muted">{top.label}</span></span> : <span className="text-xs text-subtle">No failing checks</span>}</Td>
                      <Td className="whitespace-nowrap text-muted">{timeAgo(a.createdAt)}</Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} hrefFor={(p) => hrefWith(BASE, { q, page: p })} />
          </>
        ) : q ? (
          <EmptyState title="No SEO audits match this search" description="Try a different business name." action={<LinkButton href={BASE}>Clear search</LinkButton>} />
        ) : (
          <EmptyState title="No SEO audits yet" description="SEO audits run for every lead that has a reachable website. Discover businesses or analyse existing leads to fill this list."
            action={<LinkButton variant="primary" href="/leads">Go to leads</LinkButton>} />
        )}
      </Card>
    </div>
  );
}

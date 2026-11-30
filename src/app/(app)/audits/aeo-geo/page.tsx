import Link from "next/link";
import type { aeoGeoAudits } from "@/db/schema";
import type { PlatformTest } from "@/engine/audits";
import { Card, EmptyState, LinkButton, Notice, PageHeader, Pagination, ScorePill, Stat, Table, Td, Th, Tr } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { industryName } from "@/lib/constants";
import { timeAgo, truncate } from "@/lib/utils";
import { auditList, commonIssues } from "@/server/queries";
import { CommonIssues, SearchBar, avg, hrefWith, location, pageOf, type SearchParams } from "../_shared";

const BASE = "/audits/aeo-geo";
type Findings = { opportunities?: Array<{ area: string; detail: string }>; platforms?: PlatformTest[] };

export default async function AeoGeoIntelligencePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const [list, issues] = await Promise.all([auditList(user.orgId, "aeo", { q, page: pageOf(sp.page) }), commonIssues(user.orgId, "aeo")]);
  const audits = list.rows.map((r) => r.audit as typeof aeoGeoAudits.$inferSelect);
  const scope = list.total > list.rows.length ? `Average of the ${list.rows.length} audits on this page` : `Average of ${list.rows.length} audit${list.rows.length === 1 ? "" : "s"}`;
  const anyTested = audits.filter((a) => ((a.findings ?? {}) as Findings).platforms?.some((p) => p.status === "tested")).length;

  return (
    <div>
      <PageHeader title="AEO / GEO Intelligence" description="How ready each business is to be quoted by answer engines (AEO) and cited by generative AI search (GEO), weakest first." />

      <div className="mb-5">
        <Notice tone="info" title="Readiness is not the same as tested visibility">
          AEO and GEO scores measure readiness from evidence on the site: FAQs, direct answers, structured data, entity clarity and third-party mentions. They do not say whether a business actually appears in AI answers. Visibility is only reported for platforms that were queried, shown as “platforms tested”. No claim is made for any platform that was not tested, and a tested result is a single query at one point in time.
        </Notice>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="AEO readiness" value={avg(audits.map((a) => a.aeoScore)) ?? "—"} sub={scope} />
        <Stat label="GEO readiness" value={avg(audits.map((a) => a.geoScore)) ?? "—"} sub={scope} />
        <Stat label="Audits listed" value={list.total.toLocaleString()} sub="Latest audit per business" />
        <Stat label="With a platform test" value={anyTested} sub={`Of the ${audits.length} on this page`} />
      </div>

      <div className="mb-5">
        <CommonIssues title="Most common AEO / GEO gaps" description="Failing readiness checks across the latest audit of each business." issues={issues} emptyLabel="No failing readiness checks yet. Gaps appear here once sites have been audited." />
      </div>

      <Card>
        <SearchBar action={BASE} q={q} active={Boolean(q)} />
        {list.rows.length ? (
          <>
            <Table>
              <thead><tr><Th>Business</Th><Th>Location</Th><Th>AEO</Th><Th>GEO</Th><Th className="text-right">Opportunity areas</Th><Th>Platforms tested</Th><Th>Summary</Th><Th>Audited</Th></tr></thead>
              <tbody>
                {list.rows.map((r) => {
                  const a = r.audit as typeof aeoGeoAudits.$inferSelect;
                  const f = (a.findings ?? {}) as Findings;
                  const platforms = Array.isArray(f.platforms) ? f.platforms : [];
                  const tested = platforms.filter((p) => p.status === "tested").length;
                  return (
                    <Tr key={a.id}>
                      <Td className="min-w-52"><Link href={`/leads/${r.leadId}?tab=aeo-geo`} className="font-medium hover:text-accent">{r.name}</Link><div className="text-xs text-muted">{r.domain ?? "—"} · {industryName(r.industry)}</div></Td>
                      <Td className="whitespace-nowrap text-muted">{location(r.city, r.state)}</Td>
                      <Td><ScorePill value={a.aeoScore} /></Td>
                      <Td><ScorePill value={a.geoScore} /></Td>
                      <Td className="text-right tabular-nums">{Array.isArray(f.opportunities) ? f.opportunities.length : "—"}</Td>
                      <Td className="whitespace-nowrap tabular-nums">{platforms.length ? <>{tested} of {platforms.length}{tested === 0 ? <span className="ml-1.5 text-xs text-subtle">no claim made</span> : null}</> : "—"}</Td>
                      <Td className="min-w-72 max-w-md text-muted" title={a.summary ?? undefined}>{a.summary ? truncate(a.summary, 150) : "—"}</Td>
                      <Td className="whitespace-nowrap text-muted">{timeAgo(a.createdAt)}</Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} hrefFor={(p) => hrefWith(BASE, { q, page: p })} />
          </>
        ) : q ? (
          <EmptyState title="No AEO / GEO audits match this search" description="Try a different business name." action={<LinkButton href={BASE}>Clear search</LinkButton>} />
        ) : (
          <EmptyState title="No AEO / GEO audits yet" description="These audits run for every lead that has a reachable website. Discover businesses or analyse existing leads to fill this list."
            action={<LinkButton variant="primary" href="/leads">Go to leads</LinkButton>} />
        )}
      </Card>
    </div>
  );
}

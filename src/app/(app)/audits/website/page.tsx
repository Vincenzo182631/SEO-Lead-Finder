import Link from "next/link";
import type { websiteAudits } from "@/db/schema";
import { Badge, Card, DataBadge, EmptyState, LinkButton, PageHeader, Pagination, ScorePill, Select, Stat, Table, Td, Th, Tr, type Tone } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { WEBSITE_STATUSES, industryName } from "@/lib/constants";
import { timeAgo, titleCase, truncate } from "@/lib/utils";
import { auditList, commonIssues, listLeads } from "@/server/queries";
import { CommonIssues, SearchBar, hrefWith, location, pageOf, type SearchParams } from "../_shared";

const BASE = "/audits/website";
const TONE: Record<string, Tone> = { no_website: "accent", needs_redesign: "warning", technical_issues: "danger", needs_seo: "info", strong: "success", needs_investigation: "neutral" };
const KEYS = Object.keys(WEBSITE_STATUSES) as Array<keyof typeof WEBSITE_STATUSES>;

export default async function WebsiteAuditsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const filter = KEYS.includes(sp.filter as (typeof KEYS)[number]) ? sp.filter : undefined;
  const [list, issues, counts, pending] = await Promise.all([
    auditList(user.orgId, "website", { q, page: pageOf(sp.page), filter }),
    commonIssues(user.orgId, "website"),
    Promise.all(KEYS.map((k) => listLeads(user.orgId, { websiteStatus: k, pageSize: 1 }).then((r) => r.total))),
    listLeads(user.orgId, { websiteStatus: "pending", pageSize: 1 }).then((r) => r.total),
  ]);
  const analysed = counts.reduce((s, n) => s + n, 0);

  return (
    <div>
      <PageHeader title="Website Audits" description="The latest website assessment for every business: how each site was categorised, what it scored and the problems that come up most often."
        actions={<LinkButton href="/leads?websiteStatus=pending">{pending.toLocaleString()} not analysed yet</LinkButton>} />

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {KEYS.map((k, i) => <Stat key={k} label={WEBSITE_STATUSES[k]} value={counts[i].toLocaleString()} tone={k === "no_website" ? "accent" : undefined} sub={analysed ? `${Math.round((counts[i] / analysed) * 100)}% of analysed leads` : "No leads analysed"} href={hrefWith(BASE, { filter: k })} />)}
      </div>

      <div className="mb-5">
        <CommonIssues title="Most common website problems" description="Failing checks across the latest audit of each business. Checks that could not be measured are not counted." issues={issues} emptyLabel="No failing checks yet. Problems appear here once websites have been audited." />
      </div>

      <Card>
        <SearchBar action={BASE} q={q} active={Boolean(q || filter)}>
          <Select name="filter" defaultValue={filter ?? ""} aria-label="Category" className="w-auto min-w-52">
            <option value="">All categories</option>
            {KEYS.map((k) => <option key={k} value={k}>{WEBSITE_STATUSES[k]}</option>)}
          </Select>
        </SearchBar>
        {list.rows.length ? (
          <>
            <Table>
              <thead><tr><Th>Business</Th><Th>Location</Th><Th>Category</Th><Th>Score</Th><Th className="text-right">Pages</Th><Th>Summary</Th><Th>Generated</Th><Th>Audited</Th></tr></thead>
              <tbody>
                {list.rows.map((r) => {
                  const a = r.audit as typeof websiteAudits.$inferSelect;
                  return (
                    <Tr key={a.id}>
                      <Td className="min-w-52"><Link href={`/leads/${r.leadId}?tab=website`} className="font-medium hover:text-accent">{r.name}</Link><div className="text-xs text-muted">{r.domain ?? "No website"} · {industryName(r.industry)}</div></Td>
                      <Td className="whitespace-nowrap text-muted">{location(r.city, r.state)}</Td>
                      <Td><Badge tone={TONE[a.category] ?? "neutral"}>{WEBSITE_STATUSES[a.category as keyof typeof WEBSITE_STATUSES] ?? titleCase(a.category)}</Badge></Td>
                      <Td><ScorePill value={a.score} /></Td>
                      <Td className="text-right tabular-nums text-muted">{a.pagesAnalyzed}</Td>
                      <Td className="min-w-72 max-w-md text-muted" title={a.summary ?? undefined}>{a.summary ? truncate(a.summary, 150) : "—"}</Td>
                      <Td><DataBadge status={a.generatedBy} /></Td>
                      <Td className="whitespace-nowrap text-muted">{timeAgo(a.createdAt)}</Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} hrefFor={(p) => hrefWith(BASE, { q, filter, page: p })} />
          </>
        ) : q || filter ? (
          <EmptyState title="No audits match these filters" description="Try a different business name or category." action={<LinkButton href={BASE}>Clear filters</LinkButton>} />
        ) : (
          <EmptyState title="No website audits yet" description="Audits are created when leads are analysed. Discover businesses for a city and industry, and the Website Intelligence Agent will assess each one."
            action={<LinkButton variant="primary" href="/discovery">Discover businesses</LinkButton>} />
        )}
      </Card>
    </div>
  );
}

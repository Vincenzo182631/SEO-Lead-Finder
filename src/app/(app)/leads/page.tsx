import Link from "next/link";
import { Download, Users, X } from "lucide-react";
import { Button, Card, EmptyState, Field, Input, LinkButton, PageHeader, Pagination, Select, buttonClass, type Tone } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { LEAD_CATEGORIES, PIPELINE_STAGES, SERVICES, US_STATES, WEBSITE_STATUSES, industryName, leadCategoryName, stageName, type ServiceKey, type WebsiteStatus } from "@/lib/constants";
import { formatDate } from "@/lib/utils";
import { leadFacets, listLeads } from "@/server/queries";
import { sourceLabel } from "../discovery/labels";
import { FILTER_KEYS, SORTS, filterQuery, parseLeadFilters, type FilterKey } from "./filters";
import { LeadsTable, type LeadTableRow } from "./leads-table";

const STATUS_TONE: Record<string, Tone> = { no_website: "danger", needs_redesign: "warning", technical_issues: "warning", needs_seo: "info", strong: "success", needs_investigation: "neutral" };
const HAS_EMAIL: Record<string, string> = { yes: "Has an email", eligible: "Has an eligible email", no: "No email found" };
const ADVANCED: FilterKey[] = ["city", "category", "campaignId", "minScore", "maxSeo", "service", "hasEmail", "source"];

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const filters = parseLeadFilters((k) => sp[k]);
  const [{ rows, total, page, pageSize }, facets] = await Promise.all([listLeads(user.orgId, filters), leadFacets(user.orgId)]);
  const canWrite = can(user.role, "leads.write");

  const labelFor = (k: FilterKey): string | null => {
    const v = filters[k];
    if (v === undefined || v === "") return null;
    switch (k) {
      case "q": return `Search: ${v}`;
      case "stage": return `Stage: ${stageName(String(v))}`;
      case "state": return `State: ${US_STATES[String(v)] ?? v}`;
      case "city": return `City: ${v}`;
      case "industry": return `Industry: ${industryName(String(v))}`;
      case "websiteStatus": return `Website: ${v === "pending" ? "Pending analysis" : WEBSITE_STATUSES[v as WebsiteStatus] ?? v}`;
      case "category": return `Category: ${leadCategoryName(String(v))}`;
      case "campaignId": return `Campaign: ${facets.campaigns.find((c) => c.id === v)?.name ?? "selected campaign"}`;
      case "minScore": return `Lead score ≥ ${v}`;
      case "maxSeo": return `SEO score ≤ ${v}`;
      case "service": return `Service: ${SERVICES[v as ServiceKey] ?? v}`;
      case "hasEmail": return HAS_EMAIL[String(v)] ?? null;
      case "source": return `Source: ${sourceLabel(String(v))}`;
      case "sort": return null;
    }
  };
  const chips = FILTER_KEYS.map((k) => ({ key: k, label: labelFor(k) })).filter((c): c is { key: FilterKey; label: string } => c.label !== null);
  const advancedOpen = ADVANCED.some((k) => filters[k] !== undefined);
  const exportQuery = filterQuery(filters);
  const now = Date.now();

  const tableRows: LeadTableRow[] = rows.map((r) => ({
    id: r.id, name: r.name, domain: r.domain, hasWebsite: Boolean(r.website),
    location: [r.city, r.state].filter(Boolean).join(", ") || "—",
    industry: industryName(r.industry),
    websiteStatus: r.websiteStatus,
    websiteStatusLabel: r.websiteStatus ? WEBSITE_STATUSES[r.websiteStatus as WebsiteStatus] ?? r.websiteStatus : "",
    websiteStatusTone: STATUS_TONE[r.websiteStatus ?? ""] ?? "neutral",
    websiteScore: r.websiteScore, seoScore: r.seoScore, aeoScore: r.aeoScore, geoScore: r.geoScore, leadScore: r.leadScore,
    category: r.leadCategory ? leadCategoryName(r.leadCategory) : null,
    service: r.recommendedService ? SERVICES[r.recommendedService as ServiceKey] ?? r.recommendedService : null,
    stage: stageName(r.stageKey), emailStatus: r.emailStatus,
    nextFollowUp: r.nextFollowUpAt ? formatDate(r.nextFollowUpAt) : null,
    followUpOverdue: r.nextFollowUpAt ? r.nextFollowUpAt.getTime() < now : false,
    source: sourceLabel(r.source),
  }));

  return (
    <>
      <PageHeader
        title="Lead Database"
        description="Every business the team has discovered, imported or added, with audit scores and where it stands in the pipeline."
        actions={
          <>
            <a href={`/api/export/leads${exportQuery ? `?${exportQuery}` : ""}`} className={buttonClass("secondary")} title="Downloads up to 5,000 leads matching the current filters">
              <Download className="size-4" />Export CSV
            </a>
            <LinkButton variant="primary" href="/discovery">Find businesses</LinkButton>
          </>
        }
      />

      <Card className="mb-4">
        <form method="get" className="space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Field label="Search" className="lg:col-span-2"><Input name="q" defaultValue={filters.q ?? ""} placeholder="Business name, domain or city" /></Field>
            <Field label="Stage">
              <Select name="stage" defaultValue={filters.stage ?? ""}>
                <option value="">All stages</option>
                {PIPELINE_STAGES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="State">
              <Select name="state" defaultValue={filters.state ?? ""}>
                <option value="">All states</option>
                {facets.states.map((s) => <option key={s} value={s}>{US_STATES[s] ?? s}</option>)}
              </Select>
            </Field>
            <Field label="Industry">
              <Select name="industry" defaultValue={filters.industry ?? ""}>
                <option value="">All industries</option>
                {facets.industries.map((i) => <option key={i} value={i}>{industryName(i)}</option>)}
              </Select>
            </Field>
            <Field label="Website status">
              <Select name="websiteStatus" defaultValue={filters.websiteStatus ?? ""}>
                <option value="">Any</option>
                {Object.entries(WEBSITE_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                <option value="pending">Pending analysis</option>
              </Select>
            </Field>
          </div>

          <details open={advancedOpen}>
            <summary className="cursor-pointer text-xs font-medium text-muted hover:text-fg">More filters</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="City"><Input name="city" defaultValue={filters.city ?? ""} placeholder="Exact city name" /></Field>
              <Field label="Lead category">
                <Select name="category" defaultValue={filters.category ?? ""}>
                  <option value="">Any</option>
                  {LEAD_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="Campaign">
                <Select name="campaignId" defaultValue={filters.campaignId ?? ""}>
                  <option value="">Any</option>
                  {facets.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="Recommended service">
                <Select name="service" defaultValue={filters.service ?? ""}>
                  <option value="">Any</option>
                  {Object.entries(SERVICES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="Minimum lead score"><Input name="minScore" type="number" min={1} max={100} defaultValue={filters.minScore ?? ""} placeholder="e.g. 60" /></Field>
              <Field label="Maximum SEO score" hint="Finds weak SEO."><Input name="maxSeo" type="number" min={1} max={100} defaultValue={filters.maxSeo ?? ""} placeholder="e.g. 50" /></Field>
              <Field label="Email">
                <Select name="hasEmail" defaultValue={filters.hasEmail ?? ""}>
                  <option value="">Any</option>
                  {Object.entries(HAS_EMAIL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="Source">
                <Select name="source" defaultValue={filters.source ?? ""}>
                  <option value="">Any</option>
                  {facets.sources.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}
                </Select>
              </Field>
            </div>
          </details>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <Field label="Sort by" className="w-full sm:w-64">
              <Select name="sort" defaultValue={filters.sort ?? "score"}>
                {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Button type="submit" variant="primary">Apply filters</Button>
          </div>
        </form>

        {chips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t px-4 py-2.5">
            {chips.map((c) => (
              <Link key={c.key} href={`/leads?${filterQuery(filters, { [c.key]: undefined })}`} title="Remove this filter"
                className="inline-flex items-center gap-1 rounded-full border bg-surface-2 py-0.5 pl-2.5 pr-1.5 text-xs text-fg hover:border-border-strong">
                {c.label}<X className="size-3 text-muted" />
              </Link>
            ))}
            <Link href="/leads" className="ml-1 text-xs text-accent hover:underline">Clear</Link>
          </div>
        ) : null}
      </Card>

      <Card>
        <div className="flex items-center justify-between border-b px-5 py-3">
          <div className="text-sm font-medium"><span className="tabular-nums">{total.toLocaleString()}</span> {total === 1 ? "lead" : "leads"}{chips.length ? " match the filters" : ""}</div>
          <div className="text-xs text-muted">Sorted by {SORTS[filters.sort ?? "score"].toLowerCase()}</div>
        </div>
        {rows.length === 0 ? (
          chips.length > 0 ? (
            <EmptyState icon={<Users className="size-6" />} title="No leads match these filters" description="Loosen or clear the filters to see more of your database."
              action={<LinkButton href="/leads">Clear filters</LinkButton>} />
          ) : (
            <EmptyState icon={<Users className="size-6" />} title="Your lead database is empty"
              description="Leads are businesses found by a discovery campaign, imported from a CSV, or added by hand. Start with a discovery campaign to fill this list."
              action={<LinkButton variant="primary" href="/discovery">Go to Business Discovery</LinkButton>} />
          )
        ) : (
          <>
            <LeadsTable rows={tableRows} canWrite={canWrite} />
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/leads?${filterQuery(filters, { page: p })}`} />
          </>
        )}
      </Card>
    </>
  );
}

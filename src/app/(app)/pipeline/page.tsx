import { KanbanSquare } from "lucide-react";
import { Button, Card, EmptyState, Field, Input, LinkButton, PageHeader, Select } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { SERVICES, US_STATES, WEBSITE_STATUSES, industryName, type ServiceKey, type WebsiteStatus } from "@/lib/constants";
import { formatDate, formatMoney } from "@/lib/utils";
import { leadFacets, pipelineBoard, type LeadFilters } from "@/server/queries";
import { Kanban, type BoardColumn } from "./kanban";

const num = (v: string | undefined) => { const n = Math.round(Number(v)); return v && Number.isFinite(n) && n >= 1 && n <= 100 ? n : undefined; };
const str = (v: string | undefined) => (v && v.trim() ? v.trim().slice(0, 200) : undefined);

export default async function PipelinePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const filters: LeadFilters = {
    q: str(sp.q), state: str(sp.state)?.toUpperCase(), industry: str(sp.industry),
    campaignId: /^[0-9a-f-]{36}$/i.test(sp.campaignId ?? "") ? sp.campaignId : undefined, minScore: num(sp.minScore),
  };
  const compact = sp.view === "compact";
  const [board, facets] = await Promise.all([pipelineBoard(user.orgId, filters), leadFacets(user.orgId)]);

  const query = (override: Record<string, string | undefined> = {}) => {
    const p = new URLSearchParams();
    const all: Record<string, string | number | undefined> = { ...filters, view: compact ? "compact" : undefined, ...override };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `/pipeline?${s}` : "/pipeline";
  };
  const filtered = Object.values(filters).some((v) => v !== undefined);
  const total = board.reduce((s, c) => s + c.count, 0);
  const openValue = board.filter((c) => c.kind === "open").reduce((s, c) => s + c.valueCents, 0);
  const now = Date.now();

  const columns: BoardColumn[] = board.map((c) => ({
    key: c.key, name: c.name, kind: c.kind, count: c.count, valueCents: c.valueCents,
    leads: c.leads.map((l) => ({
      id: l.id, name: l.name, location: [l.city, l.state].filter(Boolean).join(", "), leadScore: l.leadScore,
      service: l.recommendedService ? SERVICES[l.recommendedService as ServiceKey] ?? l.recommendedService : null,
      websiteStatus: l.websiteStatus ? WEBSITE_STATUSES[l.websiteStatus as WebsiteStatus] ?? l.websiteStatus : null,
      nextFollowUp: l.nextFollowUpAt ? formatDate(l.nextFollowUpAt) : null,
      followUpOverdue: l.nextFollowUpAt ? l.nextFollowUpAt.getTime() < now : false,
      emailStatus: l.emailStatus, valueCents: l.estimatedValueCents,
    })),
  }));
  // "+N more" links keep the board's filters so the lead list shows the same slice.
  const moreQuery = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString();

  return (
    <>
      <PageHeader
        title="CRM Pipeline"
        description={<>Drag a card to another column, or use the stage menu on the card. Automated moves only go forward; manual moves are always respected.</>}
        actions={
          <>
            <LinkButton href={query({ view: compact ? undefined : "compact" })} scroll={false} aria-pressed={compact} title={compact ? "Show all 17 stages" : "Hide stages that have no leads"}>
              {compact ? "Show all stages" : "Hide empty stages"}
            </LinkButton>
            <LinkButton href="/leads">Lead database</LinkButton>
          </>
        }
      />

      <Card className="mb-4">
        <form method="get" className="grid items-end gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1.5fr_1fr_auto]">
          {compact ? <input type="hidden" name="view" value="compact" /> : null}
          <Field label="Search"><Input name="q" defaultValue={filters.q ?? ""} placeholder="Business name, domain or city" /></Field>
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
          <Field label="Campaign">
            <Select name="campaignId" defaultValue={filters.campaignId ?? ""}>
              <option value="">All campaigns</option>
              {facets.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Min. lead score"><Input name="minScore" type="number" min={1} max={100} defaultValue={filters.minScore ?? ""} placeholder="e.g. 60" /></Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary">Apply</Button>
            {filtered ? <LinkButton href={compact ? "/pipeline?view=compact" : "/pipeline"}>Clear</LinkButton> : null}
          </div>
        </form>
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t px-4 py-2.5 text-xs text-muted">
          <span><span className="font-medium tabular-nums text-fg">{total.toLocaleString()}</span> leads{filtered ? " match the filters" : ""}</span>
          <span>Open pipeline value <span className="font-medium tabular-nums text-fg">{formatMoney(openValue)}</span> <span className="text-subtle">(estimates from your price book, not forecasts)</span></span>
        </div>
      </Card>

      {total === 0 ? (
        <Card>
          {filtered ? (
            <EmptyState icon={<KanbanSquare className="size-6" />} title="No leads match these filters" description="Clear the filters to see the whole pipeline."
              action={<LinkButton href={compact ? "/pipeline?view=compact" : "/pipeline"}>Clear filters</LinkButton>} />
          ) : (
            <EmptyState icon={<KanbanSquare className="size-6" />} title="The pipeline is empty"
              description="Leads enter the pipeline at Discovered and move forward as the agents research, qualify and contact them. Run a discovery campaign to add the first leads."
              action={<LinkButton variant="primary" href="/discovery">Go to Business Discovery</LinkButton>} />
          )}
        </Card>
      ) : (
        <Kanban columns={columns} compact={compact} canWrite={can(user.role, "leads.write")} moreQuery={moreQuery} />
      )}
    </>
  );
}

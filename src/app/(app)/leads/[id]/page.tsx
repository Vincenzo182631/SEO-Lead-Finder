import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarClock, ExternalLink, MapPin, Phone } from "lucide-react";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, Notice, ScorePill, ScoreRing, Tabs, leadTone, type Tone } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { SERVICES, WEBSITE_STATUSES, industryName, leadCategoryName, stageName, type ServiceKey } from "@/lib/constants";
import { formatDate, formatMoney, timeAgo } from "@/lib/utils";
import { getLeadDetail } from "@/server/queries";
import { AssigneeSelect, LeadActions, PrioritySelect, StageSelect } from "./lead-controls";
import { ExtLink, safeUrl, type TabProps } from "./parts";
import { SOURCE_LABELS } from "./labels";
import { OverviewTab } from "./tab-overview";
import { WebsiteTab } from "./tab-website";
import { SeoTab } from "./tab-seo";
import { AeoGeoTab } from "./tab-aeo-geo";
import { CompetitorsTab } from "./tab-competitors";
import { StrategyTab } from "./tab-strategy";
import { OutreachTab } from "./tab-outreach";
import { ActivityTab } from "./tab-activity";

const TABS = ["overview", "website", "seo", "aeo-geo", "competitors", "strategy", "outreach", "activity"] as const;
type TabKey = (typeof TABS)[number];

const WEBSITE_TONE: Record<string, Tone> = { no_website: "accent", needs_redesign: "warning", technical_issues: "danger", needs_seo: "info", strong: "success", needs_investigation: "neutral" };
const STAGE_TONE: Record<string, Tone> = { won: "success", lost: "neutral", do_not_contact: "danger", nurture: "neutral", interested: "accent", meeting_scheduled: "accent", proposal_sent: "accent", negotiation: "accent" };

export default async function LeadDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const d = await getLeadDetail(user.orgId, id);
  if (!d) notFound();

  const { lead, biz } = d;
  const tab: TabKey = (TABS as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as TabKey) : "overview";
  const props: TabProps = { d, canWrite: can(user.role, "leads.write"), canOutreach: can(user.role, "outreach.approve") };
  const website = safeUrl(biz.website);
  const drafts = d.messages.filter((m) => m.direction === "outbound" && m.status === "draft").length;
  const openTasks = d.tasks.filter((t) => t.status === "open").length;
  const working = ["researching", "auditing"].includes(lead.stageKey) || d.messages.some((m) => ["approved", "sending"].includes(m.status)) || d.review?.status === "in_progress";
  const location = [biz.city, biz.state].filter(Boolean).join(", ");

  return (
    <div>
      <AutoRefresh seconds={5} active={working} />
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-fg"><ArrowLeft className="size-3.5" />All leads</Link>

      {biz.source === "seed" ? (
        <div className="mb-4">
          <Notice tone="warning" title="Sample data">This lead is demonstration data that ships with the workspace. It does not describe a real business, and nothing here was fetched from a live source.</Notice>
        </div>
      ) : null}

      <Card className="mb-4">
        <div className="flex flex-col gap-5 p-5 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0 space-y-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="break-words text-xl font-semibold tracking-tight">{biz.name}</h1>
                <Badge tone={STAGE_TONE[lead.stageKey] ?? "info"}>{stageName(lead.stageKey)}</Badge>
                <Badge tone={lead.websiteStatus ? WEBSITE_TONE[lead.websiteStatus] ?? "neutral" : "neutral"}>
                  {lead.websiteStatus ? WEBSITE_STATUSES[lead.websiteStatus as keyof typeof WEBSITE_STATUSES] ?? lead.websiteStatus : "Website not analysed yet"}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-muted">{industryName(biz.industry)}{biz.category ? ` · ${biz.category}` : ""}</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted">
              <span className="inline-flex items-center gap-1.5"><MapPin className="size-4 text-subtle" />{location || "—"}</span>
              {website ? <ExtLink href={website} className="inline-flex items-center gap-1.5"><ExternalLink className="size-4" />{biz.domain ?? website.replace(/^https?:\/\//, "")}</ExtLink> : <span className="inline-flex items-center gap-1.5"><ExternalLink className="size-4 text-subtle" />No website on record</span>}
              {biz.phone ? <a href={`tel:${biz.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1.5 hover:text-fg"><Phone className="size-4 text-subtle" />{biz.phone}</a> : <span className="inline-flex items-center gap-1.5"><Phone className="size-4 text-subtle" />—</span>}
              <span className="inline-flex items-center gap-1.5"><CalendarClock className="size-4 text-subtle" />Discovered {formatDate(biz.discoveredAt)} · {SOURCE_LABELS[biz.source] ?? biz.source}</span>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1"><span className="block text-[11px] font-medium uppercase tracking-wide text-subtle">Stage</span><StageSelect leadId={lead.id} stageKey={lead.stageKey} canWrite={props.canWrite} /></label>
              <label className="space-y-1"><span className="block text-[11px] font-medium uppercase tracking-wide text-subtle">Priority</span><PrioritySelect leadId={lead.id} priority={lead.priority} canWrite={props.canWrite} /></label>
              <label className="space-y-1"><span className="block text-[11px] font-medium uppercase tracking-wide text-subtle">Assignee</span><AssigneeSelect leadId={lead.id} assignedTo={lead.assignedTo} team={d.team.map((m) => ({ id: m.id, name: m.name }))} canWrite={props.canWrite} /></label>
            </div>
            <LeadActions leadId={lead.id} canWrite={props.canWrite} isDnc={lead.stageKey === "do_not_contact"} />
          </div>

          <div className="flex shrink-0 flex-wrap items-start gap-x-6 gap-y-4 xl:justify-end">
            <div className="flex items-center gap-3 border-r pr-6">
              <ScoreRing value={lead.leadScore} kind="lead" size={92} label="Lead score" />
              <div className="space-y-1">
                <Badge tone={leadTone(lead.leadScore)}>{leadCategoryName(lead.leadCategory)}</Badge>
                <div className="text-xs text-muted">{lead.recommendedService ? SERVICES[lead.recommendedService as ServiceKey] ?? lead.recommendedService : "No service recommended yet"}</div>
                <div className="text-xs text-subtle" title="Price book value for the recommended service — not an estimate of this prospect's budget">{lead.estimatedValueCents != null ? `${formatMoney(lead.estimatedValueCents)} price book value` : "No value set"}</div>
                <div className="text-xs text-subtle">{lead.lastAnalyzedAt ? `Analysed ${timeAgo(lead.lastAnalyzedAt)}` : "Not analysed yet"}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <Link href={`/leads/${lead.id}?tab=website`} scroll={false}><ScoreRing value={lead.websiteScore} label="Website" size={68} /></Link>
              <Link href={`/leads/${lead.id}?tab=seo`} scroll={false}><ScoreRing value={lead.seoScore} label="SEO" size={68} /></Link>
              <Link href={`/leads/${lead.id}?tab=aeo-geo`} scroll={false}><ScoreRing value={lead.aeoScore} label="AEO" size={68} /></Link>
              <Link href={`/leads/${lead.id}?tab=aeo-geo`} scroll={false}><ScoreRing value={lead.geoScore} label="GEO" size={68} /></Link>
            </div>
          </div>
        </div>
      </Card>

      <div className="sticky top-14 z-10 -mx-4 mb-5 bg-bg/95 px-4 pt-2 backdrop-blur lg:-mx-8 lg:px-8 [&>div:last-child]:mb-0">
        <div className="flex items-center gap-2 pb-1 text-xs text-muted">
          <span className="truncate font-medium text-fg">{biz.name}</span>
          <ScorePill value={lead.leadScore} kind="lead" />
          <span className="hidden sm:inline">{stageName(lead.stageKey)}</span>
          {lead.nextFollowUpAt ? <span className="hidden md:inline">· Next follow-up {formatDate(lead.nextFollowUpAt)}</span> : null}
        </div>
        <Tabs baseHref={`/leads/${lead.id}`} active={tab} tabs={[
          { key: "overview", label: "Overview" },
          { key: "website", label: "Website" },
          { key: "seo", label: "SEO" },
          { key: "aeo-geo", label: "AEO / GEO" },
          { key: "competitors", label: "Competitors", count: d.competitorAnalysis?.competitors.length || undefined },
          { key: "strategy", label: "Strategy & review" },
          { key: "outreach", label: "Outreach", count: drafts || undefined },
          { key: "activity", label: "Activity & CRM", count: openTasks || undefined },
        ]} />
      </div>

      {tab === "overview" ? <OverviewTab {...props} customFieldDefs={user.settings.customFields} /> : null}
      {tab === "website" ? <WebsiteTab {...props} /> : null}
      {tab === "seo" ? <SeoTab {...props} /> : null}
      {tab === "aeo-geo" ? <AeoGeoTab {...props} /> : null}
      {tab === "competitors" ? <CompetitorsTab {...props} /> : null}
      {tab === "strategy" ? <StrategyTab {...props} /> : null}
      {tab === "outreach" ? <OutreachTab {...props} /> : null}
      {tab === "activity" ? <ActivityTab {...props} /> : null}
    </div>
  );
}

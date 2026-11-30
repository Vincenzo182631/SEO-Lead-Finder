import Link from "next/link";
import type { FactorScore } from "@/engine/scoring";
import { Badge, DataBadge, EmptyState, Notice, ProgressBar, ScorePill, Table, Td, Th, Tr, type Tone } from "@/components/ui";
import { SERVICES, industryName, leadCategoryName, type OrgSettings, type ServiceKey } from "@/lib/constants";
import { formatDate, formatMoney, titleCase } from "@/lib/utils";
import { QueueButton } from "./lead-controls";
import { SOURCE_LABELS } from "./labels";
import { ContactButton, CustomFieldsForm, FollowUpPicker, NotesEditor } from "./overview-client";
import { ExtLink, KV, Prose, Section, num, safeUrl, str, type TabProps } from "./parts";

const ELIGIBILITY: Record<string, [string, Tone]> = { eligible: ["Eligible for outreach", "success"], needs_review: ["Needs review", "warning"], ineligible: ["Ineligible", "danger"] };
const VERIFICATION: Record<string, [string, Tone]> = {
  verified: ["Website verified", "success"],
  no_website_verified: ["No website — confirmed by a second source", "accent"],
  single_source: ["Single source only — not independently confirmed", "warning"],
  unreachable: ["Website on record could not be reached", "warning"],
  blocked_by_robots: ["Crawling disallowed by robots.txt — not analysed", "neutral"],
};
const FACTOR_DATA: Record<string, [string, Tone, string]> = {
  measured: ["Measured", "success", "Based on data collected for this business"],
  partial: ["Partial", "warning", "Partly based on an industry-level assumption"],
  unavailable: ["Unavailable", "neutral", "No data — a neutral score was applied"],
};

interface QualificationT { total?: number; category?: string; factors?: FactorScore[]; recommendedService?: string; approach?: string; explanation?: string; mainProblem?: string; mostValuableOpportunity?: string; salesAngle?: string | null; outreachApproach?: string | null; estimatedValueCents?: number | null; estimatedValueBasis?: string; generatedBy?: string; scoredAt?: string }

export function OverviewTab({ d, canWrite, customFieldDefs }: TabProps & { customFieldDefs: OrgSettings["customFields"] }) {
  const { lead, biz } = d;
  const q = (lead.qualification ?? null) as QualificationT | null;
  const factors = Array.isArray(q?.factors) ? q.factors : [];
  const verification = (biz.websiteVerification ?? null) as { status?: string; checkedAt?: string; sourcesChecked?: number; finalUrl?: string; evidence?: Array<Record<string, unknown>> } | null;
  const evidence = Array.isArray(verification?.evidence) ? verification.evidence : [];
  const gbp = (biz.gbp ?? null) as Record<string, unknown> | null;
  const social = Object.entries(biz.social ?? {}).map(([k, v]) => [k, safeUrl(v)] as const).filter((x): x is readonly [string, string] => Boolean(x[1]));
  const website = safeUrl(biz.website);
  const mapsUrl = safeUrl(str(gbp?.mapsUrl));

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <Section title="Qualification" description="Why this lead scored the way it did, factor by factor."
          action={q ? <DataBadge status={q.generatedBy ?? "rules"} /> : undefined} flush>
          {q ? (
            <div>
              <div className="grid gap-5 p-5 sm:grid-cols-2">
                <Prose label="Main problem">{str(q.mainProblem)}</Prose>
                <Prose label="Most valuable opportunity">{str(q.mostValuableOpportunity)}</Prose>
                <Prose label="Best service to pitch">{q.recommendedService ? SERVICES[q.recommendedService as ServiceKey] ?? titleCase(q.recommendedService) : null}</Prose>
                <div>
                  <div className="text-xs font-medium text-muted">Estimated value</div>
                  <div className="mt-1 text-sm font-medium tabular-nums">{formatMoney(num(q.estimatedValueCents))}</div>
                  <p className="mt-0.5 text-xs text-subtle">{str(q.estimatedValueBasis) ?? "From your price book — not an estimate of this prospect's budget."}</p>
                </div>
                <Prose label="Sales angle">{str(q.salesAngle) ?? <span className="text-muted">Not written — connect an AI key to generate a sales angle.</span>}</Prose>
                <Prose label="Outreach approach">{str(q.outreachApproach) ?? (q.approach ? <span>{titleCase(q.approach)} <span className="text-muted">(rule-based)</span></span> : null)}</Prose>
                <div className="sm:col-span-2"><Prose label="Score explanation">{str(q.explanation)}</Prose></div>
              </div>
              {factors.length ? (
                <Table>
                  <thead><tr><Th>Factor</Th><Th className="text-right">Weight</Th><Th>Opportunity</Th><Th className="text-right">Points</Th><Th>Rationale</Th><Th>Data</Th></tr></thead>
                  <tbody>
                    {factors.map((f) => {
                      const [label, tone, title] = FACTOR_DATA[f.dataStatus] ?? FACTOR_DATA.unavailable;
                      return (
                        <Tr key={f.key}>
                          <Td className="font-medium">{f.label}</Td>
                          <Td className="text-right tabular-nums text-muted">{f.weight}</Td>
                          <Td><div className="flex min-w-28 items-center gap-2"><ProgressBar value={f.opportunity} /><span className="w-7 text-right text-xs tabular-nums text-muted">{f.opportunity}</span></div></Td>
                          <Td className="text-right font-medium tabular-nums">{f.points}</Td>
                          <Td className="min-w-64 text-muted">{f.rationale}</Td>
                          <Td><Badge tone={tone} title={title}>{label}</Badge></Td>
                        </Tr>
                      );
                    })}
                    <tr><Td className="font-semibold" colSpan={3}>Total</Td><Td className="text-right font-semibold tabular-nums">{num(q.total) ?? "—"}</Td><Td colSpan={2} className="text-muted">{leadCategoryName(q.category)} · opportunity is how much room there is to help, so a weak site scores high.</Td></tr>
                  </tbody>
                </Table>
              ) : null}
            </div>
          ) : (
            <EmptyState title="Not qualified yet" description="The lead score, its factor breakdown and the recommended service appear here once the audits and qualification have run."
              action={<QueueButton leadId={lead.id} action="analyze" canWrite={canWrite} variant="primary">Analyze this lead</QueueButton>} />
          )}
        </Section>

        <Section title="Business information">
          <KV cols={3} rows={[
            ["Business name", biz.name],
            ["Website", website ? <ExtLink href={website}>{biz.domain ?? website}</ExtLink> : "No website on record"],
            ["Industry", industryName(biz.industry)],
            ["Category", biz.category],
            ["Address", biz.address],
            ["City", biz.city],
            ["State", biz.state],
            ["ZIP", biz.zip],
            ["Phone", biz.phone ? <a className="text-accent hover:underline" href={`tel:${biz.phone.replace(/[^\d+]/g, "")}`}>{biz.phone}</a> : null],
            ["Public email", biz.email ? <a className="text-accent hover:underline" href={`mailto:${biz.email}`}>{biz.email}</a> : null],
            ["Source", SOURCE_LABELS[biz.source] ?? biz.source],
            ["Discovered", formatDate(biz.discoveredAt)],
            ["Campaign", d.campaign ? <Link className="text-accent hover:underline" href={`/leads?campaignId=${d.campaign.id}`}>{d.campaign.name}</Link> : "Not part of a campaign"],
            ["Social profiles", social.length ? <span className="flex flex-wrap gap-x-3 gap-y-1">{social.map(([k, url]) => <ExtLink key={k} href={url}>{titleCase(k)}</ExtLink>)}</span> : "None found"],
          ]} />
        </Section>

        <Section title="Website verification" description="How the website — or its absence — was established. A business is only labelled “No website” after a second source was checked."
          action={verification?.status ? <Badge tone={(VERIFICATION[verification.status] ?? ["", "neutral"])[1] as Tone}>{(VERIFICATION[verification.status] ?? [titleCase(verification.status)])[0]}</Badge> : <Badge>Not verified yet</Badge>}>
          {verification ? (
            <div className="space-y-3">
              <KV cols={3} rows={[
                ["Checked", verification.checkedAt ? formatDate(verification.checkedAt, true) : null],
                ["Sources checked", verification.sourcesChecked ?? (evidence.length || null)],
                ["Final URL", safeUrl(verification.finalUrl) ? <ExtLink href={safeUrl(verification.finalUrl)!}>{verification.finalUrl}</ExtLink> : null],
              ]} />
              {evidence.length ? (
                <ol className="divide-y rounded-lg border">
                  {evidence.map((e, i) => {
                    const extras = Object.entries(e).filter(([k, v]) => k !== "source" && k !== "result" && v != null && v !== "" && !(Array.isArray(v) && !v.length));
                    return (
                      <li key={i} className="flex flex-col gap-1.5 px-4 py-3 text-sm sm:flex-row sm:items-start sm:gap-4">
                        <Badge className="shrink-0 capitalize">{str(e.source) ?? "source"}</Badge>
                        <div className="min-w-0">
                          <div className="break-words">{str(e.result) ?? "—"}</div>
                          {extras.length ? <div className="mt-1 space-y-0.5 text-xs text-muted">{extras.map(([k, v]) => <div key={k} className="break-words"><span className="font-medium">{titleCase(k.replace(/([a-z])([A-Z])/g, "$1 $2"))}:</span> {Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v)}</div>)}</div> : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : <p className="text-sm text-muted">No per-source evidence was recorded for this check.</p>}
            </div>
          ) : <p className="text-sm text-muted">The website has not been verified yet. Verification runs as the first step of the analysis.</p>}
        </Section>

        <Section title="Contacts" description="Public contact data is not the same as outreach eligibility: each address is assessed separately, and only eligible contacts can be emailed."
          action={<ContactButton leadId={lead.id} canWrite={canWrite} />} flush>
          {d.contacts.length ? (
            <ul className="divide-y">
              {d.contacts.map((c) => {
                const [label, tone] = ELIGIBILITY[c.emailEligibility] ?? [titleCase(c.emailEligibility), "neutral" as Tone];
                const linkedin = safeUrl(c.linkedin);
                return (
                  <li key={c.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{c.name ?? c.email ?? c.phone ?? "Unnamed contact"}</span>
                        {c.position ? <span className="text-muted">{c.position}</span> : null}
                        {c.isPrimary ? <Badge tone="accent">Primary</Badge> : null}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
                        {c.email ? <a className="break-all hover:text-fg" href={`mailto:${c.email}`}>{c.email}</a> : <span className="text-subtle">No email</span>}
                        {c.phone ? <a className="hover:text-fg" href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}>{c.phone}</a> : null}
                        {linkedin ? <ExtLink href={linkedin}>LinkedIn</ExtLink> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
                        <Badge tone={tone}>{label}</Badge>
                        <span className="break-words">{c.eligibilityReason ?? "No reason recorded."}</span>
                      </div>
                      <div className="text-xs text-subtle">Source: {titleCase(c.source)}{safeUrl(c.sourceUrl) ? <> · <ExtLink href={safeUrl(c.sourceUrl)!}>where it was found</ExtLink></> : null}</div>
                    </div>
                    <ContactButton leadId={lead.id} canWrite={canWrite} contact={{ id: c.id, name: c.name, position: c.position, email: c.email, phone: c.phone, linkedin: c.linkedin, emailEligibility: c.emailEligibility }} />
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState title="No contacts yet" description="Contacts are collected from the business's own website during analysis. You can also add one manually." />}
        </Section>
      </div>

      <div className="space-y-5">
        <Section title="Next follow-up" description={lead.lastContactAt ? `Last contact ${formatDate(lead.lastContactAt)}` : "No contact recorded yet"}>
          <FollowUpPicker leadId={lead.id} nextFollowUpAt={lead.nextFollowUpAt} canWrite={canWrite} />
        </Section>

        <Section title="Notes"><NotesEditor leadId={lead.id} notes={lead.notes} canWrite={canWrite} /></Section>

        <Section title="Custom fields">
          {customFieldDefs.length ? <CustomFieldsForm leadId={lead.id} defs={customFieldDefs} values={lead.customFields ?? {}} canWrite={canWrite} />
            : <p className="text-sm text-muted">No custom fields are defined. Add them under <Link className="text-accent hover:underline" href="/settings">Settings</Link> to track anything specific to your agency.</p>}
        </Section>

        <Section title="Google Business Profile" description={gbp ? "As returned by the discovery source when this business was found." : undefined} action={gbp ? undefined : <DataBadge status="unavailable" />}>
          {gbp ? (
            <KV cols={2} rows={[
              ["Rating", num(gbp.rating) != null ? `${num(gbp.rating)} / 5` : null],
              ["Reviews", num(gbp.reviewCount)?.toLocaleString() ?? null],
              ["Status", str(gbp.businessStatus) ? titleCase(str(gbp.businessStatus)!.toLowerCase()) : null],
              ["Maps listing", mapsUrl ? <ExtLink href={mapsUrl}>Open in Google Maps</ExtLink> : null],
            ]} />
          ) : <Notice tone="neutral">Not checked — requires Google Places integration. <Link className="underline" href="/integrations">Connect it</Link> to see rating, review count and listing status.</Notice>}
        </Section>

        <Section title="Score history" description="The five most recent qualification runs." flush>
          {d.scoreHistory.length ? (
            <ul className="divide-y">
              {d.scoreHistory.map((s) => (
                <li key={s.id} className="px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2"><ScorePill value={s.total} kind="lead" /><span className="text-muted">{leadCategoryName(s.category)}</span></span>
                    <span className="text-xs text-subtle">{formatDate(s.createdAt, true)}</span>
                  </div>
                  {s.explanation ? <p className="mt-1.5 break-words text-xs text-muted">{s.explanation}</p> : null}
                </li>
              ))}
            </ul>
          ) : <p className="px-5 py-6 text-center text-sm text-muted">No scores recorded yet.</p>}
        </Section>
      </div>
    </div>
  );
}

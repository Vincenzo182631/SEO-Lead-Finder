import { BarList, Donut, GroupedBars, TrendArea } from "@/components/charts";
import { Card, CardBody, CardHeader, EmptyState, Input, LinkButton, PageHeader, Select, Stat, Table, Td, Th, Tr, buttonClass } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { EMAIL_APPROACHES, SERVICES, US_STATES, WEBSITE_STATUSES, industryName, type ServiceKey, type WebsiteStatus } from "@/lib/constants";
import { formatCost, formatMoney, pct } from "@/lib/utils";
import { sourceLabel } from "@/agents/discovery";
import { analytics } from "@/server/queries";

export const metadata = { title: "Analytics" };

const RANGES: Record<string, number> = { "30": 30, "90": 90, "180": 180, "365": 365 };
type Row = { name: string | null; total: number; qualified: number; hot: number; contacted: number; replied: number; interested: number; won: number };

function Perf({ title, description, rows, label }: { title: string; description: string; rows: Row[]; label: (v: string | null) => string }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {rows.length === 0 ? <EmptyState title="No data in this period" /> : (
        <Table>
          <thead><tr><Th>{title.replace("Best-performing ", "").replace(/^./, (c) => c.toUpperCase())}</Th><Th className="text-right">Leads</Th><Th className="text-right">Qualified</Th><Th className="text-right">Qualified %</Th><Th className="text-right">Contacted</Th><Th className="text-right">Reply %</Th><Th className="text-right">Interested</Th><Th className="text-right">Won</Th></tr></thead>
          <tbody>{[...rows].sort((a, b) => b.qualified - a.qualified).slice(0, 10).map((r) => (
            <Tr key={r.name ?? "none"}><Td className="font-medium">{label(r.name)}</Td><Td className="text-right tabular-nums">{r.total}</Td><Td className="text-right tabular-nums">{r.qualified}</Td><Td className="text-right tabular-nums text-muted">{pct(r.qualified, r.total)}%</Td><Td className="text-right tabular-nums">{r.contacted}</Td><Td className="text-right tabular-nums text-muted">{r.contacted ? `${pct(r.replied, r.contacted)}%` : "—"}</Td><Td className="text-right tabular-nums">{r.interested}</Td><Td className="text-right tabular-nums">{r.won}</Td></Tr>
          ))}</tbody>
        </Table>
      )}
    </Card>
  );
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const days = RANGES[sp.range ?? "90"] ?? 90;
  const from = sp.from ? new Date(sp.from) : new Date(Date.now() - days * 86400_000);
  const to = sp.to ? new Date(`${sp.to}T23:59:59`) : new Date();
  const a = await analytics(user.orgId, { from, to, campaignId: sp.campaignId || undefined });
  const compare = sp.compare ? await analytics(user.orgId, { from, to, campaignId: sp.compare }) : null;
  const t = a.totals;
  const status = (k: string | null) => a.byStatus.find((s) => s.name === k)?.total ?? 0;
  const campName = (id?: string) => a.campaigns.find((c) => c.id === id)?.name ?? "All campaigns";

  return (
    <>
      <PageHeader title="Analytics" description="Lead generation, digital-presence intelligence, sales outcomes and campaign efficiency. Engagement is measured by replies, meetings and conversions — not opens." />
      <Card className="mb-5">
        <form className="flex flex-wrap items-end gap-3 p-4">
          <label className="space-y-1"><span className="block text-xs font-medium text-muted">Period</span><Select name="range" defaultValue={sp.range ?? "90"} className="w-36">{Object.keys(RANGES).map((k) => <option key={k} value={k}>Last {k} days</option>)}</Select></label>
          <label className="space-y-1"><span className="block text-xs font-medium text-muted">From</span><Input type="date" name="from" defaultValue={sp.from} className="w-40" /></label>
          <label className="space-y-1"><span className="block text-xs font-medium text-muted">To</span><Input type="date" name="to" defaultValue={sp.to} className="w-40" /></label>
          <label className="space-y-1"><span className="block text-xs font-medium text-muted">Campaign</span><Select name="campaignId" defaultValue={sp.campaignId ?? ""} className="w-56"><option value="">All campaigns</option>{a.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
          <label className="space-y-1"><span className="block text-xs font-medium text-muted">Compare with</span><Select name="compare" defaultValue={sp.compare ?? ""} className="w-56"><option value="">No comparison</option>{a.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
          <button className={buttonClass("primary")}>Apply</button>
          <LinkButton href="/analytics" variant="ghost">Reset</LinkButton>
        </form>
      </Card>

      {t.total === 0 ? (
        <Card><EmptyState title="No leads in this period" description="Analytics populate as campaigns discover and analyse businesses." action={<LinkButton variant="primary" href="/discovery">Launch a discovery campaign</LinkButton>} /></Card>
      ) : (
        <div className="space-y-8">
          {compare ? (
            <Card>
              <CardHeader title="Campaign comparison" description={`${campName(sp.campaignId)} vs ${campName(sp.compare)}`} />
              <Table>
                <thead><tr><Th>Metric</Th><Th className="text-right">{campName(sp.campaignId)}</Th><Th className="text-right">{campName(sp.compare)}</Th></tr></thead>
                <tbody>{([
                  ["Businesses discovered", t.total, compare.totals.total], ["Qualified leads", t.qualified, compare.totals.qualified], ["Qualified rate", `${pct(t.qualified, t.total)}%`, `${pct(compare.totals.qualified, compare.totals.total)}%`],
                  ["Average SEO score", t.avgSeo ?? "—", compare.totals.avgSeo ?? "—"], ["Emails sent", a.email.sent, compare.email.sent], ["Reply rate", a.email.threads ? `${pct(a.email.replies, a.email.threads)}%` : "—", compare.email.threads ? `${pct(compare.email.replies, compare.email.threads)}%` : "—"],
                  ["Meetings", t.meetings, compare.totals.meetings], ["Deals won", a.deals.won, compare.deals.won], ["Revenue", formatMoney(a.deals.revenue), formatMoney(compare.deals.revenue)],
                  ["Spend", formatCost(a.cost.totalMicros), formatCost(compare.cost.totalMicros)], ["Cost per qualified lead", formatCost(a.cost.perQualifiedMicros), formatCost(compare.cost.perQualifiedMicros)],
                ] as Array<[string, string | number, string | number]>).map(([m, x, y]) => <Tr key={m}><Td>{m}</Td><Td className="text-right tabular-nums">{x}</Td><Td className="text-right tabular-nums">{y}</Td></Tr>)}</tbody>
              </Table>
            </Card>
          ) : null}

          <section className="space-y-4">
            <h2 className="text-sm font-semibold">Lead generation</h2>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label="Businesses discovered" value={t.total.toLocaleString()} /><Stat label="Qualified leads" value={t.qualified.toLocaleString()} sub={`${pct(t.qualified, t.total)}% of discovered`} tone="success" />
              <Stat label="Hot / high-priority leads" value={t.hot.toLocaleString()} sub="Score 75+" tone="accent" /><Stat label="Leads contacted" value={t.contacted.toLocaleString()} />
            </div>
            <div className="grid gap-5 lg:grid-cols-2">
              <Card><CardHeader title="Discovered vs qualified" description="Per week" /><CardBody><TrendArea data={a.trend} keys={[{ key: "discovered", label: "Discovered" }, { key: "qualified", label: "Qualified" }]} /></CardBody></Card>
              <Card><CardHeader title="Leads by industry" /><CardBody><BarList data={a.byIndustry.map((r) => ({ name: industryName(r.name), value: r.total }))} valueLabel="Leads" /></CardBody></Card>
              <Card><CardHeader title="Leads by state" /><CardBody><BarList data={a.byState.map((r) => ({ name: r.name ? US_STATES[r.name] ?? r.name : "Unknown", value: r.total }))} valueLabel="Leads" color={1} /></CardBody></Card>
              <Card><CardHeader title="Leads by city" /><CardBody><BarList data={a.byCity.map((r) => ({ name: r.name ?? "Unknown", value: r.total }))} valueLabel="Leads" color={2} /></CardBody></Card>
              <Card className="lg:col-span-2"><CardHeader title="Leads by source" description="Where businesses were discovered" /><CardBody><BarList height={160} data={a.bySource.map((r) => ({ name: sourceLabel(r.name ?? "unknown"), value: r.total }))} valueLabel="Leads" color={3} /></CardBody></Card>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-sm font-semibold">Website &amp; SEO intelligence</h2>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
              <Stat label="Without a website" value={status("no_website")} href="/leads?websiteStatus=no_website" /><Stat label="Need a redesign" value={status("needs_redesign")} href="/leads?websiteStatus=needs_redesign" />
              <Stat label="Technical SEO problems" value={status("technical_issues")} href="/leads?websiteStatus=technical_issues" /><Stat label="Local SEO opportunities" value={t.localOpp} sub="Local score under 55" />
              <Stat label="AEO/GEO opportunities" value={t.aeoOpp} sub="Readiness under 50" /><Stat label="Average SEO score" value={t.avgSeo ?? "—"} sub={`Website ${t.avgWeb ?? "—"} · AEO ${t.avgAeo ?? "—"} · GEO ${t.avgGeo ?? "—"}`} />
            </div>
            <div className="grid gap-5 lg:grid-cols-3">
              <Card><CardHeader title="Website status" /><CardBody><Donut data={a.byStatus.map((s) => ({ name: s.name ? WEBSITE_STATUSES[s.name as WebsiteStatus] ?? s.name : "Not analysed yet", value: s.total }))} /></CardBody></Card>
              <Card><CardHeader title="Most common website problems" description="Failing checks across latest audits" /><CardBody><BarList data={a.webIssues.map((i) => ({ name: i.label, value: i.n }))} valueLabel="Sites" color={4} /></CardBody></Card>
              <Card><CardHeader title="Most common SEO problems" /><CardBody><BarList data={a.seoIssues.map((i) => ({ name: i.label, value: i.n }))} valueLabel="Sites" color={5} /></CardBody></Card>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-sm font-semibold">Sales</h2>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              <Stat label="Emails sent" value={a.email.sent} sub={`${a.email.bounced} bounced`} /><Stat label="Reply rate" value={a.email.threads ? `${pct(a.email.replies, a.email.threads)}%` : "—"} sub={`${a.email.replies} of ${a.email.threads} conversations`} />
              <Stat label="Positive reply rate" value={a.email.threads ? `${pct(a.email.positive, a.email.threads)}%` : "—"} sub={`${a.email.positive} positive · ${a.email.negative} negative`} tone="success" /><Stat label="Meetings booked" value={t.meetings} /><Stat label="Proposals sent" value={t.proposals} />
              <Stat label="Deals won" value={a.deals.won} tone="success" /><Stat label="Revenue generated" value={formatMoney(a.deals.revenue)} /><Stat label="Average deal value" value={a.deals.won ? formatMoney(a.deals.avg) : "—"} />
              <Stat label="Open deal value" value={formatMoney(a.deals.openValue)} /><Stat label="Lead-to-client conversion" value={t.total ? `${pct(t.won, t.total)}%` : "—"} sub={`${t.won} won of ${t.total}`} />
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-sm font-semibold">Campaign performance</h2>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label="Total spend" value={formatCost(a.cost.totalMicros)} sub={`AI ${formatCost(a.cost.aiMicros)} (metered) · providers estimated`} /><Stat label="Cost per lead" value={formatCost(a.cost.perLeadMicros)} />
              <Stat label="Cost per qualified lead" value={formatCost(a.cost.perQualifiedMicros)} /><Stat label="Cost per acquisition" value={formatCost(a.cost.perAcquisitionMicros)} sub={a.deals.won ? undefined : "No deals won yet"} />
            </div>
            <div className="grid gap-5 lg:grid-cols-2">
              <Perf title="Best-performing cities" description="Ranked by qualified leads" rows={a.byCity} label={(v) => v ?? "Unknown"} />
              <Perf title="Best-performing industries" description="Ranked by qualified leads" rows={a.byIndustry} label={(v) => industryName(v)} />
              <Card>
                <CardHeader title="Best-performing service offers" description="By recommended service" />
                {a.byService.length === 0 ? <EmptyState title="No qualified leads yet" /> : (
                  <Table><thead><tr><Th>Service</Th><Th className="text-right">Leads</Th><Th className="text-right">Contacted</Th><Th className="text-right">Reply %</Th><Th className="text-right">Won</Th></tr></thead>
                    <tbody>{a.byService.map((r) => <Tr key={r.name}><Td className="font-medium">{SERVICES[r.name as ServiceKey] ?? r.name}</Td><Td className="text-right tabular-nums">{r.total}</Td><Td className="text-right tabular-nums">{r.contacted}</Td><Td className="text-right tabular-nums text-muted">{r.contacted ? `${pct(r.replied, r.contacted)}%` : "—"}</Td><Td className="text-right tabular-nums">{r.won}</Td></Tr>)}</tbody></Table>
                )}
              </Card>
              <Card>
                <CardHeader title="Best-performing email approaches" description="First-touch emails sent and conversations that got a reply" />
                {a.byApproach.length === 0 ? <EmptyState title="No emails sent in this period" /> : (
                  <CardBody><GroupedBars height={220} data={a.byApproach.map((r) => ({ name: EMAIL_APPROACHES[r.name as keyof typeof EMAIL_APPROACHES] ?? r.name ?? "Other", sent: r.sent, replied: r.replied }))} keys={[{ key: "sent", label: "Sent" }, { key: "replied", label: "Replied" }]} /></CardBody>
                )}
              </Card>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

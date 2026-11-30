import Link from "next/link";
import { MapPinned } from "lucide-react";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, CardHeader, EmptyState, LinkButton, Notice, PageHeader, Stat, StatusBadge, Table, Td, Th, Tr } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { US_STATES, industryName } from "@/lib/constants";
import { cn, formatDate, pct } from "@/lib/utils";
import { geoCoverage, topCities } from "@/server/queries";

const rate = (num: number, den: number) => (den > 0 ? `${pct(num, den)}%` : "—");
const STATE_CODES = Object.keys(US_STATES).sort();

export default async function TargetingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const selected = sp.state && US_STATES[sp.state.toUpperCase()] ? sp.state.toUpperCase() : null;
  const [coverage, stateCities] = await Promise.all([geoCoverage(user.orgId), selected ? topCities(selected, 40) : Promise.resolve([])]);
  const { summary, cities, states, history } = coverage;

  const byState = new Map(states.filter((s) => s.state).map((s) => [s.state as string, s]));
  const maxDiscovered = Math.max(0, ...states.map((s) => s.discovered));
  const byLocation = new Map(cities.map((c) => [c.locationId, c]));
  const active = history.some((h) => h.t.status === "running");

  return (
    <>
      <AutoRefresh seconds={6} active={active} />
      <PageHeader
        title="Geographic Targeting"
        description="Where you have already researched, what it produced, and which markets are still untouched."
        actions={<LinkButton variant="primary" href="/discovery">New discovery campaign</LinkButton>}
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Cities researched" value={summary.citiesResearched.toLocaleString()} />
        <Stat label="Cities pending" value={summary.citiesPending.toLocaleString()} sub="Queued or running" />
        <Stat label="Businesses discovered" value={summary.discovered.toLocaleString()} />
        <Stat label="Qualified leads" value={summary.qualified.toLocaleString()} sub={`${rate(summary.qualified, summary.discovered)} of discovered`} />
        <Stat label="Contactable leads" value={summary.contactable.toLocaleString()} sub="With an eligible email" />
        <Stat label="Leads contacted" value={summary.contacted.toLocaleString()} />
        <Stat label="Conversion rate" value={rate(summary.won, summary.contacted)} sub={summary.contacted > 0 ? `${summary.won} won of ${summary.contacted} contacted` : "No leads contacted yet"} />
      </div>

      <div className="mb-6">
        <Notice tone="info" title="Re-running a market is safe">
          Businesses already in your database are never created again — duplicates are detected by source ID, website domain, phone number, or name plus city, and counted as skipped. Website audits are cached for {user.settings.limits.auditCacheDays} days, so a known business is not re-audited until the cache expires.
        </Notice>
      </div>

      <Card className="mb-6">
        <CardHeader title="State coverage" description="Shading shows how many businesses you have discovered in each state. Select a state to explore its cities."
          action={selected ? <LinkButton size="sm" href="/targeting" scroll={false}>Clear selection</LinkButton> : undefined} />
        <div className="p-5">
          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-9 lg:grid-cols-[repeat(17,minmax(0,1fr))]">
            {STATE_CODES.map((code) => {
              const s = byState.get(code);
              const discovered = s?.discovered ?? 0;
              const opacity = discovered > 0 && maxDiscovered > 0 ? 0.15 + 0.7 * (discovered / maxDiscovered) : 0;
              const title = `${US_STATES[code]}: ${discovered.toLocaleString()} discovered, ${(s?.qualified ?? 0).toLocaleString()} qualified, ${(s?.contacted ?? 0).toLocaleString()} contacted, ${(s?.won ?? 0).toLocaleString()} won`;
              return (
                <Link key={code} href={`/targeting?state=${code}`} scroll={false} title={title} aria-label={title} aria-current={selected === code ? "true" : undefined}
                  className={cn("relative flex h-11 items-center justify-center overflow-hidden rounded-md border text-xs font-semibold transition-colors hover:border-border-strong", selected === code && "ring-2 ring-accent")}>
                  <span className="absolute inset-0 bg-accent" style={{ opacity }} aria-hidden />
                  <span className={cn("relative tabular-nums", opacity > 0.55 ? "text-accent-fg" : "text-fg")}>{code}</span>
                </Link>
              );
            })}
          </div>
          <div className="mt-3 flex items-center gap-2 text-xs text-subtle">
            <span>None</span>
            {[0, 0.15, 0.4, 0.62, 0.85].map((o) => (
              <span key={o} className="relative size-3.5 overflow-hidden rounded-sm border"><span className="absolute inset-0 bg-accent" style={{ opacity: o }} /></span>
            ))}
            <span>Most ({maxDiscovered.toLocaleString()})</span>
          </div>
        </div>
      </Card>

      {selected ? (
        <Card className="mb-6">
          <CardHeader title={`Largest cities in ${US_STATES[selected]}`} description="Top 40 by population, joined with what you have researched so far." />
          {stateCities.length === 0 ? (
            <EmptyState title="No city reference data for this state" description="The location list has no cities for this state, so it cannot be targeted yet." />
          ) : (
            <Table>
              <thead>
                <tr><Th>City</Th><Th className="text-right">Population</Th><Th>Researched industries</Th><Th className="text-right">Discovered</Th><Th className="text-right">Qualified</Th><Th className="text-right">Contacted</Th><Th /></tr>
              </thead>
              <tbody>
                {stateCities.map((c) => {
                  const cov = byLocation.get(c.id);
                  const inds = (cov?.industries ?? []).filter(Boolean);
                  return (
                    <Tr key={c.id}>
                      <Td className="font-medium">{c.city}</Td>
                      <Td className="text-right tabular-nums text-muted">{c.population != null ? c.population.toLocaleString() : "—"}</Td>
                      <Td>
                        {inds.length ? <div className="flex max-w-md flex-wrap gap-1">{inds.map((i) => <Badge key={i}>{industryName(i)}</Badge>)}</div> : <span className="text-xs text-subtle">Not researched</span>}
                      </Td>
                      <Td className="text-right tabular-nums">{cov ? cov.discovered.toLocaleString() : "—"}</Td>
                      <Td className="text-right tabular-nums">{cov ? cov.qualified.toLocaleString() : "—"}</Td>
                      <Td className="text-right tabular-nums">{cov ? cov.contacted.toLocaleString() : "—"}</Td>
                      <Td className="text-right"><LinkButton size="sm" href={`/discovery?city=${c.id}&state=${c.state}`}>Research</LinkButton></Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      ) : null}

      <Card className="mb-6">
        <CardHeader title="City coverage" description="Every city where at least one business has been discovered." />
        {cities.length === 0 ? (
          <EmptyState icon={<MapPinned className="size-6" />} title="No cities researched yet"
            description="Coverage appears here once a discovery campaign has found businesses in a city."
            action={<LinkButton variant="primary" href="/discovery">Start a discovery campaign</LinkButton>} />
        ) : (
          <Table>
            <thead>
              <tr><Th>City</Th><Th>State</Th><Th>Industries</Th><Th className="text-right">Discovered</Th><Th className="text-right">Qualified</Th><Th className="text-right">Contactable</Th><Th className="text-right">Contacted</Th><Th className="text-right">Won</Th><Th className="text-right">Qualified rate</Th></tr>
            </thead>
            <tbody>
              {cities.map((c) => (
                <Tr key={c.locationId}>
                  <Td><Link href={`/leads?city=${encodeURIComponent(c.city)}&state=${c.state}`} className="font-medium hover:text-accent hover:underline">{c.city}</Link></Td>
                  <Td><Link href={`/targeting?state=${c.state}`} scroll={false} className="text-muted hover:text-fg hover:underline">{c.state}</Link></Td>
                  <Td><div className="flex max-w-md flex-wrap gap-1">{(c.industries ?? []).filter(Boolean).map((i) => <Badge key={i}>{industryName(i)}</Badge>)}</div></Td>
                  <Td className="text-right tabular-nums">{c.discovered.toLocaleString()}</Td>
                  <Td className="text-right tabular-nums">{c.qualified.toLocaleString()}</Td>
                  <Td className="text-right tabular-nums">{c.contactable.toLocaleString()}</Td>
                  <Td className="text-right tabular-nums">{c.contacted.toLocaleString()}</Td>
                  <Td className="text-right tabular-nums">{c.won.toLocaleString()}</Td>
                  <Td className="text-right tabular-nums">{rate(c.qualified, c.discovered)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Discovery history" description="The most recent 100 city × industry research runs." />
        {history.length === 0 ? (
          <EmptyState title="No discovery runs yet" description="Each city × industry pair in a campaign is logged here with what it found and how many known businesses it skipped."
            action={<LinkButton href="/discovery">Plan a campaign</LinkButton>} />
        ) : (
          <Table>
            <thead>
              <tr><Th>Date</Th><Th>Campaign</Th><Th>City × industry</Th><Th>Status</Th><Th className="text-right">Discovered</Th><Th className="text-right">Duplicates skipped</Th></tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <Tr key={h.t.id}>
                  <Td className="whitespace-nowrap text-muted">{h.t.lastRunAt ? formatDate(h.t.lastRunAt, true) : <span title={`Planned ${formatDate(h.t.createdAt, true)}`}>Not run yet</span>}</Td>
                  <Td><Link href={`/leads?campaignId=${h.t.campaignId}`} className="hover:text-accent hover:underline">{h.campaign}</Link></Td>
                  <Td>
                    {h.city}, {h.state} <span className="text-subtle">×</span> {industryName(h.t.industry)}
                    {h.t.error ? <div className="max-w-lg text-xs text-danger">{h.t.error}</div> : null}
                  </Td>
                  <Td><StatusBadge status={h.t.status} /></Td>
                  <Td className="text-right tabular-nums">{h.t.discoveredCount.toLocaleString()}</Td>
                  <Td className="text-right tabular-nums">{h.t.duplicateCount.toLocaleString()}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

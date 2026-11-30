import Link from "next/link";
import { Radar } from "lucide-react";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, CardBody, CardHeader, EmptyState, LinkButton, Notice, PageHeader, StatusBadge, Table, Td, Th, Tr } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { industryName } from "@/lib/constants";
import { formatCost, formatDate, formatMoney, titleCase } from "@/lib/utils";
import { integrationStatus, listCampaigns, topCities, type CampaignRow } from "@/server/queries";
import { CampaignActions } from "./campaign-actions";
import { CampaignBuilder } from "./campaign-builder";
import { sourceLabel, type PickedCity } from "./labels";
import { LeadTools } from "./lead-tools";

const SOURCES: Array<{ key: string; label: string; finds: string }> = [
  { key: "google_places", label: "Google Places", finds: "Finds businesses with and without websites, with phone, address, rating and review count." },
  { key: "osm", label: "OpenStreetMap", finds: "Free open data; finds mapped businesses with or without websites. Coverage varies a lot by city." },
  { key: "firecrawl", label: "Web search (Firecrawl)", finds: "Finds businesses through their websites in search results — it cannot find businesses that have no website." },
];

interface ScanSource { source: string; available: boolean; found: number; reason?: string }
const scanSources = (scan: Record<string, unknown> | null): ScanSource[] => {
  const s = scan?.sources;
  return Array.isArray(s) ? (s as ScanSource[]) : [];
};

export default async function DiscoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const [campaigns, integrations, stateCities] = await Promise.all([
    listCampaigns(user.orgId),
    integrationStatus(user.orgId),
    sp.city && sp.state ? topCities(sp.state.toUpperCase(), 40) : Promise.resolve([]),
  ]);
  const canLaunch = can(user.role, "campaigns.launch");
  const canWrite = can(user.role, "leads.write");
  const running = campaigns.some((c) => c.status === "running");
  const preset = stateCities.find((c) => c.id === sp.city);
  const initialCities: PickedCity[] = preset ? [{ id: preset.id, city: preset.city, state: preset.state, population: preset.population }] : [];
  const sources = SOURCES.map((s) => ({ ...s, integration: integrations.find((i) => i.key === s.key) }));
  const anySource = sources.some((s) => s.integration?.status === "connected");

  return (
    <>
      <AutoRefresh seconds={6} active={running} />
      <PageHeader
        title="Business Discovery"
        description="Choose cities and industries, review the cost estimate, then launch. The discovery agent finds businesses, skips ones you already have, and hands each new business to the audit agents."
        actions={<LeadTools canWrite={canWrite} />}
      />

      <div className="mb-6 grid gap-3 md:grid-cols-3">
        {sources.map((s) => (
          <Card key={s.key} className="p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-medium">{s.label}</div>
              <StatusBadge status={s.integration?.status ?? "not_connected"} />
            </div>
            <p className="mt-1.5 text-xs text-muted">{s.finds}</p>
            {s.integration?.statusDetail ? <p className="mt-1 text-xs text-subtle">{s.integration.statusDetail}</p> : null}
          </Card>
        ))}
      </div>
      {!anySource ? (
        <div className="mb-6">
          <Notice tone="warning" title="No discovery source is connected" action={<LinkButton size="sm" href="/integrations">Connect a source</LinkButton>}>
            Campaigns will not find any businesses until at least one source is available.
          </Notice>
        </div>
      ) : null}

      <CampaignBuilder key={preset?.id ?? "new"} canLaunch={canLaunch} initialCities={initialCities} initialState={preset?.state ?? ""} />

      <Card className="mt-6">
        <CardHeader title="Discovery campaigns" description="Each campaign researches every selected city × industry pair. Automated work only starts after you approve the estimate." />
        {campaigns.length === 0 ? (
          <EmptyState icon={<Radar className="size-6" />} title="No discovery campaigns yet"
            description="A campaign is one research run across the cities and industries you choose. Build one above, check the estimate, and approve it to start finding businesses." />
        ) : (
          <div className="divide-y">
            {campaigns.map((c) => <CampaignItem key={c.id} c={c} canLaunch={canLaunch} />)}
          </div>
        )}
      </Card>
    </>
  );
}

function CampaignItem({ c, canLaunch }: { c: CampaignRow; canLaunch: boolean }) {
  const stats: Array<[string, number]> = [
    ["Discovered", c.stats.total], ["Analysed", c.stats.analyzed], ["Qualified", c.stats.qualified], ["Drafted", c.stats.drafted],
    ["Contacted", c.stats.contacted], ["Replied", c.stats.replied], ["Won", c.stats.won],
  ];
  const failed = c.targets.filter((t) => t.error).length;
  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-fg">{c.name}</span>
            <StatusBadge status={c.status} />
            <Badge title="Autonomy mode this campaign was created with">{titleCase(c.mode)}</Badge>
          </div>
          <div className="mt-1 text-xs text-muted">
            Created {formatDate(c.createdAt, true)} · {c.targets.length} target{c.targets.length === 1 ? "" : "s"}
            {" · "}Estimated <span className="tabular-nums">{formatMoney(c.estimatedCostCents)}</span>
            {" · "}Actual so far <span className="tabular-nums">{formatCost(c.costMicros)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CampaignActions campaignId={c.id} status={c.status} canLaunch={canLaunch} />
          <LinkButton size="sm" href={`/leads?campaignId=${c.id}`}>View leads</LinkButton>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-7">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-md bg-surface-2/60 px-2.5 py-1.5">
            <dt className="text-[11px] text-muted">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{value.toLocaleString()}</dd>
          </div>
        ))}
      </dl>

      <details className="mt-3" open={failed > 0 || c.status === "running"}>
        <summary className="cursor-pointer text-xs font-medium text-muted hover:text-fg">
          Targets ({c.targets.length}){failed ? <span className="ml-1.5 text-danger">{failed} with errors</span> : null}
        </summary>
        <div className="mt-2 rounded-lg border">
          <Table>
            <thead>
              <tr><Th>City × industry</Th><Th>Status</Th><Th className="text-right">Discovered / requested</Th><Th className="text-right">Duplicates skipped</Th><Th>Sources</Th></tr>
            </thead>
            <tbody>
              {c.targets.map((t) => {
                const srcs = scanSources(t.marketScan);
                return (
                  <Tr key={t.id}>
                    <Td>
                      <div className="text-sm">{t.city}, {t.state} <span className="text-subtle">×</span> {industryName(t.industry)}</div>
                      {t.zip || t.radiusKm ? <div className="text-xs text-subtle">{t.zip ? `ZIP ${t.zip}` : ""}{t.zip && t.radiusKm ? " · " : ""}{t.radiusKm ? `${t.radiusKm} km radius` : ""}</div> : null}
                      {t.error ? <div className="mt-1 max-w-xl text-xs text-danger">{t.error}</div> : null}
                    </Td>
                    <Td><StatusBadge status={t.status} /></Td>
                    <Td className="text-right tabular-nums">{t.discoveredCount} / {t.requestedCount}</Td>
                    <Td className="text-right tabular-nums">{t.duplicateCount}</Td>
                    <Td>
                      {srcs.length === 0 ? <span className="text-xs text-subtle">{t.lastRunAt ? "No source report" : "Not run yet"}</span> : (
                        <details>
                          <summary className="cursor-pointer text-xs text-muted hover:text-fg">
                            {srcs.filter((s) => s.available).length} of {srcs.length} sources worked
                          </summary>
                          <ul className="mt-1.5 space-y-1">
                            {srcs.map((s) => (
                              <li key={s.source} className="flex flex-wrap items-center gap-1.5 text-xs">
                                <Badge tone={s.available ? "success" : "neutral"}>{s.available ? "Available" : "Unavailable"}</Badge>
                                <span className="font-medium">{sourceLabel(s.source)}</span>
                                <span className="tabular-nums text-muted">{s.available ? `${s.found} found` : ""}</span>
                                {s.reason ? <span className="text-subtle">{s.reason}</span> : null}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </div>
        <p className="mt-2 text-xs text-subtle">
          Coverage by city is on <Link href="/targeting" className="text-accent hover:underline">Geographic Targeting</Link>.
        </p>
      </details>
    </div>
  );
}

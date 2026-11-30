import Link from "next/link";
import { inArray } from "drizzle-orm";
import { ASSET_TYPES } from "@/agents/marketing";
import { BarList } from "@/components/charts";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, CardBody, CardHeader, EmptyState, LinkButton, Notice, PageHeader, StatusBadge, Table, Td, Th, Tr } from "@/components/ui";
import { db } from "@/db";
import { locations } from "@/db/schema";
import { can, requireUser } from "@/lib/auth";
import { INDUSTRIES, SERVICES, industryName } from "@/lib/constants";
import { cn, formatDate, truncate } from "@/lib/utils";
import { marketingData } from "@/server/queries";
import { AssetGenerator } from "./asset-generator";
import { AssetGrid, type AssetView } from "./asset-library";
import { CampaignBuilder } from "./campaign-builder";

const SMALL_SAMPLE = 20;

interface Agg { key: string; name: string; total: number; qualified: number; hot: number; noWebsite: number; contacted: number; replied: number; won: number }

function aggregate<T extends { total: number; qualified: number; hot: number; noWebsite: number; contacted: number; replied: number; won: number }>(rows: T[], keyOf: (r: T) => string, nameOf: (r: T) => string): Agg[] {
  const map = new Map<string, Agg>();
  for (const r of rows) {
    const k = keyOf(r);
    const a = map.get(k) ?? { key: k, name: nameOf(r), total: 0, qualified: 0, hot: 0, noWebsite: 0, contacted: 0, replied: 0, won: 0 };
    a.total += r.total; a.qualified += r.qualified; a.hot += r.hot; a.noWebsite += r.noWebsite; a.contacted += r.contacted; a.replied += r.replied; a.won += r.won;
    map.set(k, a);
  }
  return [...map.values()].sort((a, b) => b.qualified - a.qualified || b.hot - a.hot || b.total - a.total);
}

function FocusTable({ title, description, first, rows }: { title: string; description: string; first: string; rows: Agg[] }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <Table>
        <thead><tr><Th>{first}</Th><Th className="text-right">Leads</Th><Th className="text-right">Qualified</Th><Th className="text-right">Rate</Th><Th className="text-right">Hot</Th><Th className="text-right">No website</Th><Th className="text-right">Contacted</Th><Th className="text-right">Replied</Th><Th className="text-right">Won</Th></tr></thead>
        <tbody>
          {rows.slice(0, 8).map((r) => (
            <Tr key={r.key}>
              <Td className="font-medium"><span className="flex flex-wrap items-center gap-2">{r.name}{r.total < SMALL_SAMPLE ? <Badge tone="warning" title={`Fewer than ${SMALL_SAMPLE} leads. Rates from a sample this small can change a lot.`}>Small sample</Badge> : null}</span></Td>
              <Td className="text-right tabular-nums">{r.total}</Td>
              <Td className="text-right tabular-nums">{r.qualified}</Td>
              <Td className="text-right tabular-nums">{r.total ? `${Math.round((r.qualified / r.total) * 100)}%` : "—"}</Td>
              <Td className="text-right tabular-nums">{r.hot}</Td>
              <Td className="text-right tabular-nums">{r.noWebsite}</Td>
              <Td className="text-right tabular-nums">{r.contacted}</Td>
              <Td className="text-right tabular-nums">{r.replied}</Td>
              <Td className="text-right tabular-nums">{r.won}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

export default async function MarketingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const data = await marketingData(user.orgId);
  const canLaunch = can(user.role, "campaigns.launch");
  const assetTypes = Object.entries(ASSET_TYPES).map(([key, v]) => ({ key, name: v.name }));
  const typeName = (k: string) => ASSET_TYPES[k]?.name ?? k.replace(/_/g, " ");
  const typeFilter = sp.type && assetTypes.some((t) => t.key === sp.type) ? sp.type : "";

  const cities = aggregate(data.stats, (r) => `${r.city ?? ""}|${r.state ?? ""}`, (r) => [r.city, r.state].filter(Boolean).join(", ") || "Unknown location");
  const industries = aggregate(data.stats, (r) => r.industry ?? "", (r) => r.industryName);
  const totalLeads = data.stats.reduce((n, r) => n + r.total, 0);
  const anySmall = [...cities.slice(0, 8), ...industries.slice(0, 8)].some((r) => r.total < SMALL_SAMPLE);
  const markets = data.stats.filter((r) => r.qualified > 0).slice(0, 10).map((r) => ({ name: truncate(`${r.city ?? "Unknown"} · ${r.industryName}`, 22), value: r.qualified }));

  const campaignNames = Object.fromEntries(data.campaigns.map((c) => [c.id, c.name]));
  const toView = (a: (typeof data.assets)[number]): AssetView => ({ id: a.id, type: a.type, typeName: typeName(a.type), title: a.title, content: a.content, generatedBy: a.generatedBy, createdAt: a.createdAt, campaignName: a.campaignId ? campaignNames[a.campaignId] ?? null : null });
  const library = data.assets.filter((a) => !typeFilter || a.type === typeFilter).map(toView);

  const locationIds = [...new Set(data.campaigns.flatMap((c) => ((c.config.locationIds as string[] | undefined) ?? []).filter((x) => /^[0-9a-f-]{36}$/i.test(x))))];
  const locRows = locationIds.length ? await db.select({ id: locations.id, city: locations.city, state: locations.state }).from(locations).where(inArray(locations.id, locationIds)) : [];
  const locName = Object.fromEntries(locRows.map((l) => [l.id, `${l.city}, ${l.state}`]));

  const industryOptions = INDUSTRIES.map((i) => ({ key: i.key, name: i.name }));
  const serviceOptions = Object.entries(SERVICES).map(([key, name]) => ({ key, name }));

  return (
    <>
      <AutoRefresh seconds={5} active={data.pending > 0} />
      <PageHeader title="Marketing campaigns" description="Where your pipeline says to focus, and the campaign assets the Marketing agent writes from that data. Assets are drafts for a person to review; nothing here is published or sent."
        actions={<CampaignBuilder canLaunch={canLaunch} services={serviceOptions} industries={industryOptions} />} />

      {data.pending > 0 ? <div className="mb-5"><Notice tone="info" title={`${data.pending} asset${data.pending === 1 ? "" : "s"} generating…`}>The Marketing agent is writing. This page refreshes on its own and new assets appear in the library below.</Notice></div> : null}

      <section className="space-y-5">
        <div>
          <h2 className="text-base font-semibold text-fg">Where to focus</h2>
          <p className="mt-0.5 text-sm text-muted">Counted from the leads you have discovered and analyzed so far. Qualified means a lead score of 60 or more; hot means 75 or more.</p>
        </div>
        {data.stats.length ? (
          <>
            {totalLeads < SMALL_SAMPLE ? (
              <Notice tone="warning" title="Small sample">Only {totalLeads} lead{totalLeads === 1 ? "" : "s"} so far. Treat these rankings as an early signal, not a conclusion, until there are at least {SMALL_SAMPLE} leads per market.</Notice>
            ) : anySmall ? (
              <Notice tone="warning" title="Some markets have a small sample">Rows marked Small sample have fewer than {SMALL_SAMPLE} leads. Their rates can change a lot as more leads are analyzed.</Notice>
            ) : null}
            <div className="grid gap-5 xl:grid-cols-2">
              <FocusTable title="Most promising cities" description="Ranked by qualified leads." first="City" rows={cities} />
              <FocusTable title="Most promising industries" description="Ranked by qualified leads." first="Industry" rows={industries} />
            </div>
            <Card>
              <CardHeader title="Qualified leads by market" description="Top city and industry combinations by number of qualified leads." />
              <CardBody><BarList data={markets} valueLabel="Qualified leads" height={Math.max(180, markets.length * 30 + 40)} /></CardBody>
            </Card>
          </>
        ) : (
          <Card><EmptyState title="No markets researched yet" description="Run a discovery campaign to find and analyze leads. Once there is data, this shows which cities and industries have the most qualified opportunities." action={<LinkButton variant="primary" href="/discovery">Start discovery</LinkButton>} /></Card>
        )}
      </section>

      <section className="mt-8 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-fg">Campaigns</h2>
          <p className="mt-0.5 text-sm text-muted">Each campaign starts with a strategy, messaging and an email sequence. Add more assets to it with the generator.</p>
        </div>
        {data.campaigns.length ? data.campaigns.map((c) => {
          const cfg = c.config as { service?: string; industries?: string[]; locationIds?: string[]; brief?: string };
          const assets = data.assets.filter((a) => a.campaignId === c.id).map(toView);
          const cityNames = (cfg.locationIds ?? []).map((id) => locName[id]).filter(Boolean);
          return (
            <Card key={c.id}>
              <CardHeader title={c.name} description={`Created ${formatDate(c.createdAt)}`} action={<StatusBadge status={c.status} />} />
              <CardBody className="space-y-4">
                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                  <div><dt className="text-xs text-subtle">Service</dt><dd className="mt-0.5 text-fg">{cfg.service ? (SERVICES as Record<string, string>)[cfg.service] ?? cfg.service : "—"}</dd></div>
                  <div><dt className="text-xs text-subtle">Industries</dt><dd className="mt-1 flex flex-wrap gap-1.5">{cfg.industries?.length ? cfg.industries.map((i) => <Badge key={i}>{industryName(i)}</Badge>) : <span className="text-muted">All industries</span>}</dd></div>
                  <div><dt className="text-xs text-subtle">Cities</dt><dd className="mt-1 flex flex-wrap gap-1.5">{cityNames.length ? cityNames.map((n) => <Badge key={n}>{n}</Badge>) : <span className="text-muted">{cfg.locationIds?.length ? `${cfg.locationIds.length} selected` : "All cities"}</span>}</dd></div>
                </dl>
                {cfg.brief ? <p className="whitespace-pre-wrap text-sm text-muted">{cfg.brief}</p> : null}
                <div>
                  <div className="mb-2 text-xs font-medium text-muted">Assets ({assets.length})</div>
                  {assets.length ? <AssetGrid assets={assets} canEdit={canLaunch} compact /> : (
                    <p className="text-sm text-muted">{data.pending > 0 ? "Assets for this campaign are being generated and will appear here." : "No assets yet. Use the generator below and pick this campaign."}</p>
                  )}
                </div>
              </CardBody>
            </Card>
          );
        }) : (
          <Card><EmptyState title="No marketing campaigns yet" description="A campaign groups the assets for one offer: who it targets, what you are selling, and the strategy, messaging and email sequence written for it." action={<CampaignBuilder canLaunch={canLaunch} services={serviceOptions} industries={industryOptions} />} /></Card>
        )}
      </section>

      <section className="mt-8 grid gap-5 xl:grid-cols-3">
        <div className="xl:col-span-1">
          <AssetGenerator canLaunch={canLaunch} pending={data.pending} types={assetTypes} campaigns={data.campaigns.map((c) => ({ id: c.id, name: c.name }))} />
        </div>
        <Card className="xl:col-span-2">
          <CardHeader title="Asset library" description="Rule-based means a data brief produced without AI, because no AI provider was connected when it was generated." />
          <div className="scroll-thin flex gap-1.5 overflow-x-auto border-b px-5 py-2.5">
            {[{ key: "", name: "All" }, ...assetTypes].map((t) => (
              <Link key={t.key || "all"} href={t.key ? `/marketing?type=${t.key}` : "/marketing"} scroll={false}
                className={cn("whitespace-nowrap rounded-full border px-2.5 py-1 text-xs transition-colors", typeFilter === t.key ? "border-accent/30 bg-accent-soft font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-fg")}>
                {t.name}<span className="ml-1.5 tabular-nums text-subtle">{t.key ? data.assets.filter((a) => a.type === t.key).length : data.assets.length}</span>
              </Link>
            ))}
          </div>
          {library.length ? <CardBody><AssetGrid assets={library} canEdit={canLaunch} /></CardBody> : (
            <EmptyState title={typeFilter ? `No ${typeName(typeFilter).toLowerCase()} assets yet` : "No assets yet"} description="Assets are Markdown documents written by the Marketing agent from your pipeline data. Create a campaign or use the generator to produce the first one." />
          )}
        </Card>
      </section>
    </>
  );
}

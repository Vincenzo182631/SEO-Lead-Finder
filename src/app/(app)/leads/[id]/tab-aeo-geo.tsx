import type { PlatformTest } from "@/engine/audits";
import { ChecksTable, SourcesRow, checksOf } from "@/components/audit";
import { Badge, DataBadge, Notice, ScoreRing, Table, Td, Th, Tr } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { Bullets, Section, list, str, type TabProps } from "./parts";
import { NoAuditCard } from "./tab-seo";

interface AeoFindings {
  opportunities?: Array<{ area: string; detail: string }>;
  platforms?: PlatformTest[];
  narrative?: { summary?: string; recommendations?: string[]; contentIdeas?: string[] } | null;
  brandMentions?: { status?: string; thirdPartyDomains?: string[]; reason?: string } | null;
}

export function AeoGeoTab(props: TabProps) {
  const a = props.d.aeoGeoAudit;
  if (!a) return <NoAuditCard {...props} what="AEO / GEO" detail="The AEO/GEO agent evaluates how ready the site is to be quoted by answer engines and AI search: FAQs, direct answers, structured data, entity clarity and third-party mentions." />;
  const f = (a.findings ?? {}) as AeoFindings;
  const checks = checksOf(a.findings);
  const n = f.narrative ?? null;
  const platforms = Array.isArray(f.platforms) ? f.platforms : [];
  const opportunities = Array.isArray(f.opportunities) ? f.opportunities : [];
  const tested = platforms.filter((p) => p.status === "tested").length;
  const bm = f.brandMentions ?? null;

  return (
    <div className="space-y-5">
      <Section title="Answer-engine and generative-engine readiness" description={`Audited ${formatDate(a.createdAt, true)}`} action={<DataBadge status={a.generatedBy} />}>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
          <div className="flex gap-5">
            <ScoreRing value={a.aeoScore} label="AEO" size={92} />
            <ScoreRing value={a.geoScore} label="GEO" size={92} />
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <p className="whitespace-pre-line break-words text-sm leading-relaxed">{str(n?.summary) ?? a.summary ?? "No summary was written for this audit."}</p>
            <p className="text-xs text-subtle">AEO measures whether the site answers customer questions in a form answer engines can lift. GEO measures whether AI search can identify, trust and cite the business as an entity. Both are readiness scores from on-site evidence — not measurements of visibility.</p>
            <SourcesRow sources={a.dataSources} />
          </div>
        </div>
      </Section>

      <Section title="AI platform visibility" description={`${tested} of ${platforms.length} platforms tested`} flush>
        <div className="border-b p-5">
          <Notice tone="warning" title="No claim is made for untested platforms">
            A platform marked “Not tested” was not queried, so nothing is known about whether this business appears there — it is neither visible nor invisible. Tested results come from a single query at one point in time; AI answers vary between runs.
          </Notice>
        </div>
        {platforms.length ? (
          <Table>
            <thead><tr><Th>Platform</Th><Th>Status</Th><Th>Query</Th><Th>Result</Th><Th>Detail</Th></tr></thead>
            <tbody>
              {platforms.map((p, i) => (
                <Tr key={`${p.platform}-${i}`} className={p.status === "tested" ? undefined : "bg-surface-2/40"}>
                  <Td className="whitespace-nowrap font-medium">{p.platform}</Td>
                  <Td>{p.status === "tested" ? <Badge tone="success">Tested</Badge> : <DataBadge status="not_tested" />}</Td>
                  <Td className="min-w-40 font-mono text-xs text-muted">{p.query ?? "—"}</Td>
                  <Td className="min-w-40">{p.status === "tested" ? p.result ?? "—" : <span className="text-subtle">No claim</span>}</Td>
                  <Td className="min-w-64 text-muted">{p.detail}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : <p className="px-5 py-6 text-center text-sm text-muted">No platform tests were recorded for this audit.</p>}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Opportunity areas" description="Where the site falls short of what answer engines and AI search look for.">
          {opportunities.length ? (
            <ul className="space-y-3">
              {opportunities.map((o, i) => (
                <li key={i} className="text-sm"><div className="font-medium">{o.area}</div><p className="mt-0.5 break-words text-muted">{o.detail}</p></li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">No opportunity areas were identified.</p>}
        </Section>
        <Section title="Third-party brand mentions" action={<DataBadge status={bm?.status ?? "unavailable"} />}>
          {bm && bm.status !== "unavailable" ? (
            list(bm.thirdPartyDomains).length
              ? <div className="space-y-2"><p className="text-sm text-muted">Domains other than the business's own site that mention it in a sampled brand search:</p><div className="flex flex-wrap gap-1.5">{list(bm.thirdPartyDomains).map((x) => <Badge key={x}>{x}</Badge>)}</div></div>
              : <p className="text-sm text-muted">The sampled brand search returned no third-party pages mentioning this business.</p>
          ) : <Notice tone="neutral">Unavailable — {bm?.reason ?? "no search provider is connected, so brand mentions were not checked"}.</Notice>}
        </Section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Recommendations" action={<DataBadge status={n ? "ai" : "rules"} />}>
          {n ? <Bullets items={list(n.recommendations)} empty="None written." />
            : <Bullets items={checks.filter((c) => c.status === "fail" && c.recommendation).map((c) => c.recommendation!)} empty="No failing checks with a direct fix were found." />}
        </Section>
        <Section title="Content ideas" action={n ? <DataBadge status="ai" /> : undefined}>
          {n ? <Bullets items={list(n.contentIdeas)} empty="None written." />
            : <p className="text-sm text-muted">Question-led content ideas are written by the AEO/GEO agent. Connect an AI key under Integrations and re-analyze to generate them.</p>}
        </Section>
      </div>

      <Section title={`${checks.length}-point evaluation`} description="Each readiness check with its evidence. Unavailable checks could not be measured and do not count against the score." flush>
        <ChecksTable checks={checks} areaOrder={["AEO", "GEO"]} />
      </Section>
    </div>
  );
}

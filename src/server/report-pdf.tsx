import { Circle, Document, Image, Page, Path, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { SERVICES, WEBSITE_STATUSES, industryName, type OrgSettings, type ServiceKey, type WebsiteStatus } from "@/lib/constants";
import type { Check, PlatformTest } from "@/engine/audits";
import type { CompetitorRow } from "@/agents/intelligence";
import type { LeadDetail } from "./queries";

const C = { fg: "#111827", muted: "#6b7280", subtle: "#9ca3af", border: "#e5e7eb", soft: "#f3f4f6", good: "#059669", warn: "#d97706", bad: "#dc2626", info: "#0369a1" };
const tone = (n: number | null | undefined) => (n == null ? C.subtle : n >= 75 ? C.good : n >= 50 ? C.warn : C.bad);
const SEV_COLOR: Record<string, string> = { critical: C.bad, high: C.warn, medium: C.info, low: C.muted };
const SEV_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const s = StyleSheet.create({
  page: { paddingTop: 54, paddingBottom: 48, paddingHorizontal: 44, fontSize: 9.5, color: C.fg, fontFamily: "Helvetica", lineHeight: 1.45 },
  h1: { fontSize: 15, fontFamily: "Helvetica-Bold", marginBottom: 8 },
  h2: { fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 12, marginBottom: 5 },
  p: { marginBottom: 6 },
  muted: { color: C.muted },
  small: { fontSize: 8, color: C.muted },
  row: { flexDirection: "row" },
  card: { borderWidth: 1, borderColor: C.border, borderRadius: 6, padding: 10, marginBottom: 8 },
  th: { fontFamily: "Helvetica-Bold", fontSize: 8, color: C.muted, textTransform: "uppercase", paddingVertical: 4, paddingHorizontal: 5, backgroundColor: C.soft },
  td: { fontSize: 8.5, paddingVertical: 4, paddingHorizontal: 5, borderBottomWidth: 1, borderBottomColor: C.border },
  header: { position: "absolute", top: 20, left: 44, right: 44, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 6 },
  footer: { position: "absolute", bottom: 20, left: 44, right: 44, flexDirection: "row", justifyContent: "space-between", fontSize: 7.5, color: C.subtle },
  bullet: { flexDirection: "row", marginBottom: 3 },
});

function Ring({ value, label, size = 62 }: { value: number | null | undefined; label: string; size?: number }) {
  const r = size / 2 - 5, cx = size / 2, cy = size / 2;
  const frac = Math.max(0, Math.min(0.9999, (value ?? 0) / 100));
  const a = frac * 2 * Math.PI - Math.PI / 2;
  const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
  return (
    <View style={{ alignItems: "center", width: size + 26 }}>
      <View style={{ width: size, height: size }}>
        <Svg width={size} height={size}>
          <Circle cx={cx} cy={cy} r={r} stroke={C.border} strokeWidth={5} fill="none" />
          {value != null && value > 0 ? <Path d={`M ${cx} ${cy - r} A ${r} ${r} 0 ${frac > 0.5 ? 1 : 0} 1 ${x} ${y}`} stroke={tone(value)} strokeWidth={5} fill="none" strokeLinecap="round" /> : null}
        </Svg>
        <Text style={{ position: "absolute", top: size / 2 - 8, left: 0, width: size, textAlign: "center", fontSize: 14, fontFamily: "Helvetica-Bold" }}>{value ?? "n/a"}</Text>
      </View>
      <Text style={{ fontSize: 8, color: C.muted, marginTop: 3, textAlign: "center" }}>{label}</Text>
    </View>
  );
}

function Bars({ rows, width = 500 }: { rows: Array<{ label: string; value: number | null }>; width?: number }) {
  const lw = 150, bw = width - lw - 40, h = 14;
  return (
    <Svg width={width} height={rows.length * (h + 5)}>
      {rows.map((r, i) => (
        <Rect key={`bg-${i}`} x={lw} y={i * (h + 5) + 3} width={bw} height={h - 6} fill={C.soft} rx={3} />
      ))}
      {rows.map((r, i) => (r.value != null ? <Rect key={`v-${i}`} x={lw} y={i * (h + 5) + 3} width={Math.max(2, (bw * r.value) / 100)} height={h - 6} fill={tone(r.value)} rx={3} /> : null))}
    </Svg>
  );
}
function BarChart({ rows }: { rows: Array<{ label: string; value: number | null }> }) {
  return (
    <View style={{ position: "relative", marginBottom: 6 }}>
      <Bars rows={rows} />
      {rows.map((r, i) => (
        <View key={r.label} style={{ position: "absolute", top: i * 19, left: 0, right: 0, flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={{ fontSize: 8.5, width: 145 }}>{r.label}</Text>
          <Text style={{ fontSize: 8.5, fontFamily: "Helvetica-Bold", color: tone(r.value) }}>{r.value ?? "n/a"}</Text>
        </View>
      ))}
    </View>
  );
}

const Bullet = ({ children }: { children: ReactNode }) => (<View style={s.bullet}><Text style={{ width: 10, color: C.muted }}>•</Text><Text style={{ flex: 1 }}>{children}</Text></View>);

function IssueTable({ checks, limit = 14 }: { checks: Check[]; limit?: number }) {
  const issues = checks.filter((c) => c.status === "fail" || c.status === "warn").sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]).slice(0, limit);
  if (!issues.length) return <Text style={[s.p, s.muted]}>No issues were detected in this area.</Text>;
  return (
    <View style={{ marginBottom: 8 }}>
      <View style={s.row}><Text style={[s.th, { width: 52 }]}>Severity</Text><Text style={[s.th, { width: 110 }]}>Issue</Text><Text style={[s.th, { flex: 1 }]}>Evidence</Text><Text style={[s.th, { width: 150 }]}>Recommendation</Text></View>
      {issues.map((c) => (
        <View key={c.id} style={s.row} wrap={false}>
          <Text style={[s.td, { width: 52, color: SEV_COLOR[c.severity], fontFamily: "Helvetica-Bold", textTransform: "capitalize" }]}>{c.severity}</Text>
          <Text style={[s.td, { width: 110 }]}>{c.label}</Text>
          <Text style={[s.td, { flex: 1 }]}>{c.evidence}{c.impact ? `\nImpact: ${c.impact}` : ""}</Text>
          <Text style={[s.td, { width: 150 }]}>{c.recommendation ?? ""}</Text>
        </View>
      ))}
    </View>
  );
}

function Unavailable({ checks }: { checks: Check[] }) {
  const u = checks.filter((c) => c.status === "unavailable" || c.status === "not_tested");
  if (!u.length) return null;
  return <Text style={[s.small, { marginBottom: 6 }]}>Not measured in this audit: {u.map((c) => c.label).join("; ")}.</Text>;
}

function Section({ n, title, children, brand }: { n: number; title: string; children: ReactNode; brand: string }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 8 }} wrap={false}>
        <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: brand, alignItems: "center", justifyContent: "center", marginRight: 8 }}><Text style={{ color: "#fff", fontSize: 9, fontFamily: "Helvetica-Bold", lineHeight: 1 }}>{n}</Text></View>
        <Text style={{ fontSize: 14, fontFamily: "Helvetica-Bold" }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

export async function renderAuditReport(d: LeadDetail, settings: OrgSettings): Promise<Buffer> {
  const { biz, lead } = d;
  const brand = /^#[0-9a-f]{6}$/i.test(settings.branding.accentColor) ? settings.branding.accentColor : "#4f46e5";
  const b = settings.branding;
  const web = (d.websiteAudit?.findings ?? {}) as { checks?: Check[]; areaScores?: Record<string, number | null>; facts?: { platform?: string | null; pagesAnalyzed?: number }; assessment?: { summary?: string; design?: string; ux?: string; content?: string; trust?: string; conversion?: string[] } | null; pages?: Array<{ url: string; kind: string; title: string | null; wordCount: number }> };
  const seo = (d.seoAudit?.findings ?? {}) as { checks?: Check[]; contentGaps?: string[]; searchPosition?: { query: string; position: number | null } | null; narrative?: { summary?: string; strategy?: string; quickWins?: string[]; keywordThemes?: string[] } | null };
  const aeo = (d.aeoGeoAudit?.findings ?? {}) as { checks?: Check[]; opportunities?: Array<{ area: string; detail: string }>; platforms?: PlatformTest[]; narrative?: { summary?: string; recommendations?: string[]; contentIdeas?: string[] } | null };
  const comp = (d.competitorAnalysis?.findings ?? {}) as { gaps?: string[]; averages?: Record<string, number | null>; narrative?: { summary?: string; competitorAdvantages?: string[]; reasonsToEngage?: string[] } | null };
  const competitors = ((d.competitorAnalysis?.competitors ?? []) as unknown as CompetitorRow[]).filter((c) => c.status === "analyzed");
  const seoChecks = seo.checks ?? [], webChecks = web.checks ?? [], aeoChecks = aeo.checks ?? [];
  const area = (a: string) => seoChecks.filter((c) => c.area === a);
  const allIssues = [...webChecks, ...seoChecks, ...aeoChecks].filter((c) => c.status === "fail" || c.status === "warn").sort((x, y) => SEV_RANK[x.severity] - SEV_RANK[y.severity]);
  const critical = allIssues.filter((c) => c.severity === "critical" && c.status === "fail");
  const noSite = lead.websiteStatus === "no_website";
  const date = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const service = lead.recommendedService ? SERVICES[lead.recommendedService as ServiceKey] : null;
  const dedupe = (list: Check[]) => [...new Map(list.map((c) => [c.label, c])).values()];
  const plan = [
    { title: "Now — first 30 days", items: dedupe(allIssues.filter((c) => c.severity === "critical" || (c.severity === "high" && c.status === "fail"))).slice(0, 7) },
    { title: "Next — days 30 to 60", items: dedupe(allIssues.filter((c) => (c.severity === "high" && c.status === "warn") || (c.severity === "medium" && c.status === "fail"))).slice(0, 7) },
    { title: "Later — days 60 to 90", items: dedupe(allIssues.filter((c) => c.severity === "low" || (c.severity === "medium" && c.status === "warn"))).slice(0, 7) },
  ];

  const Header = () => (
    <View style={s.header} fixed>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {b.logoDataUrl ? <Image src={b.logoDataUrl} style={{ height: 18, marginRight: 8 }} /> : null}
        <Text style={{ fontSize: 9, fontFamily: "Helvetica-Bold", color: brand }}>{b.companyName}</Text>
      </View>
      <Text style={s.small}>Digital presence audit — {biz.name}</Text>
    </View>
  );
  const Footer = () => (
    <View style={s.footer} fixed>
      <Text>{[b.companyName, b.website, b.email, b.phone].filter(Boolean).join("  ·  ")}</Text>
      <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
    </View>
  );

  const doc = (
    <Document title={`Digital presence audit — ${biz.name}`} author={b.companyName}>
      {/* Cover */}
      <Page size="LETTER" style={[s.page, { paddingTop: 0, paddingHorizontal: 0 }]}>
        <View style={{ backgroundColor: brand, height: 220, paddingHorizontal: 44, paddingTop: 50 }}>
          {b.logoDataUrl ? <Image src={b.logoDataUrl} style={{ height: 34, alignSelf: "flex-start", marginBottom: 22 }} /> : <Text style={{ color: "#fff", fontSize: 13, fontFamily: "Helvetica-Bold", marginBottom: 22 }}>{b.companyName}</Text>}
          <Text style={{ color: "#fff", fontSize: 26, fontFamily: "Helvetica-Bold", lineHeight: 1.2 }}>Digital Presence &amp; SEO Audit</Text>
          <Text style={{ color: "#fff", fontSize: 12, marginTop: 6, opacity: 0.9 }}>Website · Search · Local · AI Search Readiness</Text>
        </View>
        <View style={{ paddingHorizontal: 44, paddingTop: 30 }}>
          <Text style={{ fontSize: 9, color: C.muted, textTransform: "uppercase" }}>Prepared for</Text>
          <Text style={{ fontSize: 20, fontFamily: "Helvetica-Bold", marginTop: 4, marginBottom: 6, lineHeight: 1.25 }}>{biz.name}</Text>
          <Text style={[s.muted, { marginTop: 3 }]}>{[industryName(biz.industry), [biz.city, biz.state].filter(Boolean).join(", "), biz.website].filter(Boolean).join("  ·  ")}</Text>
          <Text style={[s.muted, { marginTop: 3 }]}>{date}</Text>
          <View style={{ flexDirection: "row", marginTop: 34, justifyContent: "space-between" }}>
            <Ring value={lead.websiteScore} label="Website" size={78} /><Ring value={lead.seoScore} label="SEO" size={78} /><Ring value={lead.aeoScore} label="Answer engines (AEO)" size={78} /><Ring value={lead.geoScore} label="Generative engines (GEO)" size={78} />
          </View>
          <View style={[s.card, { marginTop: 34, backgroundColor: C.soft, borderColor: C.soft }]}>
            <Text style={{ fontSize: 8.5, color: C.muted }}>How to read this report. Scores (0–100) come from automated checks of publicly accessible pages on {date}; higher is better. Every finding lists the evidence it is based on. Items marked “not measured” were outside the data available for this audit and are not counted against the site. Search positions are from a single web-search sample, not rank tracking. This report does not predict or guarantee rankings, traffic or revenue.</Text>
          </View>
          <View style={{ marginTop: 26 }}>
            <Text style={{ fontSize: 9, color: C.muted, textTransform: "uppercase" }}>Prepared by</Text>
            <Text style={{ fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 3 }}>{settings.sender.name || b.companyName}{settings.sender.title ? `, ${settings.sender.title}` : ""}</Text>
            <Text style={s.muted}>{[b.companyName, b.email, b.phone, b.website].filter(Boolean).join("  ·  ")}</Text>
          </View>
        </View>
      </Page>

      <Page size="LETTER" style={s.page}>
        <Header /><Footer />
        <Section n={1} title="Executive Summary" brand={brand}>
          <Text style={s.p}>{noSite ? `We could not find a website for ${biz.name}. The business listing shows none, and a follow-up web search for the business name returned only third-party profiles. Without a site of its own, the business depends entirely on directories and word of mouth for online discovery.` : (d.websiteAudit?.summary ?? "The website was assessed with automated checks.")}</Text>
          {!noSite && d.seoAudit?.summary ? <Text style={s.p}>{d.seoAudit.summary}</Text> : null}
          {!noSite && d.aeoGeoAudit?.summary ? <Text style={s.p}>{d.aeoGeoAudit.summary}</Text> : null}
          {!noSite ? (<><Text style={s.h2}>Score overview</Text><BarChart rows={[{ label: "Website quality", value: lead.websiteScore }, { label: "SEO health", value: lead.seoScore }, { label: "Technical SEO", value: d.seoAudit?.technicalScore ?? null }, { label: "On-page SEO", value: d.seoAudit?.onPageScore ?? null }, { label: "Local SEO", value: d.seoAudit?.localScore ?? null }, { label: "Answer engine readiness", value: lead.aeoScore }, { label: "Generative engine readiness", value: lead.geoScore }]} /></>) : null}
          <Text style={s.h2}>{critical.length ? "Most important findings" : "Key findings"}</Text>
          {(critical.length ? critical : allIssues).slice(0, 5).map((c) => <Bullet key={c.id}><Text style={{ fontFamily: "Helvetica-Bold" }}>{c.label}. </Text>{c.evidence}</Bullet>)}
          {!allIssues.length && noSite ? <Bullet>No website exists to audit; the priority is establishing an owned web presence.</Bullet> : null}
          {service ? (<View style={[s.card, { marginTop: 10, borderColor: brand }]} wrap={false}><Text style={{ fontSize: 8, color: C.muted, textTransform: "uppercase" }}>Recommended focus</Text><Text style={{ fontSize: 12, fontFamily: "Helvetica-Bold", color: brand, marginTop: 2 }}>{service}</Text></View>) : null}
        </Section>

        <Section n={2} title="Website Overview" brand={brand}>
          {noSite ? <Text style={s.p}>No website was found, so a website assessment could not be performed.</Text> : !d.websiteAudit || d.websiteAudit.score == null ? <Text style={s.p}>The website could not be loaded for assessment.</Text> : (
            <>
              <Text style={s.p}>Status: <Text style={{ fontFamily: "Helvetica-Bold" }}>{WEBSITE_STATUSES[(d.websiteAudit.category as WebsiteStatus)] ?? d.websiteAudit.category}</Text>  ·  {web.facts?.pagesAnalyzed ?? 0} page(s) analysed{web.facts?.platform ? `  ·  Platform: ${web.facts.platform}` : ""}</Text>
              {web.areaScores ? <BarChart rows={Object.entries(web.areaScores).map(([label, value]) => ({ label, value }))} /> : null}
              {web.assessment ? (<>{[["Design", web.assessment.design], ["Navigation & usability", web.assessment.ux], ["Content", web.assessment.content], ["Trust & credibility", web.assessment.trust]].filter(([, v]) => v).map(([k, v]) => <Text key={k} style={s.p}><Text style={{ fontFamily: "Helvetica-Bold" }}>{k}. </Text>{v}</Text>)}</>) : null}
              <IssueTable checks={webChecks} limit={12} />
              <Unavailable checks={webChecks} />
            </>
          )}
        </Section>

        {!noSite && d.seoAudit ? (
          <>
            <Section n={3} title="Technical SEO" brand={brand}><IssueTable checks={area("Technical SEO")} /><Unavailable checks={area("Technical SEO")} /></Section>
            <Section n={4} title="On-Page SEO" brand={brand}><IssueTable checks={area("On-Page SEO")} /><Unavailable checks={area("On-Page SEO")} /></Section>
            <Section n={5} title="Local SEO" brand={brand}>
              {seo.searchPosition ? <Text style={s.p}>In a web-search sample for “{seo.searchPosition.query}”, the site {seo.searchPosition.position ? `appeared at position ${seo.searchPosition.position}` : "did not appear in the sampled results"}.</Text> : null}
              <IssueTable checks={area("Local SEO")} /><Unavailable checks={[...area("Local SEO"), ...area("Off-Page SEO")]} />
            </Section>
          </>
        ) : (
          <Section n={3} title="Technical, On-Page and Local SEO" brand={brand}><Text style={s.p}>{noSite ? "With no website, there are no pages for search engines to index. Sections 3–5 will apply once a site is live." : "The SEO audit could not be completed because the site was unreachable."}</Text></Section>
        )}

        {!noSite && d.aeoGeoAudit ? (
          <>
            <Section n={6} title="AEO Analysis — Answer Engine Optimization" brand={brand}>
              <Text style={s.p}>Answer engines (Google AI Overviews, voice assistants, featured snippets) favour pages that state a customer question and answer it directly.</Text>
              <IssueTable checks={aeoChecks.filter((c) => c.area === "AEO")} />
            </Section>
            <Section n={7} title="GEO Analysis — Generative Engine Optimization" brand={brand}>
              <Text style={s.p}>Generative engines (ChatGPT search, Perplexity, Google AI Mode, Copilot) recommend businesses they can clearly identify and corroborate across the web.</Text>
              <IssueTable checks={aeoChecks.filter((c) => c.area === "GEO")} />
              <Unavailable checks={aeoChecks} />
              {aeo.platforms?.length ? (
                <View wrap={false}>
                  <Text style={s.h2}>AI platform visibility tests</Text>
                  <View style={s.row}><Text style={[s.th, { width: 150 }]}>Platform</Text><Text style={[s.th, { width: 70 }]}>Status</Text><Text style={[s.th, { flex: 1 }]}>Result</Text></View>
                  {aeo.platforms.map((p) => (<View key={p.platform} style={s.row}><Text style={[s.td, { width: 150 }]}>{p.platform}</Text><Text style={[s.td, { width: 70, color: p.status === "tested" ? C.good : C.muted }]}>{p.status === "tested" ? "Tested" : "Not tested"}</Text><Text style={[s.td, { flex: 1 }]}>{p.status === "tested" ? `${p.result}. ${p.detail}` : "No test run — no claim is made about visibility on this platform."}</Text></View>))}
                </View>
              ) : null}
            </Section>
          </>
        ) : null}

        <Section n={8} title="Competitor Analysis" brand={brand}>
          {competitors.length ? (
            <>
              <Text style={s.p}>{d.competitorAnalysis?.summary}</Text>
              <View style={s.row}><Text style={[s.th, { flex: 1 }]}>Business</Text><Text style={[s.th, { width: 52 }]}>Search #</Text><Text style={[s.th, { width: 48 }]}>Website</Text><Text style={[s.th, { width: 40 }]}>SEO</Text><Text style={[s.th, { width: 40 }]}>AEO</Text><Text style={[s.th, { width: 40 }]}>GEO</Text><Text style={[s.th, { width: 90 }]}>Content</Text></View>
              <View style={s.row}><Text style={[s.td, { flex: 1, fontFamily: "Helvetica-Bold" }]}>{biz.name} (this business)</Text><Text style={[s.td, { width: 52 }]}>{seo.searchPosition?.position ?? "—"}</Text><Text style={[s.td, { width: 48 }]}>{lead.websiteScore ?? "—"}</Text><Text style={[s.td, { width: 40 }]}>{lead.seoScore ?? "—"}</Text><Text style={[s.td, { width: 40 }]}>{lead.aeoScore ?? "—"}</Text><Text style={[s.td, { width: 40 }]}>{lead.geoScore ?? "—"}</Text><Text style={[s.td, { width: 90 }]}> </Text></View>
              {competitors.map((c) => (<View key={c.domain} style={s.row} wrap={false}><Text style={[s.td, { flex: 1 }]}>{c.name}{"\n"}<Text style={{ color: C.muted }}>{c.domain}</Text></Text><Text style={[s.td, { width: 52 }]}>{c.searchPosition ?? "—"}</Text><Text style={[s.td, { width: 48 }]}>{c.websiteScore ?? "—"}</Text><Text style={[s.td, { width: 40 }]}>{c.seoScore ?? "—"}</Text><Text style={[s.td, { width: 40 }]}>{c.aeoScore ?? "—"}</Text><Text style={[s.td, { width: 40 }]}>{c.geoScore ?? "—"}</Text><Text style={[s.td, { width: 90 }]}>{[c.hasBlog && "Blog", c.hasFaq && "FAQ", c.hasLocationPages && "Area pages"].filter(Boolean).join(", ") || "—"}</Text></View>))}
              {comp.gaps?.length ? (<><Text style={s.h2}>Where competitors are ahead</Text>{comp.gaps.map((g) => <Bullet key={g}>{g}</Bullet>)}</>) : null}
              <Text style={s.small}>Competitors were identified from a web-search sample for the main service and city and scored with the same automated checks.</Text>
            </>
          ) : <Text style={s.p}>Competitor data was not available for this audit.</Text>}
        </Section>

        <Section n={9} title="Keyword Opportunities" brand={brand}>
          {d.keywords.length ? (
            <>
              <View style={s.row}><Text style={[s.th, { flex: 1 }]}>Keyword</Text><Text style={[s.th, { width: 130 }]}>Search intent</Text><Text style={[s.th, { width: 110 }]}>Currently targeted</Text></View>
              {d.keywords.map((k) => (<View key={k.id} style={s.row}><Text style={[s.td, { flex: 1 }]}>{k.keyword}</Text><Text style={[s.td, { width: 130, textTransform: "capitalize" }]}>{k.intent}</Text><Text style={[s.td, { width: 110, color: k.kind === "targeted" ? C.good : C.warn }]}>{k.kind === "targeted" ? "Yes" : "Opportunity"}</Text></View>))}
              <Text style={[s.small, { marginTop: 4 }]}>Keywords are derived from the business category and location. Search volume and difficulty were not measured.</Text>
              {seo.narrative?.keywordThemes?.length ? (<><Text style={s.h2}>Themes to build around</Text>{seo.narrative.keywordThemes.map((k) => <Bullet key={k}>{k}</Bullet>)}</>) : null}
            </>
          ) : <Text style={s.p}>Keyword opportunities were not generated for this audit.</Text>}
        </Section>

        <Section n={10} title="Content Opportunities" brand={brand}>
          {seo.contentGaps?.length ? (<><Text style={s.h2}>Missing page types</Text>{seo.contentGaps.map((g) => <Bullet key={g}>{g}</Bullet>)}</>) : null}
          {aeo.narrative?.contentIdeas?.length ? (<><Text style={s.h2}>Question-led content ideas</Text>{aeo.narrative.contentIdeas.map((g) => <Bullet key={g}>{g}</Bullet>)}</>) : null}
          {aeo.opportunities?.length ? (<><Text style={s.h2}>AI search opportunity areas</Text>{aeo.opportunities.map((o) => <Bullet key={o.area}><Text style={{ fontFamily: "Helvetica-Bold" }}>{o.area}. </Text>{o.detail}</Bullet>)}</>) : null}
          {!seo.contentGaps?.length && !aeo.opportunities?.length ? <Text style={s.p}>{noSite ? "A new website should launch with service pages, an about page, a contact page, FAQs and location information." : "No content gaps were identified."}</Text> : null}
        </Section>

        <Section n={11} title="Recommended Improvements" brand={brand}>
          {seo.narrative?.strategy ? <Text style={s.p}>{seo.narrative.strategy}</Text> : null}
          {seo.narrative?.quickWins?.length ? (<><Text style={s.h2}>Quick wins</Text>{seo.narrative.quickWins.map((g) => <Bullet key={g}>{g}</Bullet>)}</>) : null}
          {aeo.narrative?.recommendations?.length ? (<><Text style={s.h2}>AI search readiness</Text>{aeo.narrative.recommendations.map((g) => <Bullet key={g}>{g}</Bullet>)}</>) : null}
          {!seo.narrative && !aeo.narrative ? (allIssues.length ? dedupe(allIssues).slice(0, 10).map((c) => <Bullet key={c.id}>{c.recommendation ?? c.label}{c.impact ? ` — ${c.impact}` : ""}</Bullet>) : <Text style={s.p}>{noSite ? "Build a fast, mobile-friendly website with clear service pages, contact options and business details, then connect it to the Google Business Profile." : "No improvements were identified."}</Text>) : null}
          {d.seoAudit?.complexity ? <Text style={[s.p, { marginTop: 4 }]}>Estimated implementation complexity: <Text style={{ fontFamily: "Helvetica-Bold", textTransform: "capitalize" }}>{d.seoAudit.complexity}</Text>.</Text> : null}
        </Section>

        <Section n={12} title="Prioritized Action Plan" brand={brand}>
          {plan.some((p) => p.items.length) ? plan.filter((p) => p.items.length).map((p) => (
            <View key={p.title} style={s.card} wrap={false}>
              <Text style={{ fontFamily: "Helvetica-Bold", color: brand, marginBottom: 4 }}>{p.title}</Text>
              {p.items.map((c) => <Bullet key={c.id}><Text style={{ fontFamily: "Helvetica-Bold" }}>{c.label}: </Text>{c.recommendation ?? c.evidence}</Bullet>)}
            </View>
          )) : <Text style={s.p}>{noSite ? "1. Agree scope and content for a new website. 2. Launch with core service, about and contact pages. 3. Connect and complete the Google Business Profile. 4. Begin local SEO once the site is indexed." : "No actions required from this audit."}</Text>}
          <View style={[s.card, { backgroundColor: C.soft, borderColor: C.soft, marginTop: 6 }]} wrap={false}>
            <Text style={{ fontFamily: "Helvetica-Bold", marginBottom: 2 }}>Next step</Text>
            <Text>{settings.sender.name || b.companyName} can walk you through these findings and what addressing them would involve.{b.email || b.phone ? ` Contact: ${[b.email, b.phone].filter(Boolean).join("  ·  ")}.` : ""}</Text>
          </View>
        </Section>
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}

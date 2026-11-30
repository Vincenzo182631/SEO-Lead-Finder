import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { aeoGeoAudits, backlinkMetrics, businesses, campaignTargets, competitorAnalyses, contacts, keywords, leadScores, leads, seoAudits, websiteAudits, type Business, type Lead } from "@/db/schema";
import { SERVICES, WEBSITE_STATUSES, industryByKey, industryName, leadCategoryName, type WebsiteStatus } from "@/lib/constants";
import type { Ctx, DataStatus } from "@/lib/integrations";
import { ahrefsMetrics, isDirectoryDomain, pageSpeed, webSearch, type SearchResult } from "@/integrations/providers";
import { crawlSite, homeOf, type SiteSnapshot } from "@/engine/crawl";
import { auditAeoGeo, auditSeo, auditWebsite, issuesOf, type BizFacts, type Check, type PlatformTest } from "@/engine/audits";
import { explainScore, qualify, type Qualification } from "@/engine/scoring";
import { getOrg, logActivity, setStage } from "@/server/crm";
import { recordRuleExecution, runAgent } from "./llm";

export async function loadLead(ctx: Ctx, leadId: string): Promise<{ lead: Lead; biz: Business }> {
  const [row] = await db.select({ lead: leads, biz: businesses }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id))
    .where(and(eq(leads.id, leadId), eq(leads.organizationId, ctx.orgId))).limit(1);
  if (!row) throw new Error("Lead not found");
  return row;
}

const facts = (b: Business): BizFacts => ({ name: b.name, city: b.city, state: b.state, industry: b.industry, phone: b.phone, address: b.address, gbp: b.gbp ?? null, domain: b.domain });
const brief = (checks: Check[], n = 14) => issuesOf(checks).slice(0, n).map((c) => ({ id: c.id, area: c.area, severity: c.severity, finding: c.label, evidence: c.evidence }));
const unavailableList = (checks: Check[]) => checks.filter((c) => c.status === "unavailable").map((c) => `${c.label}: ${c.evidence}`);
const validIds = (ids: string[] | undefined, checks: Check[]) => (ids ?? []).filter((id) => checks.some((c) => c.id === id));

async function snapshotFor(ctx: Ctx, biz: Business, force = false): Promise<SiteSnapshot | null> {
  if (!biz.website) return null;
  const { settings } = await getOrg(ctx.orgId);
  const snap = await crawlSite(ctx, biz.website, { cacheDays: settings.limits.auditCacheDays, force });
  return snap.reachable ? snap : null;
}

async function marketScan(lead: Lead): Promise<{ query: string; results: SearchResult[]; status: DataStatus; reason?: string; aiTest?: { query: string; mentioned: string[]; testedAt: string } } | null> {
  if (!lead.targetId) return null;
  const [t] = await db.select({ marketScan: campaignTargets.marketScan }).from(campaignTargets).where(eq(campaignTargets.id, lead.targetId)).limit(1);
  const s = t?.marketScan as { query?: string; results?: SearchResult[]; status?: DataStatus; reason?: string; aiTest?: { query: string; mentioned: string[]; testedAt: string } } | null;
  return s?.query ? { query: s.query, results: s.results ?? [], status: s.status ?? "unavailable", reason: s.reason, aiTest: s.aiTest } : null;
}

// ═════════════════════════ Agent 2 — Website Intelligence ═════════════════════════
const WebsiteAssessment = z.object({
  summary: z.string().describe("3–4 sentence overall assessment"),
  design: z.string().describe("Design and visual modernity, judged from structural evidence"),
  ux: z.string().describe("Navigation and usability"),
  content: z.string().describe("Content quality and clarity"),
  conversion: z.array(z.string()).describe("Specific conversion / lead-capture problems"),
  trust: z.string().describe("Trust signals and credibility"),
  topIssueIds: z.array(z.string()).describe("ids of the 3–5 most commercially important findings"),
});

export async function runWebsiteAudit(ctx: Ctx, leadId: string, opts: { force?: boolean } = {}): Promise<{ category: WebsiteStatus; score: number | null; skipped?: string }> {
  const started = Date.now();
  const { lead, biz } = await loadLead(ctx, leadId);
  await setStage(ctx.orgId, leadId, "auditing", { actorType: "agent", actor: "website" });

  if (!biz.website || lead.websiteStatus === "no_website") {
    const category: WebsiteStatus = lead.websiteStatus === "no_website" ? "no_website" : "needs_investigation";
    const verification = biz.websiteVerification as { evidence?: unknown[] } | null;
    await db.insert(websiteAudits).values({
      organizationId: ctx.orgId, businessId: biz.id, category, score: null, pagesAnalyzed: 0, generatedBy: "rules",
      summary: category === "no_website" ? "No website was found for this business in the discovery listing or in a follow-up web search." : "No website is listed, and it could not be confirmed through a second source.",
      findings: { checks: [], verification: verification?.evidence ?? [] }, dataSources: { site: { status: "unavailable", reason: "No website" } },
    });
    await db.update(leads).set({ websiteStatus: category, websiteScore: null }).where(eq(leads.id, leadId));
    return { category, score: null, skipped: "no website" };
  }

  const snap = await snapshotFor(ctx, biz, opts.force);
  if (!snap) {
    await db.insert(websiteAudits).values({ organizationId: ctx.orgId, businessId: biz.id, category: "needs_investigation", score: null, pagesAnalyzed: 0, generatedBy: "rules", summary: "The website could not be loaded, so it was not assessed.", findings: { checks: [] }, dataSources: { site: { status: "unavailable", reason: "Site unreachable or crawling disallowed" } } });
    await db.update(leads).set({ websiteStatus: "needs_investigation", websiteScore: null }).where(eq(leads.id, leadId));
    return { category: "needs_investigation", score: null, skipped: "unreachable" };
  }

  // Never repeatedly analyse an unchanged website without a reason.
  const [prev] = await db.select().from(websiteAudits).where(eq(websiteAudits.businessId, biz.id)).orderBy(desc(websiteAudits.createdAt)).limit(1);
  if (prev && !opts.force && prev.contentHash === snap.contentHash && prev.score != null) {
    await db.update(leads).set({ websiteStatus: prev.category, websiteScore: prev.score }).where(eq(leads.id, leadId));
    return { category: prev.category as WebsiteStatus, score: prev.score, skipped: "unchanged since last audit" };
  }

  const psi = await pageSpeed(ctx, snap.finalUrl);
  const result = auditWebsite(snap, psi);
  const home = homeOf(snap);
  const ai = await runAgent(ctx, "website", {
    schema: WebsiteAssessment, inputSummary: `Assess ${snap.domain}`,
    input: JSON.stringify({
      business: { name: biz.name, industry: industryName(biz.industry), city: biz.city, state: biz.state },
      site: { url: snap.finalUrl, platform: result.facts.platform, pagesAnalyzed: snap.pages.map((p) => ({ url: p.url, kind: p.kind, title: p.title, words: p.wordCount })), homepage: { title: home.title, h1: home.h1, h2: home.h2.slice(0, 12), ctas: home.ctas, textSample: home.textSample.slice(0, 2200) } },
      automatedScore: result.score, areaScores: result.areaScores, preliminaryCategory: WEBSITE_STATUSES[result.category],
      findings: brief(result.checks, 18), passed: result.checks.filter((c) => c.status === "pass").map((c) => c.label), unavailable: unavailableList(result.checks),
    }),
  });

  const summary = ai?.data.summary ?? `${WEBSITE_STATUSES[result.category]}. Automated score ${result.score}/100 across ${snap.pages.length} page(s). Main issues: ${issuesOf(result.checks).slice(0, 3).map((c) => c.label.toLowerCase()).join(", ") || "none detected"}.`;
  await db.insert(websiteAudits).values({
    organizationId: ctx.orgId, businessId: biz.id, category: result.category, score: result.score, pagesAnalyzed: snap.pages.length, summary,
    contentHash: snap.contentHash, generatedBy: ai ? "rules+ai" : "rules",
    findings: { checks: result.checks, areaScores: result.areaScores, facts: result.facts, assessment: ai ? { ...ai.data, topIssueIds: validIds(ai.data.topIssueIds, result.checks) } : null, pages: snap.pages.map((p) => ({ url: p.url, kind: p.kind, title: p.title, wordCount: p.wordCount, h1: p.h1[0] ?? null })) },
    dataSources: { site: { status: snap.cached ? "cached" : "live", via: snap.via, fetchedAt: snap.fetchedAt }, pagespeed: { status: psi.status, reason: psi.reason } },
  });
  await db.update(leads).set({ websiteStatus: result.category, websiteScore: result.score, lastAnalyzedAt: new Date() }).where(eq(leads.id, leadId));
  if (!ai) await recordRuleExecution(ctx, "website", `Assess ${snap.domain}`, { score: result.score, category: result.category }, Date.now() - started);
  await logActivity(ctx.orgId, leadId, "audit", `Website audit: ${result.score}/100 — ${WEBSITE_STATUSES[result.category]}`, { actorType: "agent", actor: "website" });
  return { category: result.category, score: result.score };
}

// ═════════════════════════ Agent 3 — SEO Intelligence ═════════════════════════
const SeoNarrative = z.object({
  summary: z.string(),
  strategy: z.string().describe("Recommended SEO strategy for the first 90 days"),
  quickWins: z.array(z.string()),
  keywordThemes: z.array(z.string()).describe("Keyword themes to target; no volumes"),
  topIssueIds: z.array(z.string()),
});

export async function runSeoAudit(ctx: Ctx, leadId: string, opts: { force?: boolean } = {}): Promise<{ score: number | null; skipped?: string }> {
  const started = Date.now();
  const { lead, biz } = await loadLead(ctx, leadId);
  const snap = await snapshotFor(ctx, biz);
  if (!snap) {
    await db.update(leads).set({ seoScore: null }).where(eq(leads.id, leadId));
    return { score: null, skipped: biz.website ? "site unreachable" : "no website" };
  }
  const [prev] = await db.select().from(seoAudits).where(eq(seoAudits.businessId, biz.id)).orderBy(desc(seoAudits.createdAt)).limit(1);
  if (prev && !opts.force && prev.contentHash === snap.contentHash) {
    await db.update(leads).set({ seoScore: prev.score }).where(eq(leads.id, leadId));
    return { score: prev.score, skipped: "unchanged since last audit" };
  }

  const [psi, bl, scan] = await Promise.all([pageSpeed(ctx, snap.finalUrl), ahrefsMetrics(ctx, snap.domain), marketScan(lead)]);
  const result = auditSeo({ biz: facts(biz), snap, psi, backlinks: bl, ranking: scan });

  if (bl.data) await db.insert(backlinkMetrics).values({ organizationId: ctx.orgId, businessId: biz.id, domain: snap.domain, domainRating: bl.data.domainRating, referringDomains: bl.data.referringDomains, backlinks: bl.data.backlinks, source: "ahrefs" });
  await db.delete(keywords).where(eq(keywords.businessId, biz.id));
  if (result.keywords.length) await db.insert(keywords).values(result.keywords.map((k) => ({ organizationId: ctx.orgId, businessId: biz.id, keyword: k.keyword, intent: k.intent, kind: k.kind, dataStatus: "unavailable", source: "derived" })));

  const ai = await runAgent(ctx, "seo", {
    schema: SeoNarrative, inputSummary: `SEO analysis for ${snap.domain}`,
    input: JSON.stringify({
      business: { name: biz.name, industry: industryName(biz.industry), city: biz.city, state: biz.state },
      scores: { overall: result.score, technical: result.technicalScore, onPage: result.onPageScore, local: result.localScore, offPage: result.offPageScore ?? "unavailable" },
      findings: brief(result.checks, 22), contentGaps: result.contentGaps, searchPosition: result.searchPosition ?? "unavailable",
      keywordIdeas: result.keywords.map((k) => `${k.keyword} (${k.kind}; volume unavailable)`), unavailable: unavailableList(result.checks),
    }),
  });

  const issues = issuesOf(result.checks);
  const summary = ai?.data.summary ?? `SEO health ${result.score}/100 (technical ${result.technicalScore ?? "n/a"}, on-page ${result.onPageScore ?? "n/a"}, local ${result.localScore ?? "n/a"}). ${issues.filter((i) => i.severity === "critical").length} critical and ${issues.filter((i) => i.severity === "high").length} high-priority issues.`;
  await db.insert(seoAudits).values({
    organizationId: ctx.orgId, businessId: biz.id, score: result.score, technicalScore: result.technicalScore, onPageScore: result.onPageScore, localScore: result.localScore, offPageScore: result.offPageScore,
    complexity: result.complexity, summary, contentHash: snap.contentHash, generatedBy: ai ? "rules+ai" : "rules",
    findings: { checks: result.checks, contentGaps: result.contentGaps, searchPosition: result.searchPosition, narrative: ai ? { ...ai.data, topIssueIds: validIds(ai.data.topIssueIds, result.checks) } : null, backlinks: bl.data },
    dataSources: { site: { status: snap.cached ? "cached" : "live", fetchedAt: snap.fetchedAt }, pagespeed: { status: psi.status, reason: psi.reason }, backlinks: { status: bl.status, reason: bl.reason }, search: { status: scan?.status ?? "unavailable", reason: scan?.reason }, keywordVolumes: { status: "unavailable", reason: "No keyword data provider connected" } },
  });

  // Refine the website category now that SEO health is known.
  let status = lead.websiteStatus as WebsiteStatus | null;
  if (status === "strong" && result.score < 70) status = "needs_seo";
  else if (status === "needs_seo" && result.score >= 82 && (lead.websiteScore ?? 0) >= 75) status = "strong";
  await db.update(leads).set({ seoScore: result.score, websiteStatus: status }).where(eq(leads.id, leadId));
  if (!ai) await recordRuleExecution(ctx, "seo", `SEO analysis for ${snap.domain}`, { score: result.score }, Date.now() - started);
  await logActivity(ctx.orgId, leadId, "audit", `SEO audit: ${result.score}/100 (${result.complexity} complexity)`, { actorType: "agent", actor: "seo" });
  return { score: result.score };
}

// ═════════════════════════ Agent 4 — AEO & GEO ═════════════════════════
const AeoNarrative = z.object({
  summary: z.string(),
  recommendations: z.array(z.string()),
  contentIdeas: z.array(z.string()).describe("Specific question-led content ideas for this business"),
  topIssueIds: z.array(z.string()),
});
const AiSearchTest = z.object({
  businessesRecommended: z.array(z.object({ name: z.string(), website: z.string().describe("domain if cited, else empty string") })),
});

/** One documented AI-search test per campaign target (shared by all its leads), run only when enabled in Settings. */
async function aiSearchTest(ctx: Ctx, lead: Lead, biz: Business): Promise<PlatformTest | null> {
  const { settings } = await getOrg(ctx.orgId);
  if (!settings.aiVisibilityChecks || !lead.targetId || !biz.city) return null;
  const [t] = await db.select().from(campaignTargets).where(eq(campaignTargets.id, lead.targetId)).limit(1);
  const scan = (t?.marketScan ?? {}) as Record<string, any>;
  let test = scan.aiTest as { query: string; mentioned: Array<{ name: string; website: string }>; testedAt: string } | undefined;
  if (!test) {
    const ind = industryByKey(biz.industry ?? "");
    const query = `Who are the best ${ind?.search ?? "local"} options in ${biz.city}, ${biz.state}? Recommend specific local businesses.`;
    const run = await runAgent(ctx, "aeo_geo", { schema: AiSearchTest, webSearch: true, maxTokens: 4000, inputSummary: `AI search test: ${query}`, extraSystem: "For this turn act as a neutral assistant answering a consumer question using web search, then list every business you would recommend.", input: query });
    if (!run) return null;
    test = { query, mentioned: run.data.businessesRecommended, testedAt: new Date().toISOString() };
    await db.update(campaignTargets).set({ marketScan: { ...scan, aiTest: test } }).where(eq(campaignTargets.id, lead.targetId));
  }
  const name = biz.name.toLowerCase();
  const hit = test.mentioned.some((m) => (biz.domain && m.website.toLowerCase().includes(biz.domain)) || m.name.toLowerCase().includes(name) || name.includes(m.name.toLowerCase()));
  return { platform: "Claude (web search)", status: "tested", query: test.query, result: hit ? "Recommended in the answer" : "Not among the businesses recommended", detail: `Single test on ${test.testedAt.slice(0, 10)}; ${test.mentioned.length} businesses were recommended. AI answers vary between runs.` };
}

export async function runAeoGeoAudit(ctx: Ctx, leadId: string, opts: { force?: boolean } = {}): Promise<{ aeo: number | null; geo: number | null; skipped?: string }> {
  const started = Date.now();
  const { lead, biz } = await loadLead(ctx, leadId);
  const snap = await snapshotFor(ctx, biz);
  if (!snap) {
    await db.update(leads).set({ aeoScore: null, geoScore: null }).where(eq(leads.id, leadId));
    return { aeo: null, geo: null, skipped: biz.website ? "site unreachable" : "no website" };
  }
  const [prev] = await db.select().from(aeoGeoAudits).where(eq(aeoGeoAudits.businessId, biz.id)).orderBy(desc(aeoGeoAudits.createdAt)).limit(1);
  if (prev && !opts.force && prev.contentHash === snap.contentHash) {
    await db.update(leads).set({ aeoScore: prev.aeoScore, geoScore: prev.geoScore }).where(eq(leads.id, leadId));
    return { aeo: prev.aeoScore, geo: prev.geoScore, skipped: "unchanged since last audit" };
  }

  const brand = await webSearch(ctx, `"${biz.name}" ${biz.city ?? ""} ${biz.state ?? ""}`.trim(), { limit: 10 });
  const brandMentions = brand.status === "unavailable" ? { status: "unavailable" as const, thirdPartyDomains: [], reason: brand.reason }
    : { status: brand.status, thirdPartyDomains: [...new Set(brand.results.filter((r) => r.domain !== snap.domain && `${r.title} ${r.description}`.toLowerCase().includes(biz.name.toLowerCase().split(" ")[0])).map((r) => r.domain))] };
  const [scan, aiTest] = await Promise.all([marketScan(lead), aiSearchTest(ctx, lead, biz)]);
  const result = auditAeoGeo({ biz: facts(biz), snap, brandMentions, ranking: scan, aiTest });

  const ai = await runAgent(ctx, "aeo_geo", {
    schema: AeoNarrative, inputSummary: `AEO/GEO analysis for ${snap.domain}`,
    input: JSON.stringify({
      business: { name: biz.name, industry: industryName(biz.industry), city: biz.city, state: biz.state },
      scores: { aeo: result.aeoScore, geo: result.geoScore }, findings: brief(result.checks, 14), passed: result.checks.filter((c) => c.status === "pass").map((c) => c.label),
      opportunities: result.opportunities, platforms: result.platforms.map((p) => ({ platform: p.platform, status: p.status, result: p.result ?? null })),
      questionsAlreadyAnswered: snap.pages.flatMap((p) => p.questionHeadings).slice(0, 10), unavailable: unavailableList(result.checks),
    }),
  });
  const summary = ai?.data.summary ?? `AEO readiness ${result.aeoScore}/100, GEO readiness ${result.geoScore}/100. ${result.opportunities.length} opportunity areas identified. AI-platform visibility was ${result.platforms.some((p) => p.status === "tested" && p.platform.startsWith("Claude")) ? "tested on one platform" : "not tested"}.`;
  await db.insert(aeoGeoAudits).values({
    organizationId: ctx.orgId, businessId: biz.id, score: result.score, aeoScore: result.aeoScore, geoScore: result.geoScore, summary, contentHash: snap.contentHash, generatedBy: ai ? "rules+ai" : "rules",
    findings: { checks: result.checks, opportunities: result.opportunities, platforms: result.platforms, narrative: ai ? { ...ai.data, topIssueIds: validIds(ai.data.topIssueIds, result.checks) } : null, brandMentions },
    dataSources: { site: { status: snap.cached ? "cached" : "live" }, brandSearch: { status: brand.status, reason: brand.reason }, aiPlatforms: { status: aiTest ? "live" : "not_tested", reason: aiTest ? undefined : "AI visibility checks are off or no AI key is connected" } },
  });
  await db.update(leads).set({ aeoScore: result.aeoScore, geoScore: result.geoScore }).where(eq(leads.id, leadId));
  if (!ai) await recordRuleExecution(ctx, "aeo_geo", `AEO/GEO analysis for ${snap.domain}`, { aeo: result.aeoScore, geo: result.geoScore }, Date.now() - started);
  await logActivity(ctx.orgId, leadId, "audit", `AEO/GEO audit: AEO ${result.aeoScore}, GEO ${result.geoScore}`, { actorType: "agent", actor: "aeo_geo" });
  return { aeo: result.aeoScore, geo: result.geoScore };
}

// ═════════════════════════ Agent 5 — Competitor Intelligence ═════════════════════════
const CompetitorNarrative = z.object({
  summary: z.string(),
  competitorAdvantages: z.array(z.string()).describe("What competitors do that the prospect does not, citing competitor names"),
  prospectGaps: z.array(z.string()),
  reasonsToEngage: z.array(z.string()).describe("Specific reasons this prospect would benefit from our services"),
});

export interface CompetitorRow {
  name: string; domain: string; url: string; searchPosition: number | null;
  websiteScore: number | null; seoScore: number | null; aeoScore: number | null; geoScore: number | null;
  domainRating: number | null; pagesInSitemap: number | null; hasBlog: boolean; hasFaq: boolean; hasLocationPages: boolean; servicePageLinks: number;
  schemaTypes: string[]; titleKeywords: string | null; landingPages: Array<{ url: string; title: string | null }>; status: "analyzed" | "unreachable";
}

export async function runCompetitorAnalysis(ctx: Ctx, leadId: string): Promise<{ competitors: number; skipped?: string }> {
  const started = Date.now();
  const { lead, biz } = await loadLead(ctx, leadId);
  const scan = await marketScan(lead);
  const { settings } = await getOrg(ctx.orgId);

  // Candidates: businesses that outrank or sit beside the prospect in local search, then other local businesses we already know.
  const candidates: Array<{ domain: string; name: string; position: number | null }> = [];
  for (const r of scan?.results ?? []) {
    if (!r.domain || r.domain === biz.domain || isDirectoryDomain(r.domain) || candidates.some((c) => c.domain === r.domain)) continue;
    candidates.push({ domain: r.domain, name: r.title.split(/\s[|\-–—:·]\s/)[0].trim() || r.domain, position: r.position });
  }
  if (candidates.length < 5 && biz.industry && biz.city) {
    const peers = await db.select({ name: businesses.name, domain: businesses.domain }).from(businesses).innerJoin(leads, eq(leads.businessId, businesses.id))
      .where(and(eq(businesses.organizationId, ctx.orgId), eq(businesses.industry, biz.industry), eq(businesses.city, biz.city), ne(businesses.id, biz.id), sql`${businesses.domain} is not null`))
      .orderBy(sql`${leads.websiteScore} desc nulls last`).limit(8);
    for (const p of peers) if (p.domain && !candidates.some((c) => c.domain === p.domain) && candidates.length < 5) candidates.push({ domain: p.domain, name: p.name, position: null });
  }
  const top = candidates.slice(0, 5);
  if (!top.length) {
    await db.insert(competitorAnalyses).values({ organizationId: ctx.orgId, businessId: biz.id, score: null, competitors: [], generatedBy: "rules", summary: "No competitors could be identified: no search provider is connected and no other local businesses in this category are in the database yet.", findings: {}, dataSources: { search: { status: scan?.status ?? "unavailable", reason: scan?.reason ?? "No market scan for this lead" } } });
    return { competitors: 0, skipped: "no competitor source" };
  }

  const rows: CompetitorRow[] = [];
  for (const c of top) {
    // Competitor crawls are cached per domain, so a city's competitors are analysed once and reused across its leads.
    const snap = await crawlSite(ctx, `https://${c.domain}`, { cacheDays: settings.limits.auditCacheDays, maxPages: 4, linkSample: 0 });
    if (!snap.reachable) { rows.push({ name: c.name, domain: c.domain, url: `https://${c.domain}`, searchPosition: c.position, websiteScore: null, seoScore: null, aeoScore: null, geoScore: null, domainRating: null, pagesInSitemap: null, hasBlog: false, hasFaq: false, hasLocationPages: false, servicePageLinks: 0, schemaTypes: [], titleKeywords: null, landingPages: [], status: "unreachable" }); continue; }
    const noPsi = { status: "unavailable", data: null, reason: "Not run for competitors" };
    const f: BizFacts = { name: c.name, city: biz.city, state: biz.state, industry: biz.industry, phone: null, address: null, gbp: null, domain: c.domain };
    const web = auditWebsite(snap, noPsi);
    const seo = auditSeo({ biz: f, snap, psi: noPsi, backlinks: { status: "unavailable", data: null }, ranking: scan });
    const ag = auditAeoGeo({ biz: f, snap, brandMentions: null, ranking: scan });
    const home = homeOf(snap);
    const links = home.internalLinks;
    const [dr] = await db.select().from(backlinkMetrics).where(and(eq(backlinkMetrics.organizationId, ctx.orgId), eq(backlinkMetrics.domain, c.domain))).orderBy(desc(backlinkMetrics.fetchedAt)).limit(1);
    let domainRating = dr && Date.now() - dr.fetchedAt.getTime() < 30 * 86400_000 ? dr.domainRating : null;
    if (domainRating == null) {
      const bl = await ahrefsMetrics(ctx, c.domain);
      if (bl.data) { domainRating = bl.data.domainRating; await db.insert(backlinkMetrics).values({ organizationId: ctx.orgId, businessId: null, domain: c.domain, domainRating: bl.data.domainRating, referringDomains: bl.data.referringDomains, backlinks: bl.data.backlinks, source: "ahrefs" }); }
    }
    const is = (re: RegExp) => links.some((l) => re.test(`${l.href} ${l.text}`.toLowerCase()));
    rows.push({
      name: snap.pages.find((p) => p.localBusiness?.name)?.localBusiness?.name ?? c.name, domain: c.domain, url: snap.finalUrl, searchPosition: c.position,
      websiteScore: web.score, seoScore: seo.score, aeoScore: ag.aeoScore, geoScore: ag.geoScore, domainRating, pagesInSitemap: snap.sitemap.urlCount,
      hasBlog: is(/blog|news|articles|resources/), hasFaq: is(/faq|frequently/) || snap.pages.some((p) => p.hasFaqSection), hasLocationPages: is(/service-area|areas-we-serve|locations?/),
      servicePageLinks: links.filter((l) => /service|repair|install|replacement|treatment|practice-area/.test(`${l.href} ${l.text}`.toLowerCase())).length,
      schemaTypes: [...new Set(snap.pages.flatMap((p) => p.schemaTypes))].slice(0, 8), titleKeywords: home.title,
      landingPages: snap.pages.filter((p) => p.kind === "services" || p.kind === "location").map((p) => ({ url: p.url, title: p.title })), status: "analyzed",
    });
  }

  const analyzed = rows.filter((r) => r.status === "analyzed");
  const avg = (k: "websiteScore" | "seoScore" | "aeoScore" | "geoScore") => (analyzed.length ? Math.round(analyzed.reduce((s, r) => s + (r[k] ?? 0), 0) / analyzed.length) : null);
  const mine = { websiteScore: lead.websiteScore, seoScore: lead.seoScore, aeoScore: lead.aeoScore, geoScore: lead.geoScore, searchPosition: scan?.results.find((r) => r.domain === biz.domain)?.position ?? null };
  const averages = { websiteScore: avg("websiteScore"), seoScore: avg("seoScore"), aeoScore: avg("aeoScore"), geoScore: avg("geoScore") };
  const gapScore = analyzed.length && averages.websiteScore != null && averages.seoScore != null ? Math.round(((averages.websiteScore + averages.seoScore) / 2) - (((mine.websiteScore ?? 0) + (mine.seoScore ?? 0)) / 2)) : null;
  const share = (fn: (r: CompetitorRow) => boolean) => analyzed.filter(fn).length;
  const gaps = [
    share((r) => r.hasBlog) >= 2 && `${share((r) => r.hasBlog)} of ${analyzed.length} competitors publish blog/resource content`,
    share((r) => r.hasFaq) >= 2 && `${share((r) => r.hasFaq)} of ${analyzed.length} competitors have FAQ content`,
    share((r) => r.hasLocationPages) >= 2 && `${share((r) => r.hasLocationPages)} of ${analyzed.length} competitors have location / service-area pages`,
    share((r) => r.schemaTypes.length > 0) >= 2 && `${share((r) => r.schemaTypes.length > 0)} of ${analyzed.length} competitors use structured data`,
  ].filter((x): x is string => Boolean(x));
  const backlinkTargets = analyzed.filter((r) => (r.domainRating ?? 0) > 0).sort((a, b) => (b.domainRating ?? 0) - (a.domainRating ?? 0)).map((r) => `${r.name} (DR ${r.domainRating})`);

  const ai = analyzed.length ? await runAgent(ctx, "competitor", {
    schema: CompetitorNarrative, inputSummary: `Compare ${biz.name} with ${analyzed.length} competitors`,
    input: JSON.stringify({ prospect: { name: biz.name, website: biz.website ?? "none", ...mine }, competitors: analyzed.map((r) => ({ name: r.name, searchPosition: r.searchPosition, websiteScore: r.websiteScore, seoScore: r.seoScore, aeoScore: r.aeoScore, geoScore: r.geoScore, domainRating: r.domainRating ?? "unavailable", title: r.titleKeywords, hasBlog: r.hasBlog, hasFaq: r.hasFaq, hasLocationPages: r.hasLocationPages, servicePageLinks: r.servicePageLinks, schema: r.schemaTypes })), competitorAverages: averages, structuralGaps: gaps, note: "Scores come from the same automated audit applied to every site. Search positions come from one web search sample, not Google rank tracking." }),
  }) : null;

  const summary = ai?.data.summary ?? (analyzed.length ? `Compared against ${analyzed.length} local competitor(s). Competitors average ${averages.websiteScore}/100 on website quality and ${averages.seoScore}/100 on SEO${mine.websiteScore != null ? ` versus ${mine.websiteScore} and ${mine.seoScore ?? "n/a"} for this business` : " while this business has no analysable website"}.` : "Competitor sites could not be loaded.");
  await db.insert(competitorAnalyses).values({
    organizationId: ctx.orgId, businessId: biz.id, score: gapScore, competitors: rows as unknown as Array<Record<string, unknown>>, summary, generatedBy: ai ? "rules+ai" : "rules",
    findings: { prospect: mine, averages, gaps, backlinkTargets, narrative: ai?.data ?? null, query: scan?.query ?? null },
    dataSources: { search: { status: scan?.status ?? "unavailable", reason: scan?.reason }, backlinks: { status: backlinkTargets.length ? "live" : "unavailable", reason: backlinkTargets.length ? undefined : "No backlink data provider connected" } },
  });
  if (!ai) await recordRuleExecution(ctx, "competitor", `Compare ${biz.name} with ${analyzed.length} competitors`, { competitors: rows.length, gapScore }, Date.now() - started);
  await logActivity(ctx.orgId, leadId, "audit", `Competitor analysis: ${analyzed.length} competitors compared`, { actorType: "agent", actor: "competitor" });
  return { competitors: analyzed.length };
}

// ═════════════════════════ Agent 6 — Lead Qualification ═════════════════════════
const QualNarrative = z.object({
  mainProblem: z.string(),
  mostValuableOpportunity: z.string(),
  salesAngle: z.string(),
  outreachApproach: z.string(),
  scoreNarrative: z.string().describe("2–3 sentences explaining why the lead received this score"),
});

export async function latestAudits(businessId: string) {
  const [[web], [seo], [aeo], [comp]] = await Promise.all([
    db.select().from(websiteAudits).where(eq(websiteAudits.businessId, businessId)).orderBy(desc(websiteAudits.createdAt)).limit(1),
    db.select().from(seoAudits).where(eq(seoAudits.businessId, businessId)).orderBy(desc(seoAudits.createdAt)).limit(1),
    db.select().from(aeoGeoAudits).where(eq(aeoGeoAudits.businessId, businessId)).orderBy(desc(aeoGeoAudits.createdAt)).limit(1),
    db.select().from(competitorAnalyses).where(eq(competitorAnalyses.businessId, businessId)).orderBy(desc(competitorAnalyses.createdAt)).limit(1),
  ]);
  return { web: web ?? null, seo: seo ?? null, aeo: aeo ?? null, comp: comp ?? null };
}

export async function runQualification(ctx: Ctx, leadId: string): Promise<{ score: number; category: string; qualified: boolean }> {
  const started = Date.now();
  const { lead, biz } = await loadLead(ctx, leadId);
  const { settings } = await getOrg(ctx.orgId);
  const a = await latestAudits(biz.id);
  const contactRows = await db.select().from(contacts).where(eq(contacts.businessId, biz.id));
  const webFacts = (a.web?.findings as { facts?: { copyrightYear?: number | null } } | null)?.facts;
  const compRows = (a.comp?.competitors ?? []) as unknown as CompetitorRow[];
  const gbp = biz.gbp as { rating?: number; reviewCount?: number; businessStatus?: string } | null;

  const q: Qualification = qualify({
    websiteStatus: lead.websiteStatus as WebsiteStatus | null, websiteScore: lead.websiteScore, seoScore: lead.seoScore, localScore: a.seo?.localScore ?? null,
    aeoScore: lead.aeoScore, geoScore: lead.geoScore, industry: biz.industry, hasPhone: Boolean(biz.phone), hasEmail: contactRows.some((c) => c.email) || Boolean(biz.email),
    emailEligible: contactRows.some((c) => c.emailEligibility === "eligible"), hasAddress: Boolean(biz.address), gbp,
    siteMaintained: webFacts?.copyrightYear != null ? webFacts.copyrightYear >= new Date().getFullYear() - 1 : null,
    socialProfiles: Object.keys(biz.social ?? {}).length, competitorGap: a.comp?.score ?? null, competitorsAnalyzed: compRows.filter((r) => r.status === "analyzed").length,
  }, settings.weights);
  const estimatedValueCents = settings.priceBook[q.recommendedService];

  const ai = await runAgent(ctx, "qualification", {
    schema: QualNarrative, inputSummary: `Qualify ${biz.name} (${q.total}/100)`,
    input: JSON.stringify({
      business: { name: biz.name, industry: industryName(biz.industry), city: biz.city, state: biz.state, website: biz.website ?? "none found", websiteStatus: lead.websiteStatus ? WEBSITE_STATUSES[lead.websiteStatus as WebsiteStatus] : "unknown" },
      score: { total: q.total, category: leadCategoryName(q.category), factors: q.factors.map((f) => ({ factor: f.label, weight: f.weight, points: f.points, rationale: f.rationale, data: f.dataStatus })) },
      recommendedService: SERVICES[q.recommendedService], priceBookValueUsd: estimatedValueCents / 100,
      agentSummaries: { website: a.web?.summary ?? "unavailable", seo: a.seo?.summary ?? "unavailable", aeoGeo: a.aeo?.summary ?? "unavailable", competitors: a.comp?.summary ?? "unavailable" },
      contact: { phone: Boolean(biz.phone), publicEmail: contactRows.some((c) => c.email), emailEligible: contactRows.some((c) => c.emailEligibility === "eligible") },
    }),
  });

  const explanation = ai?.data.scoreNarrative ?? explainScore(q);
  const top = [...q.factors].sort((x, y) => y.points - x.points)[0];
  // Rule-based "main problem": the most severe confirmed failure across the audits.
  const allChecks = [a.web, a.seo, a.aeo].flatMap((x) => ((x?.findings as { checks?: Check[] } | null)?.checks ?? []));
  const worst = issuesOf(allChecks).find((c) => c.status === "fail");
  const qualification = {
    total: q.total, category: q.category, factors: q.factors, recommendedService: q.recommendedService, approach: q.approach, explanation,
    mainProblem: ai?.data.mainProblem ?? (lead.websiteStatus === "no_website" ? "The business has no website of its own." : worst ? `${worst.label}: ${worst.evidence}` : "No confirmed failures were found; opportunities are incremental."),
    mostValuableOpportunity: ai?.data.mostValuableOpportunity ?? `${SERVICES[q.recommendedService]} — the largest scoring factor is ${top.label.toLowerCase()} (${top.rationale})`,
    salesAngle: ai?.data.salesAngle ?? null, outreachApproach: ai?.data.outreachApproach ?? null,
    estimatedValueCents, estimatedValueBasis: `Price book value for ${SERVICES[q.recommendedService]} — set in Settings, not an estimate of this prospect's budget.`,
    generatedBy: ai ? "rules+ai" : "rules", scoredAt: new Date().toISOString(),
  };
  await db.insert(leadScores).values({ organizationId: ctx.orgId, leadId, total: q.total, category: q.category, breakdown: { factors: q.factors }, weights: q.weights, explanation });
  await db.update(leads).set({
    leadScore: q.total, leadCategory: q.category, recommendedService: q.recommendedService, estimatedValueCents, qualification,
    priority: q.total >= 75 ? "high" : q.total >= 60 ? "normal" : "low", lastAnalyzedAt: new Date(),
  }).where(eq(leads.id, leadId));

  const qualified = q.total >= settings.limits.qualifyMinScore;
  await setStage(ctx.orgId, leadId, qualified ? "qualified" : "nurture", { actorType: "agent", actor: "qualification", reason: `Lead score ${q.total}` });
  if (!ai) await recordRuleExecution(ctx, "qualification", `Qualify ${biz.name}`, { total: q.total, category: q.category }, Date.now() - started);
  await logActivity(ctx.orgId, leadId, "score", `Lead score ${q.total}/100 — ${leadCategoryName(q.category)}`, { actorType: "agent", actor: "qualification", detail: { service: q.recommendedService } });
  return { score: q.total, category: q.category, qualified };
}

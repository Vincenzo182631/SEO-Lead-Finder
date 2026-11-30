import { describe, expect, it } from "vitest";
import { extractPage, normalizeName, normalizePhone } from "@/engine/extract";
import { auditAeoGeo, auditSeo, auditWebsite, issuesOf, type BizFacts } from "@/engine/audits";
import type { SiteSnapshot } from "@/engine/crawl";
import { explainScore, normalizeWeights, qualify, type ScoreInputs } from "@/engine/scoring";
import { leadCategoryFor } from "@/lib/constants";
import { parseCsv, toCsv } from "@/lib/utils";
import { STRONG_SITE, WEAK_SITE } from "./helpers";

function snap(html: string, url: string, over: Partial<SiteSnapshot> = {}): SiteSnapshot {
  const home = extractPage(html, url);
  home.kind = "home";
  return {
    domain: new URL(url).hostname, requestedUrl: url, finalUrl: url, reachable: true, status: 200, via: "direct", jsRendered: false,
    https: { served: url.startsWith("https"), httpRedirects: url.startsWith("https"), hsts: false }, timing: { ttfbMs: 300, totalMs: 500, htmlBytes: html.length }, compression: "gzip",
    robots: { exists: true, status: 200, blocksAll: false, sitemapRefs: [], disallowsUs: false }, sitemap: { exists: true, url: `${url}sitemap.xml`, urlCount: 60 },
    pages: [home], brokenLinks: [], linksChecked: 8, wwwConsistent: true, contentHash: "h", fetchedAt: new Date().toISOString(), ...over,
  };
}
const noPsi = { status: "unavailable", data: null, reason: "not connected" };
const noBl = { status: "unavailable", data: null, reason: "not connected" };
const biz = (over: Partial<BizFacts> = {}): BizFacts => ({ name: "Apex Roofing", city: "Orlando", state: "FL", industry: "roofing", phone: "(407) 555-0199", address: "100 Main St", gbp: null, domain: "apexroofing.test", ...over });

describe("page extraction", () => {
  it("reads contact details, schema, CTAs and structure from HTML", () => {
    const p = extractPage(STRONG_SITE, "https://apexroofing.test/");
    expect(p.title).toContain("Roofing Company in Orlando");
    expect(p.viewport).toContain("device-width");
    expect(p.schemaTypes).toEqual(expect.arrayContaining(["RoofingContractor", "FAQPage", "Service"]));
    expect(p.localBusiness?.telephone).toBe("(407) 555-0199");
    expect(p.phones).toContain("4075550199");
    expect(p.hasContactForm).toBe(true);
    expect(p.ctas.join(" ")).toMatch(/Free Estimate/i);
    expect(p.questionHeadings.length).toBeGreaterThanOrEqual(3);
    expect(p.social.facebook).toContain("facebook.com/apexroofing");
    expect(p.trust.licensed && p.trust.yearsInBusiness).toBe(true);
  });
  it("detects legacy markup and collects only plausible business emails", () => {
    const p = extractPage(WEAK_SITE, "http://sunriseroofing.test/");
    expect(p.tech.outdatedMarkup).toEqual(expect.arrayContaining(["<font> tags", "<center> tags"]));
    expect(p.tech.copyrightYear).toBe(2016);
    expect(p.emails).toEqual(["info@sunriseroofing.test"]);
    expect(p.viewport).toBeNull();
  });
  it("normalises names and phones for duplicate detection", () => {
    expect(normalizeName("The Apex Roofing Co., LLC")).toBe("apex roofing");
    expect(normalizePhone("+1 (407) 555-0199")).toBe("4075550199");
    expect(normalizePhone("555-0199")).toBeNull();
  });
});

describe("website audit", () => {
  it("flags an outdated site as needing a redesign, with evidence", () => {
    const r = auditWebsite(snap(WEAK_SITE, "http://sunriseroofing.test/", { sitemap: { exists: false, url: null, urlCount: null } }), noPsi);
    expect(r.category).toBe("needs_redesign");
    expect(r.score).toBeLessThan(50);
    const ids = issuesOf(r.checks).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["mobile.viewport", "sec.https", "cro.cta", "cro.form", "design.outdated_markup"]));
    for (const c of issuesOf(r.checks)) expect(c.evidence.length).toBeGreaterThan(5);
  });
  it("scores a solid site highly", () => {
    const r = auditWebsite(snap(STRONG_SITE, "https://apexroofing.test/"), noPsi);
    expect(r.score).toBeGreaterThanOrEqual(78);
    expect(["strong", "needs_seo"]).toContain(r.category);
  });
  it("marks performance data as unavailable instead of inventing it", () => {
    const r = auditWebsite(snap(STRONG_SITE, "https://apexroofing.test/"), noPsi);
    const perf = r.checks.find((c) => c.id === "perf.lighthouse")!;
    expect(perf.status).toBe("unavailable");
    expect(perf.data).toBe("unavailable");
  });
});

describe("SEO audit", () => {
  it("separates measured checks from unavailable data sources", () => {
    const r = auditSeo({ biz: biz(), snap: snap(STRONG_SITE, "https://apexroofing.test/"), psi: noPsi, backlinks: noBl, ranking: null });
    expect(r.offPageScore).toBeNull(); // no backlink provider → no off-page score at all
    const gbp = r.checks.find((c) => c.id === "local.gbp")!;
    expect(gbp.status).toBe("unavailable");
    expect(gbp.evidence).toMatch(/No claim is made/);
    expect(r.checks.find((c) => c.id === "local.competition")!.status).toBe("unavailable");
    expect(r.score).toBeGreaterThan(70);
    expect(r.keywords.some((k) => k.keyword === "roofing company Orlando")).toBe(true);
  });
  it("finds real problems on a weak site and uses a search sample when given", () => {
    const ranking = { query: "roofing company in Orlando, FL", status: "live" as const, results: [{ url: "https://apexroofing.test/", title: "Apex", description: "", position: 1, domain: "apexroofing.test" }] };
    const r = auditSeo({ biz: biz({ name: "Sunrise Roofing", domain: "sunriseroofing.test", phone: "(407) 555-0142" }), snap: snap(WEAK_SITE, "http://sunriseroofing.test/", { sitemap: { exists: false, url: null, urlCount: null } }), psi: noPsi, backlinks: noBl, ranking });
    const fails = issuesOf(r.checks).filter((c) => c.status === "fail").map((c) => c.id);
    expect(fails).toEqual(expect.arrayContaining(["tech.https", "tech.mobile", "tech.sitemap", "onpage.meta_desc", "local.schema"]));
    expect(r.searchPosition).toEqual({ query: ranking.query, position: null, status: "live" });
    expect(r.checks.find((c) => c.id === "local.competition")!.evidence).toMatch(/not Google rank tracking/);
    expect(r.score).toBeLessThan(55);
  });
  it("uses backlink data when a provider returns it", () => {
    const r = auditSeo({ biz: biz(), snap: snap(STRONG_SITE, "https://apexroofing.test/"), psi: noPsi, backlinks: { status: "live", data: { domainRating: 31, referringDomains: 80, backlinks: 900 } }, ranking: null });
    expect(r.offPageScore).toBe(100);
  });
});

describe("AEO/GEO audit", () => {
  it("never reports untested AI platforms as tested", () => {
    const r = auditAeoGeo({ biz: biz(), snap: snap(STRONG_SITE, "https://apexroofing.test/"), brandMentions: null, ranking: null });
    for (const p of r.platforms) expect(p.status).toBe("not_tested");
    expect(r.platforms.map((p) => p.platform)).toEqual(expect.arrayContaining(["Google AI Overviews", "ChatGPT search", "Perplexity", "Bing Copilot"]));
    expect(r.checks.find((c) => c.id === "geo.mentions")!.status).toBe("unavailable");
    expect(r.aeoScore).toBeGreaterThan(50);
  });
  it("identifies missing answer-engine foundations", () => {
    const r = auditAeoGeo({ biz: biz({ name: "Sunrise Roofing" }), snap: snap(WEAK_SITE, "http://sunriseroofing.test/"), brandMentions: { status: "live", thirdPartyDomains: [] }, ranking: null });
    expect(r.aeoScore).toBeLessThan(30);
    expect(r.opportunities.map((o) => o.area)).toEqual(expect.arrayContaining(["Answer Engine Optimization", "Entity SEO", "Structured data"]));
  });
});

describe("lead qualification", () => {
  const base: ScoreInputs = { websiteStatus: "needs_redesign", websiteScore: 35, seoScore: 40, localScore: 35, aeoScore: 20, geoScore: 30, industry: "roofing", hasPhone: true, hasEmail: true, emailEligible: true, hasAddress: true, gbp: null, siteMaintained: false, socialProfiles: 1, competitorGap: 25, competitorsAnalyzed: 4 };
  it("weights add up to 100 points and categories follow the documented bands", () => {
    const q = qualify(base);
    expect(Math.round(q.factors.reduce((s, f) => s + f.weight, 0))).toBe(100);
    expect(q.total).toBeGreaterThanOrEqual(60);
    expect(q.category).toBe(leadCategoryFor(q.total));
    expect(leadCategoryFor(95)).toBe("hot");
    expect(leadCategoryFor(80)).toBe("high_priority");
    expect(leadCategoryFor(65)).toBe("qualified");
    expect(leadCategoryFor(45)).toBe("nurture");
    expect(leadCategoryFor(10)).toBe("low_priority");
  });
  it("recommends website development for a verified no-website business", () => {
    const q = qualify({ ...base, websiteStatus: "no_website", websiteScore: null, seoScore: null, localScore: null, aeoScore: null, geoScore: null });
    expect(q.recommendedService).toBe("website_development");
    expect(q.approach).toBe("no_website");
    expect(q.total).toBeGreaterThanOrEqual(75);
  });
  it("a strong site with little to fix is not a hot lead", () => {
    const q = qualify({ ...base, websiteStatus: "strong", websiteScore: 92, seoScore: 90, localScore: 88, aeoScore: 85, geoScore: 84, competitorGap: -10 });
    expect(q.total).toBeLessThan(60);
  });
  it("caps unverified leads below the qualified band and explains neutral scores", () => {
    const q = qualify({ ...base, websiteStatus: "needs_investigation", websiteScore: null, seoScore: null, localScore: null, aeoScore: null, geoScore: null, competitorGap: null, competitorsAnalyzed: 0 });
    expect(q.total).toBeLessThan(60);
    expect(explainScore(q)).toMatch(/Neutral scores were used/);
  });
  it("honours user-adjusted weights", () => {
    const w = normalizeWeights({ website: 50, seo: 50, local: 0, aeoGeo: 0, legitimacy: 0, commercial: 0, contact: 0, competitive: 0 });
    expect(w.website).toBe(50);
    const q = qualify(base, { website: 50, seo: 50, local: 0, aeoGeo: 0, legitimacy: 0, commercial: 0, contact: 0, competitive: 0 });
    expect(q.factors.filter((f) => f.points > 0).map((f) => f.key).sort()).toEqual(["seo", "website"]);
  });
  it("never includes revenue or budget claims in rationales", () => {
    const text = qualify(base).factors.map((f) => f.rationale).join(" ");
    expect(text).toMatch(/No revenue or budget data is assumed/);
  });
});

describe("csv helpers", () => {
  it("round-trips and neutralises spreadsheet formulas", () => {
    const csv = toCsv([{ name: 'Acme "Roofing", Inc', note: "=HYPERLINK(1)" }]);
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(parseCsv(csv)[0].name).toBe('Acme "Roofing", Inc');
  });
});

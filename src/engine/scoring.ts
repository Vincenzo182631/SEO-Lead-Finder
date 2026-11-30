import { clamp } from "@/lib/utils";
import { DEFAULT_WEIGHTS, SCORING_FACTORS, SERVICES, industryByKey, leadCategoryFor, type ScoringFactor, type ServiceKey, type WebsiteStatus } from "@/lib/constants";

export interface ScoreInputs {
  websiteStatus: WebsiteStatus | null;
  websiteScore: number | null;
  seoScore: number | null;
  localScore: number | null;
  aeoScore: number | null;
  geoScore: number | null;
  industry: string | null;
  hasPhone: boolean;
  hasEmail: boolean;
  emailEligible: boolean;
  hasAddress: boolean;
  gbp: { rating?: number | null; reviewCount?: number | null; businessStatus?: string | null } | null;
  siteMaintained: boolean | null; // recent copyright year / reachable
  socialProfiles: number;
  /** average competitor website+SEO score minus this lead's; null when no competitor data */
  competitorGap: number | null;
  competitorsAnalyzed: number;
}

export interface FactorScore { key: ScoringFactor; label: string; weight: number; opportunity: number; points: number; rationale: string; dataStatus: "measured" | "partial" | "unavailable" }

export interface Qualification {
  total: number;
  category: string;
  factors: FactorScore[];
  recommendedService: ServiceKey;
  approach: "no_website" | "redesign" | "seo_issues" | "local_seo" | "aeo_geo";
  weights: Record<ScoringFactor, number>;
}

/** Opportunity = how much room there is to help (0–100). Low current score → high opportunity. */
const gap = (score: number | null) => (score == null ? null : clamp(100 - score));

export function normalizeWeights(w: Partial<Record<ScoringFactor, number>> | undefined): Record<ScoringFactor, number> {
  const merged = { ...DEFAULT_WEIGHTS, ...(w ?? {}) };
  const sum = Object.values(merged).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0) || 100;
  return Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, (Math.max(0, Number(v) || 0) / sum) * 100])) as Record<ScoringFactor, number>;
}

export function qualify(i: ScoreInputs, rawWeights?: Partial<Record<ScoringFactor, number>>): Qualification {
  const weights = normalizeWeights(rawWeights);
  const noSite = i.websiteStatus === "no_website";
  const unknown = i.websiteStatus === "needs_investigation" || i.websiteStatus == null;
  const f: Partial<Record<ScoringFactor, { o: number; r: string; d: FactorScore["dataStatus"] }>> = {};

  // Website quality and condition
  if (noSite) f.website = { o: 100, r: "No website found after multi-source verification — maximum website opportunity.", d: "measured" };
  else if (i.websiteScore != null) f.website = { o: gap(i.websiteScore)! + (i.websiteStatus === "needs_redesign" ? 15 : 0), r: `Website quality ${i.websiteScore}/100${i.websiteStatus === "needs_redesign" ? "; flagged as needing a redesign" : ""}.`, d: "measured" };
  else f.website = { o: 40, r: "Website could not be analysed; neutral score applied.", d: "unavailable" };

  // SEO
  if (noSite) f.seo = { o: 90, r: "Without a website there is no organic search presence to speak of.", d: "measured" };
  else if (i.seoScore != null) f.seo = { o: gap(i.seoScore)!, r: `SEO health ${i.seoScore}/100.`, d: "measured" };
  else f.seo = { o: 40, r: "SEO audit unavailable; neutral score applied.", d: "unavailable" };

  // Local
  if (noSite) f.local = { o: 85, r: "No site to support local rankings or the Business Profile.", d: "partial" };
  else if (i.localScore != null) f.local = { o: gap(i.localScore)!, r: `Local SEO score ${i.localScore}/100${i.gbp ? "" : " (Google Business Profile data unavailable)"}.`, d: i.gbp ? "measured" : "partial" };
  else f.local = { o: 40, r: "Local SEO data unavailable; neutral score applied.", d: "unavailable" };

  // AEO/GEO
  if (noSite) f.aeoGeo = { o: 85, r: "No owned content for answer or generative engines to cite.", d: "partial" };
  else if (i.aeoScore != null && i.geoScore != null) f.aeoGeo = { o: gap(Math.round((i.aeoScore + i.geoScore) / 2))!, r: `AEO ${i.aeoScore}/100, GEO ${i.geoScore}/100.`, d: "measured" };
  else f.aeoGeo = { o: 40, r: "AEO/GEO audit unavailable; neutral score applied.", d: "unavailable" };

  // Legitimacy & activity — higher means the business looks real and active (good for outreach).
  let legit = 20;
  const lr: string[] = [];
  if (i.hasPhone) { legit += 20; lr.push("phone listed"); }
  if (i.hasAddress) { legit += 15; lr.push("physical address"); }
  if (i.gbp?.reviewCount) { legit += Math.min(25, 5 + Math.round(Math.log10(i.gbp.reviewCount + 1) * 10)); lr.push(`${i.gbp.reviewCount} Google reviews`); }
  if (i.gbp?.businessStatus === "OPERATIONAL") { legit += 10; lr.push("listed as operational"); }
  if (i.siteMaintained) { legit += 10; lr.push("site recently maintained"); }
  if (i.socialProfiles > 0) { legit += Math.min(10, i.socialProfiles * 4); lr.push(`${i.socialProfiles} social profile(s)`); }
  f.legitimacy = { o: clamp(legit), r: lr.length ? `Signals of an active business: ${lr.join(", ")}.` : "Few independent signals that the business is active.", d: i.gbp ? "measured" : "partial" };

  // Commercial value — industry-level prior plus evidence of scale. Never an estimate of this business's revenue.
  const ind = i.industry ? industryByKey(i.industry) : null;
  let commercial = ind ? ind.value * 16 : 45;
  const cr: string[] = [ind ? `${ind.name} is a ${ind.value >= 4 ? "high" : ind.value === 3 ? "medium" : "lower"}-ticket vertical (industry-level assumption)` : "industry unknown; neutral assumption"];
  if ((i.gbp?.reviewCount ?? 0) >= 100) { commercial += 15; cr.push("large review base suggests meaningful volume"); }
  else if ((i.gbp?.reviewCount ?? 0) >= 25) { commercial += 8; cr.push("established review base"); }
  f.commercial = { o: clamp(commercial), r: `${cr.join("; ")}. No revenue or budget data is assumed.`, d: "partial" };

  // Contact availability
  const contact = (i.hasEmail ? (i.emailEligible ? 70 : 45) : 0) + (i.hasPhone ? 30 : 0);
  f.contact = { o: clamp(contact), r: i.hasEmail ? `Public business email found${i.emailEligible ? "" : " (needs eligibility review)"}${i.hasPhone ? " and phone" : ""}.` : i.hasPhone ? "Phone only — no public business email found." : "No public contact details found.", d: "measured" };

  // Competitive opportunity
  if (i.competitorGap != null && i.competitorsAnalyzed > 0) f.competitive = { o: clamp(50 + i.competitorGap * 1.5), r: `Analysed competitors score ${i.competitorGap >= 0 ? `${Math.round(i.competitorGap)} points higher` : `${Math.round(-i.competitorGap)} points lower`} on average (${i.competitorsAnalyzed} compared).`, d: "measured" };
  else f.competitive = { o: 50, r: "Competitor data unavailable; neutral score applied.", d: "unavailable" };

  // A strong site with nothing to fix should not score as a hot lead just because it is legitimate.
  const factors: FactorScore[] = SCORING_FACTORS.map((sf) => {
    const v = f[sf.key]!;
    const o = clamp(v.o);
    return { key: sf.key, label: sf.label, weight: Math.round(weights[sf.key] * 10) / 10, opportunity: o, points: Math.round((o / 100) * weights[sf.key] * 10) / 10, rationale: v.r, dataStatus: v.d };
  });
  let total = clamp(factors.reduce((s, x) => s + x.points, 0));
  if (unknown) total = Math.min(total, 59);

  // Best service to pitch
  const s = i.seoScore ?? 50, l = i.localScore ?? 50, ag = i.aeoScore != null && i.geoScore != null ? (i.aeoScore + i.geoScore) / 2 : 50;
  let recommendedService: ServiceKey, approach: Qualification["approach"];
  if (noSite) { recommendedService = "website_development"; approach = "no_website"; }
  else if (i.websiteStatus === "needs_redesign") { recommendedService = s < 45 && l < 50 ? "full_growth" : "website_redesign"; approach = "redesign"; }
  else if (i.websiteStatus === "technical_issues" && s < 60) { recommendedService = "technical_seo"; approach = "seo_issues"; }
  else if (l < 55 && l <= s) { recommendedService = "local_seo"; approach = "local_seo"; }
  else if (s < 60) { recommendedService = ag < 50 ? "seo_geo_aeo" : "local_seo"; approach = "seo_issues"; }
  else if (ag < 60) { recommendedService = "seo_geo_aeo"; approach = "aeo_geo"; }
  else { recommendedService = "seo_geo_aeo"; approach = "aeo_geo"; }

  return { total, category: leadCategoryFor(total), factors, recommendedService, approach, weights };
}

export function explainScore(q: Qualification): string {
  const top = [...q.factors].sort((a, b) => b.points - a.points).slice(0, 3);
  const weak = q.factors.filter((x) => x.dataStatus === "unavailable").map((x) => x.label.toLowerCase());
  return `Scored ${q.total}/100. Largest contributors: ${top.map((t) => `${t.label.toLowerCase()} (${t.points} of ${t.weight})`).join("; ")}. Recommended service: ${SERVICES[q.recommendedService]}.${weak.length ? ` Neutral scores were used where data was unavailable: ${weak.join(", ")}.` : ""}`;
}

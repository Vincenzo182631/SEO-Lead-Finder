import type { LeadFilters } from "@/server/queries";

/** URL params that map 1:1 onto `LeadFilters` (everything except paging). */
export const FILTER_KEYS = ["q", "stage", "state", "city", "industry", "websiteStatus", "category", "campaignId", "minScore", "maxSeo", "service", "hasEmail", "source", "sort"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export const SORTS: Record<string, string> = {
  score: "Lead score (high to low)",
  newest: "Newest first",
  name: "Name (A to Z)",
  seo: "SEO score (low to high)",
  website: "Website score (low to high)",
  followup: "Next follow-up (soonest)",
  value: "Estimated value (high to low)",
};

const num = (v: string | undefined, min: number, max: number) => {
  if (!v) return undefined;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
};
const str = (v: string | undefined | null) => (v && v.trim() ? v.trim().slice(0, 200) : undefined);

export function parseLeadFilters(get: (key: string) => string | undefined | null): LeadFilters {
  const g = (k: string) => get(k) ?? undefined;
  const sort = str(g("sort"));
  return {
    q: str(g("q")), stage: str(g("stage")), state: str(g("state"))?.toUpperCase(), city: str(g("city")), industry: str(g("industry")),
    websiteStatus: str(g("websiteStatus")), category: str(g("category")), campaignId: /^[0-9a-f-]{36}$/i.test(g("campaignId") ?? "") ? g("campaignId") : undefined,
    minScore: num(g("minScore"), 1, 100), maxSeo: num(g("maxSeo"), 1, 100), service: str(g("service")),
    hasEmail: ["yes", "eligible", "no"].includes(g("hasEmail") ?? "") ? g("hasEmail") : undefined,
    source: str(g("source")), sort: sort && SORTS[sort] ? sort : undefined, page: num(g("page"), 1, 100000),
  };
}

/** Query string for the active filters, optionally overriding or removing keys. */
export function filterQuery(f: LeadFilters, override: Partial<Record<FilterKey | "page", string | number | undefined>> = {}): string {
  const p = new URLSearchParams();
  const merged: Record<string, string | number | undefined> = { ...Object.fromEntries(FILTER_KEYS.map((k) => [k, f[k]])), ...override };
  for (const [k, v] of Object.entries(merged)) if (v !== undefined && v !== "") p.set(k, String(v));
  return p.toString();
}

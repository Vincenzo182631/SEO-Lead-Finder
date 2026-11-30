import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { crawlCache } from "@/db/schema";
import { DIRECTORY_DOMAINS, industryByKey } from "@/lib/constants";
import { getApiKey, recordUsage, type Ctx } from "@/lib/integrations";
import { domainOf, normalizeUrl } from "./fetcher";

export interface RawBusiness {
  name: string;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  lat?: number | null;
  lng?: number | null;
  category?: string | null;
  source: string;
  sourceId?: string;
  gbp?: Record<string, unknown> | null;
  social?: Record<string, string>;
}

export interface Geo { city: string; state: string; lat: number | null; lng: number | null; zip?: string | null; radiusKm?: number | null }

export const isDirectoryDomain = (domain: string) => DIRECTORY_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`)) || /\.(gov|edu|mil)$/.test(domain);

// ───────────────────────── Web search (Firecrawl) ─────────────────────────
export interface SearchResult { url: string; title: string; description: string; position: number; domain: string }

export async function webSearch(ctx: Ctx, query: string, opts: { limit?: number; cacheDays?: number } = {}): Promise<{ results: SearchResult[]; status: "live" | "cached" | "unavailable"; reason?: string; fetchedAt?: string }> {
  const key = await getApiKey(ctx.orgId, "firecrawl");
  if (!key) return { results: [], status: "unavailable", reason: "No web search provider connected (Firecrawl)." };
  const limit = opts.limit ?? 10;
  const cacheKey = `${query.toLowerCase()}|${limit}`;
  const [hit] = await db.select().from(crawlCache)
    .where(and(eq(crawlCache.organizationId, ctx.orgId), eq(crawlCache.kind, "search"), eq(crawlCache.key, cacheKey))).limit(1);
  if (hit && Date.now() - hit.fetchedAt.getTime() < (opts.cacheDays ?? 14) * 86400_000) {
    return { results: (hit.data as { results: SearchResult[] }).results, status: "cached", fetchedAt: hit.fetchedAt.toISOString() };
  }
  try {
    const res = await fetch("https://api.firecrawl.dev/v2/search", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ query, limit, location: "United States" }), signal: AbortSignal.timeout(40000),
    });
    const json = (await res.json()) as { success?: boolean; error?: string; data?: { web?: Array<{ url: string; title?: string; description?: string; position?: number }> } };
    if (!res.ok || !json.success) return { results: [], status: "unavailable", reason: json.error ?? `Search failed (${res.status})` };
    await recordUsage(ctx, "firecrawl", "search", { units: Math.max(1, Math.ceil(limit / 10)) });
    const results = (json.data?.web ?? []).map((r, i) => ({
      url: r.url, title: r.title ?? "", description: (r.description ?? "").slice(0, 400), position: r.position ?? i + 1, domain: domainOf(r.url) ?? "",
    })).filter((r) => r.domain);
    if (hit) await db.update(crawlCache).set({ data: { results }, fetchedAt: new Date() }).where(eq(crawlCache.id, hit.id));
    else await db.insert(crawlCache).values({ organizationId: ctx.orgId, domain: "search", kind: "search", key: cacheKey, data: { results } }).onConflictDoNothing();
    return { results, status: "live", fetchedAt: new Date().toISOString() };
  } catch (e) {
    return { results: [], status: "unavailable", reason: (e as Error).message };
  }
}

// ───────────────────────── Google Places (New) ─────────────────────────
export async function googlePlacesSearch(ctx: Ctx, industryKey: string, geo: Geo, max: number): Promise<{ businesses: RawBusiness[]; available: boolean; reason?: string }> {
  const key = await getApiKey(ctx.orgId, "google_places");
  if (!key) return { businesses: [], available: false, reason: "Google Places API key not configured." };
  const ind = industryByKey(industryKey);
  const out: RawBusiness[] = [];
  const seen = new Set<string>();
  // Text Search returns ≤60 results per query; vary the query to reach larger targets.
  const queries = [`${ind?.search ?? industryKey} in ${geo.city}, ${geo.state}`, `${ind?.name ?? industryKey} near ${geo.zip ?? geo.city + " " + geo.state}`, `best ${ind?.search ?? industryKey} ${geo.city} ${geo.state}`];
  for (const textQuery of queries) {
    let pageToken: string | undefined;
    for (let page = 0; page < 3 && out.length < max; page++) {
      const body: Record<string, unknown> = { textQuery, pageSize: 20, regionCode: "US", languageCode: "en" };
      if (pageToken) body.pageToken = pageToken;
      if (geo.lat != null && geo.lng != null) body.locationBias = { circle: { center: { latitude: geo.lat, longitude: geo.lng }, radius: Math.min(50000, (geo.radiusKm ?? 25) * 1000) } };
      const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "content-type": "application/json", "x-goog-api-key": key,
          "x-goog-fieldmask": "places.id,places.displayName,places.formattedAddress,places.addressComponents,places.location,places.websiteUri,places.nationalPhoneNumber,places.rating,places.userRatingCount,places.businessStatus,places.primaryTypeDisplayName,places.googleMapsUri,places.regularOpeningHours.weekdayDescriptions,nextPageToken",
        },
        body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
      });
      await recordUsage(ctx, "google_places", "text_search");
      if (!res.ok) {
        const err = await res.text();
        if (!out.length) return { businesses: [], available: false, reason: `Google Places error ${res.status}: ${err.slice(0, 200)}` };
        break;
      }
      const json = (await res.json()) as { places?: Array<Record<string, any>>; nextPageToken?: string };
      for (const p of json.places ?? []) {
        if (seen.has(p.id) || p.businessStatus === "CLOSED_PERMANENTLY") continue;
        seen.add(p.id);
        const comp = (type: string) => (p.addressComponents ?? []).find((c: any) => c.types?.includes(type));
        out.push({
          name: p.displayName?.text ?? "", website: p.websiteUri ?? null, phone: p.nationalPhoneNumber ?? null, address: p.formattedAddress ?? null,
          city: comp("locality")?.longText ?? geo.city, state: comp("administrative_area_level_1")?.shortText ?? geo.state, zip: comp("postal_code")?.longText ?? null,
          lat: p.location?.latitude ?? null, lng: p.location?.longitude ?? null, category: p.primaryTypeDisplayName?.text ?? null,
          source: "google_places", sourceId: p.id,
          gbp: { placeId: p.id, rating: p.rating ?? null, reviewCount: p.userRatingCount ?? null, businessStatus: p.businessStatus ?? null, mapsUrl: p.googleMapsUri ?? null, hasHours: Boolean(p.regularOpeningHours), checkedAt: new Date().toISOString(), source: "google_places" },
        });
      }
      pageToken = json.nextPageToken;
      if (!pageToken) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (out.length >= max) break;
  }
  return { businesses: out.filter((b) => b.name).slice(0, max), available: true };
}

// ───────────────────────── OpenStreetMap (Overpass) ─────────────────────────
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"];

export async function osmSearch(ctx: Ctx, industryKey: string, geo: Geo, max: number): Promise<{ businesses: RawBusiness[]; available: boolean; reason?: string }> {
  const ind = industryByKey(industryKey);
  if (!ind?.osm.length) return { businesses: [], available: false, reason: "No OpenStreetMap tags mapped for this industry." };
  if (geo.lat == null || geo.lng == null) return { businesses: [], available: false, reason: "Location has no coordinates." };
  const r = Math.round((geo.radiusKm ?? 20) * 1000);
  const filters = ind.osm.map((t) => { const [k, v] = t.split("="); return `nwr["${k}"="${v}"]["name"](around:${r},${geo.lat},${geo.lng});`; }).join("");
  const query = `[out:json][timeout:40];(${filters});out center tags ${Math.min(max * 2, 400)};`;
  let lastErr = "";
  for (const endpoint of OVERPASS) {
    try {
      const res = await fetch(endpoint, { method: "POST", body: `data=${encodeURIComponent(query)}`, headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "LeadEngine/1.0" }, signal: AbortSignal.timeout(50000) });
      if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
      const json = (await res.json()) as { elements?: Array<{ type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }> };
      await recordUsage(ctx, "osm", "query");
      const businesses = (json.elements ?? []).map((e): RawBusiness => {
        const t = e.tags ?? {};
        const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
        return {
          name: t.name, website: t.website ?? t["contact:website"] ?? null, phone: t.phone ?? t["contact:phone"] ?? null, email: t.email ?? t["contact:email"] ?? null,
          address: [street, t["addr:city"], t["addr:state"], t["addr:postcode"]].filter(Boolean).join(", ") || null,
          city: t["addr:city"] ?? geo.city, state: t["addr:state"] ?? geo.state, zip: t["addr:postcode"] ?? null,
          lat: e.lat ?? e.center?.lat ?? null, lng: e.lon ?? e.center?.lon ?? null, category: ind.name, source: "osm", sourceId: `${e.type}/${e.id}`,
          social: Object.fromEntries(Object.entries({ facebook: t["contact:facebook"], instagram: t["contact:instagram"] }).filter(([, v]) => v)) as Record<string, string>,
        };
      }).filter((b) => b.name);
      return { businesses: businesses.slice(0, max), available: true };
    } catch (e) { lastErr = (e as Error).message; }
  }
  return { businesses: [], available: false, reason: `Overpass API unreachable (${lastErr}).` };
}

// ───────────────────────── Web-search discovery ─────────────────────────
/** Finds businesses through their own websites in search results. Cannot see businesses that have no website. */
export async function webSearchDiscovery(ctx: Ctx, industryKey: string, geo: Geo, max: number): Promise<{ businesses: RawBusiness[]; available: boolean; reason?: string; ranking: SearchResult[] }> {
  const ind = industryByKey(industryKey);
  const term = ind?.search ?? industryKey.replace(/_/g, " ");
  const place = `${geo.city}, ${geo.state}`;
  const queries = [`${term} in ${place}`, `${term} ${geo.city} ${geo.state}`, `best ${term} near ${place}`, `local ${term} ${geo.zip ?? geo.city} ${geo.state}`, `affordable ${term} ${place}`, `${term} ${place} family owned`, `${term} services ${place} free estimate`, `top rated ${term} ${geo.city}`];
  const byDomain = new Map<string, RawBusiness>();
  let ranking: SearchResult[] = [];
  let reason: string | undefined;
  const needed = Math.ceil(max / 6) + 1;
  for (const [i, q] of queries.slice(0, Math.min(queries.length, Math.max(2, needed))).entries()) {
    const r = await webSearch(ctx, q, { limit: 20 });
    if (r.status === "unavailable") { reason = r.reason; break; }
    if (i === 0) ranking = r.results;
    for (const hit of r.results) {
      if (!hit.domain || isDirectoryDomain(hit.domain) || byDomain.has(hit.domain)) continue;
      let path = "/";
      try { path = new URL(hit.url).pathname; } catch { /* keep default */ }
      if (/\/(blog|news|article|category|tag)\//.test(path)) continue;
      const name = hit.title.split(/\s[|\-–—:·]\s/)[0].trim();
      byDomain.set(hit.domain, { name: name || hit.domain, website: normalizeUrl(`https://${hit.domain}`), city: geo.city, state: geo.state, category: ind?.name ?? null, source: "web_search", sourceId: hit.domain });
    }
    if (byDomain.size >= max) break;
  }
  return { businesses: [...byDomain.values()].slice(0, max), available: !reason || byDomain.size > 0, reason, ranking };
}

// ───────────────────────── PageSpeed Insights ─────────────────────────
export interface PsiResult { performance: number | null; seo: number | null; accessibility: number | null; bestPractices: number | null; lcpMs: number | null; cls: number | null; tbtMs: number | null; fcpMs: number | null; field: { lcpMs?: number; inpMs?: number; cls?: number; overall?: string } | null; strategy: string }

export async function pageSpeed(ctx: Ctx, url: string, cacheDays = 30): Promise<{ status: "live" | "cached" | "unavailable"; data: PsiResult | null; reason?: string; fetchedAt?: string }> {
  const [hit] = await db.select().from(crawlCache).where(and(eq(crawlCache.organizationId, ctx.orgId), eq(crawlCache.kind, "psi"), eq(crawlCache.key, url))).limit(1);
  if (hit && Date.now() - hit.fetchedAt.getTime() < cacheDays * 86400_000) return { status: "cached", data: hit.data as unknown as PsiResult, fetchedAt: hit.fetchedAt.toISOString() };
  const key = await getApiKey(ctx.orgId, "pagespeed");
  const params = new URLSearchParams({ url, strategy: "mobile" });
  for (const c of ["performance", "seo", "accessibility", "best-practices"]) params.append("category", c);
  if (key) params.set("key", key);
  try {
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params}`, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return { status: "unavailable", data: null, reason: res.status === 429 ? (key ? "PageSpeed quota exceeded." : "PageSpeed keyless quota exhausted — add a Google API key under Integrations.") : `PageSpeed error ${res.status}` };
    const json = (await res.json()) as any;
    await recordUsage(ctx, "pagespeed", "run");
    const cat = json.lighthouseResult?.categories ?? {}, a = json.lighthouseResult?.audits ?? {}, f = json.loadingExperience?.metrics;
    const score = (c: any) => (c?.score != null ? Math.round(c.score * 100) : null);
    const data: PsiResult = {
      performance: score(cat.performance), seo: score(cat.seo), accessibility: score(cat.accessibility), bestPractices: score(cat["best-practices"]),
      lcpMs: a["largest-contentful-paint"]?.numericValue ?? null, cls: a["cumulative-layout-shift"]?.numericValue ?? null,
      tbtMs: a["total-blocking-time"]?.numericValue ?? null, fcpMs: a["first-contentful-paint"]?.numericValue ?? null,
      field: f ? { lcpMs: f.LARGEST_CONTENTFUL_PAINT_MS?.percentile, inpMs: f.INTERACTION_TO_NEXT_PAINT?.percentile, cls: f.CUMULATIVE_LAYOUT_SHIFT_SCORE ? f.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : undefined, overall: json.loadingExperience?.overall_category } : null,
      strategy: "mobile",
    };
    const payload = data as unknown as Record<string, unknown>;
    if (hit) await db.update(crawlCache).set({ data: payload, fetchedAt: new Date() }).where(eq(crawlCache.id, hit.id));
    else await db.insert(crawlCache).values({ organizationId: ctx.orgId, domain: domainOf(url) ?? url, kind: "psi", key: url, data: payload }).onConflictDoNothing();
    return { status: "live", data, fetchedAt: new Date().toISOString() };
  } catch (e) {
    return { status: "unavailable", data: null, reason: (e as Error).message };
  }
}

// ───────────────────────── Ahrefs ─────────────────────────
export interface BacklinkData { domainRating: number | null; referringDomains: number | null; backlinks: number | null }

export async function ahrefsMetrics(ctx: Ctx, domain: string): Promise<{ status: "live" | "unavailable"; data: BacklinkData | null; reason?: string }> {
  const key = await getApiKey(ctx.orgId, "ahrefs");
  if (!key) return { status: "unavailable", data: null, reason: "No backlink data provider connected (Ahrefs)." };
  const date = new Date().toISOString().slice(0, 10);
  const headers = { authorization: `Bearer ${key}`, accept: "application/json" };
  try {
    const [dr, stats] = await Promise.all([
      fetch(`https://api.ahrefs.com/v3/site-explorer/domain-rating?target=${encodeURIComponent(domain)}&date=${date}`, { headers, signal: AbortSignal.timeout(20000) }),
      fetch(`https://api.ahrefs.com/v3/site-explorer/backlinks-stats?target=${encodeURIComponent(domain)}&date=${date}&mode=subdomains`, { headers, signal: AbortSignal.timeout(20000) }),
    ]);
    if (!dr.ok) return { status: "unavailable", data: null, reason: `Ahrefs error ${dr.status}: ${(await dr.text()).slice(0, 160)}` };
    const drJson = (await dr.json()) as { domain_rating?: { domain_rating?: number } };
    const stJson = stats.ok ? ((await stats.json()) as { metrics?: { live?: number; live_refdomains?: number } }) : {};
    await recordUsage(ctx, "ahrefs", "domain_rating");
    return { status: "live", data: { domainRating: drJson.domain_rating?.domain_rating ?? null, referringDomains: stJson.metrics?.live_refdomains ?? null, backlinks: stJson.metrics?.live ?? null } };
  } catch (e) {
    return { status: "unavailable", data: null, reason: (e as Error).message };
  }
}

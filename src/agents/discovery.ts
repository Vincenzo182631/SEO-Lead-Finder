import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { businesses, campaignTargets, contacts, leads, locations, type Business } from "@/db/schema";
import { industryByKey, industryName, SOCIAL_HOSTS } from "@/lib/constants";
import type { Ctx } from "@/lib/integrations";
import { domainOf, normalizeUrl } from "@/integrations/fetcher";
import { googlePlacesSearch, isDirectoryDomain, osmSearch, webSearch, webSearchDiscovery, type RawBusiness, type SearchResult } from "@/integrations/providers";
import { crawlSite, homeOf, type SiteSnapshot } from "@/engine/crawl";
import { formatPhone, normalizeName, normalizePhone } from "@/engine/extract";
import { assessEmailEligibility } from "@/engine/compliance";
import { getOrg, logActivity, setStage } from "@/server/crm";
import { recordRuleExecution, runAgent } from "./llm";

// ───────────────────────── Duplicate detection ─────────────────────────
export async function findDuplicate(orgId: string, raw: { name: string; website?: string | null; phone?: string | null; city?: string | null; source?: string; sourceId?: string }): Promise<{ business: Business; matchedOn: string } | null> {
  const domain = domainOf(raw.website);
  const phone = normalizePhone(raw.phone);
  const name = normalizeName(raw.name);
  const conds = [];
  if (raw.source && raw.sourceId) conds.push(sql`${businesses.sourceIds} ->> ${raw.source} = ${raw.sourceId}`);
  if (domain && !isDirectoryDomain(domain)) conds.push(eq(businesses.domain, domain));
  if (phone) conds.push(eq(businesses.phoneNormalized, phone));
  if (name && raw.city) conds.push(and(eq(businesses.normalizedName, name), sql`lower(${businesses.city}) = ${raw.city.toLowerCase()}`)!);
  if (!conds.length) return null;
  const rows = await db.select().from(businesses).where(and(eq(businesses.organizationId, orgId), or(...conds))).limit(5);
  if (!rows.length) return null;
  const b = rows[0];
  const matchedOn = raw.sourceId && b.sourceIds?.[raw.source ?? ""] === raw.sourceId ? "source id" : domain && b.domain === domain ? "domain" : phone && b.phoneNormalized === phone ? "phone" : "name + city";
  return { business: b, matchedOn };
}

/** A second source for a known business fills gaps instead of creating a new record. */
async function mergeInto(existing: Business, raw: RawBusiness) {
  const patch: Partial<typeof businesses.$inferInsert> = {};
  const site = normalizeUrl(raw.website);
  if (!existing.website && site && !isDirectoryDomain(domainOf(site)!)) { patch.website = site; patch.domain = domainOf(site); }
  if (!existing.phone && raw.phone) { patch.phone = formatPhone(normalizePhone(raw.phone)) ?? raw.phone; patch.phoneNormalized = normalizePhone(raw.phone); }
  if (!existing.address && raw.address) patch.address = raw.address;
  if (!existing.zip && raw.zip) patch.zip = raw.zip;
  if (!existing.gbp && raw.gbp) patch.gbp = raw.gbp;
  if (raw.sourceId && !existing.sourceIds?.[raw.source]) patch.sourceIds = { ...(existing.sourceIds ?? {}), [raw.source]: raw.sourceId };
  if (Object.keys(patch).length) await db.update(businesses).set(patch).where(eq(businesses.id, existing.id));
}

export async function addContactEmail(orgId: string, businessId: string, email: string, domain: string | null, source: string, sourceUrl?: string, extra: { name?: string; position?: string } = {}) {
  const e = email.trim().toLowerCase();
  const [dup] = await db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.businessId, businessId), eq(contacts.email, e))).limit(1);
  if (dup) return;
  const elig = assessEmailEligibility(e, domain, source);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(contacts).where(eq(contacts.businessId, businessId));
  await db.insert(contacts).values({ organizationId: orgId, businessId, email: e, source, sourceUrl, name: extra.name, position: extra.position, isPrimary: n === 0, emailEligibility: elig.eligibility, eligibilityReason: elig.reason });
}

export async function createBusinessAndLead(ctx: Ctx, raw: RawBusiness, opts: { industry: string | null; locationId?: string | null; campaignId?: string | null; targetId?: string | null }): Promise<{ leadId: string; businessId: string } | { duplicateOf: string; matchedOn: string }> {
  const dup = await findDuplicate(ctx.orgId, raw);
  if (dup) { await mergeInto(dup.business, raw); return { duplicateOf: dup.business.id, matchedOn: dup.matchedOn }; }
  let site = normalizeUrl(raw.website);
  const social: Record<string, string> = { ...(raw.social ?? {}) };
  // A Facebook/Yelp page listed as "website" is a profile, not a website.
  if (site && isDirectoryDomain(domainOf(site)!)) {
    const host = domainOf(site)!;
    const key = Object.keys(SOCIAL_HOSTS).find((h) => host === h || host.endsWith(`.${h}`));
    if (key) social[SOCIAL_HOSTS[key]] = site;
    site = null;
  }
  const phoneN = normalizePhone(raw.phone);
  const [biz] = await db.insert(businesses).values({
    organizationId: ctx.orgId, name: raw.name.trim().slice(0, 200), normalizedName: normalizeName(raw.name), website: site, domain: domainOf(site),
    phone: formatPhone(phoneN) ?? raw.phone ?? null, phoneNormalized: phoneN, email: raw.email?.toLowerCase() ?? null, address: raw.address ?? null,
    city: raw.city ?? null, state: raw.state ?? null, zip: raw.zip ?? null, lat: raw.lat ?? null, lng: raw.lng ?? null, locationId: opts.locationId ?? null,
    industry: opts.industry, category: raw.category ?? (opts.industry ? industryName(opts.industry) : null), source: raw.source,
    sourceIds: raw.sourceId ? { [raw.source]: raw.sourceId } : {}, social, gbp: raw.gbp ?? null,
  }).returning();
  const [lead] = await db.insert(leads).values({ organizationId: ctx.orgId, businessId: biz.id, campaignId: opts.campaignId ?? null, targetId: opts.targetId ?? null }).returning({ id: leads.id });
  if (raw.email) await addContactEmail(ctx.orgId, biz.id, raw.email, biz.domain, raw.source);
  await logActivity(ctx.orgId, lead.id, "system", `Discovered via ${sourceLabel(raw.source)}`, { actorType: "agent", actor: "discovery", detail: { source: raw.source } });
  return { leadId: lead.id, businessId: biz.id };
}

export const sourceLabel = (s: string) => ({ google_places: "Google Places", osm: "OpenStreetMap", web_search: "web search", csv_import: "CSV import", manual: "manual entry", seed: "sample data" }[s] ?? s);

// ───────────────────────── Discovery run ─────────────────────────
export interface DiscoveryResult { created: string[]; duplicates: number; sources: Array<{ source: string; available: boolean; found: number; reason?: string }>; requested: number }

export async function runDiscovery(ctx: Ctx, targetId: string): Promise<DiscoveryResult> {
  const started = Date.now();
  const [target] = await db.select().from(campaignTargets).where(and(eq(campaignTargets.id, targetId), eq(campaignTargets.organizationId, ctx.orgId))).limit(1);
  if (!target) throw new Error("Campaign target not found");
  const [loc] = await db.select().from(locations).where(eq(locations.id, target.locationId)).limit(1);
  const geo = { city: loc.city, state: loc.state, lat: loc.lat, lng: loc.lng, zip: target.zip ?? null, radiusKm: target.radiusKm ?? null };
  await db.update(campaignTargets).set({ status: "running", lastRunAt: new Date(), error: null }).where(eq(campaignTargets.id, targetId));

  const want = target.requestedCount;
  // Over-fetch: some candidates will be duplicates of businesses already researched.
  const fetchN = Math.ceil(want * 1.4) + 5;
  const sources: DiscoveryResult["sources"] = [];
  const pool: RawBusiness[] = [];
  let ranking: SearchResult[] = [];

  const g = await googlePlacesSearch(ctx, target.industry, geo, fetchN);
  sources.push({ source: "google_places", available: g.available, found: g.businesses.length, reason: g.reason });
  pool.push(...g.businesses);
  if (pool.length < fetchN) {
    const o = await osmSearch(ctx, target.industry, geo, fetchN);
    sources.push({ source: "osm", available: o.available, found: o.businesses.length, reason: o.reason });
    pool.push(...o.businesses);
  }
  if (pool.length < fetchN) {
    const w = await webSearchDiscovery(ctx, target.industry, geo, fetchN - pool.length);
    sources.push({ source: "web_search", available: w.available, found: w.businesses.length, reason: w.reason });
    pool.push(...w.businesses);
    ranking = w.ranking;
  }

  const created: string[] = [];
  let duplicates = 0;
  for (const raw of pool) {
    if (created.length >= want) break;
    if (!raw.name?.trim()) continue;
    const r = await createBusinessAndLead(ctx, raw, { industry: target.industry, locationId: loc.id, campaignId: target.campaignId, targetId });
    if ("leadId" in r) created.push(r.leadId); else duplicates++;
  }

  // One shared market scan per target: used for search positioning, competitor identification and visibility checks.
  const ind = industryByKey(target.industry);
  const query = `${ind?.search ?? target.industry.replace(/_/g, " ")} in ${loc.city}, ${loc.state}`;
  let scan: Record<string, unknown>;
  if (ranking.length) scan = { query, results: ranking, status: "live", fetchedAt: new Date().toISOString() };
  else {
    const s = await webSearch(ctx, query, { limit: 20 });
    scan = { query, results: s.results, status: s.status, reason: s.reason, fetchedAt: s.fetchedAt };
  }

  const noneAvailable = sources.every((s) => !s.available);
  await db.update(campaignTargets).set({
    status: noneAvailable ? "failed" : "completed", discoveredCount: sql`${campaignTargets.discoveredCount} + ${created.length}`,
    duplicateCount: sql`${campaignTargets.duplicateCount} + ${duplicates}`, marketScan: { ...scan, sources },
    error: noneAvailable ? `No discovery source available: ${sources.map((s) => `${sourceLabel(s.source)} — ${s.reason}`).join(" | ")}` : null,
  }).where(eq(campaignTargets.id, targetId));
  await recordRuleExecution(ctx, "discovery", `${industryName(target.industry)} in ${loc.city}, ${loc.state} (requested ${want})`, { created: created.length, duplicates, sources }, Date.now() - started);
  if (noneAvailable) throw Object.assign(new Error(`No discovery source available. Connect Google Places or Firecrawl under Integrations.`), { retryable: false });
  return { created, duplicates, sources, requested: want };
}

// ───────────────────────── Website verification ─────────────────────────
const Classification = z.object({
  isLocalBusinessSite: z.boolean().describe("True only if this is the business's own website and it operates in the target industry"),
  businessName: z.string().describe("Clean business name as the company itself writes it"),
  reason: z.string(),
});

function nameFromSite(snap: SiteSnapshot, fallback: string): string {
  const home = homeOf(snap);
  const lb = snap.pages.find((p) => p.localBusiness?.name)?.localBusiness?.name;
  if (lb && lb.length < 80) return lb;
  if (home.og.title && home.og.title.length < 60 && !/home|welcome/i.test(home.og.title)) return home.og.title.split(/\s[|\-–—:·]\s/)[0].trim();
  const parts = (home.title ?? "").split(/\s[|\-–—:·]\s/).map((s) => s.trim()).filter(Boolean);
  // The brand is usually the shortest title segment that isn't a generic word.
  const brand = parts.filter((p) => !/^(home|welcome|homepage)$/i.test(p)).sort((a, b) => a.length - b.length)[0];
  return brand && brand.length >= 3 && brand.length < 70 ? brand : fallback;
}

async function enrichFromSite(ctx: Ctx, biz: Business, snap: SiteSnapshot) {
  const pages = snap.pages;
  const phones = [...new Set(pages.flatMap((p) => p.phones))];
  const emails = [...new Set(pages.flatMap((p) => p.emails.map((e) => ({ e, url: p.url }))).map((x) => JSON.stringify(x)))].map((s) => JSON.parse(s) as { e: string; url: string });
  const social = Object.assign({}, ...pages.map((p) => p.social).reverse(), biz.social ?? {});
  const lb = pages.find((p) => p.localBusiness?.address)?.localBusiness;
  const patch: Partial<typeof businesses.$inferInsert> = { social };
  if (!biz.phone && phones[0]) { patch.phone = formatPhone(phones[0]); patch.phoneNormalized = phones[0]; }
  if (!biz.address && lb?.address) patch.address = lb.address;
  const seen = new Set<string>();
  for (const { e, url } of emails.slice(0, 5)) {
    if (seen.has(e)) continue;
    seen.add(e);
    await addContactEmail(ctx.orgId, biz.id, e, biz.domain ?? snap.domain, "website", url);
  }
  if (!biz.email && emails[0]) patch.email = emails[0].e;
  await db.update(businesses).set(patch).where(eq(businesses.id, biz.id));
}

export type VerifyOutcome = { status: "has_website" | "no_website" | "needs_investigation" | "rejected"; detail: string };

export async function verifyWebsite(ctx: Ctx, leadId: string): Promise<VerifyOutcome> {
  const [row] = await db.select({ lead: leads, biz: businesses }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id))
    .where(and(eq(leads.id, leadId), eq(leads.organizationId, ctx.orgId))).limit(1);
  if (!row) throw new Error("Lead not found");
  let biz = row.biz;
  const { settings } = await getOrg(ctx.orgId);
  await setStage(ctx.orgId, leadId, "researching", { actorType: "agent", actor: "discovery" });
  const evidence: Array<Record<string, unknown>> = [{ source: sourceLabel(biz.source), result: biz.website ? `listed website ${biz.website}` : "no website listed" }];

  // No website listed → look for one through a second source before concluding anything.
  if (!biz.website) {
    const q = `"${biz.name}" ${biz.city ?? ""} ${biz.state ?? ""}`.trim();
    const s = await webSearch(ctx, q, { limit: 10 });
    if (s.status === "unavailable") {
      evidence.push({ source: "web search", result: "not checked", reason: s.reason });
      await db.update(businesses).set({ websiteVerification: { status: "single_source", checkedAt: new Date().toISOString(), evidence } }).where(eq(businesses.id, biz.id));
      await db.update(leads).set({ websiteStatus: "needs_investigation" }).where(eq(leads.id, leadId));
      return { status: "needs_investigation", detail: "No website in the listing and no second source was available to confirm." };
    }
    const tokens = normalizeName(biz.name).split(" ").filter((t) => t.length > 2);
    const profiles: Record<string, string> = {};
    let found: string | null = null;
    for (const r of s.results) {
      const socialKey = Object.keys(SOCIAL_HOSTS).find((h) => r.domain === h || r.domain.endsWith(`.${h}`));
      if (socialKey && !profiles[SOCIAL_HOSTS[socialKey]]) profiles[SOCIAL_HOSTS[socialKey]] = r.url;
      if (found || isDirectoryDomain(r.domain)) continue;
      const hay = `${r.domain.replace(/[^a-z0-9]/g, "")} ${normalizeName(r.title)}`;
      const hits = tokens.filter((t) => hay.includes(t)).length;
      if (tokens.length && hits / tokens.length >= 0.6) found = `https://${r.domain}`;
    }
    if (found) {
      // Confirm the candidate really is this business: phone match, or name in the page title.
      const snap = await crawlSite(ctx, found, { cacheDays: settings.limits.auditCacheDays, maxPages: 6 });
      const phones = new Set(snap.pages.flatMap((p) => p.phones));
      const titleHit = snap.reachable && tokens.filter((t) => normalizeName(homeOf(snap).title ?? "").includes(t)).length / (tokens.length || 1) >= 0.6;
      const confirmed = snap.reachable && ((biz.phoneNormalized && phones.has(biz.phoneNormalized)) || titleHit);
      if (confirmed) {
        evidence.push({ source: "web search", result: `found ${found}`, confirmation: biz.phoneNormalized && phones.has(biz.phoneNormalized) ? "phone number matches" : "business name in page title" });
        await db.update(businesses).set({ website: normalizeUrl(found), domain: domainOf(found), social: { ...(biz.social ?? {}), ...profiles } }).where(eq(businesses.id, biz.id));
        biz = { ...biz, website: normalizeUrl(found), domain: domainOf(found) };
      } else evidence.push({ source: "web search", result: `candidate ${found} could not be confirmed as this business` });
    }
    if (!biz.website) {
      evidence.push({ source: "web search", query: q, result: `no own website among ${s.results.length} results`, profilesFound: Object.keys(profiles) });
      await db.update(businesses).set({ social: { ...(biz.social ?? {}), ...profiles }, websiteVerification: { status: "no_website_verified", checkedAt: new Date().toISOString(), sourcesChecked: 2, evidence } }).where(eq(businesses.id, biz.id));
      await db.update(leads).set({ websiteStatus: "no_website" }).where(eq(leads.id, leadId));
      await logActivity(ctx.orgId, leadId, "audit", "No website found (verified with 2 sources)", { actorType: "agent", actor: "discovery", detail: { evidence } });
      return { status: "no_website", detail: "No website found in the listing or in a web search for the business name." };
    }
  }

  const snap = await crawlSite(ctx, biz.website!, { cacheDays: settings.limits.auditCacheDays, maxPages: 6 });
  if (!snap.reachable) {
    evidence.push({ source: "site fetch", result: snap.blockedBy === "robots" ? "robots.txt disallows crawling — not analysed" : `unreachable (${snap.error ?? `HTTP ${snap.status}`})` });
    await db.update(businesses).set({ websiteVerification: { status: snap.blockedBy === "robots" ? "blocked_by_robots" : "unreachable", checkedAt: new Date().toISOString(), evidence } }).where(eq(businesses.id, biz.id));
    await db.update(leads).set({ websiteStatus: "needs_investigation" }).where(eq(leads.id, leadId));
    return { status: "needs_investigation", detail: snap.blockedBy === "robots" ? "Site disallows crawling in robots.txt; respected and not analysed." : `Website did not load (${snap.error ?? `HTTP ${snap.status}`}).` };
  }

  // Web-search candidates are unvetted: confirm they are real local businesses in the industry.
  if (biz.source === "web_search") {
    const home = homeOf(snap);
    const ai = await runAgent(ctx, "discovery", {
      schema: Classification, maxTokens: 1500, inputSummary: `Classify ${snap.domain}`,
      input: `Target: ${industryName(biz.industry)} serving ${biz.city}, ${biz.state}.\n\nCandidate site: ${snap.finalUrl}\nTitle: ${home.title}\nMeta description: ${home.metaDescription}\nH1: ${home.h1.join(" | ")}\nPhones on site: ${home.phones.join(", ") || "none"}\nSchema types: ${home.schemaTypes.join(", ") || "none"}\nSchema business name: ${home.localBusiness?.name ?? "n/a"}\nText sample: ${home.textSample.slice(0, 1500)}`,
    });
    const ind = industryByKey(biz.industry ?? "");
    const stem = (ind?.search ?? "").split(" ")[0].replace(/(ing|ers?|s)$/, "");
    const ruleOk = home.phones.length > 0 && (!stem || `${home.title} ${home.h1.join(" ")} ${home.textSample}`.toLowerCase().includes(stem));
    const ok = ai ? ai.data.isLocalBusinessSite : ruleOk;
    if (!ok) {
      await db.delete(businesses).where(eq(businesses.id, biz.id)); // cascades to the lead
      await db.update(campaignTargets).set({ discoveredCount: sql`greatest(${campaignTargets.discoveredCount} - 1, 0)` }).where(eq(campaignTargets.id, row.lead.targetId ?? "00000000-0000-0000-0000-000000000000"));
      return { status: "rejected", detail: ai?.data.reason ?? "Not a local business website in the target industry (rule-based check)." };
    }
    const clean = (ai?.data.businessName || nameFromSite(snap, biz.name)).slice(0, 200);
    const dup = await findDuplicate(ctx.orgId, { name: clean, city: biz.city, phone: home.phones[0] });
    if (dup && dup.business.id !== biz.id) {
      await db.delete(businesses).where(eq(businesses.id, biz.id));
      return { status: "rejected", detail: `Duplicate of ${dup.business.name} (matched on ${dup.matchedOn}).` };
    }
    await db.update(businesses).set({ name: clean, normalizedName: normalizeName(clean) }).where(eq(businesses.id, biz.id));
  }

  await enrichFromSite(ctx, biz, snap);
  evidence.push({ source: "site fetch", result: `loaded ${snap.finalUrl} (HTTP ${snap.status}${snap.cached ? ", cached" : ""})` });
  await db.update(businesses).set({ websiteVerification: { status: "verified", checkedAt: new Date().toISOString(), finalUrl: snap.finalUrl, evidence } }).where(eq(businesses.id, biz.id));
  return { status: "has_website", detail: `Website verified at ${snap.finalUrl}.` };
}

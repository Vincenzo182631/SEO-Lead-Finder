/**
 * Seeds reference data (US cities) and a development workspace.
 *   npm run db:seed              → cities + demo login (demo@leadengine.local / demo-password)
 *   npm run db:seed -- --sample  → also adds clearly-labelled SAMPLE leads so dashboards are not empty
 */
import { eq, sql } from "drizzle-orm";
import { db, sqlClient } from "./index";
import { businesses, leads, locations, users, memberships } from "./schema";
import { createOrgWithOwner } from "@/server/provision";
import { normalizeName } from "@/engine/extract";
import { leadCategoryFor, DEFAULT_PRICE_BOOK, type ServiceKey } from "@/lib/constants";

interface City { name: string; country: string; adminCode: string; population: number; loc: { coordinates: [number, number] } }

async function seedLocations() {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(locations);
  if (n > 1000) { console.log(`Locations already seeded (${n}).`); return; }
  const mod = await import("all-the-cities");
  const all = ((mod as unknown as { default?: City[] }).default ?? (mod as unknown as City[])) as City[];
  const us = all.filter((c) => c.country === "US" && /^[A-Z]{2}$/.test(c.adminCode));
  // Keep the most populous entry per (state, city).
  const best = new Map<string, City>();
  for (const c of us) { const k = `${c.adminCode}|${c.name}`; if (!best.has(k) || best.get(k)!.population < c.population) best.set(k, c); }
  const rows = [...best.values()].map((c) => ({ state: c.adminCode, city: c.name, lat: c.loc.coordinates[1], lng: c.loc.coordinates[0], population: c.population }));
  for (let i = 0; i < rows.length; i += 1000) await db.insert(locations).values(rows.slice(i, i + 1000)).onConflictDoNothing();
  console.log(`Seeded ${rows.length} US cities (GeoNames via all-the-cities, CC BY 4.0).`);
}

const SAMPLE: Array<[string, string, string, string, string | null, string, number | null, number | null, number | null, number | null, number, ServiceKey]> = [
  // name, city, state, industry, website status, stage, web, seo, aeo, geo, lead score, service
  ["SAMPLE — Sunrise Roofing", "Orlando", "FL", "roofing", "needs_redesign", "qualified", 38, 41, 22, 30, 82, "website_redesign"],
  ["SAMPLE — Lakeside Roof Repair", "Orlando", "FL", "roofing", "no_website", "ready_for_outreach", null, null, null, null, 88, "website_development"],
  ["SAMPLE — Palm City Roofers", "Orlando", "FL", "roofing", "needs_seo", "contacted", 71, 49, 35, 42, 68, "local_seo"],
  ["SAMPLE — Magnolia Dental Care", "Dallas", "TX", "dental", "needs_seo", "interested", 74, 52, 40, 38, 71, "local_seo"],
  ["SAMPLE — Trinity Family Dentistry", "Dallas", "TX", "dental", "strong", "nurture", 88, 84, 70, 72, 34, "seo_geo_aeo"],
  ["SAMPLE — Canyon Legal Group", "Los Angeles", "CA", "law", "technical_issues", "proposal_sent", 60, 44, 31, 36, 77, "technical_seo"],
  ["SAMPLE — Harbor Injury Law", "Los Angeles", "CA", "law", "needs_seo", "won", 76, 55, 44, 40, 73, "seo_geo_aeo"],
  ["SAMPLE — Desert Star Inn", "Las Vegas", "NV", "hotels", "needs_redesign", "follow_up_1", 42, 39, 25, 28, 79, "full_growth"],
];

async function seedSample(orgId: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(businesses).where(eq(businesses.organizationId, orgId));
  if (n > 0) { console.log("Workspace already has businesses — sample leads skipped."); return; }
  for (const [name, city, state, industry, status, stage, web, seo, aeo, geo, score, service] of SAMPLE) {
    const [loc] = await db.select().from(locations).where(sql`${locations.city} = ${city} and ${locations.state} = ${state}`).limit(1);
    const [b] = await db.insert(businesses).values({ organizationId: orgId, name, normalizedName: normalizeName(name), city, state, industry, source: "seed", locationId: loc?.id, website: status === "no_website" ? null : `https://${normalizeName(name).replace(/ /g, "-")}.example`, domain: status === "no_website" ? null : `${normalizeName(name).replace(/ /g, "-")}.example` }).returning({ id: businesses.id });
    await db.insert(leads).values({ organizationId: orgId, businessId: b.id, stageKey: stage, websiteStatus: status, websiteScore: web, seoScore: seo, aeoScore: aeo, geoScore: geo, leadScore: score, leadCategory: leadCategoryFor(score), recommendedService: service, estimatedValueCents: DEFAULT_PRICE_BOOK[service], notes: "Sample record for development. Scores are illustrative, not audit results." });
  }
  console.log(`Seeded ${SAMPLE.length} SAMPLE leads (clearly labelled; delete them before real use).`);
}

async function main() {
  await seedLocations();
  const email = "demo@leadengine.local";
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  let orgId: string;
  if (existing) {
    const [m] = await db.select().from(memberships).where(eq(memberships.userId, existing.id)).limit(1);
    orgId = m.organizationId;
    console.log("Demo workspace already exists.");
  } else {
    orgId = (await createOrgWithOwner({ orgName: "Demo Agency", name: "Demo Owner", email, password: "demo-password" })).orgId;
    console.log(`Created demo workspace. Login: ${email} / demo-password`);
  }
  if (process.argv.includes("--sample")) await seedSample(orgId);
  await sqlClient.end();
}
main().catch((e) => { console.error(e); process.exit(1); });

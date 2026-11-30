import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { STRONG_SITE, WEAK_SITE, makeLocation, makeOrg, resetDb } from "./helpers";

// ── No test touches the network: every provider is replaced with a fixture. ──
const sites: Record<string, string> = { "sunriseroofing.test": WEAK_SITE, "apexroofing.test": STRONG_SITE };
const sent: Array<{ to: string; subject: string; text: string; unsubscribeUrl?: string }> = [];

vi.mock("@/integrations/fetcher", async (orig) => {
  const real = await orig<typeof import("@/integrations/fetcher")>();
  return {
    ...real,
    getRobots: async () => ({ at: Date.now(), robots: null, raw: null, status: 404 }),
    isAllowedByRobots: async () => true,
    checkLink: async (url: string) => ({ url, status: 200 }),
    fetchPage: async (_ctx: unknown, url: string) => {
      const host = new URL(url).hostname.replace(/^www\./, "");
      const html = sites[host];
      const base = { url, finalUrl: url, headers: {}, ttfbMs: 200, totalMs: 300, via: "direct" as const };
      return html ? { ...base, status: 200, ok: true, html, bytes: html.length } : { ...base, status: 0, ok: false, html: "", bytes: 0, blockedBy: "network" as const, error: "ENOTFOUND" };
    },
  };
});

vi.mock("@/integrations/providers", async (orig) => {
  const real = await orig<typeof import("@/integrations/providers")>();
  return {
    ...real,
    googlePlacesSearch: async () => ({
      available: true,
      businesses: [
        { name: "Sunrise Roofing", website: "http://sunriseroofing.test/", phone: "(407) 555-0142", address: "12 Lake St, Orlando, FL 32801", city: "Orlando", state: "FL", zip: "32801", source: "google_places", sourceId: "p1", gbp: { placeId: "p1", rating: 4.1, reviewCount: 18, businessStatus: "OPERATIONAL", hasHours: true } },
        { name: "Apex Roofing", website: "https://apexroofing.test/", phone: "(407) 555-0199", city: "Orlando", state: "FL", source: "google_places", sourceId: "p2", gbp: { placeId: "p2", rating: 4.9, reviewCount: 212, businessStatus: "OPERATIONAL", hasHours: true } },
        { name: "Hilltop Roof Repair", website: null, phone: "(407) 555-0177", email: "hilltoproofrepair@gmail.com", city: "Orlando", state: "FL", source: "google_places", sourceId: "p3", gbp: { placeId: "p3", rating: 4.6, reviewCount: 9, businessStatus: "OPERATIONAL", hasHours: false } },
        // Same business again under a slightly different name → must be caught by phone match.
        { name: "Sunrise Roofing LLC", website: null, phone: "407-555-0142", city: "Orlando", state: "FL", source: "google_places", sourceId: "p4" },
      ],
    }),
    osmSearch: async () => ({ available: false, businesses: [], reason: "mocked off" }),
    webSearchDiscovery: async () => ({ available: false, businesses: [], reason: "mocked off", ranking: [] }),
    webSearch: async (_ctx: unknown, query: string) => {
      if (query.includes("Hilltop")) return { status: "live" as const, results: [{ url: "https://www.yelp.com/biz/hilltop", title: "Hilltop Roof Repair - Yelp", description: "", position: 1, domain: "yelp.com" }, { url: "https://facebook.com/hilltoproof", title: "Hilltop Roof Repair | Facebook", description: "", position: 2, domain: "facebook.com" }] };
      if (query.startsWith("roofing company in")) return { status: "live" as const, results: [{ url: "https://apexroofing.test/", title: "Apex Roofing | Orlando", description: "", position: 1, domain: "apexroofing.test" }, { url: "https://www.yelp.com/search", title: "Best roofers", description: "", position: 2, domain: "yelp.com" }] };
      return { status: "live" as const, results: [] };
    },
    pageSpeed: async () => ({ status: "unavailable" as const, data: null, reason: "mocked off" }),
    ahrefsMetrics: async () => ({ status: "unavailable" as const, data: null, reason: "mocked off" }),
  };
});

vi.mock("@/integrations/email", async (orig) => {
  const real = await orig<typeof import("@/integrations/email")>();
  return {
    ...real,
    sendEmail: async (_a: unknown, m: { to: string; subject: string; text: string; unsubscribeUrl?: string }) => { sent.push(m); return { providerMessageId: `prov-${sent.length}`, rfcMessageId: `<msg-${sent.length}@test>` }; },
    fetchInbound: async () => ({ supported: false, messages: [] }),
  };
});

const { db } = await import("@/db");
const S = await import("@/db/schema");
const { createCampaign, launchCampaign, estimateCost } = await import("@/queue/workflow");
const { drain } = await import("@/queue/worker");
const { enqueue } = await import("@/queue/queue");
const { handleInbound, sendMessage, tickOutreach, classifyByRules } = await import("@/agents/outreach");
const { assessEmailEligibility, isSuppressed, suppress } = await import("@/engine/compliance");
const { findDuplicate } = await import("@/agents/discovery");
const { setStage } = await import("@/server/crm");
const { parseByRules } = await import("@/agents/orchestrator");
const { DEFAULT_SETTINGS } = await import("@/lib/constants");

async function drainAll() {
  let n = 0;
  for (let i = 0; i < 20; i++) { const k = await drain({ concurrency: 3 }); n += k; if (!k) break; }
  // A task waiting on a retry would silently truncate the pipeline — surface it instead.
  const stuck = await db.select({ type: S.agentTasks.type, error: S.agentTasks.error }).from(S.agentTasks).innerJoin(S.organizations, eq(S.agentTasks.organizationId, S.organizations.id)).where(and(eq(S.agentTasks.status, "queued"), eq(S.organizations.paused, false)));
  const failed = stuck.filter((t) => t.error);
  if (failed.length) throw new Error(`Tasks awaiting retry: ${JSON.stringify(failed)}`);
  return n;
}
const leadByName = async (orgId: string, name: string) => (await db.select({ lead: S.leads, biz: S.businesses }).from(S.leads).innerJoin(S.businesses, eq(S.leads.businessId, S.businesses.id)).where(and(eq(S.leads.organizationId, orgId), eq(S.businesses.name, name))))[0];

async function runCampaign() {
  const org = await makeOrg();
  const loc = await makeLocation();
  const c = await createCampaign(org.orgId, org.userId, { locationIds: [loc.id], industries: ["roofing"], leadsPerTarget: 10 });
  await launchCampaign(org.orgId, c.campaignId, org.userId);
  await drainAll();
  return { ...org, campaignId: c.campaignId, estimate: c.estimate };
}

async function readyToSend(orgId: string) {
  await db.update(S.organizations).set({ settings: { ...DEFAULT_SETTINGS, sender: { name: "Olivia Owner", postalAddress: "1 Agency Way, Orlando, FL 32801" }, branding: { companyName: "Test Agency", accentColor: "#4f46e5" } } as unknown as Record<string, unknown> }).where(eq(S.organizations.id, orgId));
  await db.insert(S.emailAccounts).values({ organizationId: orgId, provider: "smtp", label: "Test", fromName: "Olivia Owner", fromEmail: "olivia@agency.test", status: "connected", isDefault: true, minSecondsBetweenSends: 0, dailyLimit: 50 });
}

describe("first end-to-end workflow (Orlando roofing)", () => {
  let ctx: Awaited<ReturnType<typeof runCampaign>>;
  beforeAll(async () => { await resetDb(); sent.length = 0; ctx = await runCampaign(); });

  it("gives a cost estimate before launch", () => {
    expect(ctx.estimate.leads).toBe(10);
    expect(ctx.estimate.lines.some((l) => /not connected/i.test(l.note))).toBe(true); // rule-based mode costs nothing for AI
    expect(ctx.estimate.assumptions.length).toBeGreaterThan(0);
  });

  it("discovers businesses and prevents duplicate leads", async () => {
    const rows = await db.select().from(S.businesses).where(eq(S.businesses.organizationId, ctx.orgId));
    expect(rows.map((r) => r.name).sort()).toEqual(["Apex Roofing", "Hilltop Roof Repair", "Sunrise Roofing"]);
    const [t] = await db.select().from(S.campaignTargets).where(eq(S.campaignTargets.campaignId, ctx.campaignId));
    expect(t.status).toBe("completed");
    expect(t.discoveredCount).toBe(3);
    expect(t.duplicateCount).toBe(1);
    expect((await findDuplicate(ctx.orgId, { name: "Totally Different", website: "https://www.apexroofing.test/contact" }))?.matchedOn).toBe("domain");
  });

  it("verifies 'no website' through a second source before concluding", async () => {
    const { lead, biz } = await leadByName(ctx.orgId, "Hilltop Roof Repair");
    expect(lead.websiteStatus).toBe("no_website");
    const v = biz.websiteVerification as { status: string; sourcesChecked: number; evidence: unknown[] };
    expect(v.status).toBe("no_website_verified");
    expect(v.sourcesChecked).toBe(2);
    expect(v.evidence.length).toBeGreaterThanOrEqual(2);
    expect(biz.social).toMatchObject({ yelp: expect.any(String), facebook: expect.any(String) });
    expect(lead.recommendedService).toBe("website_development");
  });

  it("audits websites, SEO and AEO/GEO and stores evidence-backed findings", async () => {
    const { lead, biz } = await leadByName(ctx.orgId, "Sunrise Roofing");
    expect(lead.websiteStatus).toBe("needs_redesign");
    expect(lead.websiteScore).toBeLessThan(50);
    expect(lead.seoScore).not.toBeNull();
    expect(lead.aeoScore).not.toBeNull();
    const [seo] = await db.select().from(S.seoAudits).where(eq(S.seoAudits.businessId, biz.id));
    expect(seo.generatedBy).toBe("rules");
    expect((seo.dataSources as Record<string, { status: string }>).backlinks.status).toBe("unavailable");
    expect(seo.offPageScore).toBeNull();
    const [aeo] = await db.select().from(S.aeoGeoAudits).where(eq(S.aeoGeoAudits.businessId, biz.id));
    const platforms = (aeo.findings as { platforms: Array<{ platform: string; status: string }> }).platforms;
    expect(platforms.filter((p) => p.platform !== "Web search index (Firecrawl)").every((p) => p.status === "not_tested")).toBe(true);
    expect((await db.select().from(S.keywords).where(eq(S.keywords.businessId, biz.id))).every((k) => k.searchVolume === null && k.dataStatus === "unavailable")).toBe(true);
  });

  it("researches competitors and scores every lead with an explanation", async () => {
    const { lead, biz } = await leadByName(ctx.orgId, "Sunrise Roofing");
    const [comp] = await db.select().from(S.competitorAnalyses).where(eq(S.competitorAnalyses.businessId, biz.id));
    expect((comp.competitors as Array<{ domain: string }>).map((c) => c.domain)).toContain("apexroofing.test");
    expect(comp.score).toBeGreaterThan(0); // competitors are ahead
    expect(lead.leadScore).toBeGreaterThanOrEqual(60);
    const q = lead.qualification as { factors: unknown[]; explanation: string; estimatedValueBasis: string };
    expect(q.factors).toHaveLength(8);
    expect(q.explanation).toMatch(/Scored \d+\/100/);
    expect(q.estimatedValueBasis).toMatch(/not an estimate of this prospect's budget/);
    const strong = await leadByName(ctx.orgId, "Apex Roofing");
    expect(strong.lead.leadScore!).toBeLessThan(lead.leadScore!);
    expect(strong.lead.stageKey).toBe("nurture");
  });

  it("runs the sales review and saves a personalised email as a draft, never sending without approval", async () => {
    const { lead } = await leadByName(ctx.orgId, "Sunrise Roofing");
    expect(lead.stageKey).toBe("email_drafted");
    expect(lead.salesStrategy).toMatchObject({ generatedBy: "rules", recommendedService: expect.any(String) });
    const [review] = await db.select().from(S.agentReviews).where(eq(S.agentReviews.leadId, lead.id));
    expect(review.status).toBe("approved");
    const [msg] = await db.select().from(S.emailMessages).where(eq(S.emailMessages.leadId, lead.id));
    expect(msg.status).toBe("draft");
    expect(msg.generatedBy).toBe("template");
    expect(msg.body).toContain("Sunrise Roofing");
    expect(msg.body).not.toMatch(/guarantee|first page|#1/i);
    const v = msg.variants as { altSubjects: string[]; followUp: { body: string }; finalFollowUp: { body: string }; observations: Array<{ id: string; evidence: string }>; eligibility: string };
    expect(v.altSubjects.length).toBeGreaterThanOrEqual(3);
    expect(v.followUp.body && v.finalFollowUp.body).toBeTruthy();
    expect(v.observations.length).toBeGreaterThan(0); // every claim maps to recorded evidence
    expect(v.eligibility).toBe("eligible");
    expect(sent).toHaveLength(0);
  });

  it("holds free-mail contacts for eligibility review", async () => {
    const { biz } = await leadByName(ctx.orgId, "Hilltop Roof Repair");
    const [c] = await db.select().from(S.contacts).where(eq(S.contacts.businessId, biz.id));
    expect(c.emailEligibility).toBe("needs_review");
  });

  it("blocks sending until sender identity and postal address are set, then sends with a compliant footer", async () => {
    const { lead } = await leadByName(ctx.orgId, "Sunrise Roofing");
    const [msg] = await db.select().from(S.emailMessages).where(eq(S.emailMessages.leadId, lead.id));
    await db.insert(S.emailAccounts).values({ organizationId: ctx.orgId, provider: "smtp", label: "Early", fromName: "O", fromEmail: "o@agency.test", status: "connected", minSecondsBetweenSends: 0 });
    await db.update(S.emailMessages).set({ status: "approved" }).where(eq(S.emailMessages.id, msg.id));
    const blocked = await sendMessage({ orgId: ctx.orgId }, msg.id);
    expect(blocked).toMatchObject({ sent: false });
    expect((blocked as { reason: string }).reason).toMatch(/CAN-SPAM|postal address/);
    expect(sent).toHaveLength(0);

    await db.delete(S.emailAccounts).where(eq(S.emailAccounts.organizationId, ctx.orgId));
    await readyToSend(ctx.orgId);
    await db.update(S.emailMessages).set({ status: "approved", error: null }).where(eq(S.emailMessages.id, msg.id));
    expect(await sendMessage({ orgId: ctx.orgId }, msg.id)).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("info@sunriseroofing.test");
    expect(sent[0].text).toContain("1 Agency Way, Orlando, FL 32801");
    expect(sent[0].text).toMatch(/opt out here: http.*\/unsubscribe\//);
    expect(sent[0].unsubscribeUrl).toMatch(/\/unsubscribe\//);
    // Sending twice is impossible.
    expect(await sendMessage({ orgId: ctx.orgId }, msg.id)).toMatchObject({ sent: false, permanent: true });
    expect(sent).toHaveLength(1);
  });

  it("tracks the send in the CRM and schedules the follow-up sequence", async () => {
    const { lead } = await leadByName(ctx.orgId, "Sunrise Roofing");
    expect(lead.stageKey).toBe("contacted");
    expect(lead.emailStatus).toBe("sent");
    expect(lead.lastContactAt).not.toBeNull();
    const fus = await db.select().from(S.followUps).where(eq(S.followUps.leadId, lead.id));
    expect(fus.map((f) => f.step).sort()).toEqual(["final", "follow_up_1", "insight"]);
    expect(lead.nextFollowUpAt).not.toBeNull();
    const acts = await db.select().from(S.activities).where(eq(S.activities.leadId, lead.id));
    expect(acts.some((a) => a.type === "email_sent")).toBe(true);
  });

  it("drafts a due follow-up for approval instead of sending it", async () => {
    const { lead } = await leadByName(ctx.orgId, "Sunrise Roofing");
    await db.update(S.followUps).set({ dueAt: new Date(Date.now() - 1000) }).where(and(eq(S.followUps.leadId, lead.id), eq(S.followUps.step, "follow_up_1")));
    await tickOutreach(ctx.orgId);
    await drainAll();
    const msgs = await db.select().from(S.emailMessages).where(and(eq(S.emailMessages.leadId, lead.id), eq(S.emailMessages.step, "follow_up_1")));
    expect(msgs).toHaveLength(1);
    expect(msgs[0].status).toBe("draft");
    expect(sent).toHaveLength(1);
  });

  it("analyses a positive reply, moves the lead to Interested and stops the sequence", async () => {
    const { lead } = await leadByName(ctx.orgId, "Sunrise Roofing");
    const [thread] = await db.select().from(S.emailThreads).where(eq(S.emailThreads.leadId, lead.id));
    const r = await handleInbound({ orgId: ctx.orgId }, thread.id, { from: thread.toEmail, subject: "Re: hello", text: "Sure, sounds good. Can you call me tomorrow?" });
    expect(r?.intent).toBe("positive");
    const after = await leadByName(ctx.orgId, "Sunrise Roofing");
    expect(after.lead.stageKey).toBe("interested");
    expect(after.lead.emailStatus).toBe("replied");
    const fus = await db.select().from(S.followUps).where(eq(S.followUps.leadId, lead.id));
    expect(fus.every((f) => f.status === "cancelled")).toBe(true);
    const pending = await db.select().from(S.emailMessages).where(and(eq(S.emailMessages.leadId, lead.id), eq(S.emailMessages.step, "follow_up_1")));
    expect(pending[0].status).toBe("cancelled");
    expect((await db.select().from(S.tasks).where(eq(S.tasks.leadId, lead.id))).some((t) => /Reply to/.test(t.title))).toBe(true);
  });
});

describe("compliance safeguards", () => {
  beforeEach(async () => { await resetDb(); sent.length = 0; });

  it("honours an unsubscribe reply immediately and permanently", async () => {
    const ctx = await runCampaign();
    await readyToSend(ctx.orgId);
    const { lead } = await leadByName(ctx.orgId, "Sunrise Roofing");
    const [msg] = await db.select().from(S.emailMessages).where(eq(S.emailMessages.leadId, lead.id));
    await db.update(S.emailMessages).set({ status: "approved" }).where(eq(S.emailMessages.id, msg.id));
    await sendMessage({ orgId: ctx.orgId }, msg.id);
    const [thread] = await db.select().from(S.emailThreads).where(eq(S.emailThreads.leadId, lead.id));

    const r = await handleInbound({ orgId: ctx.orgId }, thread.id, { from: thread.toEmail, subject: "Re:", text: "Please remove me from your list." });
    expect(r?.intent).toBe("unsubscribe");
    expect((await isSuppressed(ctx.orgId, thread.toEmail)).suppressed).toBe(true);
    const after = await leadByName(ctx.orgId, "Sunrise Roofing");
    expect(after.lead.stageKey).toBe("do_not_contact");
    expect((await db.select().from(S.followUps).where(eq(S.followUps.leadId, lead.id))).every((f) => f.status === "cancelled")).toBe(true);

    // Even a manually approved message can no longer be sent to this address.
    const [extra] = await db.insert(S.emailMessages).values({ organizationId: ctx.orgId, threadId: thread.id, leadId: lead.id, step: "manual", subject: "x", body: "y", status: "approved" }).returning();
    const res = await sendMessage({ orgId: ctx.orgId }, extra.id);
    expect(res.sent).toBe(false);
    expect(sent).toHaveLength(1);
    // Automation cannot move a Do-Not-Contact lead back into the pipeline.
    expect(await setStage(ctx.orgId, lead.id, "contacted")).toBe(false);
  });

  it("stops everything when the team is paused and enforces the daily limit", async () => {
    const ctx = await runCampaign();
    await readyToSend(ctx.orgId);
    const { lead } = await leadByName(ctx.orgId, "Sunrise Roofing");
    const [msg] = await db.select().from(S.emailMessages).where(eq(S.emailMessages.leadId, lead.id));
    await db.update(S.emailMessages).set({ status: "approved" }).where(eq(S.emailMessages.id, msg.id));

    await db.update(S.organizations).set({ paused: true }).where(eq(S.organizations.id, ctx.orgId));
    await enqueue({ orgId: ctx.orgId, agentKey: "email", type: "send_email", title: "send", leadId: lead.id, payload: { messageId: msg.id } });
    expect(await drainAll()).toBe(0); // paused organisations' tasks are never claimed
    expect(sent).toHaveLength(0);

    await db.update(S.organizations).set({ paused: false }).where(eq(S.organizations.id, ctx.orgId));
    await db.update(S.emailAccounts).set({ dailyLimit: 0 }).where(eq(S.emailAccounts.organizationId, ctx.orgId));
    const res = await sendMessage({ orgId: ctx.orgId }, msg.id);
    expect(res).toMatchObject({ sent: false });
    expect((res as { reason: string; retryAt?: Date }).reason).toMatch(/Daily sending limit/);
    expect((res as { retryAt?: Date }).retryAt).toBeInstanceOf(Date);
    expect(sent).toHaveLength(0);
  });

  it("isolates tenants: one workspace's suppression and leads never leak into another", async () => {
    const a = await makeOrg("A"), b = await makeOrg("B");
    await suppress(a.orgId, "owner@shop.test", "manual");
    expect((await isSuppressed(a.orgId, "owner@shop.test")).suppressed).toBe(true);
    expect((await isSuppressed(b.orgId, "owner@shop.test")).suppressed).toBe(false);
    await suppress(a.orgId, "blocked.test", "manual");
    expect((await isSuppressed(a.orgId, "anyone@blocked.test")).suppressed).toBe(true);
  });

  it("classifies contact eligibility conservatively", () => {
    expect(assessEmailEligibility("info@acme.test", "acme.test", "website").eligibility).toBe("eligible");
    expect(assessEmailEligibility("joe@gmail.com", "acme.test", "website").eligibility).toBe("needs_review");
    expect(assessEmailEligibility("noreply@acme.test", "acme.test", "website").eligibility).toBe("ineligible");
    expect(assessEmailEligibility("info@acme.test", "acme.test", "scraped_list").eligibility).toBe("needs_review");
    expect(assessEmailEligibility("not-an-email", "acme.test", "website").eligibility).toBe("ineligible");
  });

  it("classifies replies by rule so opt-outs never depend on AI", () => {
    expect(classifyByRules("Re:", "STOP emailing me").intent).toBe("unsubscribe");
    expect(classifyByRules("Re:", "Not interested, thanks").intent).toBe("not_interested");
    expect(classifyByRules("Re:", "How much do you charge for this?").intent).toBe("pricing_request");
    expect(classifyByRules("Re:", "Can you send more details?").intent).toBe("info_request");
    expect(classifyByRules("Automatic reply", "I am out of the office until Monday").intent).toBe("out_of_office");
    expect(classifyByRules("Undeliverable: hello", "Delivery has failed", "mailer-daemon@x.test").intent).toBe("bounce");
    expect(classifyByRules("Re:", "Please check back in next month after our busy season").intent).toBe("contact_later");
  });
});

describe("command parsing (rule-based fallback)", () => {
  beforeAll(async () => { await resetDb(); await makeLocation("Orlando", "FL"); await makeLocation("Dallas", "TX"); });
  it("understands discovery commands", async () => {
    const c = await parseByRules("Find 500 roofing companies in Florida that have outdated websites.");
    expect(c).toMatchObject({ intent: "discover", count: 500, industries: ["roofing"], states: ["FL"], websiteStatus: ["needs_redesign"] });
    const d = await parseByRules("Find dental clinics in Dallas that have websites but poor local SEO");
    expect(d.intent).toBe("discover");
    expect(d.cities).toEqual([{ city: "Dallas", state: "TX" }]);
    expect(d.industries).toEqual(["dental"]);
  });
  it("understands analysis, outreach and reporting commands", async () => {
    expect(await parseByRules("Re-analyze all leads with an SEO score below 50.")).toMatchObject({ intent: "reanalyze", seoScoreBelow: 50 });
    expect((await parseByRules("Prepare personalized emails for all qualified leads in Orlando")).intent).toBe("draft_emails");
    expect((await parseByRules("Show me the leads that need follow-up today.")).intent).toBe("followups_due");
    expect((await parseByRules("Which cities have the highest concentration of potential SEO clients?")).intent).toBe("city_ranking");
    expect((await parseByRules("Pause all agents")).intent).toBe("pause_team");
  });
});

import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { agentMessages, agentReviews, contacts, emailMessages, emailThreads, leads, tasks, type Contact } from "@/db/schema";
import { SERVICES, WEBSITE_STATUSES, industryName, type ServiceKey, type WebsiteStatus } from "@/lib/constants";
import { randomToken } from "@/lib/crypto";
import type { Ctx } from "@/lib/integrations";
import { issuesOf, type Check } from "@/engine/audits";
import { isSuppressed } from "@/engine/compliance";
import { getOrg, logActivity, setStage } from "@/server/crm";
import { latestAudits, loadLead, type CompetitorRow } from "./intelligence";
import { recordRuleExecution, runAgent } from "./llm";

// ───────────────────────── Dossier ─────────────────────────
export interface Observation { id: string; source: string; severity: string; status: "fail" | "warn"; finding: string; evidence: string; plain: string }

/** Owner-friendly phrasing for the findings most often used in outreach. */
const PLAIN: Record<string, string> = {
  "mobile.viewport": "the site isn't set up to resize on phones",
  "mobile.tap_to_call": "the phone number isn't tappable on mobile",
  "sec.https": "the site still loads without the secure padlock (no HTTPS)",
  "cro.cta": "there's no clear button asking visitors to request a quote or get in touch",
  "cro.form": "there's no contact or quote form, so visitors can only call",
  "trust.reviews": "customer reviews aren't shown anywhere on the site",
  "ux.core_pages": "some basic pages (services, about or contact) are missing",
  "ux.broken_links": "a few links on the site lead to error pages",
  "design.outdated_markup": "the site is built on fairly dated code",
  "design.copyright": "the footer still shows an old copyright year",
  "content.depth": "the homepage has very little text describing what you do",
  "onpage.title": "the page title that shows in Google doesn't describe the business well",
  "onpage.meta_desc": "pages are missing the short description Google shows under the link",
  "onpage.keyword": "the homepage headline doesn't mention the main service",
  "onpage.intent": "there aren't separate pages for each service",
  "local.keyword": "the homepage title doesn't mention the city",
  "local.pages": "there are no pages for the specific areas you serve",
  "local.schema": "the site doesn't carry the business-details markup search engines read",
  "local.nap": "the phone or address details aren't consistent",
  "local.competition": "the site didn't show up in a sample search for your service and city",
  "tech.sitemap": "there's no sitemap for search engines",
  "tech.schema": "there's no structured data on the site",
  "tech.indexable": "the site is currently telling search engines not to index it",
  "aeo.faq": "there's no FAQ content answering common customer questions",
  "aeo.questions": "the site doesn't directly answer the questions customers typically ask",
  "aeo.schema": "the site lacks the markup that helps AI tools and search engines pull answers from it",
  "geo.entity": "key business details aren't stated in a way AI search tools can reliably read",
  "aeo.commercial": "service pages don't cover cost, process or timing",
};

export interface Dossier {
  lead: Awaited<ReturnType<typeof loadLead>>["lead"];
  biz: Awaited<ReturnType<typeof loadLead>>["biz"];
  observations: Observation[];
  summaries: { website: string | null; seo: string | null; aeoGeo: string | null; competitors: string | null };
  competitors: CompetitorRow[];
  competitorGaps: string[];
  contacts: Contact[];
  json: Record<string, unknown>;
}

export async function buildDossier(ctx: Ctx, leadId: string): Promise<Dossier> {
  const { lead, biz } = await loadLead(ctx, leadId);
  const a = await latestAudits(biz.id);
  const obs: Observation[] = [];
  const push = (prefix: string, source: string, checks: Check[] | undefined, n: number) => {
    for (const c of issuesOf(checks ?? []).slice(0, n)) obs.push({ id: `${prefix}:${c.id}`, source, severity: c.severity, status: c.status === "fail" ? "fail" : "warn", finding: c.label, evidence: c.evidence, plain: PLAIN[c.id] ?? c.evidence });
  };
  if (lead.websiteStatus === "no_website") {
    obs.push({ id: "web:no_website", source: "Website", severity: "critical", status: "fail", finding: "No website", evidence: "No website was found in the business listing or in a follow-up web search for the business name.", plain: "we couldn't find a website for the business" });
  }
  push("web", "Website", (a.web?.findings as { checks?: Check[] } | null)?.checks, 8);
  push("seo", "SEO", (a.seo?.findings as { checks?: Check[] } | null)?.checks, 10);
  push("aeo", "AEO/GEO", (a.aeo?.findings as { checks?: Check[] } | null)?.checks, 6);
  const compFindings = (a.comp?.findings ?? {}) as { gaps?: string[] };
  (compFindings.gaps ?? []).forEach((g, i) => obs.push({ id: `comp:gap_${i + 1}`, source: "Competitors", severity: "medium", status: "fail", finding: "Competitor gap", evidence: g, plain: g.charAt(0).toLowerCase() + g.slice(1) }));
  const competitors = ((a.comp?.competitors ?? []) as unknown as CompetitorRow[]).filter((c) => c.status === "analyzed");
  const contactRows = await db.select().from(contacts).where(eq(contacts.businessId, biz.id));
  const q = lead.qualification as Record<string, unknown> | null;

  return {
    lead, biz, observations: obs, competitors, competitorGaps: compFindings.gaps ?? [], contacts: contactRows,
    summaries: { website: a.web?.summary ?? null, seo: a.seo?.summary ?? null, aeoGeo: a.aeo?.summary ?? null, competitors: a.comp?.summary ?? null },
    json: {
      business: { name: biz.name, industry: industryName(biz.industry), city: biz.city, state: biz.state, website: biz.website ?? "none found", websiteStatus: lead.websiteStatus ? WEBSITE_STATUSES[lead.websiteStatus as WebsiteStatus] : "unknown", googleReviews: (biz.gbp as { reviewCount?: number } | null)?.reviewCount ?? "unavailable" },
      scores: { lead: lead.leadScore, website: lead.websiteScore ?? "n/a", seo: lead.seoScore ?? "n/a", aeo: lead.aeoScore ?? "n/a", geo: lead.geoScore ?? "n/a" },
      qualification: q ? { mainProblem: q.mainProblem, opportunity: q.mostValuableOpportunity, recommendedService: SERVICES[(q.recommendedService as ServiceKey) ?? "local_seo"], salesAngle: q.salesAngle } : null,
      agentSummaries: { website: a.web?.summary ?? "unavailable", seo: a.seo?.summary ?? "unavailable", aeoGeo: a.aeo?.summary ?? "unavailable", competitors: a.comp?.summary ?? "unavailable" },
      observations: obs.map((o) => ({ id: o.id, source: o.source, severity: o.severity, status: o.status === "fail" ? "confirmed problem" : "partial / minor — do not overstate", finding: o.finding, evidence: o.evidence })),
      competitors: competitors.map((c) => ({ name: c.name, websiteScore: c.websiteScore, seoScore: c.seoScore, searchPosition: c.searchPosition })),
    },
  };
}

// ═════════════════════════ Agent 7 — Sales strategy + multi-agent review ═════════════════════════
const serviceKeys = Object.keys(SERVICES) as [ServiceKey, ...ServiceKey[]];
const StrategyReport = z.object({
  biggestProblem: z.string(),
  whyItMatters: z.string().describe("Why the business owner should care"),
  commercialImpact: z.string().describe("Qualitative commercial impact; no invented numbers"),
  recommendedService: z.enum(serviceKeys),
  whyRelevant: z.string().describe("What makes our offer relevant to this business specifically"),
  avoidPitching: z.array(z.string()),
  openingMessage: z.string().describe("Best one- or two-sentence opening for outreach"),
  evidence: z.array(z.object({ id: z.string().describe("observation id"), point: z.string() })),
});
export type StrategyReportT = z.infer<typeof StrategyReport>;
const Challenge = z.object({
  agrees: z.boolean(),
  challenge: z.string().describe("The strongest objection or refinement, in 2–4 sentences. If you agree, say what should be emphasised."),
  evidenceIds: z.array(z.string()),
});
const Decision = z.object({
  approved: z.boolean(),
  finalRecommendation: z.string().describe("One sentence: what to pitch"),
  reasoningSummary: z.string().describe("Short summary of how the disagreement was resolved"),
  requestedChanges: z.string().describe("Empty string when approved"),
});

async function say(ctx: Ctx, leadId: string, reviewId: string, from: string, to: string | null, kind: string, round: number, content: string, evidence?: unknown[]) {
  await db.insert(agentMessages).values({ organizationId: ctx.orgId, leadId, reviewId, fromAgent: from, toAgent: to, kind, round, content, evidence: evidence ?? null });
}

export async function runStrategyReview(ctx: Ctx, leadId: string): Promise<{ service: string; rounds: number; generatedBy: string }> {
  const started = Date.now();
  const d = await buildDossier(ctx, leadId);
  const { settings } = await getOrg(ctx.orgId);
  const maxRounds = Math.max(1, Math.min(3, settings.limits.maxReviewRounds));
  const known = new Set(d.observations.map((o) => o.id));
  const [review] = await db.insert(agentReviews).values({ organizationId: ctx.orgId, leadId, maxRounds }).returning();
  const input = JSON.stringify(d.json);
  const q = (d.lead.qualification ?? {}) as Record<string, any>;

  // 1 — Initial analysis
  const first = (await runAgent(ctx, "strategy", { schema: StrategyReport, input: `Produce the sales intelligence report for this lead.\n\n${input}`, inputSummary: `Strategy for ${d.biz.name}` }))?.data ?? null;

  if (!first) {
    // Rule-based report when AI is unavailable: assembled from verified findings only.
    const top = [...d.observations].sort((a, b) => (a.status === b.status ? 0 : a.status === "fail" ? -1 : 1)).slice(0, 3);
    const service = (d.lead.recommendedService as ServiceKey) ?? "local_seo";
    const report: StrategyReportT = {
      biggestProblem: top[0] ? `${top[0].finding}: ${top[0].evidence}` : q.mainProblem ?? "Not enough data to identify a single biggest problem.",
      whyItMatters: top[0] ? `For a local ${industryName(d.biz.industry).toLowerCase().replace(/s$/, "")} business, ${top[0].plain} makes it harder for customers to find and contact the business.` : "Insufficient data.",
      commercialImpact: "Not quantified — no traffic, revenue or conversion data is available for this business.",
      recommendedService: service, whyRelevant: `The audit found ${d.observations.length} verifiable issues that ${SERVICES[service]} directly addresses.`,
      avoidPitching: d.lead.websiteStatus === "no_website" ? ["Technical SEO or AEO/GEO before a website exists"] : [],
      openingMessage: top[0]?.status === "fail" && (PLAIN[top[0].id.split(":")[1]] || top[0].id === "web:no_website") ? `I was looking at ${d.biz.name} online and noticed ${top[0].plain}.` : `I was looking at ${d.biz.name} online and had a quick question.`,
      evidence: top.map((o) => ({ id: o.id, point: o.evidence })),
    };
    await say(ctx, leadId, review.id, "strategy", null, "finding", 0, `Rule-based report (AI not connected): ${report.biggestProblem}`, report.evidence);
    await say(ctx, leadId, review.id, "orchestrator", null, "decision", 0, `Final recommendation: pitch ${SERVICES[service]}. Multi-agent review was skipped because no AI provider is connected.`);
    await finish(ctx, leadId, review.id, report, 0, "rules", "Multi-agent review skipped (AI not connected).", d);
    await recordRuleExecution(ctx, "strategy", `Strategy for ${d.biz.name}`, { service }, Date.now() - started);
    return { service, rounds: 0, generatedBy: "rules" };
  }
  let draft: StrategyReportT = first;
  await say(ctx, leadId, review.id, "strategy", null, "finding", 0, `${draft.biggestProblem} Recommend: ${SERVICES[draft.recommendedService]}. ${draft.whyItMatters}`, draft.evidence);

  let decision: z.infer<typeof Decision> | null = null;
  let round = 0;
  while (round < maxRounds) {
    round++;
    // 2 — Criticism and challenge from two specialists, in parallel
    const ask = (agent: string, lens: string) => runAgent(ctx, agent, {
      schema: Challenge, maxTokens: 2500, inputSummary: `Challenge strategy for ${d.biz.name} (round ${round})`,
      extraSystem: `You are taking part in a structured review. ${lens} Challenge the proposal if a different problem or service would be more compelling to this owner; agree only if it is genuinely the best angle. Cite observation ids.`,
      input: `Proposed sales strategy:\n${JSON.stringify(draft)}\n\nLead dossier:\n${input}`,
    });
    const [seoC, qualC] = await Promise.all([
      ask("seo", "Judge whether the proposal reflects the most impactful search-visibility findings."),
      ask("qualification", "Judge whether the proposal is the most commercially compelling, easiest-to-understand pitch for this owner."),
    ]);
    const challenges: Array<[string, z.infer<typeof Challenge>]> = [];
    if (seoC) challenges.push(["seo", seoC.data]);
    if (qualC) challenges.push(["qualification", qualC.data]);
    for (const [agent, c] of challenges) await say(ctx, leadId, review.id, agent, "strategy", "challenge", round, `${c.agrees ? "Agree." : "Challenge:"} ${c.challenge}`, c.evidenceIds);

    // 3 — Evidence verification (deterministic): every cited id must exist in the audit record
    const cited = [...draft.evidence.map((e) => e.id), ...challenges.flatMap(([, c]) => c.evidenceIds)];
    const unsupported = [...new Set(cited.filter((id) => !known.has(id)))];
    await say(ctx, leadId, review.id, "orchestrator", null, "evidence", round, unsupported.length ? `Evidence check: ${cited.length - unsupported.length} citation(s) verified against the audits; ${unsupported.length} could not be found and must be dropped: ${unsupported.join(", ")}.` : `Evidence check: all ${cited.length} citation(s) verified against the audit record.`, cited.filter((id) => known.has(id)));

    // 4 — Revised recommendation
    if (challenges.some(([, c]) => !c.agrees) || unsupported.length) {
      const revised: { data: StrategyReportT } | null = await runAgent(ctx, "strategy", {
        schema: StrategyReport, inputSummary: `Revise strategy for ${d.biz.name} (round ${round})`,
        input: `Revise your report in light of this review. Adopt objections that are better supported by evidence; keep your position where yours is stronger.\n\nYour report:\n${JSON.stringify(draft)}\n\nChallenges:\n${JSON.stringify(challenges.map(([agent, c]) => ({ agent, ...c })))}\n\nUnsupported citations to remove: ${JSON.stringify(unsupported)}\n\nLead dossier:\n${input}`,
      });
      if (revised) {
        draft = revised.data;
        await say(ctx, leadId, review.id, "strategy", null, "revision", round, `Revised: ${draft.biggestProblem} Recommend: ${SERVICES[draft.recommendedService]}.`, draft.evidence);
      }
    }
    draft = { ...draft, evidence: draft.evidence.filter((e) => known.has(e.id)) };

    // 5 — Orchestrator ruling
    decision = (await runAgent(ctx, "orchestrator", {
      schema: Decision, maxTokens: 2000, inputSummary: `Rule on strategy for ${d.biz.name} (round ${round})`,
      input: `You are chairing a review. Approve the report if it pitches the most compelling, best-evidenced opportunity. This is round ${round} of ${maxRounds}${round === maxRounds ? " — the final round, so you must approve the best available version" : ""}.\n\nReport:\n${JSON.stringify(draft)}\n\nSpecialist input:\n${JSON.stringify(challenges.map(([agent, c]) => ({ agent, ...c })))}`,
    }))?.data ?? null;
    if (!decision) break;
    await say(ctx, leadId, review.id, "orchestrator", null, "decision", round, `${decision.approved || round === maxRounds ? "Final recommendation" : "Revision requested"}: ${decision.finalRecommendation} ${decision.reasoningSummary}`);
    if (decision.approved) break;
  }
  await finish(ctx, leadId, review.id, draft, round, "ai", decision?.reasoningSummary ?? "Review completed without an orchestrator ruling.", d, decision?.finalRecommendation);
  return { service: draft.recommendedService, rounds: round, generatedBy: "ai" };
}

async function finish(ctx: Ctx, leadId: string, reviewId: string, report: StrategyReportT, rounds: number, generatedBy: string, reasoningSummary: string, d: Dossier, finalRecommendation?: string) {
  const { settings } = await getOrg(ctx.orgId);
  const final = { ...report, finalRecommendation: finalRecommendation ?? `Pitch ${SERVICES[report.recommendedService]}.`, reasoningSummary, rounds, generatedBy, approvedAt: new Date().toISOString() };
  await db.update(agentReviews).set({ status: "approved", rounds, finalReport: final, generatedBy, finishedAt: new Date() }).where(eq(agentReviews.id, reviewId));
  await db.update(leads).set({ salesStrategy: final, recommendedService: report.recommendedService, estimatedValueCents: settings.priceBook[report.recommendedService] }).where(eq(leads.id, leadId));
  const hasEmail = d.contacts.some((c) => c.email && c.emailEligibility !== "ineligible");
  if (hasEmail) await setStage(ctx.orgId, leadId, "ready_for_outreach", { actorType: "agent", actor: "strategy" });
  else {
    const [open] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.leadId, leadId), eq(tasks.status, "open"))).limit(1);
    if (!open) await db.insert(tasks).values({ organizationId: ctx.orgId, leadId, title: `No public email for ${d.biz.name} — ${d.biz.phone ? `call ${d.biz.phone}` : "find a contact channel"}`, notes: "Created automatically: the lead is qualified but no eligible business email was found." });
  }
  await logActivity(ctx.orgId, leadId, "system", `Sales strategy approved: ${SERVICES[report.recommendedService]}`, { actorType: "agent", actor: "orchestrator", detail: { rounds, generatedBy } });
}

// ═════════════════════════ Agent 8 — Email writer ═════════════════════════
const EmailSet = z.object({
  subject: z.string(),
  altSubjects: z.array(z.string()).describe("3 alternative subject lines"),
  body: z.string().describe("Initial email body, 70–120 words, plain text, no signature"),
  shortVersion: z.string().describe("A 40–60 word version"),
  followUp: z.object({ subject: z.string(), body: z.string() }).describe("Day 3 follow-up, under 70 words"),
  finalFollowUp: z.object({ subject: z.string(), body: z.string() }).describe("Final polite follow-up, under 60 words"),
  linkedinMessage: z.string().describe("Under 280 characters; empty string if not appropriate"),
  observationIds: z.array(z.string()).describe("ids of the observations referenced in the emails"),
});
export type EmailSetT = z.infer<typeof EmailSet>;

const BANNED = /\b(guarantee[ds]?|first page|#1 ranking|rank(ing)? #?1|double your|skyrocket|10x|explode your|dominate)\b/i;

export function templateEmail(d: Dossier, approach: string, senderFirst: string): EmailSetT {
  const name = d.biz.name, city = d.biz.city ?? "your area";
  // Templates may only state confirmed failures that have vetted owner-friendly wording — never partial findings.
  const o = d.observations.filter((x) => x.status === "fail" && (PLAIN[x.id.split(":")[1]] || x.id === "web:no_website" || x.id.startsWith("comp:")));
  const pick = (prefix: string[]) => o.filter((x) => prefix.some((p) => x.id.startsWith(p))).slice(0, 2);
  const used = approach === "no_website" ? o.filter((x) => x.id === "web:no_website") : approach === "local_seo" ? pick(["seo:local", "seo:onpage"]) : approach === "aeo_geo" ? pick(["aeo:"]) : approach === "redesign" ? pick(["web:"]) : pick(["seo:", "web:"]);
  const list = (used.length ? used : o.slice(0, 2)).map((x) => x.plain);
  const noticed = list.length === 2 ? `${list[0]}, and ${list[1]}` : list[0] ?? "a few small things that could make it easier for customers to find and contact you";
  const subjects: Record<string, [string, string[]]> = {
    no_website: ["Quick question about your online presence", [`${name} online`, `Finding ${name} on Google`, "A website for " + name]],
    redesign: [`A few thoughts on the ${name} website`, [`${name} website on mobile`, "Quick website question", `Ideas for ${name}'s site`]],
    seo_issues: [`A few SEO opportunities I noticed on ${name}`, [`${name} in Google search`, "Quick note about your website", `Search visibility for ${name}`]],
    local_seo: [`Helping ${name} get found in ${city}`, [`${name} in ${city} searches`, `Local search and ${name}`, "Quick question about local customers"]],
    aeo_geo: [`An opportunity to improve how customers discover ${name}`, [`${name} and AI search`, "How customers are finding businesses now", `Quick idea for ${name}`]],
  };
  const [subject, altSubjects] = subjects[approach] ?? subjects.seo_issues;
  const bodies: Record<string, string> = {
    no_website: `Hi ${name} team,\n\nI was looking for ${name} online and couldn't find a website for the business — only directory listings. When people in ${city} search for what you offer, a site of your own is usually where they decide who to call.\n\nI build straightforward, professional websites for local businesses. Would it be worth a short conversation about what one could look like for you?`,
    redesign: `Hi ${name} team,\n\nI spent a few minutes on your website and noticed ${noticed}. Small things, but they tend to cost enquiries, especially from people browsing on a phone.\n\nI help local businesses modernise their sites so they're easier to use and easier to contact. Would you be open to me sending over two or three specific suggestions?`,
    seo_issues: `Hi ${name} team,\n\nI was looking at your website and noticed ${noticed}. These are the kind of details that affect how easily people find you when they search.\n\nI work with local businesses on exactly this. If it's useful, I can send a short summary of what I found — no obligation. Would that be helpful?`,
    local_seo: `Hi ${name} team,\n\nI was looking at how ${name} shows up for people searching in ${city}, and noticed ${noticed}.\n\nThese are usually simple to fix and make it easier for nearby customers to find you. Would you like me to send over what I found?`,
    aeo_geo: `Hi ${name} team,\n\nMore people now ask AI tools and Google's answer boxes for recommendations instead of scrolling through results. Looking at your site, I noticed ${noticed}, which makes it harder for those tools to understand and reference your business.\n\nI help local businesses structure their content for this. Would a short summary of what I found be useful?`,
  };
  const body = bodies[approach] ?? bodies.seo_issues;
  return {
    subject, altSubjects, body,
    shortVersion: `Hi ${name} team,\n\nI noticed ${approach === "no_website" ? "the business doesn't seem to have its own website" : noticed}. I help local businesses fix this kind of thing. Worth a quick conversation?`,
    followUp: { subject: `Re: ${subject}`, body: `Hi again,\n\nJust following up on my note from a few days ago about ${approach === "no_website" ? "a website for the business" : "your website"}. Happy to send the details over by email if that's easier than a call.` },
    finalFollowUp: { subject: `Re: ${subject}`, body: `Hi,\n\nI'll leave it here so I'm not cluttering your inbox. If improving ${approach === "no_website" ? "your online presence" : "the website"} becomes a priority later, just reply and I'll send over what I found.\n\nAll the best,\n${senderFirst}` },
    linkedinMessage: "", observationIds: (used.length ? used : o.slice(0, 2)).map((x) => x.id),
  };
}

export function pickContact(list: Contact[]): Contact | null {
  const withEmail = list.filter((c) => c.email && c.emailEligibility !== "ineligible");
  return withEmail.find((c) => c.emailEligibility === "eligible" && c.isPrimary) ?? withEmail.find((c) => c.emailEligibility === "eligible") ?? withEmail[0] ?? null;
}

export async function runEmailDraft(ctx: Ctx, leadId: string, opts: { regenerate?: boolean } = {}): Promise<{ drafted: boolean; reason?: string; messageId?: string }> {
  const started = Date.now();
  const d = await buildDossier(ctx, leadId);
  const { settings } = await getOrg(ctx.orgId);
  if (d.lead.stageKey === "do_not_contact" || d.lead.emailStatus === "opted_out") return { drafted: false, reason: "Lead has opted out or is marked Do Not Contact." };
  const contact = pickContact(d.contacts);
  if (!contact?.email) return { drafted: false, reason: "No public business email available." };
  if ((await isSuppressed(ctx.orgId, contact.email)).suppressed) return { drafted: false, reason: "Recipient is on the suppression list." };

  // Prevent duplicate outreach: one conversation per lead unless explicitly regenerating an unsent draft.
  const existing = await db.select().from(emailThreads).where(eq(emailThreads.leadId, leadId)).orderBy(desc(emailThreads.createdAt));
  const live = existing.find((t) => t.status !== "draft");
  if (live) return { drafted: false, reason: "This lead has already been contacted." };
  const draftThread = existing.find((t) => t.status === "draft");
  if (draftThread && !opts.regenerate) return { drafted: false, reason: "A draft already exists for this lead." };

  const q = (d.lead.qualification ?? {}) as Record<string, any>;
  const strategy = (d.lead.salesStrategy ?? {}) as Record<string, any>;
  const service = (d.lead.recommendedService as ServiceKey) ?? "local_seo";
  const approach: string = d.lead.websiteStatus === "no_website" ? "no_website" : service === "website_redesign" || service === "website_development" ? "redesign" : service === "local_seo" ? "local_seo" : service === "seo_geo_aeo" && q.approach === "aeo_geo" ? "aeo_geo" : q.approach ?? "seo_issues";
  const senderFirst = settings.sender.name.split(" ")[0] || "";
  const known = new Set(d.observations.map((o) => o.id));

  const ai = await runAgent(ctx, "email", {
    schema: EmailSet, inputSummary: `Write outreach for ${d.biz.name} (${approach})`,
    input: JSON.stringify({
      recipient: { business: d.biz.name, contactName: contact.name ?? null, industry: industryName(d.biz.industry), city: d.biz.city, state: d.biz.state },
      sender: { firstName: senderFirst || null, company: settings.branding.companyName },
      approach, service: SERVICES[service],
      strategy: { biggestProblem: strategy.biggestProblem, whyItMatters: strategy.whyItMatters, openingMessage: strategy.openingMessage, avoidPitching: strategy.avoidPitching, whyRelevant: strategy.whyRelevant },
      observations: d.observations.map((o) => ({ id: o.id, status: o.status === "fail" ? "confirmed problem" : "partial / minor — do not overstate", finding: o.finding, evidence: o.evidence, ownerFriendly: o.status === "fail" ? o.plain : null })),
      testedPlatforms: "none unless an observation says otherwise",
    }),
  });
  let set: EmailSetT = ai?.data ?? templateEmail(d, approach, senderFirst);
  let generatedBy = ai ? "ai" : "template";
  // Guardrail: drafts that promise outcomes are replaced, never sent on.
  if (ai && [set.subject, set.body, set.followUp.body, set.finalFollowUp.body].some((t) => BANNED.test(t))) { set = templateEmail(d, approach, senderFirst); generatedBy = "template"; }
  set = { ...set, observationIds: set.observationIds.filter((id) => known.has(id)) };

  if (draftThread) {
    await db.delete(emailMessages).where(and(eq(emailMessages.threadId, draftThread.id), inArray(emailMessages.status, ["draft", "approved"])));
    await db.update(emailThreads).set({ subject: set.subject, toEmail: contact.email, contactId: contact.id }).where(eq(emailThreads.id, draftThread.id));
  }
  const thread = draftThread ?? (await db.insert(emailThreads).values({ organizationId: ctx.orgId, leadId, contactId: contact.id, toEmail: contact.email, subject: set.subject, status: "draft", unsubscribeToken: randomToken(24) }).returning())[0];
  const [msg] = await db.insert(emailMessages).values({
    organizationId: ctx.orgId, threadId: thread.id, leadId, direction: "outbound", step: "initial", approach, subject: set.subject, body: set.body, status: "draft", generatedBy,
    variants: { altSubjects: set.altSubjects, shortVersion: set.shortVersion, followUp: set.followUp, finalFollowUp: set.finalFollowUp, linkedinMessage: set.linkedinMessage, observationIds: set.observationIds, observations: d.observations.filter((o) => set.observationIds.includes(o.id)).map((o) => ({ id: o.id, evidence: o.evidence })), eligibility: contact.emailEligibility, eligibilityReason: contact.eligibilityReason },
  }).returning({ id: emailMessages.id });
  await db.update(leads).set({ emailStatus: "drafted" }).where(eq(leads.id, leadId));
  await setStage(ctx.orgId, leadId, "email_drafted", { actorType: "agent", actor: "email" });
  if (!ai) await recordRuleExecution(ctx, "email", `Template outreach for ${d.biz.name} (${approach})`, { subject: set.subject }, Date.now() - started);
  await logActivity(ctx.orgId, leadId, "system", `Outreach email drafted (${generatedBy === "ai" ? "AI" : "template"}) — awaiting approval`, { actorType: "agent", actor: "email" });
  return { drafted: true, messageId: msg.id };
}

import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { agentMessages, businesses, campaigns, emailThreads, leads, locations, organizations, tasks } from "@/db/schema";
import { INDUSTRIES, SERVICES, US_STATES, WEBSITE_STATUSES, industryName, leadCategoryName, stageName, type WebsiteStatus } from "@/lib/constants";
import type { Ctx } from "@/lib/integrations";
import { createCampaign, estimateCost, launchCampaign, startLeadWorkflow } from "@/queue/workflow";
import { audit, getOrg } from "@/server/crm";
import { runAgent } from "./llm";
import { marketStats } from "./marketing";

const websiteStatusKeys = Object.keys(WEBSITE_STATUSES) as [WebsiteStatus, ...WebsiteStatus[]];
const Command = z.object({
  intent: z.enum(["discover", "reanalyze", "draft_emails", "followups_due", "show_leads", "city_ranking", "compare", "pause_team", "resume_team", "unknown"]),
  cities: z.array(z.object({ city: z.string(), state: z.string().describe("2-letter state code, empty if not given") })),
  states: z.array(z.string()).describe("2-letter codes of states named without a specific city"),
  industries: z.array(z.string()).describe(`Industry keys from: ${INDUSTRIES.map((i) => i.key).join(", ")}`),
  count: z.number().describe("Number of leads requested; 0 if not specified"),
  websiteStatus: z.array(z.enum(websiteStatusKeys)).describe("Website conditions asked for (e.g. outdated → needs_redesign, no website → no_website, weak SEO → needs_seo)"),
  seoScoreBelow: z.number().describe("0 if not specified"),
  leadScoreMin: z.number().describe("0 if not specified; 'qualified' means 60"),
  notes: z.string().describe("Ambiguities or assumptions, empty if none"),
});
export type CommandT = z.infer<typeof Command>;

const STATE_BY_NAME = Object.fromEntries(Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]));
const SYNONYMS: Record<string, string[]> = {
  roofing: ["roof"], dental: ["dental", "dentist"], law: ["law firm", "lawyer", "attorney"], hotels: ["hotel", "motel"], plumbing: ["plumb"], hvac: ["hvac", "air condition", "heating"],
  electricians: ["electric"], landscaping: ["landscap", "lawn"], auto_repair: ["auto repair", "mechanic", "car repair"], med_spa: ["med spa", "medspa"], chiropractic: ["chiropract"],
  real_estate: ["real estate", "realtor"], restaurants: ["restaurant"], veterinary: ["vet ", "veterinar"], accounting: ["account", "cpa"], contractors: ["general contractor", "contractor"],
  pest_control: ["pest"], cleaning: ["cleaning", "maid"], insurance: ["insurance"], fitness: ["gym", "fitness"], salons: ["salon", "barber"], moving: ["moving compan", "movers"], solar: ["solar"], home_remodeling: ["remodel"],
};

/** Deterministic parser used when no AI key is connected. Handles the common command shapes. */
export async function parseByRules(text: string): Promise<CommandT> {
  const t = ` ${text.toLowerCase()} `;
  const cmd: CommandT = { intent: "unknown", cities: [], states: [], industries: [], count: 0, websiteStatus: [], seoScoreBelow: 0, leadScoreMin: 0, notes: "Parsed with keyword rules (AI not connected)." };
  const n = t.match(/\b(\d{1,4})\b(?!\s*(%|days?))/);
  for (const [key, words] of Object.entries(SYNONYMS)) if (words.some((w) => t.includes(w))) cmd.industries.push(key);
  for (const [name, code] of Object.entries(STATE_BY_NAME)) if (new RegExp(`\\b${name}\\b`).test(t)) cmd.states.push(code);
  // "in <City>" → look the name up in the locations table.
  const m = [...text.matchAll(/\b(?:in|for|around|near)\s+([A-Z][a-zA-Z.]+(?:\s[A-Z][a-zA-Z.]+){0,2})/g)].map((x) => x[1]);
  for (const cand of m) {
    if (STATE_BY_NAME[cand.toLowerCase()]) continue;
    const rows = await db.select().from(locations).where(ilike(locations.city, cand)).orderBy(desc(locations.population)).limit(5);
    const pick = rows.find((r) => cmd.states.includes(r.state)) ?? rows[0];
    if (pick) { cmd.cities.push({ city: pick.city, state: pick.state }); cmd.states = cmd.states.filter((s) => s !== pick.state); }
  }
  if (/no website|don'?t have (a )?websites?|without (a )?websites?/.test(t)) cmd.websiteStatus.push("no_website");
  if (/outdated|redesign|poorly designed|old website/.test(t)) cmd.websiteStatus.push("needs_redesign");
  if (/(weak|poor|bad) (local )?seo|needs? seo/.test(t)) cmd.websiteStatus.push("needs_seo");
  const below = t.match(/seo score (?:below|under|less than|<)\s*(\d{1,3})/);
  if (below) cmd.seoScoreBelow = Number(below[1]);
  if (/qualified/.test(t)) cmd.leadScoreMin = 60;

  if (/\bpause\b/.test(t) && /team|agents|everything|all/.test(t)) cmd.intent = "pause_team";
  else if (/\bresume\b/.test(t) && /team|agents|everything|all/.test(t)) cmd.intent = "resume_team";
  else if (/re-?analy[sz]e|re-?audit|refresh/.test(t)) cmd.intent = "reanalyze";
  else if (/(prepare|write|draft|generate).*(email|outreach)/.test(t)) cmd.intent = "draft_emails";
  else if (/follow.?ups?/.test(t) && /(today|due|need)/.test(t)) cmd.intent = "followups_due";
  else if (/which cit|highest concentration|best cit|top cit/.test(t)) cmd.intent = "city_ranking";
  else if (/\bcompare\b/.test(t)) cmd.intent = "compare";
  else if (/\b(find|discover|get me|search for|look for|analy[sz]e all)\b/.test(t) && (cmd.cities.length || cmd.states.length) && cmd.industries.length) cmd.intent = "discover";
  else if (/\b(find|show|list|which)\b/.test(t)) cmd.intent = "show_leads";
  if (cmd.intent === "discover" && n) cmd.count = Number(n[1]);
  if (cmd.intent === "show_leads" && n) cmd.count = Number(n[1]);
  return cmd;
}

export async function parseCommand(ctx: Ctx, text: string): Promise<{ command: CommandT; parsedBy: "ai" | "rules" }> {
  const ai = await runAgent(ctx, "orchestrator", { schema: Command, maxTokens: 2000, inputSummary: text.slice(0, 200), input: `Today is ${new Date().toISOString().slice(0, 10)}.\nUser command: """${text}"""\n\nIntent guide:\n- discover: find NEW businesses in named cities/states and industries (the system researches them)\n- reanalyze: re-run audits on existing leads\n- draft_emails: prepare outreach emails for existing leads\n- followups_due: which leads need follow-up\n- show_leads: list or filter EXISTING leads (use when no city+industry pair is given for discovery, e.g. "find 100 businesses with strong potential for redesign")\n- city_ranking: which cities/industries have the most opportunity\n- compare: compare SEO opportunities across existing leads\n- pause_team / resume_team` });
  if (ai) return { command: { ...ai.data, industries: ai.data.industries.filter((k) => INDUSTRIES.some((i) => i.key === k)), states: ai.data.states.map((s) => s.toUpperCase()).filter((s) => US_STATES[s]) }, parsedBy: "ai" };
  return { command: await parseByRules(text), parsedBy: "rules" };
}

export interface CommandResult {
  kind: "workflow" | "approval" | "answer" | "error";
  message: string;
  command: CommandT;
  parsedBy: string;
  campaignId?: string;
  workflowId?: string;
  estimateCents?: number;
  table?: { columns: string[]; rows: Array<Array<string | number | null>>; leadIds?: string[] };
}

function leadFilters(orgId: string, c: CommandT): SQL[] {
  const w: SQL[] = [eq(leads.organizationId, orgId)];
  if (c.cities.length) w.push(inArray(sql`lower(${businesses.city})`, c.cities.map((x) => x.city.toLowerCase())));
  if (c.states.length) w.push(inArray(businesses.state, c.states));
  if (c.industries.length) w.push(inArray(businesses.industry, c.industries));
  if (c.websiteStatus.length) w.push(inArray(leads.websiteStatus, c.websiteStatus));
  if (c.seoScoreBelow > 0) w.push(lt(leads.seoScore, c.seoScoreBelow));
  if (c.leadScoreMin > 0) w.push(gte(leads.leadScore, c.leadScoreMin));
  return w;
}

async function resolveLocations(c: CommandT, perStateCities: number): Promise<Array<typeof locations.$inferSelect>> {
  const out: Array<typeof locations.$inferSelect> = [];
  for (const city of c.cities) {
    const rows = await db.select().from(locations).where(and(ilike(locations.city, city.city), city.state ? eq(locations.state, city.state.toUpperCase()) : undefined)).orderBy(desc(locations.population)).limit(1);
    if (rows[0]) out.push(rows[0]);
  }
  for (const st of c.states) {
    const rows = await db.select().from(locations).where(eq(locations.state, st)).orderBy(desc(locations.population)).limit(perStateCities);
    out.push(...rows);
  }
  return [...new Map(out.map((l) => [l.id, l])).values()];
}

/** Translates a plain-English command into a workflow (or a direct answer) and reports what was started. */
export async function executeCommand(orgId: string, userId: string | null, text: string): Promise<CommandResult> {
  const ctx: Ctx = { orgId, agentKey: "orchestrator" };
  const { command: c, parsedBy } = await parseCommand(ctx, text);
  const org = await getOrg(orgId);
  const base = { command: c, parsedBy };
  const note = async (content: string) => { await db.insert(agentMessages).values({ organizationId: orgId, fromAgent: "orchestrator", kind: "note", content }); };
  await audit(orgId, userId, "command", "orchestrator", undefined, { text, intent: c.intent });

  switch (c.intent) {
    case "pause_team":
    case "resume_team": {
      await db.update(organizations).set({ paused: c.intent === "pause_team" }).where(eq(organizations.id, orgId));
      return { ...base, kind: "answer", message: c.intent === "pause_team" ? "The agent team is paused. No tasks will run and no emails will be sent until you resume." : "The agent team is running again." };
    }
    case "discover": {
      if (!c.industries.length) return { ...base, kind: "error", message: `I couldn't match an industry. Supported: ${INDUSTRIES.map((i) => i.name).join(", ")}.` };
      const want = c.count || 50;
      const statesOnly = c.states.length > 0;
      const locs = await resolveLocations(c, Math.max(1, Math.min(12, Math.ceil(want / 50 / Math.max(1, c.states.length)))));
      if (!locs.length) return { ...base, kind: "error", message: "I couldn't match that location to a US city or state." };
      const perTarget = Math.max(1, Math.ceil(want / (locs.length * c.industries.length)));
      const created = await createCampaign(orgId, userId, { locationIds: locs.map((l) => l.id), industries: c.industries, leadsPerTarget: perTarget, filters: { websiteStatus: c.websiteStatus }, command: text });
      const where = statesOnly && locs.length > 1 ? `${locs.length} cities (${locs.slice(0, 4).map((l) => l.city).join(", ")}${locs.length > 4 ? "…" : ""})` : locs.map((l) => `${l.city}, ${l.state}`).join("; ");
      const filterNote = c.websiteStatus.length ? ` Discovery sources can't pre-filter by website condition, so every business is audited and you can then filter for “${c.websiteStatus.map((s) => WEBSITE_STATUSES[s]).join(" / ")}”.` : "";
      const needsApproval = org.settings.autonomyMode === "manual" || created.estimate.totalCents > org.settings.limits.approvalThresholdCents;
      if (needsApproval) {
        await db.update(campaigns).set({ status: "awaiting_approval" }).where(eq(campaigns.id, created.campaignId));
        await note(`Planned discovery of ${c.industries.map(industryName).join(", ")} in ${where}; awaiting approval (estimated $${(created.estimate.totalCents / 100).toFixed(2)}).`);
        return { ...base, kind: "approval", campaignId: created.campaignId, estimateCents: created.estimate.totalCents, message: `Planned: up to ${perTarget * locs.length * c.industries.length} ${c.industries.map(industryName).join(", ")} across ${where}. Estimated cost $${(created.estimate.totalCents / 100).toFixed(2)} — ${org.settings.autonomyMode === "manual" ? "Manual mode requires your approval" : `above your $${(org.settings.limits.approvalThresholdCents / 100).toFixed(2)} approval threshold`}.${filterNote}` };
      }
      const workflowId = await launchCampaign(orgId, created.campaignId, userId);
      await note(`Started discovery of ${c.industries.map(industryName).join(", ")} in ${where} (${created.targets} target(s)).`);
      return { ...base, kind: "workflow", campaignId: created.campaignId, workflowId, estimateCents: created.estimate.totalCents, message: `Started: discovering up to ${perTarget * locs.length * c.industries.length} ${c.industries.map(industryName).join(", ")} in ${where}, then verifying, auditing, qualifying and drafting emails for qualified leads. Estimated cost $${(created.estimate.totalCents / 100).toFixed(2)}.${filterNote}` };
    }
    case "reanalyze":
    case "draft_emails": {
      const w = leadFilters(orgId, c);
      if (c.intent === "draft_emails") { w.push(gte(leads.leadScore, c.leadScoreMin || org.settings.limits.qualifyMinScore)); w.push(inArray(leads.emailStatus, ["none"])); w.push(sql`${leads.stageKey} not in ('do_not_contact','won','lost')`); }
      const rows = await db.select({ id: leads.id }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(...w)).limit(c.count || 500);
      if (!rows.length) return { ...base, kind: "answer", message: c.intent === "draft_emails" ? "No qualified leads without an email draft match that filter." : "No leads match that filter." };
      const est = await estimateCost(orgId, rows.length, { includeDiscovery: false, includeOutreachPrep: c.intent === "draft_emails" });
      const r = await startLeadWorkflow(orgId, userId, rows.map((x) => x.id), c.intent === "reanalyze"
        ? { name: `Re-analyze ${rows.length} leads`, from: "website_audit", until: "qualify", force: true, command: text }
        : { name: `Prepare emails for ${rows.length} leads`, from: "strategy_review", until: "draft_email", command: text });
      await note(`${c.intent === "reanalyze" ? "Re-analysis" : "Email preparation"} started for ${r.queued} lead(s).`);
      return { ...base, kind: "workflow", workflowId: r.workflowId, estimateCents: est.totalCents, message: `${c.intent === "reanalyze" ? "Re-analysing" : "Preparing personalised emails for"} ${r.queued} lead(s). Estimated cost $${(est.totalCents / 100).toFixed(2)}. ${c.intent === "draft_emails" ? "Drafts will appear in Email → Inbox for your approval." : ""}` };
    }
    case "followups_due": {
      const end = new Date(); end.setHours(23, 59, 59, 999);
      const rows = await db.select({ id: leads.id, name: businesses.name, city: businesses.city, stage: leads.stageKey, due: leads.nextFollowUpAt, score: leads.leadScore })
        .from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(leads.organizationId, orgId), lte(leads.nextFollowUpAt, end))).orderBy(asc(leads.nextFollowUpAt)).limit(100);
      const open = await db.select({ leadId: tasks.leadId, title: tasks.title, due: tasks.dueAt }).from(tasks).where(and(eq(tasks.organizationId, orgId), eq(tasks.status, "open"), lte(tasks.dueAt, end))).limit(100);
      return { ...base, kind: "answer", message: rows.length || open.length ? `${rows.length} lead(s) have a follow-up due today or earlier, and ${open.length} task(s) are due.` : "Nothing is due today.", table: { columns: ["Business", "City", "Stage", "Due", "Lead score"], rows: rows.map((r) => [r.name, r.city, stageName(r.stage), r.due ? r.due.toISOString().slice(0, 10) : null, r.score]), leadIds: rows.map((r) => r.id) } };
    }
    case "city_ranking": {
      const stats = await marketStats(orgId);
      const filtered = stats.filter((s) => (!c.industries.length || c.industries.includes(s.industry ?? "")) && (!c.states.length || c.states.includes(s.state ?? "")));
      if (!filtered.length) return { ...base, kind: "answer", message: "No researched markets yet — run a discovery campaign first. I only rank cities from data that has actually been collected." };
      return { ...base, kind: "answer", message: `Ranked by number of qualified leads (score ≥ 60) among researched markets. ${filtered.length} market(s) with data.`, table: { columns: ["City", "Industry", "Leads", "Qualified", "Qualified %", "No website", "Avg score"], rows: filtered.slice(0, 25).map((s) => [`${s.city}, ${s.state}`, s.industryName, s.total, s.qualified, `${s.qualifiedRate}%`, s.noWebsite, s.avgScore]) } };
    }
    case "compare":
    case "show_leads":
    case "unknown": {
      if (c.intent === "unknown") return { ...base, kind: "error", message: `I couldn't turn that into an action.${c.notes ? ` ${c.notes}` : ""} Try: “Find 50 roofing companies in Orlando, Florida”, “Re-analyze all leads with an SEO score below 50”, “Prepare emails for qualified leads in Miami”, or “Show me the leads that need follow-up today”.` };
      const w = leadFilters(orgId, c);
      const order = c.intent === "compare" ? asc(leads.seoScore) : desc(leads.leadScore);
      const rows = await db.select({ id: leads.id, name: businesses.name, city: businesses.city, state: businesses.state, industry: businesses.industry, status: leads.websiteStatus, web: leads.websiteScore, seo: leads.seoScore, aeo: leads.aeoScore, geo: leads.geoScore, score: leads.leadScore, cat: leads.leadCategory, service: leads.recommendedService })
        .from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(...w, c.intent === "compare" ? sql`${leads.seoScore} is not null` : undefined)).orderBy(sql`${order} nulls last`).limit(c.count || 100);
      if (!rows.length) {
        const canDiscover = (c.cities.length || c.states.length) && c.industries.length;
        return { ...base, kind: "answer", message: `No existing leads match.${canDiscover ? " Say “find …” with a city and industry to discover new ones." : " To discover new businesses, name a city (or state) and an industry."}` };
      }
      return { ...base, kind: "answer", message: `${rows.length} lead(s) match${c.intent === "compare" ? ", ordered from weakest to strongest SEO" : ", ordered by lead score"}.`, table: c.intent === "compare"
        ? { columns: ["Business", "City", "SEO", "Website", "AEO", "GEO", "Lead score", "Recommended"], rows: rows.map((r) => [r.name, `${r.city}, ${r.state}`, r.seo, r.web, r.aeo, r.geo, r.score, r.service ? SERVICES[r.service as keyof typeof SERVICES] : null]), leadIds: rows.map((r) => r.id) }
        : { columns: ["Business", "City", "Industry", "Website", "Lead score", "Category", "Recommended"], rows: rows.map((r) => [r.name, `${r.city}, ${r.state}`, industryName(r.industry), r.status ? WEBSITE_STATUSES[r.status as WebsiteStatus] : "Pending", r.score, leadCategoryName(r.cat), r.service ? SERVICES[r.service as keyof typeof SERVICES] : null]), leadIds: rows.map((r) => r.id) } };
    }
  }
}

export { isNull, emailThreads };

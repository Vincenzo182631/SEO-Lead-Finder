import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { aiAgents, campaignTargets, campaigns, leads, locations, workflowDefinitions, workflowExecutions } from "@/db/schema";
import { industryName, type OrgSettings } from "@/lib/constants";
import { getApiKey } from "@/lib/integrations";
import { AGENTS, modelPrice } from "@/agents/definitions";
import { getOrg } from "@/server/crm";
import { enqueue } from "./queue";

export interface WorkflowStep { key: string; name: string; description: string; agent?: string; task?: string; enabled: boolean; locked?: boolean; config?: Record<string, unknown> }

export const DEFAULT_STEPS: WorkflowStep[] = [
  { key: "discovery", name: "Business Discovery", description: "Find businesses for each city × industry target from connected sources.", agent: "discovery", task: "discover", enabled: true, locked: true },
  { key: "duplicate_check", name: "Duplicate Check", description: "Match on source id, domain, phone and name + city before creating a lead.", agent: "discovery", enabled: true, locked: true },
  { key: "website_verification", name: "Website Verification", description: "Confirm the website (or its absence) through a second source; collect public contact details.", agent: "discovery", task: "verify_website", enabled: true, locked: true },
  { key: "website_audit", name: "Website Audit", description: "Design, mobile, speed, navigation, conversion, content and trust.", agent: "website", task: "website_audit", enabled: true },
  { key: "seo_audit", name: "SEO Audit", description: "Technical, on-page, local and off-page SEO.", agent: "seo", task: "seo_audit", enabled: true },
  { key: "aeo_geo_audit", name: "AEO/GEO Audit", description: "Answer-engine and generative-engine readiness.", agent: "aeo_geo", task: "aeo_geo_audit", enabled: true },
  { key: "competitor_research", name: "Competitor Research", description: "Compare with up to five local competitors.", agent: "competitor", task: "competitor_analysis", enabled: true },
  { key: "lead_qualification", name: "Lead Qualification", description: "Score 0–100 and choose the best service to pitch.", agent: "qualification", task: "qualify", enabled: true, locked: true },
  { key: "sales_review", name: "AI Sales Review", description: "Strategy agent drafts, specialists challenge, orchestrator approves. Runs for qualified leads.", agent: "strategy", task: "strategy_review", enabled: true, config: { qualifiedOnly: true } },
  { key: "email_draft", name: "Email Draft Generation", description: "Personalised outreach saved as drafts. Runs for qualified leads.", agent: "email", task: "draft_email", enabled: true, config: { qualifiedOnly: true } },
  { key: "human_approval", name: "Human Approval", description: "Drafts wait for review. Skipped only in Autonomous mode for eligible contacts.", enabled: true },
  { key: "email_sending", name: "Email Sending", description: "Approved emails go out through the connected account within sending limits.", agent: "email", task: "send_email", enabled: true, locked: true },
  { key: "reply_monitoring", name: "Reply Monitoring", description: "Connected mailboxes are polled for replies and bounces.", agent: "followup", enabled: true, locked: true },
  { key: "reply_classification", name: "AI Reply Classification", description: "Replies are classified; opt-outs are honoured immediately.", agent: "followup", enabled: true, locked: true },
  { key: "crm_update", name: "CRM Update", description: "Pipeline stage, activity log and tasks are updated automatically.", enabled: true, locked: true },
  { key: "followup_scheduling", name: "Follow-up Scheduling", description: "Day 3, 7 and 14 follow-ups are scheduled and stop on any reply.", agent: "followup", enabled: true },
  { key: "conversion_tracking", name: "Conversion Tracking", description: "Meetings, proposals and deals feed the analytics dashboards.", enabled: true, locked: true },
];

/** The per-lead task chain, in order. */
export const LEAD_CHAIN = ["verify_website", "website_audit", "seo_audit", "aeo_geo_audit", "competitor_analysis", "qualify", "strategy_review", "draft_email"] as const;
export type ChainTask = (typeof LEAD_CHAIN)[number];
const TASK_META: Record<string, { agent: string; title: string }> = {
  discover: { agent: "discovery", title: "Discover businesses" }, verify_website: { agent: "discovery", title: "Verify website & contacts" },
  website_audit: { agent: "website", title: "Website audit" }, seo_audit: { agent: "seo", title: "SEO audit" }, aeo_geo_audit: { agent: "aeo_geo", title: "AEO/GEO audit" },
  competitor_analysis: { agent: "competitor", title: "Competitor research" }, qualify: { agent: "qualification", title: "Qualify lead" },
  strategy_review: { agent: "strategy", title: "Sales strategy review" }, draft_email: { agent: "email", title: "Draft outreach email" },
};
export const taskMeta = (type: string) => TASK_META[type] ?? { agent: "orchestrator", title: type };

export async function stepsFor(orgId: string, definitionId?: string | null): Promise<WorkflowStep[]> {
  const rows = await db.select().from(workflowDefinitions).where(eq(workflowDefinitions.organizationId, orgId));
  const def = (definitionId && rows.find((r) => r.id === definitionId)) || rows.find((r) => r.isDefault);
  const saved = (def?.steps ?? []) as unknown as WorkflowStep[];
  // Merge with the canonical list so new steps appear and locked steps cannot be switched off.
  return DEFAULT_STEPS.map((d) => { const s = saved.find((x) => x.key === d.key); return { ...d, enabled: d.locked ? true : s?.enabled ?? d.enabled, config: { ...(d.config ?? {}), ...(s?.config ?? {}) } }; });
}

export interface ChainOpts { until?: ChainTask; force?: boolean; ignoreScore?: boolean; definitionId?: string | null }

export async function nextChainTask(orgId: string, current: string, opts: ChainOpts): Promise<ChainTask | null> {
  const steps = await stepsFor(orgId, opts.definitionId);
  const enabled = new Set(steps.filter((s) => s.enabled && s.task).map((s) => s.task!));
  const i = LEAD_CHAIN.indexOf(current as ChainTask);
  if (opts.until && current === opts.until) return null;
  for (const t of LEAD_CHAIN.slice(i + 1)) {
    if (enabled.has(t)) return t;
    if (opts.until === t) return null;
  }
  return null;
}

export async function enqueueLeadTask(orgId: string, leadId: string, type: string, base: { workflowExecutionId?: string | null; campaignId?: string | null; chain?: ChainOpts; priority?: number }) {
  const m = taskMeta(type);
  return enqueue({ orgId, agentKey: m.agent, type, title: m.title, leadId, workflowExecutionId: base.workflowExecutionId, campaignId: base.campaignId, payload: { chain: base.chain ?? {} }, dedupeKey: `${type}:${leadId}`, priority: base.priority });
}

// ───────────────────────── Cost estimation ─────────────────────────
/** Typical token footprint per agent call [input, output]; used only for pre-launch estimates. */
const TOKENS: Record<string, [number, number]> = { discovery: [900, 200], website: [3800, 900], seo: [3800, 900], aeo_geo: [2800, 800], competitor: [2600, 700], qualification: [2200, 700], strategy: [5200, 1200], email: [4800, 1200], orchestrator: [3200, 300] };

export interface CostEstimate { totalCents: number; aiCents: number; providerCents: number; perLeadCents: number; leads: number; lines: Array<{ label: string; cents: number; note: string }>; assumptions: string[] }

export async function estimateCost(orgId: string, leadCount: number, opts: { targets?: number; includeDiscovery?: boolean; includeOutreachPrep?: boolean } = {}): Promise<CostEstimate> {
  const rows = await db.select({ key: aiAgents.key, model: aiAgents.model }).from(aiAgents).where(eq(aiAgents.organizationId, orgId));
  const modelOf = (k: string) => rows.find((r) => r.key === k)?.model ?? AGENTS.find((a) => a.key === k)!.model;
  const call = (k: string, n = 1) => { const p = modelPrice(modelOf(k)); const [i, o] = TOKENS[k]; return (i * p.inMicros + o * p.outMicros) * n; };
  const [hasAi, hasFc, hasPlaces] = await Promise.all([getApiKey(orgId, "anthropic"), getApiKey(orgId, "firecrawl"), getApiKey(orgId, "google_places")]);
  const { settings } = await getOrg(orgId);
  const targets = opts.targets ?? 1;
  const qualifiedShare = 0.5;
  const lines: CostEstimate["lines"] = [];
  let ai = 0, prov = 0;

  if (hasAi) {
    const research = leadCount * (call("website") + call("seo") + call("aeo_geo") + call("competitor") + call("qualification")) + (hasPlaces ? 0 : leadCount * call("discovery"));
    lines.push({ label: "AI research & qualification", cents: research / 10_000, note: `${leadCount} leads × 5 agent analyses` });
    ai += research;
    if (opts.includeOutreachPrep !== false) {
      const q = Math.round(leadCount * qualifiedShare);
      const review = q * (call("strategy", 2) + call("seo") + call("qualification") + call("orchestrator")) * Math.min(1.5, settings.limits.maxReviewRounds);
      const emails = q * call("email");
      lines.push({ label: "AI sales review (multi-agent)", cents: review / 10_000, note: `~${q} qualified leads` }, { label: "AI email drafts", cents: emails / 10_000, note: `~${q} qualified leads` });
      ai += review + emails;
    }
  } else lines.push({ label: "AI analysis", cents: 0, note: "Anthropic not connected — rule-based analysis and template emails (no AI cost)" });

  if (opts.includeDiscovery !== false) {
    if (hasPlaces) { const c = Math.ceil((leadCount * 1.4) / 20) * 32_000; prov += c; lines.push({ label: "Google Places", cents: c / 10_000, note: `${Math.ceil((leadCount * 1.4) / 20)} search requests` }); }
    else if (hasFc) { const c = (Math.ceil(leadCount / 6) + targets) * 4_000; prov += c; lines.push({ label: "Web search discovery (Firecrawl)", cents: c / 10_000, note: "search queries" }); }
  }
  if (hasFc) { const c = leadCount * 2_000 + leadCount * 0.15 * 1_000 + targets * 4_000; prov += c; lines.push({ label: "Search checks & JS rendering (Firecrawl)", cents: c / 10_000, note: "brand search per lead, market scan per target, rendering for ~15% of sites" }); }

  const total = ai + prov;
  return {
    totalCents: Math.ceil(total / 10_000), aiCents: Math.ceil(ai / 10_000), providerCents: Math.ceil(prov / 10_000), perLeadCents: leadCount ? Math.round((total / 10_000 / leadCount) * 10) / 10 : 0, leads: leadCount, lines: lines.map((l) => ({ ...l, cents: Math.round(l.cents * 10) / 10 })),
    assumptions: ["Estimate only — actual AI spend is metered from real token usage.", `Assumes ~${Math.round(qualifiedShare * 100)}% of leads qualify for sales review and email drafting.`, "Cached website audits and duplicate businesses are not re-analysed, which lowers real cost.", "Page fetching and PageSpeed are free; third-party prices use published list rates."],
  };
}

// ───────────────────────── Launching ─────────────────────────
export async function createCampaign(orgId: string, userId: string | null, input: { name?: string; locationIds: string[]; industries: string[]; leadsPerTarget: number; zip?: string | null; radiusKm?: number | null; filters?: Record<string, unknown>; services?: string[]; command?: string }): Promise<{ campaignId: string; estimate: CostEstimate; targets: number; skippedCovered: number }> {
  const { settings } = await getOrg(orgId);
  const locs = await db.select().from(locations).where(inArray(locations.id, input.locationIds));
  if (!locs.length || !input.industries.length) throw new Error("Select at least one city and one industry.");
  const per = Math.max(1, Math.min(input.leadsPerTarget, settings.limits.maxLeadsPerCampaign));
  const pairs = locs.flatMap((l) => input.industries.map((industry) => ({ l, industry })));
  const total = Math.min(per * pairs.length, settings.limits.maxLeadsPerCampaign);
  const perTarget = Math.max(1, Math.floor(total / pairs.length));
  const name = input.name?.trim() || `${input.industries.map(industryName).join(", ")} — ${locs.slice(0, 3).map((l) => `${l.city}, ${l.state}`).join("; ")}${locs.length > 3 ? ` +${locs.length - 3} more` : ""}`;
  const estimate = await estimateCost(orgId, perTarget * pairs.length, { targets: pairs.length });
  const [c] = await db.insert(campaigns).values({ organizationId: orgId, name: name.slice(0, 180), type: "discovery", status: "draft", mode: settings.autonomyMode, estimatedCostCents: estimate.totalCents, createdBy: userId, config: { industries: input.industries, leadsPerTarget: perTarget, filters: input.filters ?? {}, services: input.services ?? [], command: input.command ?? null, estimate } }).returning({ id: campaigns.id });
  await db.insert(campaignTargets).values(pairs.map(({ l, industry }) => ({ organizationId: orgId, campaignId: c.id, locationId: l.id, industry, zip: input.zip ?? null, radiusKm: input.radiusKm ?? null, requestedCount: perTarget })));
  // Coverage awareness: how many of these city × industry pairs were already researched.
  const covered = await db.select({ n: sql<number>`count(distinct (${campaignTargets.locationId}, ${campaignTargets.industry}))::int` }).from(campaignTargets)
    .where(and(eq(campaignTargets.organizationId, orgId), eq(campaignTargets.status, "completed"), inArray(campaignTargets.locationId, locs.map((l) => l.id)), inArray(campaignTargets.industry, input.industries)));
  return { campaignId: c.id, estimate, targets: pairs.length, skippedCovered: covered[0]?.n ?? 0 };
}

export async function launchCampaign(orgId: string, campaignId: string, userId: string | null): Promise<string> {
  const [c] = await db.select().from(campaigns).where(and(eq(campaigns.id, campaignId), eq(campaigns.organizationId, orgId))).limit(1);
  if (!c) throw new Error("Campaign not found");
  if (c.status === "running") throw new Error("Campaign is already running.");
  const targets = await db.select().from(campaignTargets).where(eq(campaignTargets.campaignId, campaignId));
  const { settings } = await getOrg(orgId);
  const until: ChainTask | undefined = settings.autonomyMode === "manual" ? undefined : "draft_email";
  const [wf] = await db.insert(workflowExecutions).values({ organizationId: orgId, campaignId, definitionId: c.workflowDefinitionId, name: c.name, command: (c.config as { command?: string }).command ?? null, status: "running", startedBy: userId, estimatedCostCents: c.estimatedCostCents, input: { targets: targets.length, mode: settings.autonomyMode }, steps: (await stepsFor(orgId, c.workflowDefinitionId)) as unknown as Array<Record<string, unknown>> }).returning({ id: workflowExecutions.id });
  await db.update(campaigns).set({ status: "running" }).where(eq(campaigns.id, campaignId));
  for (const t of targets.filter((x) => x.status !== "completed")) {
    await enqueue({ orgId, agentKey: "discovery", type: "discover", title: `Discover ${industryName(t.industry)}`, campaignId, workflowExecutionId: wf.id, payload: { targetId: t.id, chain: { until, definitionId: c.workflowDefinitionId }, analyze: settings.autonomyMode !== "manual" }, dedupeKey: `discover:${t.id}`, priority: 80 });
  }
  return wf.id;
}

export async function startLeadWorkflow(orgId: string, userId: string | null, leadIds: string[], opts: { name: string; from: ChainTask; until?: ChainTask; force?: boolean; ignoreScore?: boolean; command?: string }): Promise<{ workflowId: string; queued: number }> {
  const ids = (await db.select({ id: leads.id }).from(leads).where(and(eq(leads.organizationId, orgId), inArray(leads.id, leadIds), sql`${leads.stageKey} <> 'do_not_contact'`))).map((r) => r.id);
  const [wf] = await db.insert(workflowExecutions).values({ organizationId: orgId, name: opts.name, command: opts.command ?? null, status: "running", startedBy: userId, input: { leads: ids.length, from: opts.from, until: opts.until ?? null, force: Boolean(opts.force) }, steps: (await stepsFor(orgId)) as unknown as Array<Record<string, unknown>> }).returning({ id: workflowExecutions.id });
  let queued = 0;
  for (const id of ids) if (await enqueueLeadTask(orgId, id, opts.from, { workflowExecutionId: wf.id, chain: { until: opts.until, force: opts.force, ignoreScore: opts.ignoreScore } })) queued++;
  if (!queued) await db.update(workflowExecutions).set({ status: "completed", finishedAt: new Date(), result: { succeeded: 0, note: "Nothing to do — tasks for these leads are already queued." } }).where(eq(workflowExecutions.id, wf.id));
  return { workflowId: wf.id, queued };
}

export type { OrgSettings };

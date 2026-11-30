import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, lte, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  activities, aeoGeoAudits, agentExecutions, agentMessages, agentReviews, agentTasks, aiAgents, auditLogs, backlinkMetrics, businesses, campaignTargets, campaigns,
  competitorAnalyses, contacts, deals, emailAccounts, emailCampaigns, emailMessages, emailTemplates, emailThreads, followUps, integrations, keywords, leadScores, leads,
  locations, marketingAssets, memberships, prompts, proposals, seoAudits, suppressionLists, tasks, usageRecords, users, websiteAudits, workflowDefinitions, workflowExecutions,
} from "@/db/schema";
import { PIPELINE_STAGES } from "@/lib/constants";
import { PROVIDERS, getCredentials } from "@/lib/integrations";
import { maskSecret } from "@/lib/crypto";
import { decryptJson } from "@/lib/crypto";
import { marketStats } from "@/agents/marketing";

const n = (expr: SQL) => sql<number>`${expr}::int`;
const count = () => sql<number>`count(*)::int`;

// ───────────────────────── Shell ─────────────────────────
export async function shellCounts(orgId: string) {
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const [[a], [r], [f], [t], [run], ai] = await Promise.all([
    db.select({ n: count() }).from(emailMessages).where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.direction, "outbound"), eq(emailMessages.status, "draft"))),
    db.select({ n: count() }).from(emailThreads).where(and(eq(emailThreads.organizationId, orgId), eq(emailThreads.status, "replied"), gte(emailThreads.lastMessageAt, new Date(Date.now() - 7 * 86400_000)))),
    db.select({ n: count() }).from(leads).where(and(eq(leads.organizationId, orgId), lte(leads.nextFollowUpAt, end))),
    db.select({ n: count() }).from(tasks).where(and(eq(tasks.organizationId, orgId), eq(tasks.status, "open"), lte(tasks.dueAt, end))),
    db.select({ n: count() }).from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), inArray(agentTasks.status, ["queued", "running"]), lte(agentTasks.runAfter, new Date(Date.now() + 60_000)))),
    getCredentials(orgId, "anthropic"),
  ]);
  return { approvals: a.n, replies: r.n, due: f.n + t.n, running: run.n, aiConnected: Boolean(ai) };
}

// ───────────────────────── Leads ─────────────────────────
export interface LeadFilters { q?: string; stage?: string; state?: string; city?: string; industry?: string; websiteStatus?: string; category?: string; campaignId?: string; minScore?: number; maxSeo?: number; service?: string; hasEmail?: string; source?: string; sort?: string; page?: number; pageSize?: number }

function leadWhere(orgId: string, f: LeadFilters): SQL[] {
  const w: SQL[] = [eq(leads.organizationId, orgId)];
  if (f.q) w.push(or(ilike(businesses.name, `%${f.q}%`), ilike(businesses.domain, `%${f.q}%`), ilike(businesses.city, `%${f.q}%`))!);
  if (f.stage) w.push(eq(leads.stageKey, f.stage));
  if (f.state) w.push(eq(businesses.state, f.state));
  if (f.city) w.push(ilike(businesses.city, f.city));
  if (f.industry) w.push(eq(businesses.industry, f.industry));
  if (f.websiteStatus) w.push(f.websiteStatus === "pending" ? sql`${leads.websiteStatus} is null` : eq(leads.websiteStatus, f.websiteStatus));
  if (f.category) w.push(eq(leads.leadCategory, f.category));
  if (f.campaignId) w.push(eq(leads.campaignId, f.campaignId));
  if (f.minScore) w.push(gte(leads.leadScore, f.minScore));
  if (f.maxSeo) w.push(lte(leads.seoScore, f.maxSeo));
  if (f.service) w.push(eq(leads.recommendedService, f.service));
  if (f.source) w.push(eq(businesses.source, f.source));
  if (f.hasEmail === "yes") w.push(sql`exists (select 1 from contacts c where c.business_id = ${businesses.id} and c.email is not null)`);
  if (f.hasEmail === "eligible") w.push(sql`exists (select 1 from contacts c where c.business_id = ${businesses.id} and c.email_eligibility = 'eligible')`);
  if (f.hasEmail === "no") w.push(sql`not exists (select 1 from contacts c where c.business_id = ${businesses.id} and c.email is not null)`);
  return w;
}

const leadCols = {
  id: leads.id, businessId: businesses.id, name: businesses.name, website: businesses.website, domain: businesses.domain, phone: businesses.phone, email: businesses.email,
  city: businesses.city, state: businesses.state, zip: businesses.zip, address: businesses.address, industry: businesses.industry, source: businesses.source, discoveredAt: businesses.discoveredAt,
  stageKey: leads.stageKey, websiteStatus: leads.websiteStatus, websiteScore: leads.websiteScore, seoScore: leads.seoScore, aeoScore: leads.aeoScore, geoScore: leads.geoScore,
  leadScore: leads.leadScore, leadCategory: leads.leadCategory, recommendedService: leads.recommendedService, estimatedValueCents: leads.estimatedValueCents, priority: leads.priority,
  emailStatus: leads.emailStatus, lastContactAt: leads.lastContactAt, nextFollowUpAt: leads.nextFollowUpAt, campaignId: leads.campaignId, createdAt: leads.createdAt,
};
export type LeadRow = Awaited<ReturnType<typeof listLeads>>["rows"][number];

export async function listLeads(orgId: string, f: LeadFilters = {}) {
  const pageSize = Math.min(f.pageSize ?? 50, 5000), page = Math.max(1, f.page ?? 1);
  const where = and(...leadWhere(orgId, f));
  const order = { score: sql`${leads.leadScore} desc nulls last`, newest: desc(leads.createdAt), name: asc(businesses.name), seo: sql`${leads.seoScore} asc nulls last`, website: sql`${leads.websiteScore} asc nulls last`, followup: sql`${leads.nextFollowUpAt} asc nulls last`, value: sql`${leads.estimatedValueCents} desc nulls last` }[f.sort ?? "score"] ?? sql`${leads.leadScore} desc nulls last`;
  const [rows, [{ total }]] = await Promise.all([
    db.select(leadCols).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(where).orderBy(order, desc(leads.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(where),
  ]);
  return { rows, total, page, pageSize };
}

export async function leadFacets(orgId: string) {
  const [states, industries, camps, sources] = await Promise.all([
    db.selectDistinct({ v: businesses.state }).from(businesses).where(and(eq(businesses.organizationId, orgId), isNotNull(businesses.state))).orderBy(businesses.state),
    db.selectDistinct({ v: businesses.industry }).from(businesses).where(and(eq(businesses.organizationId, orgId), isNotNull(businesses.industry))),
    db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(and(eq(campaigns.organizationId, orgId), eq(campaigns.type, "discovery"))).orderBy(desc(campaigns.createdAt)).limit(50),
    db.selectDistinct({ v: businesses.source }).from(businesses).where(eq(businesses.organizationId, orgId)),
  ]);
  return { states: states.map((s) => s.v!).filter(Boolean), industries: industries.map((s) => s.v!).filter(Boolean), campaigns: camps, sources: sources.map((s) => s.v) };
}

export async function getLeadDetail(orgId: string, leadId: string) {
  const [row] = await db.select({ lead: leads, biz: businesses }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(leads.id, leadId), eq(leads.organizationId, orgId))).limit(1);
  if (!row) return null;
  const b = row.biz.id;
  const [contactRows, web, seo, aeo, comp, kw, bl, scores, review, msgs, threads, messages, fus, acts, taskRows, dealRows, proposalRows, campaign, execs, team] = await Promise.all([
    db.select().from(contacts).where(eq(contacts.businessId, b)).orderBy(desc(contacts.isPrimary), asc(contacts.createdAt)),
    db.select().from(websiteAudits).where(eq(websiteAudits.businessId, b)).orderBy(desc(websiteAudits.createdAt)).limit(1),
    db.select().from(seoAudits).where(eq(seoAudits.businessId, b)).orderBy(desc(seoAudits.createdAt)).limit(1),
    db.select().from(aeoGeoAudits).where(eq(aeoGeoAudits.businessId, b)).orderBy(desc(aeoGeoAudits.createdAt)).limit(1),
    db.select().from(competitorAnalyses).where(eq(competitorAnalyses.businessId, b)).orderBy(desc(competitorAnalyses.createdAt)).limit(1),
    db.select().from(keywords).where(eq(keywords.businessId, b)).orderBy(asc(keywords.kind)),
    db.select().from(backlinkMetrics).where(eq(backlinkMetrics.businessId, b)).orderBy(desc(backlinkMetrics.fetchedAt)).limit(1),
    db.select().from(leadScores).where(eq(leadScores.leadId, leadId)).orderBy(desc(leadScores.createdAt)).limit(5),
    db.select().from(agentReviews).where(eq(agentReviews.leadId, leadId)).orderBy(desc(agentReviews.createdAt)).limit(1),
    db.select().from(agentMessages).where(eq(agentMessages.leadId, leadId)).orderBy(asc(agentMessages.createdAt)).limit(80),
    db.select().from(emailThreads).where(eq(emailThreads.leadId, leadId)).orderBy(desc(emailThreads.createdAt)),
    db.select().from(emailMessages).where(eq(emailMessages.leadId, leadId)).orderBy(asc(emailMessages.createdAt)),
    db.select().from(followUps).where(eq(followUps.leadId, leadId)).orderBy(asc(followUps.dueAt)),
    db.select().from(activities).where(eq(activities.leadId, leadId)).orderBy(desc(activities.createdAt)).limit(100),
    db.select().from(tasks).where(eq(tasks.leadId, leadId)).orderBy(asc(tasks.status), asc(tasks.dueAt)),
    db.select().from(deals).where(eq(deals.leadId, leadId)).orderBy(desc(deals.createdAt)),
    db.select().from(proposals).where(eq(proposals.leadId, leadId)).orderBy(desc(proposals.createdAt)),
    row.lead.campaignId ? db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.id, row.lead.campaignId)).limit(1) : Promise.resolve([]),
    db.select().from(agentExecutions).where(eq(agentExecutions.leadId, leadId)).orderBy(desc(agentExecutions.createdAt)).limit(40),
    listTeam(orgId),
  ]);
  const latestReview = review[0] ?? null;
  return {
    lead: row.lead, biz: row.biz, contacts: contactRows, websiteAudit: web[0] ?? null, seoAudit: seo[0] ?? null, aeoGeoAudit: aeo[0] ?? null, competitorAnalysis: comp[0] ?? null,
    keywords: kw, backlinks: bl[0] ?? null, scoreHistory: scores, review: latestReview, debate: latestReview ? msgs.filter((m) => m.reviewId === latestReview.id) : [],
    threads, messages, followUps: fus, activities: acts, tasks: taskRows, deals: dealRows, proposals: proposalRows, campaign: campaign[0] ?? null, executions: execs, team,
  };
}
export type LeadDetail = NonNullable<Awaited<ReturnType<typeof getLeadDetail>>>;

export async function pipelineBoard(orgId: string, f: LeadFilters = {}) {
  const rows = await db.select(leadCols).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(...leadWhere(orgId, f))).orderBy(sql`${leads.leadScore} desc nulls last`).limit(1500);
  const totals = await db.select({ stage: leads.stageKey, n: count(), value: sql<number>`coalesce(sum(${leads.estimatedValueCents}), 0)::float8` }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(...leadWhere(orgId, f))).groupBy(leads.stageKey);
  return PIPELINE_STAGES.map((s) => ({ ...s, leads: rows.filter((r) => r.stageKey === s.key).slice(0, 60), count: totals.find((t) => t.stage === s.key)?.n ?? 0, valueCents: Number(totals.find((t) => t.stage === s.key)?.value ?? 0) }));
}

export async function listTeam(orgId: string) {
  return db.select({ id: users.id, name: users.name, email: users.email, role: memberships.role, createdAt: memberships.createdAt }).from(memberships).innerJoin(users, eq(memberships.userId, users.id)).where(eq(memberships.organizationId, orgId)).orderBy(asc(memberships.createdAt));
}

// ───────────────────────── Dashboard ─────────────────────────
export async function overview(orgId: string) {
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const [[agg], stageRows, statusRows, [mail], [dealAgg], topLeads, dueLeads, dueTasks, recentReplies, coverage, [spend], recentActs] = await Promise.all([
    db.select({
      total: count(), qualified: n(sql`count(*) filter (where ${leads.leadScore} >= 60)`), hot: n(sql`count(*) filter (where ${leads.leadScore} >= 75)`),
      avgSeo: n(sql`round(avg(${leads.seoScore}))`), contactable: n(sql`count(*) filter (where exists (select 1 from contacts c where c.business_id = ${leads.businessId} and c.email_eligibility = 'eligible'))`),
      contacted: n(sql`count(*) filter (where ${leads.lastContactAt} is not null)`), aeoOpp: n(sql`count(*) filter (where (${leads.aeoScore} + ${leads.geoScore}) / 2 < 50)`),
      pipelineValue: sql<number>`coalesce(sum(${leads.estimatedValueCents}) filter (where ${leads.stageKey} in ('interested','meeting_scheduled','proposal_sent','negotiation')), 0)::float8`,
      qualifiedValue: sql<number>`coalesce(sum(${leads.estimatedValueCents}) filter (where ${leads.leadScore} >= 60 and ${leads.stageKey} not in ('won','lost','do_not_contact')), 0)::float8`,
    }).from(leads).where(eq(leads.organizationId, orgId)),
    db.select({ stage: leads.stageKey, n: count() }).from(leads).where(eq(leads.organizationId, orgId)).groupBy(leads.stageKey),
    db.select({ status: leads.websiteStatus, n: count() }).from(leads).where(eq(leads.organizationId, orgId)).groupBy(leads.websiteStatus),
    db.select({
      sent: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.sentAt} is not null)`), drafts: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.status} = 'draft')`),
      replies: n(sql`count(*) filter (where ${emailMessages.direction} = 'inbound')`), bounced: n(sql`count(*) filter (where ${emailMessages.status} = 'bounced')`),
    }).from(emailMessages).where(eq(emailMessages.organizationId, orgId)),
    db.select({ won: n(sql`count(*) filter (where ${deals.status} = 'won')`), revenue: sql<number>`coalesce(sum(${deals.valueCents}) filter (where ${deals.status} = 'won'), 0)::float8`, open: n(sql`count(*) filter (where ${deals.status} = 'open')`), openValue: sql<number>`coalesce(sum(${deals.valueCents}) filter (where ${deals.status} = 'open'), 0)::float8` }).from(deals).where(eq(deals.organizationId, orgId)),
    db.select(leadCols).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(leads.organizationId, orgId), isNotNull(leads.leadScore), sql`${leads.stageKey} not in ('won','lost','do_not_contact','nurture')`)).orderBy(desc(leads.leadScore)).limit(8),
    db.select(leadCols).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(leads.organizationId, orgId), lte(leads.nextFollowUpAt, end))).orderBy(asc(leads.nextFollowUpAt)).limit(8),
    db.select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, leadId: tasks.leadId }).from(tasks).where(and(eq(tasks.organizationId, orgId), eq(tasks.status, "open"))).orderBy(sql`${tasks.dueAt} asc nulls last`).limit(8),
    db.select({ id: emailMessages.id, leadId: emailMessages.leadId, name: businesses.name, body: emailMessages.body, classification: emailMessages.classification, at: emailMessages.createdAt }).from(emailMessages).innerJoin(leads, eq(emailMessages.leadId, leads.id)).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.direction, "inbound"))).orderBy(desc(emailMessages.createdAt)).limit(6),
    db.select({ researched: n(sql`count(distinct ${campaignTargets.locationId}) filter (where ${campaignTargets.status} = 'completed')`), pending: n(sql`count(distinct ${campaignTargets.locationId}) filter (where ${campaignTargets.status} in ('pending','running'))`) }).from(campaignTargets).where(eq(campaignTargets.organizationId, orgId)),
    db.select({ month: sql<number>`coalesce(sum(${usageRecords.costMicros}), 0)::float8` }).from(usageRecords).where(and(eq(usageRecords.organizationId, orgId), sql`${usageRecords.createdAt} >= date_trunc('month', now())`)),
    db.select({ id: activities.id, leadId: activities.leadId, type: activities.type, title: activities.title, actor: activities.actor, actorType: activities.actorType, at: activities.createdAt, name: businesses.name }).from(activities).leftJoin(leads, eq(activities.leadId, leads.id)).leftJoin(businesses, eq(leads.businessId, businesses.id)).where(eq(activities.organizationId, orgId)).orderBy(desc(activities.createdAt)).limit(12),
  ]);
  const st = (k: string) => stageRows.find((r) => r.stage === k)?.n ?? 0;
  const ws = (k: string | null) => statusRows.find((r) => r.status === k)?.n ?? 0;
  return {
    totals: { ...agg, pipelineValue: Number(agg.pipelineValue), qualifiedValue: Number(agg.qualifiedValue) },
    stages: PIPELINE_STAGES.map((s) => ({ key: s.key, name: s.name, count: st(s.key) })),
    website: { no_website: ws("no_website"), needs_redesign: ws("needs_redesign"), technical_issues: ws("technical_issues"), needs_seo: ws("needs_seo"), strong: ws("strong"), needs_investigation: ws("needs_investigation"), pending: ws(null) },
    email: mail, deals: { ...dealAgg, revenue: Number(dealAgg.revenue), openValue: Number(dealAgg.openValue) },
    interested: st("interested") + st("meeting_scheduled") + st("proposal_sent") + st("negotiation"),
    topLeads, dueLeads, dueTasks, recentReplies, coverage: coverage[0], monthSpendMicros: Number(spend.month), recentActivity: recentActs,
  };
}

// ───────────────────────── Command center & agents ─────────────────────────
export async function commandCenter(orgId: string) {
  const [taskAgg, active, queue, failed, completed, workflows, messages, [usage], byProvider, awaiting] = await Promise.all([
    // Live states (queued/running/paused) are counted in full; finished states cover the last 7 days.
    db.select({ status: agentTasks.status, n: count() }).from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), or(inArray(agentTasks.status, ["queued", "running", "paused"]), gte(agentTasks.createdAt, new Date(Date.now() - 7 * 86400_000))))).groupBy(agentTasks.status),
    db.select().from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), eq(agentTasks.status, "running"))).orderBy(desc(agentTasks.startedAt)).limit(20),
    db.select().from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), inArray(agentTasks.status, ["queued", "paused"]))).orderBy(asc(agentTasks.priority), asc(agentTasks.createdAt)).limit(25),
    db.select().from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), eq(agentTasks.status, "failed"))).orderBy(desc(agentTasks.finishedAt)).limit(15),
    db.select().from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), eq(agentTasks.status, "succeeded"))).orderBy(desc(agentTasks.finishedAt)).limit(15),
    db.select().from(workflowExecutions).where(eq(workflowExecutions.organizationId, orgId)).orderBy(desc(workflowExecutions.startedAt)).limit(10),
    db.select({ m: agentMessages, name: businesses.name }).from(agentMessages).leftJoin(leads, eq(agentMessages.leadId, leads.id)).leftJoin(businesses, eq(leads.businessId, businesses.id)).where(eq(agentMessages.organizationId, orgId)).orderBy(desc(agentMessages.createdAt)).limit(20),
    db.select({ today: sql<number>`coalesce(sum(${usageRecords.costMicros}) filter (where ${usageRecords.createdAt} >= date_trunc('day', now())), 0)::float8`, month: sql<number>`coalesce(sum(${usageRecords.costMicros}) filter (where ${usageRecords.createdAt} >= date_trunc('month', now())), 0)::float8`, tokens: sql<number>`coalesce(sum(${usageRecords.units}) filter (where ${usageRecords.provider} = 'anthropic' and ${usageRecords.createdAt} >= date_trunc('month', now())), 0)::float8` }).from(usageRecords).where(eq(usageRecords.organizationId, orgId)),
    db.select({ provider: usageRecords.provider, calls: count(), cost: sql<number>`coalesce(sum(${usageRecords.costMicros}), 0)::float8`, estimated: sql<boolean>`bool_or(${usageRecords.estimated})` }).from(usageRecords).where(and(eq(usageRecords.organizationId, orgId), sql`${usageRecords.createdAt} >= date_trunc('month', now())`)).groupBy(usageRecords.provider),
    db.select().from(campaigns).where(and(eq(campaigns.organizationId, orgId), eq(campaigns.status, "awaiting_approval"))).orderBy(desc(campaigns.createdAt)).limit(10),
  ]);
  const wfIds = workflows.map((w) => w.id);
  const progress = wfIds.length ? await db.select({ wf: agentTasks.workflowExecutionId, type: agentTasks.type, status: agentTasks.status, n: count() }).from(agentTasks).where(inArray(agentTasks.workflowExecutionId, wfIds)).groupBy(agentTasks.workflowExecutionId, agentTasks.type, agentTasks.status) : [];
  const findings = await db.select({ id: activities.id, leadId: activities.leadId, title: activities.title, at: activities.createdAt, actor: activities.actor, name: businesses.name }).from(activities).leftJoin(leads, eq(activities.leadId, leads.id)).leftJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(activities.organizationId, orgId), inArray(activities.type, ["audit", "score", "email_received", "opt_out"]))).orderBy(desc(activities.createdAt)).limit(15);
  return {
    counts: Object.fromEntries(taskAgg.map((t) => [t.status, t.n])) as Record<string, number>, active, queue, failed, completed,
    workflows: workflows.map((w) => ({ ...w, progress: progress.filter((p) => p.wf === w.id) })), messages, findings, awaiting,
    usage: { todayMicros: Number(usage.today), monthMicros: Number(usage.month), monthTokens: Number(usage.tokens) }, byProvider: byProvider.map((p) => ({ ...p, cost: Number(p.cost) })),
  };
}

export async function listAgents(orgId: string) {
  const [agents, promptRows, stats, running] = await Promise.all([
    db.select().from(aiAgents).where(eq(aiAgents.organizationId, orgId)).orderBy(asc(aiAgents.createdAt)),
    db.select().from(prompts).where(eq(prompts.organizationId, orgId)).orderBy(desc(prompts.version)),
    db.select({ key: agentExecutions.agentKey, runs: count(), failed: n(sql`count(*) filter (where ${agentExecutions.status} = 'failed')`), ai: n(sql`count(*) filter (where ${agentExecutions.model} is not null)`), cost: sql<number>`coalesce(sum(${agentExecutions.costMicros}), 0)::float8`, tokens: sql<number>`coalesce(sum(${agentExecutions.inputTokens} + ${agentExecutions.outputTokens}), 0)::float8`, avgMs: n(sql`round(avg(${agentExecutions.durationMs}))`), last: sql<Date | null>`max(${agentExecutions.createdAt})` }).from(agentExecutions).where(and(eq(agentExecutions.organizationId, orgId), gte(agentExecutions.createdAt, new Date(Date.now() - 30 * 86400_000)))).groupBy(agentExecutions.agentKey),
    db.select({ key: agentTasks.agentKey, running: n(sql`count(*) filter (where ${agentTasks.status} = 'running')`), queued: n(sql`count(*) filter (where ${agentTasks.status} = 'queued')`) }).from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), inArray(agentTasks.status, ["queued", "running"]))).groupBy(agentTasks.agentKey),
  ]);
  return agents.map((a) => {
    const s = stats.find((x) => x.key === a.key), r = running.find((x) => x.key === a.key);
    return { ...a, prompts: promptRows.filter((p) => p.agentId === a.id), stats: { runs: s?.runs ?? 0, failed: s?.failed ?? 0, aiRuns: s?.ai ?? 0, costMicros: Number(s?.cost ?? 0), tokens: Number(s?.tokens ?? 0), avgMs: s?.avgMs ?? 0, last: s?.last ?? null }, running: r?.running ?? 0, queued: r?.queued ?? 0 };
  });
}

export async function agentActivity(orgId: string, f: { agent?: string; status?: string; page?: number } = {}) {
  const page = Math.max(1, f.page ?? 1), pageSize = 50;
  const tw = and(eq(agentTasks.organizationId, orgId), f.agent ? eq(agentTasks.agentKey, f.agent) : undefined, f.status ? eq(agentTasks.status, f.status) : undefined);
  const [taskRows, [{ total }], execs, messages] = await Promise.all([
    db.select({ t: agentTasks, name: businesses.name }).from(agentTasks).leftJoin(leads, eq(agentTasks.leadId, leads.id)).leftJoin(businesses, eq(leads.businessId, businesses.id)).where(tw).orderBy(desc(agentTasks.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(agentTasks).where(tw),
    db.select({ e: agentExecutions, name: businesses.name }).from(agentExecutions).leftJoin(leads, eq(agentExecutions.leadId, leads.id)).leftJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(agentExecutions.organizationId, orgId), f.agent ? eq(agentExecutions.agentKey, f.agent) : undefined)).orderBy(desc(agentExecutions.createdAt)).limit(60),
    db.select({ m: agentMessages, name: businesses.name }).from(agentMessages).leftJoin(leads, eq(agentMessages.leadId, leads.id)).leftJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(agentMessages.organizationId, orgId), f.agent ? eq(agentMessages.fromAgent, f.agent) : undefined)).orderBy(desc(agentMessages.createdAt)).limit(60),
  ]);
  return { tasks: taskRows, total, page, pageSize, executions: execs, messages };
}

// ───────────────────────── Campaigns & geography ─────────────────────────
export async function listCampaigns(orgId: string, type = "discovery") {
  const rows = await db.select().from(campaigns).where(and(eq(campaigns.organizationId, orgId), eq(campaigns.type, type))).orderBy(desc(campaigns.createdAt)).limit(60);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [targets, leadAgg, cost] = await Promise.all([
    db.select({ t: campaignTargets, city: locations.city, state: locations.state }).from(campaignTargets).innerJoin(locations, eq(campaignTargets.locationId, locations.id)).where(inArray(campaignTargets.campaignId, ids)),
    db.select({ id: leads.campaignId, total: count(), analyzed: n(sql`count(*) filter (where ${leads.leadScore} is not null)`), qualified: n(sql`count(*) filter (where ${leads.leadScore} >= 60)`), drafted: n(sql`count(*) filter (where ${leads.emailStatus} <> 'none')`), contacted: n(sql`count(*) filter (where ${leads.lastContactAt} is not null)`), replied: n(sql`count(*) filter (where ${leads.emailStatus} = 'replied')`), won: n(sql`count(*) filter (where ${leads.stageKey} = 'won')`) }).from(leads).where(inArray(leads.campaignId, ids)).groupBy(leads.campaignId),
    db.select({ id: usageRecords.campaignId, cost: sql<number>`coalesce(sum(${usageRecords.costMicros}), 0)::float8` }).from(usageRecords).where(inArray(usageRecords.campaignId, ids)).groupBy(usageRecords.campaignId),
  ]);
  return rows.map((c) => ({ ...c, targets: targets.filter((t) => t.t.campaignId === c.id).map((t) => ({ ...t.t, city: t.city, state: t.state })), stats: leadAgg.find((l) => l.id === c.id) ?? { total: 0, analyzed: 0, qualified: 0, drafted: 0, contacted: 0, replied: 0, won: 0 }, costMicros: Number(cost.find((x) => x.id === c.id)?.cost ?? 0) }));
}
export type CampaignRow = Awaited<ReturnType<typeof listCampaigns>>[number];

export async function geoCoverage(orgId: string) {
  const [cities, states, history] = await Promise.all([
    db.select({
      locationId: locations.id, city: locations.city, state: locations.state, population: locations.population,
      discovered: count(), qualified: n(sql`count(*) filter (where ${leads.leadScore} >= 60)`),
      contactable: n(sql`count(*) filter (where exists (select 1 from contacts c where c.business_id = ${businesses.id} and c.email_eligibility = 'eligible'))`),
      contacted: n(sql`count(*) filter (where ${leads.lastContactAt} is not null)`), won: n(sql`count(*) filter (where ${leads.stageKey} = 'won')`),
      industries: sql<string[]>`array_agg(distinct ${businesses.industry})`,
    }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).innerJoin(locations, eq(businesses.locationId, locations.id)).where(eq(leads.organizationId, orgId)).groupBy(locations.id).orderBy(sql`count(*) desc`).limit(300),
    db.select({ state: businesses.state, discovered: count(), qualified: n(sql`count(*) filter (where ${leads.leadScore} >= 60)`), contacted: n(sql`count(*) filter (where ${leads.lastContactAt} is not null)`), won: n(sql`count(*) filter (where ${leads.stageKey} = 'won')`) }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(eq(leads.organizationId, orgId)).groupBy(businesses.state),
    db.select({ t: campaignTargets, city: locations.city, state: locations.state, campaign: campaigns.name }).from(campaignTargets).innerJoin(locations, eq(campaignTargets.locationId, locations.id)).innerJoin(campaigns, eq(campaignTargets.campaignId, campaigns.id)).where(eq(campaignTargets.organizationId, orgId)).orderBy(sql`${campaignTargets.lastRunAt} desc nulls last`).limit(100),
  ]);
  const [cov] = await db.select({ researched: n(sql`count(distinct ${campaignTargets.locationId}) filter (where ${campaignTargets.status} = 'completed')`), pending: n(sql`count(distinct ${campaignTargets.locationId}) filter (where ${campaignTargets.status} in ('pending','running'))`) }).from(campaignTargets).where(eq(campaignTargets.organizationId, orgId));
  return { cities, states, history, summary: { citiesResearched: cov.researched, citiesPending: cov.pending, discovered: cities.reduce((s, c) => s + c.discovered, 0), qualified: cities.reduce((s, c) => s + c.qualified, 0), contactable: cities.reduce((s, c) => s + c.contactable, 0), contacted: cities.reduce((s, c) => s + c.contacted, 0), won: cities.reduce((s, c) => s + c.won, 0) } };
}

export async function topCities(state?: string, limit = 40) {
  return db.select().from(locations).where(state ? eq(locations.state, state) : undefined).orderBy(sql`${locations.population} desc nulls last`).limit(limit);
}

// ───────────────────────── Audit list pages ─────────────────────────
export async function auditList(orgId: string, kind: "website" | "seo" | "aeo" | "competitor", f: { q?: string; page?: number; filter?: string } = {}) {
  const page = Math.max(1, f.page ?? 1), pageSize = 40;
  const t = { website: websiteAudits, seo: seoAudits, aeo: aeoGeoAudits, competitor: competitorAnalyses }[kind];
  // Latest audit per business.
  const latest = sql`${t.createdAt} = (select max(x.created_at) from ${t} x where x.business_id = ${t.businessId})`;
  const where = and(eq(t.organizationId, orgId), latest, f.q ? ilike(businesses.name, `%${f.q}%`) : undefined, kind === "website" && f.filter ? eq(websiteAudits.category, f.filter) : undefined);
  const [rows, [{ total }]] = await Promise.all([
    db.select({ audit: t, leadId: leads.id, name: businesses.name, domain: businesses.domain, city: businesses.city, state: businesses.state, industry: businesses.industry, leadScore: leads.leadScore }).from(t).innerJoin(businesses, eq(t.businessId, businesses.id)).innerJoin(leads, eq(leads.businessId, businesses.id)).where(where).orderBy(kind === "competitor" ? sql`${t.score} desc nulls last` : sql`${t.score} asc nulls last`).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(t).innerJoin(businesses, eq(t.businessId, businesses.id)).innerJoin(leads, eq(leads.businessId, businesses.id)).where(where),
  ]);
  return { rows, total, page, pageSize };
}

/** Most frequent failing checks across the latest audits of a kind. */
export async function commonIssues(orgId: string, kind: "website" | "seo" | "aeo", limit = 12) {
  const table = { website: "website_audits", seo: "seo_audits", aeo: "aeo_geo_audits" }[kind];
  const rows = await db.execute(sql`
    select c->>'id' as id, c->>'label' as label, c->>'area' as area, c->>'severity' as severity, count(*)::int as n
    from ${sql.raw(table)} a, jsonb_array_elements(coalesce(a.findings->'checks', '[]'::jsonb)) c
    where a.organization_id = ${orgId} and c->>'status' = 'fail'
      and a.created_at = (select max(x.created_at) from ${sql.raw(table)} x where x.business_id = a.business_id)
    group by 1, 2, 3, 4 order by n desc limit ${limit}`);
  return rows as unknown as Array<{ id: string; label: string; area: string; severity: string; n: number }>;
}

// ───────────────────────── Email ─────────────────────────
export async function inbox(orgId: string, tab: string) {
  const base = db.select({ msg: emailMessages, thread: emailThreads, leadId: leads.id, name: businesses.name, city: businesses.city, state: businesses.state, leadScore: leads.leadScore, stageKey: leads.stageKey, contact: contacts })
    .from(emailMessages).innerJoin(emailThreads, eq(emailMessages.threadId, emailThreads.id)).innerJoin(leads, eq(emailMessages.leadId, leads.id)).innerJoin(businesses, eq(leads.businessId, businesses.id)).leftJoin(contacts, eq(emailThreads.contactId, contacts.id));
  const cond = {
    approvals: and(eq(emailMessages.direction, "outbound"), eq(emailMessages.status, "draft")),
    replies: eq(emailMessages.direction, "inbound"),
    scheduled: and(eq(emailMessages.direction, "outbound"), inArray(emailMessages.status, ["approved", "scheduled", "sending"])),
    sent: and(eq(emailMessages.direction, "outbound"), inArray(emailMessages.status, ["sent", "delivered"])),
    problems: and(eq(emailMessages.direction, "outbound"), inArray(emailMessages.status, ["failed", "bounced"])),
  }[tab] ?? eq(emailMessages.direction, "inbound");
  const rows = await base.where(and(eq(emailMessages.organizationId, orgId), cond)).orderBy(tab === "approvals" ? sql`${leads.leadScore} desc nulls last` : desc(emailMessages.createdAt)).limit(100);
  const counts = await db.select({ approvals: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.status} = 'draft')`), replies: n(sql`count(*) filter (where ${emailMessages.direction} = 'inbound')`), scheduled: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.status} in ('approved','scheduled','sending'))`), sent: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.status} in ('sent','delivered'))`), problems: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.status} in ('failed','bounced'))`) }).from(emailMessages).where(eq(emailMessages.organizationId, orgId));
  return { rows, counts: counts[0] };
}
export type InboxRow = Awaited<ReturnType<typeof inbox>>["rows"][number];

export async function threadMessages(orgId: string, threadId: string) {
  return db.select().from(emailMessages).where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.threadId, threadId))).orderBy(asc(emailMessages.createdAt));
}

export async function emailSetup(orgId: string) {
  const [accounts, templates, sequences, suppression, [stats], byApproach] = await Promise.all([
    db.select().from(emailAccounts).where(eq(emailAccounts.organizationId, orgId)).orderBy(desc(emailAccounts.isDefault), asc(emailAccounts.createdAt)),
    db.select().from(emailTemplates).where(eq(emailTemplates.organizationId, orgId)).orderBy(asc(emailTemplates.approach)),
    db.select().from(emailCampaigns).where(eq(emailCampaigns.organizationId, orgId)).orderBy(asc(emailCampaigns.createdAt)),
    db.select().from(suppressionLists).where(eq(suppressionLists.organizationId, orgId)).orderBy(desc(suppressionLists.createdAt)).limit(200),
    db.select({
      sent: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.sentAt} is not null)`), bounced: n(sql`count(*) filter (where ${emailMessages.status} = 'bounced')`),
      replies: n(sql`count(*) filter (where ${emailMessages.direction} = 'inbound')`), positive: n(sql`count(*) filter (where ${emailMessages.direction} = 'inbound' and ${emailMessages.classification}->>'intent' in ('positive','pricing_request','info_request'))`),
      negative: n(sql`count(*) filter (where ${emailMessages.direction} = 'inbound' and ${emailMessages.classification}->>'intent' in ('not_interested','unsubscribe'))`),
      sentToday: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.sentAt} >= date_trunc('day', now()))`), threads: n(sql`count(distinct ${emailMessages.threadId}) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.sentAt} is not null)`),
    }).from(emailMessages).where(eq(emailMessages.organizationId, orgId)),
    db.select({ approach: emailMessages.approach, sent: count(), replied: n(sql`count(*) filter (where ${emailThreads.status} = 'replied')`) }).from(emailMessages).innerJoin(emailThreads, eq(emailMessages.threadId, emailThreads.id)).where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.step, "initial"), isNotNull(emailMessages.sentAt))).groupBy(emailMessages.approach),
  ]);
  return {
    accounts: accounts.map((a) => { const c = decryptJson<Record<string, string>>(a.credentials); return { ...a, credentials: null, hasCredentials: Boolean(c), credentialHints: c ? { host: c.host ?? null, port: c.port ?? null, user: c.user ?? null, imapHost: c.imapHost ?? null, imapPort: c.imapPort ?? null, imapUser: c.imapUser ?? null, email: c.email ?? null } : null }; }),
    templates, sequences, suppression, stats, byApproach,
  };
}

export async function followUpCalendar(orgId: string) {
  const [scheduled, taskRows, drafts] = await Promise.all([
    db.select({ f: followUps, leadId: leads.id, name: businesses.name, city: businesses.city, state: businesses.state, leadScore: leads.leadScore, stageKey: leads.stageKey }).from(followUps).innerJoin(leads, eq(followUps.leadId, leads.id)).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(followUps.organizationId, orgId), inArray(followUps.status, ["scheduled", "drafted"]))).orderBy(asc(followUps.dueAt)).limit(300),
    db.select({ t: tasks, name: businesses.name }).from(tasks).leftJoin(leads, eq(tasks.leadId, leads.id)).leftJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(tasks.organizationId, orgId), or(eq(tasks.status, "open"), gte(tasks.completedAt, new Date(Date.now() - 3 * 86400_000))))).orderBy(asc(tasks.status), sql`${tasks.dueAt} asc nulls last`).limit(200),
    db.select({ leadId: leads.id, name: businesses.name, due: leads.nextFollowUpAt, stageKey: leads.stageKey }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(leads.organizationId, orgId), isNotNull(leads.nextFollowUpAt), sql`not exists (select 1 from follow_ups f where f.lead_id = ${leads.id} and f.status = 'scheduled')`)).orderBy(asc(leads.nextFollowUpAt)).limit(100),
  ]);
  return { scheduled, tasks: taskRows, manual: drafts };
}

// ───────────────────────── Marketing, workflows, reports ─────────────────────────
export async function marketingData(orgId: string) {
  const [assets, camps, stats, pending] = await Promise.all([
    db.select().from(marketingAssets).where(eq(marketingAssets.organizationId, orgId)).orderBy(desc(marketingAssets.createdAt)).limit(100),
    listCampaigns(orgId, "marketing"), marketStats(orgId),
    db.select({ n: count() }).from(agentTasks).where(and(eq(agentTasks.organizationId, orgId), eq(agentTasks.type, "generate_asset"), inArray(agentTasks.status, ["queued", "running"]))),
  ]);
  return { assets, campaigns: camps, stats, pending: pending[0].n };
}

export async function workflowData(orgId: string) {
  const [defs, execs] = await Promise.all([
    db.select().from(workflowDefinitions).where(eq(workflowDefinitions.organizationId, orgId)).orderBy(desc(workflowDefinitions.isDefault), asc(workflowDefinitions.createdAt)),
    db.select().from(workflowExecutions).where(eq(workflowExecutions.organizationId, orgId)).orderBy(desc(workflowExecutions.startedAt)).limit(30),
  ]);
  const ids = execs.map((e) => e.id);
  const progress = ids.length ? await db.select({ wf: agentTasks.workflowExecutionId, type: agentTasks.type, status: agentTasks.status, n: count() }).from(agentTasks).where(inArray(agentTasks.workflowExecutionId, ids)).groupBy(agentTasks.workflowExecutionId, agentTasks.type, agentTasks.status) : [];
  const errors = ids.length ? await db.select({ wf: agentTasks.workflowExecutionId, id: agentTasks.id, type: agentTasks.type, title: agentTasks.title, error: agentTasks.error, at: agentTasks.finishedAt }).from(agentTasks).where(and(inArray(agentTasks.workflowExecutionId, ids), eq(agentTasks.status, "failed"))).orderBy(desc(agentTasks.finishedAt)).limit(60) : [];
  return { definitions: defs, executions: execs.map((e) => ({ ...e, progress: progress.filter((p) => p.wf === e.id), errors: errors.filter((x) => x.wf === e.id) })) };
}

export async function reportableLeads(orgId: string, q?: string) {
  return db.select({ id: leads.id, name: businesses.name, domain: businesses.domain, city: businesses.city, state: businesses.state, industry: businesses.industry, websiteScore: leads.websiteScore, seoScore: leads.seoScore, aeoScore: leads.aeoScore, geoScore: leads.geoScore, leadScore: leads.leadScore, websiteStatus: leads.websiteStatus, analyzedAt: leads.lastAnalyzedAt })
    .from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(and(eq(leads.organizationId, orgId), isNotNull(leads.websiteStatus), q ? ilike(businesses.name, `%${q}%`) : undefined)).orderBy(sql`${leads.lastAnalyzedAt} desc nulls last`).limit(100);
}

// ───────────────────────── Analytics ─────────────────────────
export async function analytics(orgId: string, f: { from?: Date; to?: Date; campaignId?: string } = {}) {
  const from = f.from ?? new Date(Date.now() - 90 * 86400_000), to = f.to ?? new Date();
  const lw = and(eq(leads.organizationId, orgId), gte(leads.createdAt, from), lte(leads.createdAt, to), f.campaignId ? eq(leads.campaignId, f.campaignId) : undefined);
  const group = (col: typeof businesses.state | typeof businesses.city | typeof businesses.industry | typeof businesses.source) => db.select({ name: col, total: count(), qualified: n(sql`count(*) filter (where ${leads.leadScore} >= 60)`), hot: n(sql`count(*) filter (where ${leads.leadScore} >= 75)`), contacted: n(sql`count(*) filter (where ${leads.lastContactAt} is not null)`), replied: n(sql`count(*) filter (where ${leads.emailStatus} = 'replied')`), interested: n(sql`count(*) filter (where ${leads.stageKey} in ('interested','meeting_scheduled','proposal_sent','negotiation','won'))`), won: n(sql`count(*) filter (where ${leads.stageKey} = 'won')`) }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(lw).groupBy(col).orderBy(sql`count(*) desc`).limit(15);
  const [[totals], byState, byCity, byIndustry, bySource, byStatus, byService, [mail], byApproach, [dealAgg], [cost], trend, webIssues, seoIssues, camps] = await Promise.all([
    db.select({ total: count(), qualified: n(sql`count(*) filter (where ${leads.leadScore} >= 60)`), hot: n(sql`count(*) filter (where ${leads.leadScore} >= 75)`), avgSeo: n(sql`round(avg(${leads.seoScore}))`), avgWeb: n(sql`round(avg(${leads.websiteScore}))`), avgAeo: n(sql`round(avg(${leads.aeoScore}))`), avgGeo: n(sql`round(avg(${leads.geoScore}))`), localOpp: n(sql`count(*) filter (where exists (select 1 from seo_audits s where s.business_id = ${leads.businessId} and s.local_score < 55))`), aeoOpp: n(sql`count(*) filter (where (${leads.aeoScore} + ${leads.geoScore}) / 2 < 50)`), meetings: n(sql`count(*) filter (where ${leads.stageKey} in ('meeting_scheduled','proposal_sent','negotiation','won'))`), proposals: n(sql`count(*) filter (where ${leads.stageKey} in ('proposal_sent','negotiation','won'))`), won: n(sql`count(*) filter (where ${leads.stageKey} = 'won')`), contacted: n(sql`count(*) filter (where ${leads.lastContactAt} is not null)`) }).from(leads).where(lw),
    group(businesses.state), group(businesses.city), group(businesses.industry), group(businesses.source),
    db.select({ name: leads.websiteStatus, total: count() }).from(leads).where(lw).groupBy(leads.websiteStatus),
    db.select({ name: leads.recommendedService, total: count(), contacted: n(sql`count(*) filter (where ${leads.lastContactAt} is not null)`), replied: n(sql`count(*) filter (where ${leads.emailStatus} = 'replied')`), won: n(sql`count(*) filter (where ${leads.stageKey} = 'won')`) }).from(leads).where(and(lw, isNotNull(leads.recommendedService))).groupBy(leads.recommendedService),
    db.select({ sent: n(sql`count(*) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.sentAt} is not null)`), threads: n(sql`count(distinct ${emailMessages.threadId}) filter (where ${emailMessages.direction} = 'outbound' and ${emailMessages.sentAt} is not null)`), bounced: n(sql`count(*) filter (where ${emailMessages.status} = 'bounced')`), replies: n(sql`count(distinct ${emailMessages.threadId}) filter (where ${emailMessages.direction} = 'inbound')`), positive: n(sql`count(distinct ${emailMessages.threadId}) filter (where ${emailMessages.direction} = 'inbound' and ${emailMessages.classification}->>'intent' in ('positive','pricing_request','info_request'))`), negative: n(sql`count(distinct ${emailMessages.threadId}) filter (where ${emailMessages.direction} = 'inbound' and ${emailMessages.classification}->>'intent' in ('not_interested','unsubscribe'))`) }).from(emailMessages).innerJoin(leads, eq(emailMessages.leadId, leads.id)).where(and(eq(emailMessages.organizationId, orgId), gte(emailMessages.createdAt, from), lte(emailMessages.createdAt, to), f.campaignId ? eq(leads.campaignId, f.campaignId) : undefined)),
    db.select({ name: emailMessages.approach, sent: count(), replied: n(sql`count(*) filter (where ${emailThreads.status} = 'replied')`) }).from(emailMessages).innerJoin(emailThreads, eq(emailMessages.threadId, emailThreads.id)).innerJoin(leads, eq(emailMessages.leadId, leads.id)).where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.step, "initial"), isNotNull(emailMessages.sentAt), gte(emailMessages.sentAt, from), f.campaignId ? eq(leads.campaignId, f.campaignId) : undefined)).groupBy(emailMessages.approach),
    db.select({ won: n(sql`count(*) filter (where ${deals.status} = 'won')`), revenue: sql<number>`coalesce(sum(${deals.valueCents}) filter (where ${deals.status} = 'won'), 0)::float8`, avg: sql<number>`coalesce(avg(${deals.valueCents}) filter (where ${deals.status} = 'won'), 0)::float8`, openValue: sql<number>`coalesce(sum(${deals.valueCents}) filter (where ${deals.status} = 'open'), 0)::float8` }).from(deals).innerJoin(leads, eq(deals.leadId, leads.id)).where(and(eq(deals.organizationId, orgId), gte(deals.createdAt, from), lte(deals.createdAt, to), f.campaignId ? eq(leads.campaignId, f.campaignId) : undefined)),
    db.select({ total: sql<number>`coalesce(sum(${usageRecords.costMicros}), 0)::float8`, ai: sql<number>`coalesce(sum(${usageRecords.costMicros}) filter (where ${usageRecords.provider} = 'anthropic'), 0)::float8` }).from(usageRecords).where(and(eq(usageRecords.organizationId, orgId), gte(usageRecords.createdAt, from), lte(usageRecords.createdAt, to), f.campaignId ? eq(usageRecords.campaignId, f.campaignId) : undefined)),
    db.select({ day: sql<string>`to_char(date_trunc('week', ${leads.createdAt}), 'Mon DD')`, wk: sql<Date>`date_trunc('week', ${leads.createdAt})`, discovered: count(), qualified: n(sql`count(*) filter (where ${leads.leadScore} >= 60)`) }).from(leads).where(lw).groupBy(sql`date_trunc('week', ${leads.createdAt})`).orderBy(sql`date_trunc('week', ${leads.createdAt})`),
    commonIssues(orgId, "website", 8), commonIssues(orgId, "seo", 8), listCampaigns(orgId),
  ]);
  const costMicros = Number(cost.total);
  return {
    range: { from, to }, totals, byState, byCity, byIndustry, bySource, byStatus, byService, email: mail, byApproach, trend: trend.map((t) => ({ name: t.day, discovered: t.discovered, qualified: t.qualified })),
    deals: { won: dealAgg.won, revenue: Number(dealAgg.revenue), avg: Number(dealAgg.avg), openValue: Number(dealAgg.openValue) },
    cost: { totalMicros: costMicros, aiMicros: Number(cost.ai), perQualifiedMicros: totals.qualified ? Math.round(costMicros / totals.qualified) : null, perAcquisitionMicros: dealAgg.won ? Math.round(costMicros / dealAgg.won) : null, perLeadMicros: totals.total ? Math.round(costMicros / totals.total) : null },
    webIssues, seoIssues, campaigns: camps,
  };
}

// ───────────────────────── Integrations & settings ─────────────────────────
export async function integrationStatus(orgId: string) {
  const rows = await db.select().from(integrations).where(eq(integrations.organizationId, orgId));
  const usage = await db.select({ provider: usageRecords.provider, calls: count(), cost: sql<number>`coalesce(sum(${usageRecords.costMicros}), 0)::float8`, last: sql<Date | null>`max(${usageRecords.createdAt})` }).from(usageRecords).where(and(eq(usageRecords.organizationId, orgId), gte(usageRecords.createdAt, new Date(Date.now() - 30 * 86400_000)))).groupBy(usageRecords.provider);
  return Promise.all(PROVIDERS.map(async (p) => {
    const row = rows.find((r) => r.provider === p.key);
    const stored = decryptJson<Record<string, string>>(row?.credentials);
    const fromEnv = !stored && Boolean(await getCredentials(orgId, p.key));
    const u = usage.find((x) => x.provider === (p.key === "osm" ? "osm" : p.key));
    return {
      ...p, source: stored ? "workspace" : fromEnv ? "environment" : p.keyless ? "keyless" : "none",
      status: stored ? row!.status : fromEnv ? "connected" : p.keyless ? "connected" : "not_connected",
      statusDetail: stored ? row!.statusDetail : fromEnv ? `Using ${p.envVar} from the server environment.` : p.keyless ? (p.key === "pagespeed" ? "Keyless mode — heavily rate limited. Add a key for reliable Core Web Vitals." : "No key required.") : "Not connected.",
      lastVerifiedAt: row?.lastVerifiedAt ?? null, masked: stored ? Object.fromEntries(Object.entries(stored).filter(([, v]) => v).map(([k, v]) => [k, maskSecret(v)])) : {},
      usage: u ? { calls: u.calls, costMicros: Number(u.cost), last: u.last } : null,
    };
  }));
}

export async function settingsData(orgId: string) {
  const [team, logs, suppression] = await Promise.all([
    listTeam(orgId),
    db.select({ l: auditLogs, user: users.name }).from(auditLogs).leftJoin(users, eq(auditLogs.userId, users.id)).where(eq(auditLogs.organizationId, orgId)).orderBy(desc(auditLogs.createdAt)).limit(60),
    db.select({ n: count() }).from(suppressionLists).where(eq(suppressionLists.organizationId, orgId)),
  ]);
  return { team, auditLogs: logs, suppressionCount: suppression[0].n };
}

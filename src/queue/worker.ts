import { randomUUID } from "node:crypto";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentTasks, campaigns, campaignTargets, contacts, emailMessages, emailThreads, leads, organizations, workflowDefinitions, workflowExecutions, type AgentTask } from "@/db/schema";
import type { Ctx } from "@/lib/integrations";
import { resolveSettings } from "@/lib/constants";
import { sleep } from "@/lib/utils";
import { runDiscovery, verifyWebsite } from "@/agents/discovery";
import { runAeoGeoAudit, runCompetitorAnalysis, runQualification, runSeoAudit, runWebsiteAudit } from "@/agents/intelligence";
import { runEmailDraft, runStrategyReview } from "@/agents/sales";
import { draftFollowUp, sendMessage, syncInbox, tickOutreach } from "@/agents/outreach";
import { generateAsset } from "@/agents/marketing";
import { monthSpendMicros, getOrg, logActivity } from "@/server/crm";
import { claim, defer, enqueue, fail, finalizeWorkflowIfDone, reapStale, succeed } from "./queue";
import { enqueueLeadTask, launchCampaign, createCampaign, nextChainTask, type ChainOpts } from "./workflow";

type Outcome = { result?: Record<string, unknown>; stopChain?: boolean; deferUntil?: Date; note?: string };

async function advance(task: AgentTask, current: string, opts: ChainOpts) {
  if (!task.leadId) return;
  const next = await nextChainTask(task.organizationId, current, opts);
  if (next) await enqueueLeadTask(task.organizationId, task.leadId, next, { workflowExecutionId: task.workflowExecutionId, campaignId: task.campaignId, chain: opts });
}

async function handle(task: AgentTask): Promise<Outcome> {
  const ctx: Ctx = { orgId: task.organizationId, campaignId: task.campaignId, leadId: task.leadId, taskId: task.id, agentKey: task.agentKey };
  const p = task.payload as { chain?: ChainOpts; targetId?: string; analyze?: boolean; messageId?: string; followUpId?: string; assetType?: string; brief?: string; campaignId?: string };
  const chain = p.chain ?? {};

  switch (task.type) {
    case "discover": {
      const r = await runDiscovery(ctx, p.targetId!);
      if (p.analyze !== false) for (const leadId of r.created) await enqueueLeadTask(task.organizationId, leadId, "verify_website", { workflowExecutionId: task.workflowExecutionId, campaignId: task.campaignId, chain });
      return { result: { created: r.created.length, duplicates: r.duplicates, sources: r.sources } };
    }
    case "verify_website": {
      const r = await verifyWebsite(ctx, task.leadId!);
      if (r.status === "rejected") return { result: r, stopChain: true };
      return { result: r };
    }
    case "website_audit": return { result: await runWebsiteAudit(ctx, task.leadId!, { force: chain.force }) };
    case "seo_audit": return { result: await runSeoAudit(ctx, task.leadId!, { force: chain.force }) };
    case "aeo_geo_audit": return { result: await runAeoGeoAudit(ctx, task.leadId!, { force: chain.force }) };
    case "competitor_analysis": return { result: await runCompetitorAnalysis(ctx, task.leadId!) };
    case "qualify": {
      const r = await runQualification(ctx, task.leadId!);
      // Sales review and email drafting are reserved for qualified leads unless explicitly requested.
      return { result: r, stopChain: !r.qualified && !chain.ignoreScore };
    }
    case "strategy_review": return { result: await runStrategyReview(ctx, task.leadId!) };
    case "draft_email": {
      const r = await runEmailDraft(ctx, task.leadId!, { regenerate: chain.force });
      if (r.drafted && r.messageId) await maybeAutoApprove(ctx, task.leadId!, r.messageId);
      return { result: r };
    }
    case "send_email": {
      const r = await sendMessage(ctx, p.messageId!);
      if (r.sent) return { result: { sent: true } };
      if (r.retryAt) return { deferUntil: r.retryAt, note: r.reason };
      if (r.permanent) return { result: { sent: false, reason: r.reason } };
      throw new Error(r.reason);
    }
    case "draft_followup": return { result: await draftFollowUp(ctx, p.followUpId!) };
    case "sync_inbox": return { result: await syncInbox(task.organizationId) };
    case "generate_asset": return { result: await generateAsset(ctx, { type: p.assetType!, brief: p.brief ?? "", campaignId: p.campaignId ?? null }) };
    default: throw Object.assign(new Error(`Unknown task type: ${task.type}`), { retryable: false });
  }
}

/** Autonomous mode only: approve first-touch drafts to eligible contacts and queue them, within every compliance gate. */
async function maybeAutoApprove(ctx: Ctx, leadId: string, messageId: string) {
  const org = await getOrg(ctx.orgId);
  if (org.settings.autonomyMode !== "autonomous") return;
  const [row] = await db.select({ contact: contacts, thread: emailThreads }).from(emailThreads).leftJoin(contacts, eq(emailThreads.contactId, contacts.id)).where(eq(emailThreads.leadId, leadId)).limit(1);
  if (row?.contact?.emailEligibility !== "eligible") return; // needs_review contacts always wait for a human
  await db.update(emailMessages).set({ status: "approved", approvedAt: new Date() }).where(and(eq(emailMessages.id, messageId), eq(emailMessages.status, "draft")));
  await logActivity(ctx.orgId, leadId, "system", "Draft auto-approved (Autonomous mode, eligible contact)", { actorType: "agent", actor: "orchestrator" });
  await enqueue({ orgId: ctx.orgId, agentKey: "email", type: "send_email", title: "Send initial email", leadId, payload: { messageId }, dedupeKey: `send:${messageId}`, priority: 50, maxAttempts: 4 });
}

const budgetCache = new Map<string, { at: number; over: boolean }>();
async function overBudget(orgId: string): Promise<boolean> {
  const hit = budgetCache.get(orgId);
  if (hit && Date.now() - hit.at < 20_000) return hit.over;
  const [o] = await db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
  const limit = resolveSettings(o?.settings).limits.monthlyBudgetCents;
  const over = limit > 0 && (await monthSpendMicros(orgId)) / 10_000 >= limit;
  budgetCache.set(orgId, { at: Date.now(), over });
  return over;
}
const SPENDING = new Set(["discover", "verify_website", "website_audit", "seo_audit", "aeo_geo_audit", "competitor_analysis", "qualify", "strategy_review", "draft_email", "generate_asset", "draft_followup"]);

export async function processTask(task: AgentTask): Promise<void> {
  try {
    // No unauthorised spending: once the monthly budget is used, research tasks pause until a human raises it.
    if (SPENDING.has(task.type) && (await overBudget(task.organizationId))) {
      await db.update(agentTasks).set({ status: "paused", error: "Monthly budget reached — raise the budget in Settings and resume.", attempts: Math.max(0, task.attempts - 1), lockedAt: null, lockedBy: null }).where(eq(agentTasks.id, task.id));
      if (task.workflowExecutionId) await db.update(workflowExecutions).set({ status: "paused", error: "Monthly budget reached." }).where(and(eq(workflowExecutions.id, task.workflowExecutionId), eq(workflowExecutions.status, "running")));
      return;
    }
    const out = await handle(task);
    if (out.deferUntil) { await defer(task, out.deferUntil, out.note); return; }
    // Queue the successor BEFORE marking this task done, so a workflow never looks finished in between.
    const chain = (task.payload as { chain?: ChainOpts }).chain ?? {};
    if (!out.stopChain && task.leadId && task.type !== "send_email" && task.type !== "draft_followup") await advance(task, task.type, chain);
    await succeed(task.id, out.result);
  } catch (e) {
    const err = e as Error & { retryable?: boolean };
    await fail(task, err.message || "Unknown error", { retryable: err.retryable });
    if (task.type === "send_email" && (err.retryable === false || task.attempts >= task.maxAttempts)) {
      const id = (task.payload as { messageId?: string }).messageId;
      if (id) await db.update(emailMessages).set({ status: "failed", error: err.message.slice(0, 500) }).where(and(eq(emailMessages.id, id), inArray(emailMessages.status, ["approved", "scheduled", "sending"])));
    }
  } finally {
    if (task.workflowExecutionId) await finalizeWorkflowIfDone(task.workflowExecutionId).catch(() => {});
    if (task.campaignId) await finalizeCampaign(task.campaignId).catch(() => {});
  }
}

async function finalizeCampaign(campaignId: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(agentTasks).where(and(eq(agentTasks.campaignId, campaignId), inArray(agentTasks.status, ["queued", "running", "paused"])));
  if (n > 0) return;
  const t = await db.select({ status: campaignTargets.status }).from(campaignTargets).where(eq(campaignTargets.campaignId, campaignId));
  await db.update(campaigns).set({ status: t.length && t.every((x) => x.status === "failed") ? "failed" : "completed" }).where(and(eq(campaigns.id, campaignId), eq(campaigns.status, "running")));
}

// ───────────────────────── Scheduler ─────────────────────────
function cronDue(trigger: { type?: string; every?: string; hour?: number }, last: Date | null): boolean {
  if (trigger.type !== "schedule") return false;
  const now = new Date();
  const hour = trigger.hour ?? 8;
  const slot = new Date(now); slot.setHours(hour, 0, 0, 0);
  if (trigger.every === "weekly") { slot.setDate(slot.getDate() - ((slot.getDay() + 6) % 7)); }
  if (now < slot) return false;
  return !last || last < slot;
}

/** Periodic housekeeping: follow-ups, sends, reply monitoring, scheduled and condition-triggered workflows. */
export async function tick(): Promise<void> {
  await reapStale();
  const orgs = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.paused, false));
  for (const o of orgs) {
    await tickOutreach(o.id);
    const minute = Math.floor(Date.now() / 60_000);
    if (minute % 5 === 0) await enqueue({ orgId: o.id, agentKey: "followup", type: "sync_inbox", title: "Check mailboxes for replies", dedupeKey: `sync:${o.id}`, priority: 70, maxAttempts: 1 });

    const defs = await db.select().from(workflowDefinitions).where(and(eq(workflowDefinitions.organizationId, o.id), eq(workflowDefinitions.enabled, true)));
    for (const d of defs) {
      const trig = d.trigger as { type?: string; every?: string; hour?: number; condition?: { field: string; op: string; value: number }; action?: string; campaign?: { locationIds: string[]; industries: string[]; leadsPerTarget: number } };
      if (cronDue(trig, d.lastTriggeredAt) && trig.campaign?.locationIds?.length) {
        await db.update(workflowDefinitions).set({ lastTriggeredAt: new Date() }).where(eq(workflowDefinitions.id, d.id));
        const c = await createCampaign(o.id, null, { name: `${d.name} — ${new Date().toISOString().slice(0, 10)}`, ...trig.campaign });
        await db.update(campaigns).set({ workflowDefinitionId: d.id }).where(eq(campaigns.id, c.campaignId));
        const { settings } = await getOrg(o.id);
        // Scheduled runs still respect the approval threshold.
        if (c.estimate.totalCents <= settings.limits.approvalThresholdCents || settings.autonomyMode === "autonomous") await launchCampaign(o.id, c.campaignId, null);
        else await db.update(campaigns).set({ status: "awaiting_approval" }).where(eq(campaigns.id, c.campaignId));
      }
      if (trig.type === "condition" && trig.condition && (!d.lastTriggeredAt || Date.now() - d.lastTriggeredAt.getTime() > 15 * 60_000)) {
        await db.update(workflowDefinitions).set({ lastTriggeredAt: new Date() }).where(eq(workflowDefinitions.id, d.id));
        const col = trig.condition.field === "seo_score" ? leads.seoScore : trig.condition.field === "website_score" ? leads.websiteScore : leads.leadScore;
        const cmp = trig.condition.op === "lt" ? sql`${col} < ${trig.condition.value}` : sql`${col} >= ${trig.condition.value}`;
        const from = trig.action === "reanalyze" ? "website_audit" : "strategy_review";
        // "Meets the condition and has not had this action yet".
        const pending = trig.action === "reanalyze" ? lte(leads.lastAnalyzedAt, new Date(Date.now() - 30 * 86400_000)) : sql`${leads.salesStrategy} is null`;
        const rows = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.organizationId, o.id), cmp, pending, sql`${leads.stageKey} not in ('do_not_contact','won','lost')`)).limit(50);
        for (const r of rows) await enqueueLeadTask(o.id, r.id, from, { chain: { until: trig.action === "reanalyze" ? "qualify" : "draft_email", force: trig.action === "reanalyze", definitionId: d.id } });
      }
    }
  }
}

// ───────────────────────── Loop ─────────────────────────
const g = globalThis as unknown as { __worker?: { running: boolean; id: string } };

export function startWorker(opts: { concurrency?: number } = {}) {
  if (g.__worker?.running) return g.__worker;
  const state = { running: true, id: `w-${randomUUID().slice(0, 8)}` };
  g.__worker = state;
  const concurrency = opts.concurrency ?? Number(process.env.WORKER_CONCURRENCY ?? 4);
  const active = new Set<Promise<void>>();
  let lastTick = 0;
  void (async () => {
    console.log(`[worker ${state.id}] started (concurrency ${concurrency})`);
    while (state.running) {
      try {
        if (Date.now() - lastTick > 30_000) { lastTick = Date.now(); await tick(); }
        const free = concurrency - active.size;
        const tasks = free > 0 ? await claim(state.id, free) : [];
        for (const t of tasks) {
          const pr = processTask(t).finally(() => active.delete(pr));
          active.add(pr);
        }
        if (!tasks.length) await sleep(active.size ? 400 : 1500);
      } catch (e) {
        console.error(`[worker ${state.id}]`, (e as Error).message);
        await sleep(3000);
      }
    }
  })();
  return state;
}

/** Drains the queue once. Used by tests and the serverless cron endpoint. */
export async function drain(opts: { maxTasks?: number; concurrency?: number; maxMs?: number } = {}): Promise<number> {
  const id = `drain-${randomUUID().slice(0, 8)}`;
  const started = Date.now();
  let done = 0;
  while (done < (opts.maxTasks ?? 500) && Date.now() - started < (opts.maxMs ?? 50_000)) {
    const tasks = await claim(id, opts.concurrency ?? 4);
    if (!tasks.length) break;
    await Promise.all(tasks.map(processTask));
    done += tasks.length;
  }
  return done;
}

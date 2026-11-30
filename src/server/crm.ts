import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { activities, auditLogs, leads, organizations, usageRecords } from "@/db/schema";
import { PIPELINE_STAGES, STAGE_ORDER, resolveSettings, stageName, type OrgSettings } from "@/lib/constants";

export async function logActivity(orgId: string, leadId: string | null, type: string, title: string, opts: { detail?: Record<string, unknown>; actorType?: "user" | "agent" | "system"; actor?: string } = {}) {
  await db.insert(activities).values({ organizationId: orgId, leadId, type, title, detail: opts.detail ?? null, actorType: opts.actorType ?? "system", actor: opts.actor ?? null });
}

export async function audit(orgId: string, userId: string | null, action: string, entity?: string, entityId?: string, meta?: Record<string, unknown>, actor = "user") {
  await db.insert(auditLogs).values({ organizationId: orgId, userId, action, entity, entityId, meta: meta ?? null, actor });
}

const TERMINAL = new Set(["won", "lost", "do_not_contact"]);
const ALWAYS_APPLY = new Set(["do_not_contact", "interested", "meeting_scheduled"]);

/**
 * Moves a lead through the pipeline.
 * Automatic moves only go forward and never override a terminal stage or a human's manual placement,
 * except compliance/reply-driven moves (opt-out, interested) which always apply.
 */
export async function setStage(orgId: string, leadId: string, stageKey: string, opts: { manual?: boolean; actor?: string; actorType?: "user" | "agent" | "system"; reason?: string } = {}): Promise<boolean> {
  if (!PIPELINE_STAGES.some((s) => s.key === stageKey)) throw new Error(`Unknown stage: ${stageKey}`);
  const [lead] = await db.select({ stageKey: leads.stageKey, stageLocked: leads.stageLocked }).from(leads).where(and(eq(leads.id, leadId), eq(leads.organizationId, orgId))).limit(1);
  if (!lead || lead.stageKey === stageKey) return false;
  if (!opts.manual) {
    if (lead.stageKey === "do_not_contact") return false;
    if (!ALWAYS_APPLY.has(stageKey)) {
      if (TERMINAL.has(lead.stageKey) || lead.stageLocked) return false;
      const parked = lead.stageKey === "nurture";
      if (!parked && STAGE_ORDER[stageKey] <= STAGE_ORDER[lead.stageKey] && stageKey !== "nurture" && stageKey !== "lost") return false;
    }
  }
  await db.update(leads).set({ stageKey, stageChangedAt: new Date(), stageLocked: opts.manual ? true : lead.stageLocked }).where(eq(leads.id, leadId));
  await logActivity(orgId, leadId, "stage_change", `${stageName(lead.stageKey)} → ${stageName(stageKey)}`, {
    detail: { from: lead.stageKey, to: stageKey, reason: opts.reason, manual: Boolean(opts.manual) },
    actorType: opts.actorType ?? (opts.manual ? "user" : "system"), actor: opts.actor,
  });
  return true;
}

export async function getOrg(orgId: string): Promise<{ id: string; name: string; paused: boolean; settings: OrgSettings }> {
  const [o] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!o) throw new Error("Organization not found");
  return { id: o.id, name: o.name, paused: o.paused, settings: resolveSettings(o.settings) };
}

export async function monthSpendMicros(orgId: string): Promise<number> {
  const [r] = await db.select({ total: sql<number>`coalesce(sum(${usageRecords.costMicros}), 0)::float8` }).from(usageRecords)
    .where(and(eq(usageRecords.organizationId, orgId), sql`${usageRecords.createdAt} >= date_trunc('month', now())`));
  return Number(r?.total ?? 0);
}

import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentTasks, workflowExecutions, type AgentTask } from "@/db/schema";

export interface NewTask {
  orgId: string;
  agentKey: string;
  type: string;
  title: string;
  payload?: Record<string, unknown>;
  workflowExecutionId?: string | null;
  campaignId?: string | null;
  leadId?: string | null;
  priority?: number;
  runAfter?: Date;
  maxAttempts?: number;
  dedupeKey?: string;
}

/** Enqueue a task. A dedupe key prevents the same work being queued twice while one copy is pending. */
export async function enqueue(t: NewTask): Promise<string | null> {
  const [row] = await db.insert(agentTasks).values({
    organizationId: t.orgId, agentKey: t.agentKey, type: t.type, title: t.title, payload: t.payload ?? {},
    workflowExecutionId: t.workflowExecutionId ?? null, campaignId: t.campaignId ?? null, leadId: t.leadId ?? null,
    priority: t.priority ?? 100, runAfter: t.runAfter ?? new Date(), maxAttempts: t.maxAttempts ?? 3, dedupeKey: t.dedupeKey ?? null,
  }).onConflictDoNothing().returning({ id: agentTasks.id });
  // New work re-opens a workflow that was already marked finished.
  if (row && t.workflowExecutionId) await db.update(workflowExecutions).set({ status: "running", finishedAt: null }).where(and(eq(workflowExecutions.id, t.workflowExecutionId), inArray(workflowExecutions.status, ["completed", "failed"])));
  return row?.id ?? null;
}

/** Atomically claim runnable tasks. Skips paused organisations and paused workflows. */
export async function claim(workerId: string, limit: number): Promise<AgentTask[]> {
  const rows = await db.execute(sql`
    update agent_tasks t set status = 'running', locked_at = now(), locked_by = ${workerId}, started_at = now(), attempts = t.attempts + 1
    where t.id in (
      select q.id from agent_tasks q
      join organizations o on o.id = q.organization_id and o.paused = false
      left join workflow_executions w on w.id = q.workflow_execution_id
      where q.status = 'queued' and q.run_after <= now() and (w.id is null or w.status = 'running')
      order by q.priority asc, q.created_at asc
      limit ${limit}
      for update of q skip locked
    )
    returning t.id`);
  const ids = (rows as unknown as Array<{ id: string }>).map((r) => r.id);
  if (!ids.length) return [];
  return db.select().from(agentTasks).where(inArray(agentTasks.id, ids));
}

export async function succeed(id: string, result?: Record<string, unknown>) {
  await db.update(agentTasks).set({ status: "succeeded", result: result ?? null, error: null, finishedAt: new Date(), lockedAt: null, lockedBy: null }).where(and(eq(agentTasks.id, id), eq(agentTasks.status, "running")));
}

export async function fail(task: AgentTask, error: string, opts: { retryable?: boolean; retryAt?: Date } = {}) {
  const retry = opts.retryable !== false && task.attempts < task.maxAttempts;
  const backoff = opts.retryAt ?? new Date(Date.now() + Math.min(15 * 60_000, 20_000 * 2 ** task.attempts));
  await db.update(agentTasks).set(retry
    ? { status: "queued", error: error.slice(0, 1000), runAfter: backoff, lockedAt: null, lockedBy: null }
    : { status: "failed", error: error.slice(0, 1000), finishedAt: new Date(), lockedAt: null, lockedBy: null },
  ).where(and(eq(agentTasks.id, task.id), eq(agentTasks.status, "running")));
}

/** Put a claimed task back without counting the attempt (e.g. throttled sends). */
export async function defer(task: AgentTask, runAfter: Date, note?: string) {
  await db.update(agentTasks).set({ status: "queued", runAfter, attempts: Math.max(0, task.attempts - 1), error: note ?? null, lockedAt: null, lockedBy: null }).where(eq(agentTasks.id, task.id));
}

/** Tasks whose worker died are returned to the queue. */
export async function reapStale(minutes = 10) {
  await db.execute(sql`update agent_tasks set status = 'queued', locked_at = null, locked_by = null, error = 'Worker stopped mid-task; requeued.' where status = 'running' and locked_at < now() - make_interval(mins => ${minutes})`);
}

// ── Controls ────────────────────────────────────────────────────────────────
export async function pauseTask(orgId: string, id: string) {
  await db.update(agentTasks).set({ status: "paused" }).where(and(eq(agentTasks.id, id), eq(agentTasks.organizationId, orgId), eq(agentTasks.status, "queued")));
}
export async function resumeTask(orgId: string, id: string) {
  await db.update(agentTasks).set({ status: "queued", runAfter: new Date() }).where(and(eq(agentTasks.id, id), eq(agentTasks.organizationId, orgId), eq(agentTasks.status, "paused")));
}
export async function cancelTask(orgId: string, id: string) {
  await db.update(agentTasks).set({ status: "cancelled", finishedAt: new Date() }).where(and(eq(agentTasks.id, id), eq(agentTasks.organizationId, orgId), inArray(agentTasks.status, ["queued", "paused"])));
}
export async function retryTask(orgId: string, id: string) {
  await db.update(agentTasks).set({ status: "queued", attempts: 0, error: null, runAfter: new Date(), finishedAt: null }).where(and(eq(agentTasks.id, id), eq(agentTasks.organizationId, orgId), inArray(agentTasks.status, ["failed", "cancelled"])));
  const [t] = await db.select({ wf: agentTasks.workflowExecutionId }).from(agentTasks).where(eq(agentTasks.id, id)).limit(1);
  if (t?.wf) await db.update(workflowExecutions).set({ status: "running", finishedAt: null }).where(and(eq(workflowExecutions.id, t.wf), inArray(workflowExecutions.status, ["completed", "failed"])));
}

export async function setWorkflowStatus(orgId: string, id: string, action: "pause" | "resume" | "cancel" | "retry_failed") {
  const where = and(eq(workflowExecutions.id, id), eq(workflowExecutions.organizationId, orgId));
  if (action === "pause") await db.update(workflowExecutions).set({ status: "paused" }).where(and(where, eq(workflowExecutions.status, "running")));
  if (action === "resume") await db.update(workflowExecutions).set({ status: "running" }).where(and(where, eq(workflowExecutions.status, "paused")));
  if (action === "cancel") {
    await db.update(workflowExecutions).set({ status: "cancelled", finishedAt: new Date() }).where(and(where, inArray(workflowExecutions.status, ["running", "paused", "awaiting_approval"])));
    await db.update(agentTasks).set({ status: "cancelled", finishedAt: new Date() }).where(and(eq(agentTasks.workflowExecutionId, id), inArray(agentTasks.status, ["queued", "paused"])));
  }
  if (action === "retry_failed") {
    await db.update(agentTasks).set({ status: "queued", attempts: 0, error: null, runAfter: new Date(), finishedAt: null }).where(and(eq(agentTasks.workflowExecutionId, id), eq(agentTasks.organizationId, orgId), eq(agentTasks.status, "failed")));
    await db.update(workflowExecutions).set({ status: "running", finishedAt: null, error: null }).where(where);
  }
}

/** Marks a workflow finished once nothing is left to run. */
export async function finalizeWorkflowIfDone(workflowExecutionId: string) {
  const rows = await db.select({ status: agentTasks.status, n: sql<number>`count(*)::int` }).from(agentTasks)
    .where(eq(agentTasks.workflowExecutionId, workflowExecutionId)).groupBy(agentTasks.status);
  const count = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
  if (count("queued") + count("running") + count("paused") > 0) return;
  const failed = count("failed"), ok = count("succeeded");
  await db.update(workflowExecutions).set({
    status: failed > 0 && ok === 0 ? "failed" : "completed", finishedAt: new Date(),
    result: { succeeded: ok, failed, cancelled: count("cancelled") }, error: failed ? `${failed} task(s) failed` : null,
  }).where(and(eq(workflowExecutions.id, workflowExecutionId), eq(workflowExecutions.status, "running")));
}

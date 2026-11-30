/**
 * Re-runs the analysis chain for the N most recent leads, through email drafting:
 *   tsx scripts/reanalyze.ts 2
 */
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db, sqlClient } from "@/db";
import { agentExecutions, agentMessages, agentTasks, businesses, emailMessages, leads, memberships, users } from "@/db/schema";
import { startLeadWorkflow } from "@/queue/workflow";
import { drain } from "@/queue/worker";

async function main() {
  const n = Number(process.argv[2] ?? 2);
  const [u] = await db.select().from(users).where(eq(users.email, "demo@leadengine.local")).limit(1);
  const [m] = await db.select().from(memberships).where(eq(memberships.userId, u.id)).limit(1);
  const rows = await db.select({ id: leads.id, name: businesses.name }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(eq(leads.organizationId, m.organizationId)).orderBy(desc(leads.createdAt)).limit(n);
  const ids = rows.map((r) => r.id);
  const wf = await startLeadWorkflow(m.organizationId, u.id, ids, { name: `Re-analyze ${ids.length} leads`, from: "website_audit", until: "draft_email", force: true, ignoreScore: true });
  const t0 = Date.now();
  let total = 0, idle = 0;
  while (idle < 3) { const k = await drain({ concurrency: 4, maxMs: 240_000 }); total += k; idle = k ? 0 : idle + 1; }
  console.log(`Processed ${total} tasks in ${Math.round((Date.now() - t0) / 1000)}s`);
  const failed = await db.select({ type: agentTasks.type, error: agentTasks.error }).from(agentTasks).where(eq(agentTasks.workflowExecutionId, wf.workflowId));
  console.table(failed.filter((f) => f.error));
  const execs = await db.select().from(agentExecutions).where(inArray(agentExecutions.leadId, ids)).orderBy(asc(agentExecutions.createdAt));
  console.table(execs.map((e) => ({ agent: e.agentKey, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, usd: (e.costMicros / 1e6).toFixed(4), s: (e.durationMs / 1000).toFixed(1), error: e.error?.slice(0, 80) })));
  console.log("Total AI cost: $" + (execs.reduce((s, e) => s + e.costMicros, 0) / 1e6).toFixed(4));
  const [first] = ids;
  const msgs = await db.select().from(agentMessages).where(eq(agentMessages.leadId, first)).orderBy(asc(agentMessages.createdAt));
  for (const x of msgs) console.log(`\n[r${x.round}] ${x.fromAgent} (${x.kind}): ${x.content}`);
  const [lead] = await db.select().from(leads).where(eq(leads.id, first));
  console.log("\nQualification:", JSON.stringify({ ...(lead.qualification as object), factors: undefined }, null, 1));
  const drafts = await db.select().from(emailMessages).where(inArray(emailMessages.leadId, ids));
  for (const d of drafts) console.log(`\n── Draft (${d.generatedBy}, ${d.approach}) ──\nSubject: ${d.subject}\n\n${d.body}\n\nvariants: ${JSON.stringify(d.variants, null, 1).slice(0, 1500)}`);
  await sqlClient.end();
}
main().catch((e) => { console.error(e); process.exit(1); });

/**
 * End-to-end smoke run of the first workflow against live providers:
 *   tsx scripts/e2e.ts "Orlando" FL roofing 5
 * Uses whichever integrations are configured via environment variables.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db, sqlClient } from "@/db";
import { agentExecutions, agentTasks, businesses, emailMessages, leads, locations, memberships, usageRecords, users } from "@/db/schema";
import { createCampaign, launchCampaign } from "@/queue/workflow";
import { drain } from "@/queue/worker";

async function main() {
  const [city = "Orlando", state = "FL", industry = "roofing", count = "5"] = process.argv.slice(2);
  const [u] = await db.select().from(users).where(eq(users.email, "demo@leadengine.local")).limit(1);
  if (!u) throw new Error("Run `npm run db:seed` first.");
  const [m] = await db.select().from(memberships).where(eq(memberships.userId, u.id)).limit(1);
  const orgId = m.organizationId;
  const [loc] = await db.select().from(locations).where(and(eq(locations.city, city), eq(locations.state, state))).limit(1);
  if (!loc) throw new Error(`Unknown city ${city}, ${state}`);

  const c = await createCampaign(orgId, u.id, { locationIds: [loc.id], industries: [industry], leadsPerTarget: Number(count) });
  console.log(`Estimate: $${(c.estimate.totalCents / 100).toFixed(2)}`, c.estimate.lines);
  await launchCampaign(orgId, c.campaignId, u.id);
  const started = Date.now();
  let total = 0;
  for (let i = 0; i < 60; i++) {
    const n = await drain({ concurrency: 4, maxMs: 120_000 });
    total += n;
    const [{ pending }] = await db.select({ pending: sql<number>`count(*)::int` }).from(agentTasks).where(and(eq(agentTasks.campaignId, c.campaignId), sql`${agentTasks.status} in ('queued','running')`));
    if (!pending) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(`\nProcessed ${total} tasks in ${Math.round((Date.now() - started) / 1000)}s`);

  const tasks = await db.select({ type: agentTasks.type, status: agentTasks.status, n: sql<number>`count(*)::int` }).from(agentTasks).where(eq(agentTasks.campaignId, c.campaignId)).groupBy(agentTasks.type, agentTasks.status);
  console.table(tasks);
  const failed = await db.select({ type: agentTasks.type, error: agentTasks.error }).from(agentTasks).where(and(eq(agentTasks.campaignId, c.campaignId), eq(agentTasks.status, "failed")));
  if (failed.length) console.log("FAILED:", failed);
  const rows = await db.select({ name: businesses.name, site: businesses.domain, email: businesses.email, status: leads.websiteStatus, web: leads.websiteScore, seo: leads.seoScore, aeo: leads.aeoScore, geo: leads.geoScore, score: leads.leadScore, service: leads.recommendedService, stage: leads.stageKey })
    .from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(eq(leads.campaignId, c.campaignId)).orderBy(desc(leads.leadScore));
  console.table(rows);
  const drafts = await db.select({ subject: emailMessages.subject, body: emailMessages.body, by: emailMessages.generatedBy }).from(emailMessages).innerJoin(leads, eq(emailMessages.leadId, leads.id)).where(eq(leads.campaignId, c.campaignId)).limit(2);
  for (const d of drafts) console.log(`\n── Draft (${d.by}) ──\nSubject: ${d.subject}\n\n${d.body}`);
  const usage = await db.select({ provider: usageRecords.provider, calls: sql<number>`count(*)::int`, usd: sql<number>`round(sum(${usageRecords.costMicros}) / 1e6, 4)::float8` }).from(usageRecords).where(eq(usageRecords.campaignId, c.campaignId)).groupBy(usageRecords.provider);
  console.table(usage);
  const execs = await db.select({ agent: agentExecutions.agentKey, status: agentExecutions.status, n: sql<number>`count(*)::int` }).from(agentExecutions).where(eq(agentExecutions.organizationId, orgId)).groupBy(agentExecutions.agentKey, agentExecutions.status);
  console.table(execs);
  await sqlClient.end();
}
main().catch((e) => { console.error(e); process.exit(1); });

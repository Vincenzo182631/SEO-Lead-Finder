import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { businesses, campaigns, leads, marketingAssets } from "@/db/schema";
import { SERVICES, industryName, type ServiceKey } from "@/lib/constants";
import type { Ctx } from "@/lib/integrations";
import { formatMoney } from "@/lib/utils";
import { getOrg } from "@/server/crm";
import { recordRuleExecution, runAgent } from "./llm";

export const ASSET_TYPES: Record<string, { name: string; ask: string }> = {
  strategy: { name: "Campaign strategy", ask: "a campaign strategy: target segment, positioning, offer, channel plan, sequencing and success metrics" },
  messaging: { name: "Campaign messaging", ask: "a messaging framework: core promise, three supporting pillars with proof points, objections and responses, and tone guidance" },
  email_sequence: { name: "Email sequence", ask: "a 4-step cold email sequence (day 0, 3, 7, 14) with subject lines; concise, human, no guarantees" },
  landing_page: { name: "Landing page copy", ask: "landing page copy: headline, subhead, problem section, what's included, process, FAQ and call to action" },
  offer: { name: "Service offer", ask: "a service-specific offer: who it is for, deliverables, timeline, price framing from the price book, and what is not included" },
  lead_magnet: { name: "Lead magnet ideas", ask: "five lead magnet concepts with title, format, outline and the follow-up path" },
  case_study: { name: "Case study outline", ask: "a case study outline with clearly marked placeholders for real client data; do not invent results" },
  proposal: { name: "Proposal", ask: "a client proposal: situation, objectives, scope, timeline, investment from the price book, and next steps" },
  social: { name: "Social media content", ask: "eight social posts (LinkedIn and Facebook) educating local business owners; no hype" },
};

/** Pipeline statistics the marketing agent reasons from. */
export async function marketStats(orgId: string) {
  const rows = await db.select({
    city: businesses.city, state: businesses.state, industry: businesses.industry,
    total: sql<number>`count(*)::int`, qualified: sql<number>`count(*) filter (where ${leads.leadScore} >= 60)::int`, hot: sql<number>`count(*) filter (where ${leads.leadScore} >= 75)::int`,
    avgScore: sql<number>`round(avg(${leads.leadScore}))::int`, contacted: sql<number>`count(*) filter (where ${leads.lastContactAt} is not null)::int`,
    replied: sql<number>`count(*) filter (where ${leads.emailStatus} = 'replied')::int`, won: sql<number>`count(*) filter (where ${leads.stageKey} = 'won')::int`,
    noWebsite: sql<number>`count(*) filter (where ${leads.websiteStatus} = 'no_website')::int`,
  }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(eq(leads.organizationId, orgId)).groupBy(businesses.city, businesses.state, businesses.industry);
  return rows.map((r) => ({ ...r, industryName: industryName(r.industry), qualifiedRate: r.total ? Math.round((r.qualified / r.total) * 100) : 0 })).sort((a, b) => b.qualified - a.qualified);
}

const Asset = z.object({ title: z.string(), content: z.string().describe("The asset in Markdown") });

export async function generateAsset(ctx: Ctx, input: { type: string; brief: string; campaignId?: string | null; leadId?: string | null }): Promise<{ assetId: string; generatedBy: string }> {
  const meta = ASSET_TYPES[input.type] ?? ASSET_TYPES.strategy;
  const org = await getOrg(ctx.orgId);
  const stats = (await marketStats(ctx.orgId)).slice(0, 15);
  const [campaign] = input.campaignId ? await db.select().from(campaigns).where(and(eq(campaigns.id, input.campaignId), eq(campaigns.organizationId, ctx.orgId))).limit(1) : [];
  const prices = Object.fromEntries((Object.keys(SERVICES) as ServiceKey[]).map((k) => [SERVICES[k], formatMoney(org.settings.priceBook[k])]));

  const ai = await runAgent(ctx, "marketing", {
    schema: Asset, maxTokens: 12000, inputSummary: `${meta.name}: ${input.brief.slice(0, 120)}`,
    input: JSON.stringify({ task: `Write ${meta.ask}.`, brief: input.brief, agency: { name: org.settings.branding.companyName, services: Object.values(SERVICES), priceBook: prices }, campaign: campaign ? { name: campaign.name, config: campaign.config } : null, pipelineStatistics: stats.length ? stats : "No leads researched yet — say that recommendations are not data-backed." }),
  });
  let title = ai?.data.title ?? `${meta.name} — ${input.brief.slice(0, 60) || "untitled"}`;
  let content = ai?.data.content;
  if (!content) {
    // Without AI, produce a structured, data-backed brief rather than invented copy.
    const top = stats.slice(0, 5).map((s) => `| ${s.city}, ${s.state} | ${s.industryName} | ${s.total} | ${s.qualified} | ${s.qualifiedRate}% |`).join("\n");
    content = `# ${meta.name}\n\n> Generated without AI (no Anthropic key connected). This is a structured brief built from your pipeline data — connect Anthropic under Integrations to have the Marketing agent write the full asset.\n\n**Brief:** ${input.brief || "—"}\n\n## Strongest segments in your pipeline\n\n${top ? `| City | Industry | Leads | Qualified | Rate |\n|---|---|---|---|---|\n${top}` : "No researched leads yet."}\n\n## Price book\n\n${Object.entries(prices).map(([k, v]) => `- ${k}: ${v}`).join("\n")}\n\n## What this asset should contain\n\n${meta.ask.charAt(0).toUpperCase() + meta.ask.slice(1)}.`;
    title = `${meta.name} (brief)`;
    await recordRuleExecution(ctx, "marketing", `${meta.name} brief`, { type: input.type });
  }
  const [row] = await db.insert(marketingAssets).values({ organizationId: ctx.orgId, campaignId: input.campaignId ?? null, type: input.type, title: title.slice(0, 200), content, generatedBy: ai ? "ai" : "rules" }).returning({ id: marketingAssets.id });
  return { assetId: row.id, generatedBy: ai ? "ai" : "rules" };
}

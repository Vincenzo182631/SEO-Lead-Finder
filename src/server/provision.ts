import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { aiAgents, emailCampaigns, emailTemplates, memberships, organizations, pipelineStages, prompts, users, workflowDefinitions } from "@/db/schema";
import { DEFAULT_SETTINGS, FOLLOW_UP_SEQUENCE, PIPELINE_STAGES } from "@/lib/constants";
import { hashPassword } from "@/lib/crypto";
import { AGENTS } from "@/agents/definitions";
import { DEFAULT_STEPS } from "@/queue/workflow";

const TEMPLATES = [
  { name: "No website — first touch", approach: "no_website", subject: "Quick question about your online presence", body: "Hi {{business}} team,\n\nI was looking for {{business}} online and couldn't find a website for the business. When people in {{city}} search for what you offer, a site of your own is usually where they decide who to call.\n\nWould it be worth a short conversation about what one could look like for you?" },
  { name: "SEO issues — first touch", approach: "seo_issues", subject: "A few SEO opportunities I noticed on {{business}}", body: "Hi {{business}} team,\n\nI was looking at your website and noticed {{observation}}. It's the kind of detail that affects how easily people find you when they search.\n\nIf it's useful, I can send a short summary of what I found. Would that be helpful?" },
  { name: "Local SEO — first touch", approach: "local_seo", subject: "Helping {{business}} get found in {{city}}", body: "Hi {{business}} team,\n\nI was looking at how {{business}} shows up for people searching in {{city}}, and noticed {{observation}}.\n\nThese are usually simple to fix. Would you like me to send over what I found?" },
  { name: "AEO/GEO — first touch", approach: "aeo_geo", subject: "An opportunity to improve how customers discover {{business}}", body: "Hi {{business}} team,\n\nMore people now ask AI tools for recommendations instead of scrolling results. Looking at your site, I noticed {{observation}}, which makes it harder for those tools to reference your business.\n\nWould a short summary of what I found be useful?" },
  { name: "Redesign — first touch", approach: "redesign", subject: "A few thoughts on the {{business}} website", body: "Hi {{business}} team,\n\nI spent a few minutes on your website and noticed {{observation}}. Small things, but they tend to cost enquiries.\n\nWould you be open to me sending over two or three specific suggestions?" },
];

/** Idempotently installs everything a new organization needs: stages, agents, prompts, default workflow and templates. */
export async function provisionOrg(orgId: string) {
  await db.insert(pipelineStages).values(PIPELINE_STAGES.map((s, i) => ({ organizationId: orgId, key: s.key, name: s.name, position: i, kind: s.kind }))).onConflictDoNothing();
  for (const a of AGENTS) {
    const [row] = await db.insert(aiAgents).values({ organizationId: orgId, key: a.key, name: a.name, role: a.role, responsibilities: a.responsibilities, model: a.model, effort: a.effort, tools: a.tools, inputSchema: a.input, outputSchema: a.output })
      .onConflictDoNothing().returning({ id: aiAgents.id });
    if (row) await db.insert(prompts).values({ organizationId: orgId, agentId: row.id, version: 1, content: a.prompt, isActive: true, notes: "Default prompt" });
  }
  const [wf] = await db.select({ id: workflowDefinitions.id }).from(workflowDefinitions).where(and(eq(workflowDefinitions.organizationId, orgId), eq(workflowDefinitions.isDefault, true))).limit(1);
  if (!wf) await db.insert(workflowDefinitions).values({ organizationId: orgId, name: "Lead generation pipeline", description: "Discovery → verification → audits → qualification → sales review → email draft → approval → sending → follow-up.", steps: DEFAULT_STEPS as unknown as Array<Record<string, unknown>>, trigger: { type: "manual" }, isDefault: true });
  const [ec] = await db.select({ id: emailCampaigns.id }).from(emailCampaigns).where(eq(emailCampaigns.organizationId, orgId)).limit(1);
  if (!ec) await db.insert(emailCampaigns).values({ organizationId: orgId, name: "Default outreach sequence", sequence: FOLLOW_UP_SEQUENCE.map((s) => ({ step: s.step, label: s.label, day: s.day, enabled: s.step !== "re_engage" })), approvalMode: "require_approval" });
  const [tpl] = await db.select({ id: emailTemplates.id }).from(emailTemplates).where(eq(emailTemplates.organizationId, orgId)).limit(1);
  if (!tpl) await db.insert(emailTemplates).values(TEMPLATES.map((t) => ({ organizationId: orgId, ...t })));
}

export async function createOrgWithOwner(input: { orgName: string; name: string; email: string; password: string }): Promise<{ orgId: string; userId: string }> {
  const email = input.email.trim().toLowerCase();
  const slugBase = input.orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "org";
  const [org] = await db.insert(organizations).values({ name: input.orgName.trim(), slug: `${slugBase}-${Math.random().toString(36).slice(2, 7)}`, settings: { ...DEFAULT_SETTINGS, branding: { ...DEFAULT_SETTINGS.branding, companyName: input.orgName.trim() }, sender: { ...DEFAULT_SETTINGS.sender, name: input.name.trim() } } as unknown as Record<string, unknown> }).returning({ id: organizations.id });
  const [user] = await db.insert(users).values({ email, name: input.name.trim(), passwordHash: hashPassword(input.password) }).returning({ id: users.id });
  await db.insert(memberships).values({ organizationId: org.id, userId: user.id, role: "owner" });
  await provisionOrg(org.id);
  return { orgId: org.id, userId: user.id };
}

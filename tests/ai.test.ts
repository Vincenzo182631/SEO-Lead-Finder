import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { makeLocation, makeOrg, resetDb } from "./helpers";

/** Scripted stand-in for the Anthropic SDK: records every request and returns schema-shaped output per agent. */
const calls: Array<{ model: string; system: string; input: string; effort?: string }> = [];
let behaviour: "ok" | "refusal" | "auth" = "ok";
const script: Record<string, (input: string, n: number) => unknown> = {};

vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error { status?: number; constructor(m: string, status?: number) { super(m); this.status = status; } }
  class AuthenticationError extends APIError {}
  class RateLimitError extends APIError {}
  class APIConnectionError extends APIError {}
  class Anthropic {
    static APIError = APIError; static AuthenticationError = AuthenticationError; static RateLimitError = RateLimitError; static APIConnectionError = APIConnectionError;
    constructor(public opts: { apiKey: string }) {}
    models = { retrieve: async () => ({ display_name: "Claude Haiku 5.5" }) };
    messages = {
      parse: async (req: { model: string; system: string; messages: Array<{ content: string }>; output_config: { effort?: string } }) => {
        if (behaviour === "auth") throw new AuthenticationError("invalid x-api-key", 401);
        const agent = Object.keys(script).find((k) => req.system.includes(k)) ?? "";
        calls.push({ model: req.model, system: req.system, input: req.messages[0].content, effort: req.output_config.effort });
        const n = calls.filter((c) => c.system === req.system).length;
        return { stop_reason: behaviour === "refusal" ? "refusal" : "end_turn", parsed_output: behaviour === "refusal" ? null : script[agent]?.(req.messages[0].content, n) ?? null, usage: { input_tokens: 1000, output_tokens: 200 } };
      },
    };
  }
  return { default: Anthropic };
});

const { db } = await import("@/db");
const S = await import("@/db/schema");
const { runAgent } = await import("@/agents/llm");
const { runStrategyReview, runEmailDraft } = await import("@/agents/sales");
const { createBusinessAndLead } = await import("@/agents/discovery");
const { AGENTS } = await import("@/agents/definitions");

const marker = (key: string) => AGENTS.find((a) => a.key === key)!.prompt.slice(0, 60);

async function seedLead(orgId: string) {
  const loc = await makeLocation();
  const r = await createBusinessAndLead({ orgId }, { name: "Sunrise Roofing", website: "http://sunriseroofing.test", phone: "(407) 555-0142", email: "info@sunriseroofing.test", city: "Orlando", state: "FL", source: "manual" }, { industry: "roofing", locationId: loc.id });
  if (!("leadId" in r)) throw new Error("seed failed");
  const check = (id: string, label: string, evidence: string) => ({ id, area: "X", label, status: "fail", severity: "high", evidence, data: "live" });
  await db.insert(S.websiteAudits).values({ organizationId: orgId, businessId: r.businessId, category: "needs_redesign", score: 30, summary: "Weak site.", findings: { checks: [check("mobile.viewport", "Mobile viewport configured", "No viewport meta tag."), check("cro.form", "Lead capture form", "No form found.")] } });
  await db.insert(S.seoAudits).values({ organizationId: orgId, businessId: r.businessId, score: 35, localScore: 30, summary: "Weak SEO.", findings: { checks: [check("onpage.intent", "Search intent coverage (service pages)", "No dedicated service pages."), check("tech.schema", "Structured data", "No structured data.")] } });
  await db.update(S.leads).set({ websiteStatus: "needs_redesign", websiteScore: 30, seoScore: 35, leadScore: 82, recommendedService: "technical_seo", qualification: { approach: "seo_issues", mainProblem: "x" } }).where(eq(S.leads.id, r.leadId));
  return r.leadId;
}

beforeEach(async () => { await resetDb(); calls.length = 0; behaviour = "ok"; for (const k of Object.keys(script)) delete script[k]; process.env.ANTHROPIC_API_KEY = "sk-ant-test"; });

describe("agent runtime", () => {
  it("uses each agent's configured model and prompt version, and meters real token cost", async () => {
    const { orgId } = await makeOrg();
    script[marker("followup")] = () => ({ ok: true });
    const out = await runAgent({ orgId }, "followup", { schema: z.object({ ok: z.boolean() }), input: "hello" });
    expect(out?.data).toEqual({ ok: true });
    expect(out?.model).toBe("claude-haiku-5-5");
    expect(out?.promptVersion).toBe(1);
    expect(calls[0].effort).toBe("low");
    // 1000 in × $0.10/M + 200 out × $0.50/M = 200 micro-dollars
    expect(out?.costMicros).toBe(200);
    const [exec] = await db.select().from(S.agentExecutions).where(eq(S.agentExecutions.organizationId, orgId));
    expect(exec).toMatchObject({ agentKey: "followup", status: "succeeded", inputTokens: 1000, outputTokens: 200, costMicros: 200 });
    const [usage] = await db.select().from(S.usageRecords).where(eq(S.usageRecords.organizationId, orgId));
    expect(usage).toMatchObject({ provider: "anthropic", estimated: false, costMicros: 200 });
  });

  it("returns null (so callers fall back to rules) on refusal, bad key, disabled agent or missing key — and records why", async () => {
    const { orgId } = await makeOrg();
    const schema = z.object({ ok: z.boolean() });
    behaviour = "refusal";
    expect(await runAgent({ orgId }, "followup", { schema, input: "x" })).toBeNull();
    behaviour = "auth";
    expect(await runAgent({ orgId }, "followup", { schema, input: "x" })).toBeNull();
    const execs = await db.select().from(S.agentExecutions).where(eq(S.agentExecutions.organizationId, orgId));
    expect(execs.map((e) => e.error).sort()).toEqual(["Anthropic API key was rejected.", "Model declined the request."]);
    behaviour = "ok";
    await db.update(S.aiAgents).set({ enabled: false }).where(eq(S.aiAgents.organizationId, orgId));
    expect(await runAgent({ orgId }, "followup", { schema, input: "x" })).toBeNull();
    delete process.env.ANTHROPIC_API_KEY;
    expect(await runAgent({ orgId }, "seo", { schema, input: "x" })).toBeNull();
  });
});

describe("multi-agent review", () => {
  const report = (service: string, evidence: string[]) => ({ biggestProblem: "No dedicated service pages.", whyItMatters: "Owners lose enquiries.", commercialImpact: "Qualitative only.", recommendedService: service, whyRelevant: "Directly addressed.", avoidPitching: ["Technical jargon"], openingMessage: "I noticed there are no separate service pages.", evidence: evidence.map((id) => ({ id, point: "p" })) });

  it("runs analysis → challenge → evidence check → revision → orchestrator ruling, bounded by the round limit", async () => {
    const { orgId } = await makeOrg();
    const leadId = await seedLead(orgId);
    // Strategy first pitches technical SEO and cites one invented finding; after being challenged it revises.
    script[marker("strategy")] = (_i, n) => (n === 1 ? report("technical_seo", ["seo:tech.schema", "seo:made.up"]) : report("website_redesign", ["seo:onpage.intent", "web:cro.form"]));
    script[marker("seo")] = () => ({ agrees: false, challenge: "Technical SEO alone is not compelling; missing service pages matter more.", evidenceIds: ["seo:onpage.intent"] });
    script[marker("qualification")] = () => ({ agrees: false, challenge: "Agree with SEO: lead with the website and local visibility.", evidenceIds: ["web:cro.form"] });
    script[marker("orchestrator")] = () => ({ approved: true, finalRecommendation: "Pitch a website and local SEO improvement package.", reasoningSummary: "Specialists agreed service pages are the clearer problem.", requestedChanges: "" });

    const r = await runStrategyReview({ orgId, leadId }, leadId);
    expect(r).toEqual({ service: "website_redesign", rounds: 1, generatedBy: "ai" });

    const msgs = await db.select().from(S.agentMessages).where(eq(S.agentMessages.leadId, leadId)).orderBy(S.agentMessages.createdAt);
    expect(msgs.map((m) => `${m.fromAgent}:${m.kind}`)).toEqual(["strategy:finding", "seo:challenge", "qualification:challenge", "orchestrator:evidence", "strategy:revision", "orchestrator:decision"]);
    const evidence = msgs.find((m) => m.kind === "evidence")!;
    expect(evidence.content).toMatch(/could not be found.*seo:made\.up/); // the invented citation is caught
    const [lead] = await db.select().from(S.leads).where(eq(S.leads.id, leadId));
    const final = lead.salesStrategy as { evidence: Array<{ id: string }>; finalRecommendation: string; rounds: number };
    expect(final.evidence.map((e) => e.id)).toEqual(["seo:onpage.intent", "web:cro.form"]);
    expect(final.finalRecommendation).toMatch(/website and local SEO/);
    expect(lead.recommendedService).toBe("website_redesign");
    expect(lead.stageKey).toBe("ready_for_outreach");
    // The strategy agent runs on the most capable model; challengers on their own.
    expect(calls.find((c) => c.system.includes(marker("strategy")))!.model).toBe("claude-opus-5-5");
  });

  it("never loops forever: stops at the configured maximum even if the orchestrator keeps rejecting", async () => {
    const { orgId } = await makeOrg();
    const leadId = await seedLead(orgId);
    script[marker("strategy")] = () => report("technical_seo", ["seo:tech.schema"]);
    script[marker("seo")] = () => ({ agrees: false, challenge: "Disagree.", evidenceIds: [] });
    script[marker("qualification")] = () => ({ agrees: false, challenge: "Disagree.", evidenceIds: [] });
    script[marker("orchestrator")] = () => ({ approved: false, finalRecommendation: "Not yet.", reasoningSummary: "Still disputed.", requestedChanges: "Rethink." });
    const r = await runStrategyReview({ orgId, leadId }, leadId);
    expect(r.rounds).toBe(2); // default maxReviewRounds
    const [review] = await db.select().from(S.agentReviews).where(eq(S.agentReviews.leadId, leadId));
    expect(review).toMatchObject({ status: "approved", rounds: 2, maxRounds: 2 });
    expect(calls.filter((c) => c.system.includes(marker("orchestrator")))).toHaveLength(2);
  });
});

describe("email writer guardrails", () => {
  it("keeps AI drafts but strips citations that are not in the audit record", async () => {
    const { orgId } = await makeOrg();
    const leadId = await seedLead(orgId);
    script[marker("email")] = () => ({ subject: "A few thoughts on your website", altSubjects: ["a", "b", "c"], body: "Hi there,\n\nI noticed there's no contact form on the site, so visitors can only call. Worth a quick chat?", shortVersion: "Short.", followUp: { subject: "Re:", body: "Following up." }, finalFollowUp: { subject: "Re:", body: "Last note." }, linkedinMessage: "", observationIds: ["web:cro.form", "seo:invented"] });
    const r = await runEmailDraft({ orgId, leadId }, leadId);
    expect(r.drafted).toBe(true);
    const [msg] = await db.select().from(S.emailMessages).where(eq(S.emailMessages.leadId, leadId));
    expect(msg).toMatchObject({ status: "draft", generatedBy: "ai" });
    expect((msg.variants as { observationIds: string[] }).observationIds).toEqual(["web:cro.form"]);
    // The writer is given only verified observations and told which are confirmed.
    expect(calls.at(-1)!.input).toContain("confirmed problem");
  });

  it("replaces a draft that promises results with a safe template", async () => {
    const { orgId } = await makeOrg();
    const leadId = await seedLead(orgId);
    script[marker("email")] = () => ({ subject: "Guaranteed first page rankings", altSubjects: [], body: "We guarantee you the #1 ranking on Google in 30 days.", shortVersion: "", followUp: { subject: "", body: "x" }, finalFollowUp: { subject: "", body: "y" }, linkedinMessage: "", observationIds: [] });
    await runEmailDraft({ orgId, leadId }, leadId);
    const [msg] = await db.select().from(S.emailMessages).where(eq(S.emailMessages.leadId, leadId));
    expect(msg.generatedBy).toBe("template");
    expect(`${msg.subject} ${msg.body}`).not.toMatch(/guarantee|#1|first page/i);
  });

  it("does not draft for suppressed or opted-out recipients, and never drafts twice", async () => {
    const { orgId } = await makeOrg();
    const leadId = await seedLead(orgId);
    script[marker("email")] = () => ({ subject: "Hello", altSubjects: [], body: "Hi there, quick question about the site.", shortVersion: "", followUp: { subject: "", body: "x" }, finalFollowUp: { subject: "", body: "y" }, linkedinMessage: "", observationIds: [] });
    expect((await runEmailDraft({ orgId, leadId }, leadId)).drafted).toBe(true);
    expect(await runEmailDraft({ orgId, leadId }, leadId)).toMatchObject({ drafted: false, reason: "A draft already exists for this lead." });
    const { suppress } = await import("@/engine/compliance");
    await suppress(orgId, "info@sunriseroofing.test", "manual");
    expect(await runEmailDraft({ orgId, leadId }, leadId, { regenerate: true })).toMatchObject({ drafted: false, reason: "Lead has opted out or is marked Do Not Contact." });
  });
});

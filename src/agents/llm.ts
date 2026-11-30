import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { db } from "@/db";
import { agentExecutions, aiAgents, prompts } from "@/db/schema";
import { getApiKey, recordUsage, type Ctx } from "@/lib/integrations";
import { agentDef, modelPrice } from "./definitions";

export interface AgentRun<T> { data: T; model: string; promptVersion: number | null; costMicros: number }

async function loadAgent(orgId: string, key: string) {
  const def = agentDef(key);
  const [row] = await db.select().from(aiAgents).where(and(eq(aiAgents.organizationId, orgId), eq(aiAgents.key, key))).limit(1);
  if (!row) return { model: def.model, effort: def.effort, system: def.prompt, version: null as number | null, enabled: true };
  const [p] = await db.select().from(prompts).where(and(eq(prompts.agentId, row.id), eq(prompts.isActive, true))).limit(1);
  return { model: row.model, effort: row.effort, system: p?.content ?? def.prompt, version: p?.version ?? null, enabled: row.enabled };
}

export async function aiAvailable(orgId: string): Promise<boolean> {
  return Boolean(await getApiKey(orgId, "anthropic"));
}

/**
 * Runs one agent turn with a schema-constrained JSON result.
 * Returns null when AI is unavailable (no key, agent disabled, refusal or API failure) so callers can use their
 * rule-based fallback — the reason is always recorded in agent_executions.
 */
export async function runAgent<S extends z.ZodType>(
  ctx: Ctx, agentKey: string, opts: { schema: S; input: string; inputSummary?: string; maxTokens?: number; extraSystem?: string; webSearch?: boolean },
): Promise<AgentRun<z.infer<S>> | null> {
  const apiKey = await getApiKey(ctx.orgId, "anthropic");
  if (!apiKey) return null;
  const agent = await loadAgent(ctx.orgId, agentKey);
  if (!agent.enabled) return null;

  const started = Date.now();
  const base = { organizationId: ctx.orgId, taskId: ctx.taskId ?? null, leadId: ctx.leadId ?? null, agentKey, model: agent.model, promptVersion: agent.version, inputSummary: opts.inputSummary ?? opts.input.slice(0, 300) };
  try {
    const client = new Anthropic({ apiKey, baseURL: process.env.ANTHROPIC_API_BASE_URL || "https://api.anthropic.com", maxRetries: 2 });
    const response = await client.messages.parse({
      model: agent.model,
      max_tokens: opts.maxTokens ?? 8000,
      system: opts.extraSystem ? `${agent.system}\n\n${opts.extraSystem}` : agent.system,
      messages: [{ role: "user", content: opts.input }],
      output_config: { effort: agent.effort as "low" | "medium" | "high", format: zodOutputFormat(opts.schema) },
      ...(opts.webSearch ? { tools: [{ type: "web_search_20260209" as const, name: "web_search" as const, max_uses: 3 }] } : {}),
    });
    const inTok = response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
    const outTok = response.usage.output_tokens;
    const price = modelPrice(agent.model);
    const costMicros = Math.round(inTok * price.inMicros + outTok * price.outMicros);
    await recordUsage({ ...ctx, agentKey }, "anthropic", agent.model, { units: inTok + outTok, costMicros, estimated: false });

    if (response.stop_reason === "refusal" || response.parsed_output == null) {
      const error = response.stop_reason === "refusal" ? "Model declined the request." : `No parseable output (stop_reason: ${response.stop_reason}).`;
      await db.insert(agentExecutions).values({ ...base, status: "failed", inputTokens: inTok, outputTokens: outTok, costMicros, durationMs: Date.now() - started, error });
      return null;
    }
    await db.insert(agentExecutions).values({ ...base, status: "succeeded", output: response.parsed_output as Record<string, unknown>, inputTokens: inTok, outputTokens: outTok, costMicros, durationMs: Date.now() - started });
    return { data: response.parsed_output as z.infer<S>, model: agent.model, promptVersion: agent.version, costMicros };
  } catch (e) {
    let error = (e as Error).message;
    if (e instanceof Anthropic.AuthenticationError) error = "Anthropic API key was rejected.";
    else if (e instanceof Anthropic.RateLimitError) error = "Anthropic rate limit reached.";
    else if (e instanceof Anthropic.APIConnectionError) error = "Could not reach the Anthropic API.";
    else if (e instanceof Anthropic.APIError && /credit balance/i.test(e.message)) error = "Anthropic account has no remaining credit — add credits in the Anthropic Console (Plans & Billing).";
    else if (e instanceof Anthropic.APIError) error = `Anthropic API error ${e.status}: ${e.message}`;
    await db.insert(agentExecutions).values({ ...base, status: "failed", durationMs: Date.now() - started, error: error.slice(0, 500) });
    // Rate limits and outages should retry the task rather than silently degrade to rules.
    if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.APIConnectionError || (e instanceof Anthropic.APIError && (e.status ?? 0) >= 500)) throw new Error(error);
    return null;
  }
}

/** Records a rule-based (non-AI) agent step so execution history stays complete. */
export async function recordRuleExecution(ctx: Ctx, agentKey: string, inputSummary: string, output: Record<string, unknown>, durationMs = 0) {
  await db.insert(agentExecutions).values({ organizationId: ctx.orgId, taskId: ctx.taskId ?? null, leadId: ctx.leadId ?? null, agentKey, model: null, status: "succeeded", inputSummary, output, durationMs });
}

export async function verifyAnthropicKey(apiKey: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const client = new Anthropic({ apiKey, baseURL: process.env.ANTHROPIC_API_BASE_URL || "https://api.anthropic.com", maxRetries: 0 });
    const m = await client.models.retrieve("claude-haiku-5-5");
    return { ok: true, detail: `Connected (${m.display_name} reachable).` };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, detail: "API key was rejected." };
    return { ok: false, detail: (e as Error).message.slice(0, 200) };
  }
}

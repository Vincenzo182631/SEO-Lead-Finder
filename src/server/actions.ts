"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  aiAgents, businesses, campaigns, contacts, deals, emailAccounts, emailCampaigns, emailMessages, emailTemplates, emailThreads, followUps, integrations,
  leads, marketingAssets, memberships, organizations, prompts, proposals, suppressionLists, tasks, users, workflowDefinitions, agentTasks, locations,
} from "@/db/schema";
import { PIPELINE_STAGES, SERVICES, resolveSettings, type OrgSettings, type ServiceKey } from "@/lib/constants";
import { createSession, destroySession, requirePermission, type SessionUser } from "@/lib/auth";
import { decryptJson, encryptJson, hashPassword, randomToken, verifyPassword } from "@/lib/crypto";
import { PROVIDERS, getApiKey } from "@/lib/integrations";
import { parseCsv } from "@/lib/utils";
import { verifyAnthropicKey } from "@/agents/llm";
import { MODELS } from "@/agents/definitions";
import { executeCommand, type CommandResult } from "@/agents/orchestrator";
import { addContactEmail, createBusinessAndLead } from "@/agents/discovery";
import { handleInbound, syncInbox } from "@/agents/outreach";
import { assessEmailEligibility, isSuppressed, isValidEmail, suppress } from "@/engine/compliance";
import { verifyAccount } from "@/integrations/email";
import { cancelTask, enqueue, pauseTask, resumeTask, retryTask, setWorkflowStatus } from "@/queue/queue";
import { createCampaign, launchCampaign, startLeadWorkflow, type CostEstimate, type WorkflowStep } from "@/queue/workflow";
import { audit, logActivity, setStage } from "./crm";
import { createOrgWithOwner } from "./provision";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function act<T extends object>(permission: string, fn: (s: SessionUser) => Promise<T | void>, paths: string[] = []): Promise<Result<T>> {
  try {
    const s = await requirePermission(permission);
    const out = (await fn(s)) ?? ({} as T);
    for (const p of paths) revalidatePath(p);
    return { ok: true, ...out };
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) throw e;
    return { ok: false, error: (e as Error).message || "Something went wrong." };
  }
}
const ownLead = async (orgId: string, id: string) => {
  const [l] = await db.select().from(leads).where(and(eq(leads.id, id), eq(leads.organizationId, orgId))).limit(1);
  if (!l) throw new Error("Lead not found.");
  return l;
};

// ───────────────────────── Auth ─────────────────────────
export async function loginAction(_: unknown, form: FormData): Promise<{ error?: string }> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!u || !verifyPassword(password, u.passwordHash)) return { error: "Incorrect email or password." };
  const [m] = await db.select().from(memberships).where(eq(memberships.userId, u.id)).limit(1);
  if (!m) return { error: "This account is not a member of any workspace." };
  await createSession(u.id, m.organizationId);
  await audit(m.organizationId, u.id, "login");
  redirect("/");
}

export async function signupAction(_: unknown, form: FormData): Promise<{ error?: string }> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const orgName = String(form.get("orgName") ?? "").trim();
  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  if (!name || !orgName) return { error: "Name and company are required." };
  const [dup] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (dup) return { error: "An account with this email already exists." };
  const { orgId, userId } = await createOrgWithOwner({ orgName, name, email, password });
  await createSession(userId, orgId);
  redirect("/");
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}

// ───────────────────────── Organization, settings, team ─────────────────────────
export const togglePause = async (paused: boolean) => act("agents.control", async (s) => {
  await db.update(organizations).set({ paused }).where(eq(organizations.id, s.orgId));
  await audit(s.orgId, s.userId, paused ? "team.pause" : "team.resume");
}, ["/", "/command"]);

export const updateSettings = async (patch: Partial<OrgSettings>) => act("settings.manage", async (s) => {
  const [o] = await db.select().from(organizations).where(eq(organizations.id, s.orgId)).limit(1);
  const cur = resolveSettings(o.settings);
  const next: OrgSettings = { ...cur, ...patch, weights: { ...cur.weights, ...(patch.weights ?? {}) }, priceBook: { ...cur.priceBook, ...(patch.priceBook ?? {}) }, branding: { ...cur.branding, ...(patch.branding ?? {}) }, sender: { ...cur.sender, ...(patch.sender ?? {}) }, limits: { ...cur.limits, ...(patch.limits ?? {}) }, customFields: patch.customFields ?? cur.customFields };
  if (next.branding.logoDataUrl && next.branding.logoDataUrl.length > 400_000) throw new Error("Logo is too large — use an image under 300 KB.");
  await db.update(organizations).set({ settings: next as unknown as Record<string, unknown>, ...(patch.branding?.companyName ? { name: patch.branding.companyName } : {}) }).where(eq(organizations.id, s.orgId));
  await audit(s.orgId, s.userId, "settings.update", "organization", s.orgId, { keys: Object.keys(patch) });
}, ["/settings", "/"]);

export const addMember = async (input: { name: string; email: string; password: string; role: string }) => act("team.manage", async (s) => {
  const email = input.email.trim().toLowerCase();
  if (!isValidEmail(email)) throw new Error("Enter a valid email address.");
  if (input.password.length < 10) throw new Error("Temporary password must be at least 10 characters.");
  if (!["admin", "member", "viewer"].includes(input.role)) throw new Error("Invalid role.");
  const [dup] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (dup) throw new Error("A user with this email already exists.");
  const [u] = await db.insert(users).values({ email, name: input.name.trim() || email, passwordHash: hashPassword(input.password) }).returning({ id: users.id });
  await db.insert(memberships).values({ organizationId: s.orgId, userId: u.id, role: input.role });
  await audit(s.orgId, s.userId, "team.add", "user", u.id, { role: input.role });
}, ["/settings"]);

export const removeMember = async (userId: string) => act("team.manage", async (s) => {
  if (userId === s.userId) throw new Error("You cannot remove yourself.");
  await db.delete(memberships).where(and(eq(memberships.organizationId, s.orgId), eq(memberships.userId, userId)));
  await db.delete(users).where(and(eq(users.id, userId), sql`not exists (select 1 from memberships m where m.user_id = ${userId})`));
  await audit(s.orgId, s.userId, "team.remove", "user", userId);
}, ["/settings"]);

// ───────────────────────── Integrations ─────────────────────────
export const saveIntegration = async (provider: string, fields: Record<string, string>) => act("integrations.manage", async (s) => {
  const meta = PROVIDERS.find((p) => p.key === provider);
  if (!meta) throw new Error("Unknown integration.");
  const clean = Object.fromEntries(meta.fields.map((f) => [f.key, (fields[f.key] ?? "").trim()]));
  if (!Object.values(clean).some(Boolean)) throw new Error("Enter the credentials first.");
  let status = "connected", detail = "Saved. Not yet verified.";
  if (provider === "anthropic") { const v = await verifyAnthropicKey(clean.apiKey); status = v.ok ? "connected" : "error"; detail = v.detail; }
  if (provider === "firecrawl") {
    const r = await fetch("https://api.firecrawl.dev/v2/team/credit-usage", { headers: { authorization: `Bearer ${clean.apiKey}` } }).catch(() => null);
    const j = r?.ok ? ((await r.json()) as { data?: { remainingCredits?: number; remaining_credits?: number } }) : null;
    status = r?.ok ? "connected" : "error"; detail = r?.ok ? `Connected — ${j?.data?.remainingCredits ?? j?.data?.remaining_credits ?? "?"} credits remaining.` : `Firecrawl rejected the key (${r?.status ?? "network error"}).`;
  }
  if (provider === "google_places") {
    const r = await fetch("https://places.googleapis.com/v1/places:searchText", { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": clean.apiKey, "x-goog-fieldmask": "places.id" }, body: JSON.stringify({ textQuery: "coffee in Orlando, FL", pageSize: 1 }) }).catch(() => null);
    status = r?.ok ? "connected" : "error"; detail = r?.ok ? "Connected — Places API (New) responded." : `Google rejected the key (${r?.status ?? "network error"}). Enable “Places API (New)” for this key.`;
  }
  await db.insert(integrations).values({ organizationId: s.orgId, provider, credentials: encryptJson(clean), status, statusDetail: detail, lastVerifiedAt: new Date() })
    .onConflictDoUpdate({ target: [integrations.organizationId, integrations.provider], set: { credentials: encryptJson(clean), status, statusDetail: detail, lastVerifiedAt: new Date() } });
  await audit(s.orgId, s.userId, "integration.save", "integration", provider);
  if (status === "error") throw new Error(detail);
  return { detail };
}, ["/integrations"]);

export const removeIntegration = async (provider: string) => act("integrations.manage", async (s) => {
  await db.delete(integrations).where(and(eq(integrations.organizationId, s.orgId), eq(integrations.provider, provider)));
  await audit(s.orgId, s.userId, "integration.remove", "integration", provider);
}, ["/integrations"]);

// ───────────────────────── Agents ─────────────────────────
export const updateAgent = async (key: string, patch: { model?: string; effort?: string; enabled?: boolean }) => act("agents.configure", async (s) => {
  if (patch.model && !MODELS.some((m) => m.id === patch.model)) throw new Error("Unknown model.");
  if (patch.effort && !["low", "medium", "high"].includes(patch.effort)) throw new Error("Unknown effort level.");
  await db.update(aiAgents).set(patch).where(and(eq(aiAgents.organizationId, s.orgId), eq(aiAgents.key, key)));
  await audit(s.orgId, s.userId, "agent.update", "agent", key, patch);
}, ["/agents"]);

export const savePrompt = async (key: string, content: string, notes: string) => act("agents.configure", async (s) => {
  if (content.trim().length < 40) throw new Error("Prompt is too short.");
  const [a] = await db.select().from(aiAgents).where(and(eq(aiAgents.organizationId, s.orgId), eq(aiAgents.key, key))).limit(1);
  if (!a) throw new Error("Agent not found.");
  const [last] = await db.select({ v: prompts.version }).from(prompts).where(eq(prompts.agentId, a.id)).orderBy(desc(prompts.version)).limit(1);
  await db.update(prompts).set({ isActive: false }).where(eq(prompts.agentId, a.id));
  await db.insert(prompts).values({ organizationId: s.orgId, agentId: a.id, version: (last?.v ?? 0) + 1, content: content.trim(), isActive: true, notes: notes.trim() || null, createdBy: s.userId });
  await audit(s.orgId, s.userId, "agent.prompt.save", "agent", key, { version: (last?.v ?? 0) + 1 });
}, ["/agents"]);

export const activatePrompt = async (promptId: string) => act("agents.configure", async (s) => {
  const [p] = await db.select().from(prompts).where(and(eq(prompts.id, promptId), eq(prompts.organizationId, s.orgId))).limit(1);
  if (!p) throw new Error("Prompt version not found.");
  await db.update(prompts).set({ isActive: false }).where(eq(prompts.agentId, p.agentId));
  await db.update(prompts).set({ isActive: true }).where(eq(prompts.id, promptId));
  await audit(s.orgId, s.userId, "agent.prompt.activate", "prompt", promptId, { version: p.version });
}, ["/agents"]);

export const taskControl = async (id: string, action: "pause" | "resume" | "cancel" | "retry") => act("agents.control", async (s) => {
  if (action === "pause") await pauseTask(s.orgId, id);
  if (action === "resume") await resumeTask(s.orgId, id);
  if (action === "cancel") await cancelTask(s.orgId, id);
  if (action === "retry") await retryTask(s.orgId, id);
}, ["/command", "/agents/activity"]);

export const workflowControl = async (id: string, action: "pause" | "resume" | "cancel" | "retry_failed") => act("agents.control", async (s) => {
  await setWorkflowStatus(s.orgId, id, action);
  await audit(s.orgId, s.userId, `workflow.${action}`, "workflow_execution", id);
}, ["/command", "/workflows", "/agents/activity"]);

export const runCommand = async (text: string): Promise<Result<{ result: CommandResult }>> => act("campaigns.launch", async (s) => {
  if (!text.trim()) throw new Error("Type a command first.");
  return { result: await executeCommand(s.orgId, s.userId, text.trim().slice(0, 1000)) };
}, ["/command", "/"]);

// ───────────────────────── Campaigns ─────────────────────────
export const planCampaign = async (input: { name?: string; locationIds: string[]; industries: string[]; leadsPerTarget: number; zip?: string; radiusKm?: number; filters?: Record<string, unknown>; services?: string[] }): Promise<Result<{ campaignId: string; estimate: CostEstimate; targets: number; alreadyCovered: number }>> => act("campaigns.launch", async (s) => {
  const r = await createCampaign(s.orgId, s.userId, { ...input, zip: input.zip || null, radiusKm: input.radiusKm || null });
  await db.update(campaigns).set({ status: "awaiting_approval" }).where(eq(campaigns.id, r.campaignId));
  await audit(s.orgId, s.userId, "campaign.plan", "campaign", r.campaignId, { estimateCents: r.estimate.totalCents });
  return { campaignId: r.campaignId, estimate: r.estimate, targets: r.targets, alreadyCovered: r.skippedCovered };
}, ["/discovery", "/targeting"]);

export const approveCampaign = async (campaignId: string) => act("campaigns.launch", async (s) => {
  const workflowId = await launchCampaign(s.orgId, campaignId, s.userId);
  await audit(s.orgId, s.userId, "campaign.launch", "campaign", campaignId);
  return { workflowId };
}, ["/discovery", "/command", "/targeting", "/"]);

export const cancelCampaign = async (campaignId: string) => act("campaigns.launch", async (s) => {
  await db.update(campaigns).set({ status: "cancelled" }).where(and(eq(campaigns.id, campaignId), eq(campaigns.organizationId, s.orgId)));
  await db.update(agentTasks).set({ status: "cancelled", finishedAt: new Date() }).where(and(eq(agentTasks.campaignId, campaignId), inArray(agentTasks.status, ["queued", "paused"])));
}, ["/discovery", "/command"]);

export const searchLocations = async (q: string, state?: string): Promise<Array<{ id: string; city: string; state: string; population: number | null }>> => {
  await requirePermission("campaigns.launch");
  const term = q.trim();
  if (term.length < 2 && !state) return [];
  return db.select({ id: locations.id, city: locations.city, state: locations.state, population: locations.population }).from(locations)
    .where(and(term ? sql`${locations.city} ilike ${term + "%"}` : undefined, state ? eq(locations.state, state) : undefined)).orderBy(sql`${locations.population} desc nulls last`).limit(state && !term ? 40 : 12);
};

// ───────────────────────── Leads & CRM ─────────────────────────
export const moveLead = async (leadId: string, stageKey: string) => act("leads.write", async (s) => {
  if (!PIPELINE_STAGES.some((x) => x.key === stageKey)) throw new Error("Unknown stage.");
  const lead = await ownLead(s.orgId, leadId);
  await setStage(s.orgId, leadId, stageKey, { manual: true, actor: s.name, actorType: "user" });
  if (stageKey === "do_not_contact") {
    const t = await db.select({ to: emailThreads.toEmail }).from(emailThreads).where(eq(emailThreads.leadId, leadId));
    const c = await db.select({ email: contacts.email }).from(contacts).where(eq(contacts.businessId, lead.businessId));
    for (const e of new Set([...t.map((x) => x.to), ...c.map((x) => x.email).filter((x): x is string => Boolean(x))])) await suppress(s.orgId, e, "do_not_contact", "manual");
    await db.update(followUps).set({ status: "cancelled", reason: "do not contact" }).where(and(eq(followUps.leadId, leadId), inArray(followUps.status, ["scheduled", "drafted"])));
    await db.update(leads).set({ nextFollowUpAt: null }).where(eq(leads.id, leadId));
  }
  if (stageKey === "won" || stageKey === "lost") {
    const [d] = await db.select().from(deals).where(and(eq(deals.leadId, leadId), eq(deals.status, "open"))).limit(1);
    if (d) await db.update(deals).set({ status: stageKey, closedAt: new Date() }).where(eq(deals.id, d.id));
    else if (stageKey === "won") {
      const [b] = await db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, lead.businessId)).limit(1);
      await db.insert(deals).values({ organizationId: s.orgId, leadId, name: `${b?.name ?? "Deal"} — ${lead.recommendedService ? SERVICES[lead.recommendedService as ServiceKey] : "Services"}`, service: lead.recommendedService, valueCents: lead.estimatedValueCents ?? 0, status: "won", closedAt: new Date() });
    }
  }
}, ["/pipeline", `/leads/${leadId}`, "/leads", "/"]);

export const updateLead = async (leadId: string, patch: { notes?: string; priority?: string; assignedTo?: string | null; customFields?: Record<string, unknown>; nextFollowUpAt?: string | null; estimatedValueCents?: number | null }) => act("leads.write", async (s) => {
  await ownLead(s.orgId, leadId);
  await db.update(leads).set({
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}), ...(patch.priority ? { priority: patch.priority } : {}), ...(patch.assignedTo !== undefined ? { assignedTo: patch.assignedTo || null } : {}),
    ...(patch.customFields ? { customFields: patch.customFields } : {}), ...(patch.nextFollowUpAt !== undefined ? { nextFollowUpAt: patch.nextFollowUpAt ? new Date(patch.nextFollowUpAt) : null } : {}),
    ...(patch.estimatedValueCents !== undefined ? { estimatedValueCents: patch.estimatedValueCents } : {}),
  }).where(eq(leads.id, leadId));
  if (patch.nextFollowUpAt) await logActivity(s.orgId, leadId, "task", `Follow-up scheduled for ${patch.nextFollowUpAt.slice(0, 10)}`, { actorType: "user", actor: s.name });
}, [`/leads/${leadId}`, "/follow-ups", "/pipeline"]);

export const addNote = async (leadId: string, text: string) => act("leads.write", async (s) => {
  await ownLead(s.orgId, leadId);
  if (!text.trim()) throw new Error("Write a note first.");
  await logActivity(s.orgId, leadId, "note", text.trim().slice(0, 4000), { actorType: "user", actor: s.name });
}, [`/leads/${leadId}`]);

export const logMeeting = async (leadId: string, notes: string, when: string) => act("leads.write", async (s) => {
  await ownLead(s.orgId, leadId);
  await logActivity(s.orgId, leadId, "meeting", `Meeting ${when ? `on ${when.slice(0, 10)}` : "logged"}`, { actorType: "user", actor: s.name, detail: { notes: notes.trim().slice(0, 6000), when } });
  await setStage(s.orgId, leadId, "meeting_scheduled", { actorType: "user", actor: s.name, reason: "Meeting logged" });
}, [`/leads/${leadId}`, "/pipeline"]);

export const addTask = async (input: { leadId?: string | null; title: string; dueAt?: string; assignedTo?: string | null; notes?: string }) => act("leads.write", async (s) => {
  if (!input.title.trim()) throw new Error("Task needs a title.");
  if (input.leadId) await ownLead(s.orgId, input.leadId);
  await db.insert(tasks).values({ organizationId: s.orgId, leadId: input.leadId ?? null, title: input.title.trim().slice(0, 300), dueAt: input.dueAt ? new Date(input.dueAt) : null, assignedTo: input.assignedTo || null, notes: input.notes ?? null, createdBy: s.userId });
}, ["/follow-ups", ...(input.leadId ? [`/leads/${input.leadId}`] : [])]);

export const completeTask = async (taskId: string, done = true) => act("leads.write", async (s) => {
  await db.update(tasks).set({ status: done ? "done" : "open", completedAt: done ? new Date() : null }).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, s.orgId)));
}, ["/follow-ups", "/"]);

export const bulkLeads = async (leadIds: string[], action: string): Promise<Result<{ message: string }>> => act("leads.write", async (s) => {
  if (!leadIds.length) throw new Error("Select at least one lead.");
  const ids = (await db.select({ id: leads.id }).from(leads).where(and(eq(leads.organizationId, s.orgId), inArray(leads.id, leadIds)))).map((x) => x.id);
  if (action === "analyze" || action === "reanalyze") {
    const r = await startLeadWorkflow(s.orgId, s.userId, ids, { name: `${action === "reanalyze" ? "Re-analyze" : "Analyze"} ${ids.length} lead(s)`, from: action === "reanalyze" ? "website_audit" : "verify_website", until: "qualify", force: action === "reanalyze" });
    return { message: `${r.queued} lead(s) queued for analysis.` };
  }
  if (action === "draft") {
    const r = await startLeadWorkflow(s.orgId, s.userId, ids, { name: `Prepare outreach for ${ids.length} lead(s)`, from: "strategy_review", until: "draft_email", ignoreScore: true });
    return { message: `${r.queued} lead(s) queued for sales review and email drafting.` };
  }
  if (action === "delete") {
    const b = await db.select({ id: leads.businessId }).from(leads).where(inArray(leads.id, ids));
    await db.delete(businesses).where(and(eq(businesses.organizationId, s.orgId), inArray(businesses.id, b.map((x) => x.id))));
    await audit(s.orgId, s.userId, "leads.delete", "lead", undefined, { count: ids.length });
    return { message: `${ids.length} lead(s) deleted.` };
  }
  if (action.startsWith("stage:")) {
    let moved = 0;
    for (const id of ids) if ((await moveLead(id, action.slice(6))).ok) moved++;
    return { message: moved === ids.length ? `${moved} lead(s) moved.` : `${moved} of ${ids.length} lead(s) moved; the rest could not be moved.` };
  }
  throw new Error("Unknown bulk action.");
}, ["/leads", "/pipeline", "/command"]);

export const createLeadManual = async (input: { name: string; website?: string; phone?: string; email?: string; address?: string; city: string; state: string; zip?: string; industry: string; analyze?: boolean }): Promise<Result<{ leadId?: string; duplicate?: string }>> => act("leads.write", async (s) => {
  if (!input.name.trim() || !input.city.trim() || !input.state.trim()) throw new Error("Name, city and state are required.");
  const [loc] = await db.select({ id: locations.id }).from(locations).where(and(sql`lower(${locations.city}) = ${input.city.trim().toLowerCase()}`, eq(locations.state, input.state.trim().toUpperCase()))).limit(1);
  const r = await createBusinessAndLead({ orgId: s.orgId }, { name: input.name, website: input.website || null, phone: input.phone || null, email: input.email || null, address: input.address || null, city: input.city.trim(), state: input.state.trim().toUpperCase(), zip: input.zip || null, source: "manual" }, { industry: input.industry || null, locationId: loc?.id });
  if ("duplicateOf" in r) return { duplicate: `Already in your database (matched on ${r.matchedOn}).` };
  if (input.analyze !== false) await startLeadWorkflow(s.orgId, s.userId, [r.leadId], { name: `Analyze ${input.name}`, from: "verify_website", until: "qualify" });
  return { leadId: r.leadId };
}, ["/leads", "/discovery"]);

export const importCsv = async (csv: string, defaults: { industry: string; city?: string; state?: string; analyze: boolean }): Promise<Result<{ created: number; duplicates: number; skipped: number }>> => act("leads.write", async (s) => {
  const rows = parseCsv(csv).slice(0, 2000);
  if (!rows.length) throw new Error("No rows found. The first line must be a header row (name, website, phone, email, address, city, state, zip).");
  let created = 0, duplicates = 0, skipped = 0;
  const ids: string[] = [];
  for (const r of rows) {
    const name = r.name || r.business || r.business_name || r.company;
    const city = r.city || defaults.city, state = (r.state || defaults.state || "").toUpperCase();
    if (!name || !city || !state) { skipped++; continue; }
    const out = await createBusinessAndLead({ orgId: s.orgId }, { name, website: r.website || r.url || null, phone: r.phone || null, email: r.email || null, address: r.address || null, city, state, zip: r.zip || r.postal_code || null, source: "csv_import" }, { industry: r.industry || defaults.industry || null });
    if ("leadId" in out) { created++; ids.push(out.leadId); } else duplicates++;
  }
  if (defaults.analyze && ids.length) await startLeadWorkflow(s.orgId, s.userId, ids, { name: `Analyze ${ids.length} imported lead(s)`, from: "verify_website", until: "qualify" });
  await audit(s.orgId, s.userId, "leads.import", "lead", undefined, { created, duplicates, skipped });
  return { created, duplicates, skipped };
}, ["/leads", "/discovery"]);

export const saveContact = async (input: { id?: string; leadId: string; name?: string; position?: string; email?: string; phone?: string; linkedin?: string; emailEligibility?: string }) => act("leads.write", async (s) => {
  const lead = await ownLead(s.orgId, input.leadId);
  const email = input.email?.trim().toLowerCase() || null;
  if (email && !isValidEmail(email)) throw new Error("Email address is not valid.");
  if (input.id) {
    await db.update(contacts).set({ name: input.name ?? null, position: input.position ?? null, email, phone: input.phone ?? null, linkedin: input.linkedin ?? null, ...(input.emailEligibility ? { emailEligibility: input.emailEligibility, eligibilityReason: `Set manually by ${s.name}.` } : {}) }).where(and(eq(contacts.id, input.id), eq(contacts.organizationId, s.orgId)));
    await audit(s.orgId, s.userId, "contact.update", "contact", input.id, { eligibility: input.emailEligibility });
  } else {
    const [b] = await db.select({ domain: businesses.domain }).from(businesses).where(eq(businesses.id, lead.businessId)).limit(1);
    if (email) await addContactEmail(s.orgId, lead.businessId, email, b?.domain ?? null, "manual", undefined, { name: input.name, position: input.position });
    else await db.insert(contacts).values({ organizationId: s.orgId, businessId: lead.businessId, name: input.name ?? null, position: input.position ?? null, phone: input.phone ?? null, linkedin: input.linkedin ?? null, source: "manual", emailEligibility: "ineligible", eligibilityReason: "No email address." });
  }
}, [`/leads/${input.leadId}`]);

export const saveDeal = async (input: { id?: string; leadId: string; name: string; service?: string; valueCents: number; status?: string; probability?: number; expectedCloseAt?: string; recurring?: boolean }) => act("leads.write", async (s) => {
  await ownLead(s.orgId, input.leadId);
  const values = { name: input.name.trim() || "Deal", service: input.service ?? null, valueCents: Math.max(0, Math.round(input.valueCents)), status: input.status ?? "open", probability: input.probability ?? null, expectedCloseAt: input.expectedCloseAt ? new Date(input.expectedCloseAt) : null, recurring: Boolean(input.recurring), closedAt: input.status === "won" || input.status === "lost" ? new Date() : null };
  if (input.id) await db.update(deals).set(values).where(and(eq(deals.id, input.id), eq(deals.organizationId, s.orgId)));
  else await db.insert(deals).values({ organizationId: s.orgId, leadId: input.leadId, ...values });
  if (values.status === "won") await setStage(s.orgId, input.leadId, "won", { manual: true, actor: s.name, actorType: "user" });
  else if (values.status === "lost") await setStage(s.orgId, input.leadId, "lost", { manual: true, actor: s.name, actorType: "user" });
  else await setStage(s.orgId, input.leadId, "negotiation", { actorType: "user", actor: s.name, reason: "Deal created" });
}, [`/leads/${input.leadId}`, "/pipeline", "/analytics", "/"]);

export const saveProposal = async (input: { id?: string; leadId: string; title: string; content: string; amountCents?: number; status?: string }) => act("leads.write", async (s) => {
  await ownLead(s.orgId, input.leadId);
  const values = { title: input.title.trim() || "Proposal", content: input.content, amountCents: input.amountCents ?? null, status: input.status ?? "draft", sentAt: input.status === "sent" ? new Date() : null };
  if (input.id) await db.update(proposals).set(values).where(and(eq(proposals.id, input.id), eq(proposals.organizationId, s.orgId)));
  else await db.insert(proposals).values({ organizationId: s.orgId, leadId: input.leadId, generatedBy: "human", ...values });
  if (values.status === "sent") { await setStage(s.orgId, input.leadId, "proposal_sent", { actorType: "user", actor: s.name, reason: "Proposal sent" }); await logActivity(s.orgId, input.leadId, "system", `Proposal sent: ${values.title}`, { actorType: "user", actor: s.name }); }
}, [`/leads/${input.leadId}`, "/pipeline"]);

// ───────────────────────── Email & outreach ─────────────────────────
export const saveEmailAccount = async (input: { id?: string; provider: string; label: string; fromName: string; fromEmail: string; replyTo?: string; dailyLimit: number; minSecondsBetweenSends: number; credentials?: Record<string, string>; isDefault?: boolean }): Promise<Result<{ id: string; detail: string; connected: boolean }>> => act("integrations.manage", async (s) => {
  if (!["smtp", "resend", "gmail"].includes(input.provider)) throw new Error("Unknown provider.");
  if (input.provider !== "gmail" && !isValidEmail(input.fromEmail)) throw new Error("From address is not valid.");
  // Blank fields keep their stored value, so a host or port can be changed without re-entering passwords.
  let creds: string | undefined;
  if (input.credentials && Object.values(input.credentials).some(Boolean)) {
    const [prev] = input.id ? await db.select({ c: emailAccounts.credentials }).from(emailAccounts).where(and(eq(emailAccounts.id, input.id), eq(emailAccounts.organizationId, s.orgId))).limit(1) : [];
    const filled = Object.fromEntries(Object.entries(input.credentials).filter(([, v]) => v !== "" && v != null));
    creds = encryptJson({ ...(decryptJson<Record<string, string>>(prev?.c) ?? {}), ...filled });
  }
  const values = { provider: input.provider, label: input.label.trim() || input.fromEmail, fromName: input.fromName.trim(), fromEmail: input.fromEmail.trim().toLowerCase(), replyTo: input.replyTo?.trim() || null, dailyLimit: Math.max(1, Math.min(500, input.dailyLimit || 40)), minSecondsBetweenSends: Math.max(10, input.minSecondsBetweenSends || 90), ...(creds ? { credentials: creds } : {}) };
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(emailAccounts).where(eq(emailAccounts.organizationId, s.orgId));
  const [row] = input.id
    ? await db.update(emailAccounts).set(values).where(and(eq(emailAccounts.id, input.id), eq(emailAccounts.organizationId, s.orgId))).returning()
    : await db.insert(emailAccounts).values({ organizationId: s.orgId, ...values, isDefault: n === 0 }).returning();
  if (!row) throw new Error("Account not found.");
  const v = await verifyAccount(row);
  await db.update(emailAccounts).set({ status: v.ok ? "connected" : input.provider === "gmail" && !row.credentials ? "unverified" : "error", statusDetail: v.detail }).where(eq(emailAccounts.id, row.id));
  await audit(s.orgId, s.userId, "email_account.save", "email_account", row.id, { provider: input.provider });
  return { id: row.id, detail: v.detail, connected: v.ok };
}, ["/email/campaigns", "/integrations"]);

export const emailAccountControl = async (id: string, action: "verify" | "delete" | "default" | "disable") => act("integrations.manage", async (s) => {
  const [a] = await db.select().from(emailAccounts).where(and(eq(emailAccounts.id, id), eq(emailAccounts.organizationId, s.orgId))).limit(1);
  if (!a) throw new Error("Account not found.");
  if (action === "delete") await db.delete(emailAccounts).where(eq(emailAccounts.id, id));
  if (action === "disable") await db.update(emailAccounts).set({ status: "disabled" }).where(eq(emailAccounts.id, id));
  if (action === "default") { await db.update(emailAccounts).set({ isDefault: false }).where(eq(emailAccounts.organizationId, s.orgId)); await db.update(emailAccounts).set({ isDefault: true }).where(eq(emailAccounts.id, id)); }
  if (action === "verify") { const v = await verifyAccount(a); await db.update(emailAccounts).set({ status: v.ok ? "connected" : "error", statusDetail: v.detail }).where(eq(emailAccounts.id, id)); return { detail: v.detail }; }
}, ["/email/campaigns", "/integrations"]);

export const updateDraft = async (messageId: string, patch: { subject: string; body: string }) => act("outreach.approve", async (s) => {
  if (!patch.subject.trim() || !patch.body.trim()) throw new Error("Subject and body are required.");
  const r = await db.update(emailMessages).set({ subject: patch.subject.trim(), body: patch.body, generatedBy: sql`case when ${emailMessages.body} <> ${patch.body} then 'human' else ${emailMessages.generatedBy} end` })
    .where(and(eq(emailMessages.id, messageId), eq(emailMessages.organizationId, s.orgId), inArray(emailMessages.status, ["draft", "failed"]))).returning({ threadId: emailMessages.threadId, step: emailMessages.step });
  if (!r.length) throw new Error("Only drafts can be edited.");
  if (r[0].step === "initial") await db.update(emailThreads).set({ subject: patch.subject.trim() }).where(eq(emailThreads.id, r[0].threadId));
}, ["/email/inbox"]);

export const approveMessages = async (messageIds: string[]): Promise<Result<{ approved: number; blocked: Array<{ id: string; reason: string }> }>> => act("outreach.approve", async (s) => {
  const rows = await db.select({ msg: emailMessages, thread: emailThreads, contact: contacts, lead: leads }).from(emailMessages).innerJoin(emailThreads, eq(emailMessages.threadId, emailThreads.id)).innerJoin(leads, eq(emailMessages.leadId, leads.id)).leftJoin(contacts, eq(emailThreads.contactId, contacts.id))
    .where(and(eq(emailMessages.organizationId, s.orgId), inArray(emailMessages.id, messageIds), inArray(emailMessages.status, ["draft", "failed"])));
  const blocked: Array<{ id: string; reason: string }> = [];
  let approved = 0;
  if (!s.settings.sender.postalAddress.trim()) throw new Error("Add your physical postal address under Settings → Sender identity first (required by CAN-SPAM).");
  const [{ n: accounts }] = await db.select({ n: sql<number>`count(*)::int` }).from(emailAccounts).where(and(eq(emailAccounts.organizationId, s.orgId), eq(emailAccounts.status, "connected")));
  if (!accounts) throw new Error("Connect and verify an email account under Email → Accounts before approving.");
  for (const r of rows) {
    if (r.lead.stageKey === "do_not_contact") { blocked.push({ id: r.msg.id, reason: "Lead is marked Do Not Contact." }); continue; }
    if ((await isSuppressed(s.orgId, r.thread.toEmail)).suppressed) { blocked.push({ id: r.msg.id, reason: "Recipient is on the suppression list." }); continue; }
    if (r.contact && r.contact.emailEligibility !== "eligible") { blocked.push({ id: r.msg.id, reason: `Contact needs an eligibility review first: ${r.contact.eligibilityReason ?? ""}` }); continue; }
    await db.update(emailMessages).set({ status: "approved", approvedBy: s.userId, approvedAt: new Date(), error: null }).where(eq(emailMessages.id, r.msg.id));
    await enqueue({ orgId: s.orgId, agentKey: "email", type: "send_email", title: `Send ${r.msg.step.replace(/_/g, " ")} email`, leadId: r.msg.leadId, payload: { messageId: r.msg.id }, dedupeKey: `send:${r.msg.id}`, priority: 50, maxAttempts: 4 });
    await logActivity(s.orgId, r.msg.leadId, "system", `Email approved by ${s.name}`, { actorType: "user", actor: s.name });
    approved++;
  }
  await audit(s.orgId, s.userId, "outreach.approve", "email_message", undefined, { approved, blocked: blocked.length });
  return { approved, blocked };
}, ["/email/inbox", "/pipeline", "/"]);

export const discardMessage = async (messageId: string) => act("outreach.approve", async (s) => {
  await db.update(emailMessages).set({ status: "cancelled", error: `Discarded by ${s.name}` }).where(and(eq(emailMessages.id, messageId), eq(emailMessages.organizationId, s.orgId), inArray(emailMessages.status, ["draft", "approved", "scheduled", "failed"])));
}, ["/email/inbox"]);

export const scheduleMessage = async (messageId: string, at: string) => act("outreach.approve", async (s) => {
  const when = new Date(at);
  if (Number.isNaN(when.getTime()) || when.getTime() < Date.now()) throw new Error("Pick a time in the future.");
  const res = await approveMessages([messageId]);
  if (!res.ok) throw new Error(res.error);
  if (res.blocked.length) throw new Error(res.blocked[0].reason);
  await db.update(emailMessages).set({ status: "scheduled", scheduledAt: when }).where(and(eq(emailMessages.id, messageId), eq(emailMessages.organizationId, s.orgId)));
  await db.update(agentTasks).set({ runAfter: when }).where(and(eq(agentTasks.organizationId, s.orgId), eq(agentTasks.dedupeKey, `send:${messageId}`), eq(agentTasks.status, "queued")));
}, ["/email/inbox", "/follow-ups"]);

export const regenerateDraft = async (leadId: string) => act("outreach.approve", async (s) => {
  await ownLead(s.orgId, leadId);
  const r = await startLeadWorkflow(s.orgId, s.userId, [leadId], { name: "Regenerate email draft", from: "draft_email", until: "draft_email", force: true, ignoreScore: true });
  if (!r.queued) throw new Error("A draft is already being generated for this lead.");
}, ["/email/inbox", `/leads/${leadId}`]);

export const logReply = async (threadId: string, text: string): Promise<Result<{ intent: string }>> => act("outreach.approve", async (s) => {
  if (!text.trim()) throw new Error("Paste the reply text first.");
  const [t] = await db.select().from(emailThreads).where(and(eq(emailThreads.id, threadId), eq(emailThreads.organizationId, s.orgId))).limit(1);
  if (!t) throw new Error("Thread not found.");
  const r = await handleInbound({ orgId: s.orgId, agentKey: "followup" }, threadId, { from: t.toEmail, subject: `Re: ${t.subject}`, text: text.trim() });
  return { intent: r?.intent ?? "other" };
}, ["/email/inbox", "/pipeline", "/follow-ups", "/"]);

export const syncInboxNow = async (): Promise<Result<{ accounts: number; processed: number; errors: string[] }>> => act("outreach.approve", async (s) => syncInbox(s.orgId), ["/email/inbox"]);

export const addSuppression = async (value: string, reason: string) => act("outreach.approve", async (s) => {
  const v = value.trim().toLowerCase();
  if (!v || (!isValidEmail(v) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v))) throw new Error("Enter an email address or a domain.");
  await suppress(s.orgId, v, reason || "manual", "manual");
  await audit(s.orgId, s.userId, "suppression.add", "suppression", v);
}, ["/email/campaigns", "/settings"]);

export const removeSuppression = async (id: string) => act("settings.manage", async (s) => {
  const [row] = await db.select().from(suppressionLists).where(and(eq(suppressionLists.id, id), eq(suppressionLists.organizationId, s.orgId))).limit(1);
  if (!row) return;
  if (row.reason === "unsubscribe" || row.reason === "complaint") throw new Error("Opt-outs cannot be removed. The recipient asked not to be contacted.");
  await db.delete(suppressionLists).where(eq(suppressionLists.id, id));
  await audit(s.orgId, s.userId, "suppression.remove", "suppression", row.value);
}, ["/email/campaigns", "/settings"]);

export const saveTemplate = async (input: { id?: string; name: string; approach: string; step: string; subject: string; body: string }) => act("outreach.approve", async (s) => {
  if (!input.name.trim() || !input.subject.trim() || !input.body.trim()) throw new Error("Name, subject and body are required.");
  const v = { name: input.name.trim(), approach: input.approach, step: input.step || "initial", subject: input.subject.trim(), body: input.body };
  if (input.id) await db.update(emailTemplates).set(v).where(and(eq(emailTemplates.id, input.id), eq(emailTemplates.organizationId, s.orgId)));
  else await db.insert(emailTemplates).values({ organizationId: s.orgId, ...v });
}, ["/email/campaigns"]);

export const deleteTemplate = async (id: string) => act("outreach.approve", async (s) => { await db.delete(emailTemplates).where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, s.orgId))); }, ["/email/campaigns"]);

export const saveEmailCampaign = async (input: { id: string; name: string; approvalMode: string; dailyLimit: number; status: string; sequence: Array<{ step: string; label: string; day: number; enabled: boolean }> }) => act("settings.manage", async (s) => {
  if (!["require_approval", "auto_send_followups", "auto_send_all"].includes(input.approvalMode)) throw new Error("Invalid approval mode.");
  await db.update(emailCampaigns).set({ name: input.name.trim(), approvalMode: input.approvalMode, dailyLimit: Math.max(1, Math.min(500, input.dailyLimit)), status: input.status, sequence: input.sequence.map((x) => ({ ...x, day: Math.max(0, Math.round(x.day)) })) }).where(and(eq(emailCampaigns.id, input.id), eq(emailCampaigns.organizationId, s.orgId)));
  await audit(s.orgId, s.userId, "email_campaign.update", "email_campaign", input.id, { approvalMode: input.approvalMode });
}, ["/email/campaigns"]);

export const followUpControl = async (id: string, action: "cancel" | "reschedule" | "now", at?: string) => act("outreach.approve", async (s) => {
  const [f] = await db.select().from(followUps).where(and(eq(followUps.id, id), eq(followUps.organizationId, s.orgId))).limit(1);
  if (!f) throw new Error("Follow-up not found.");
  if (f.status !== "scheduled" && !(action === "cancel" && f.status === "drafted")) throw new Error(`This follow-up is already ${f.status}.`);
  if (action === "cancel") await db.update(followUps).set({ status: "cancelled", reason: `Cancelled by ${s.name}` }).where(eq(followUps.id, id));
  if (action === "reschedule") { const d = new Date(at ?? ""); if (Number.isNaN(d.getTime())) throw new Error("Invalid date."); await db.update(followUps).set({ dueAt: d }).where(eq(followUps.id, id)); }
  if (action === "now") await db.update(followUps).set({ dueAt: new Date() }).where(eq(followUps.id, id));
  const [next] = await db.select({ dueAt: followUps.dueAt }).from(followUps).where(and(eq(followUps.leadId, f.leadId), eq(followUps.status, "scheduled"))).orderBy(followUps.dueAt).limit(1);
  await db.update(leads).set({ nextFollowUpAt: next?.dueAt ?? null }).where(eq(leads.id, f.leadId));
}, ["/follow-ups"]);

// ───────────────────────── Marketing & workflows ─────────────────────────
export const generateMarketingAsset = async (input: { type: string; brief: string; campaignId?: string | null }) => act("campaigns.launch", async (s) => {
  if (!input.brief.trim()) throw new Error("Describe what you need first.");
  await enqueue({ orgId: s.orgId, agentKey: "marketing", type: "generate_asset", title: `Generate ${input.type.replace(/_/g, " ")}`, payload: { assetType: input.type, brief: input.brief.trim().slice(0, 3000), campaignId: input.campaignId ?? null }, priority: 40, maxAttempts: 2 });
}, ["/marketing"]);

export const saveAsset = async (id: string, patch: { title: string; content: string }) => act("campaigns.launch", async (s) => { await db.update(marketingAssets).set({ title: patch.title.trim() || "Untitled", content: patch.content }).where(and(eq(marketingAssets.id, id), eq(marketingAssets.organizationId, s.orgId))); }, ["/marketing"]);
export const deleteAsset = async (id: string) => act("campaigns.launch", async (s) => { await db.delete(marketingAssets).where(and(eq(marketingAssets.id, id), eq(marketingAssets.organizationId, s.orgId))); }, ["/marketing"]);

export const createMarketingCampaign = async (input: { name: string; service: string; industries: string[]; locationIds: string[]; brief: string }): Promise<Result<{ campaignId: string }>> => act("campaigns.launch", async (s) => {
  if (!input.name.trim()) throw new Error("Give the campaign a name.");
  const [c] = await db.insert(campaigns).values({ organizationId: s.orgId, name: input.name.trim(), type: "marketing", status: "running", mode: s.settings.autonomyMode, createdBy: s.userId, config: { service: input.service, industries: input.industries, locationIds: input.locationIds, brief: input.brief } }).returning({ id: campaigns.id });
  for (const type of ["strategy", "messaging", "email_sequence"]) await enqueue({ orgId: s.orgId, agentKey: "marketing", type: "generate_asset", title: `Generate ${type.replace(/_/g, " ")}`, payload: { assetType: type, brief: `${input.name}. Service: ${SERVICES[input.service as ServiceKey] ?? input.service}. ${input.brief}`, campaignId: c.id }, priority: 40, maxAttempts: 2 });
  return { campaignId: c.id };
}, ["/marketing"]);

export const saveWorkflow = async (input: { id?: string; name: string; description?: string; steps: WorkflowStep[]; trigger: Record<string, unknown>; enabled: boolean }): Promise<Result<{ id: string }>> => act("agents.configure", async (s) => {
  if (!input.name.trim()) throw new Error("Workflow needs a name.");
  const v = { name: input.name.trim(), description: input.description ?? null, steps: input.steps as unknown as Array<Record<string, unknown>>, trigger: input.trigger, enabled: input.enabled };
  const [row] = input.id
    ? await db.update(workflowDefinitions).set(v).where(and(eq(workflowDefinitions.id, input.id), eq(workflowDefinitions.organizationId, s.orgId))).returning({ id: workflowDefinitions.id })
    : await db.insert(workflowDefinitions).values({ organizationId: s.orgId, ...v }).returning({ id: workflowDefinitions.id });
  await audit(s.orgId, s.userId, "workflow.save", "workflow_definition", row.id);
  return { id: row.id };
}, ["/workflows"]);

export const deleteWorkflow = async (id: string) => act("agents.configure", async (s) => {
  const r = await db.delete(workflowDefinitions).where(and(eq(workflowDefinitions.id, id), eq(workflowDefinitions.organizationId, s.orgId), eq(workflowDefinitions.isDefault, false))).returning({ id: workflowDefinitions.id });
  if (!r.length) throw new Error("The default workflow cannot be deleted.");
}, ["/workflows"]);

export const aiStatus = async (): Promise<boolean> => { const s = await requirePermission("leads.write").catch(() => null); return s ? Boolean(await getApiKey(s.orgId, "anthropic")) : false; };
export const newUnsubscribeToken = async () => randomToken(8);
export const eligibilityPreview = async (email: string, domain: string | null) => assessEmailEligibility(email, domain, "manual");

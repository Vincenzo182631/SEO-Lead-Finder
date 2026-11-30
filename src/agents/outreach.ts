import { and, asc, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { businesses, emailAccounts, emailCampaigns, emailMessages, emailThreads, followUps, leads, tasks, type EmailMessage, type EmailThread } from "@/db/schema";
import { FOLLOW_UP_SEQUENCE, SERVICES, type ServiceKey } from "@/lib/constants";
import type { Ctx } from "@/lib/integrations";
import { formatMoney } from "@/lib/utils";
import { fetchInbound, sendEmail, type InboundEmail } from "@/integrations/email";
import { canSend, complianceFooter, defaultAccount, suppress } from "@/engine/compliance";
import { enqueue } from "@/queue/queue";
import { getOrg, logActivity, setStage } from "@/server/crm";
import { recordRuleExecution, runAgent } from "./llm";
import { buildDossier } from "./sales";

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
export const unsubscribeUrl = (token: string) => `${appUrl()}/unsubscribe/${token}`;

// ───────────────────────── Sending ─────────────────────────
export type SendOutcome = { sent: true } | { sent: false; reason: string; retryAt?: Date; permanent?: boolean };

export async function sendMessage(ctx: Ctx, messageId: string): Promise<SendOutcome> {
  const [row] = await db.select({ msg: emailMessages, thread: emailThreads, lead: leads }).from(emailMessages)
    .innerJoin(emailThreads, eq(emailMessages.threadId, emailThreads.id)).innerJoin(leads, eq(emailMessages.leadId, leads.id))
    .where(and(eq(emailMessages.id, messageId), eq(emailMessages.organizationId, ctx.orgId))).limit(1);
  if (!row) return { sent: false, reason: "Message not found.", permanent: true };
  const { msg, thread, lead } = row;
  if (msg.status === "sent" || msg.status === "delivered") return { sent: false, reason: "Already sent.", permanent: true };
  // A reply, opt-out or bounce since approval stops the sequence.
  if (msg.step !== "initial" && msg.step !== "reply" && msg.step !== "manual" && thread.status !== "active") {
    await db.update(emailMessages).set({ status: "cancelled", error: `Thread is ${thread.status}` }).where(eq(emailMessages.id, msg.id));
    return { sent: false, reason: `Sequence stopped: thread is ${thread.status}.`, permanent: true };
  }
  const org = await getOrg(ctx.orgId);
  const account = thread.accountId ? (await db.select().from(emailAccounts).where(eq(emailAccounts.id, thread.accountId)).limit(1))[0] ?? null : await defaultAccount(ctx.orgId);
  const gate = await canSend({ orgId: ctx.orgId, orgPaused: org.paused, settings: org.settings, account, toEmail: thread.toEmail, messageStatus: msg.status, leadStage: lead.stageKey });
  if (!gate.allowed) {
    // Blocked sends are parked as "failed" with the reason; fixing the cause and re-approving releases them.
    if (!gate.retryAt && (msg.status === "approved" || msg.status === "scheduled")) await db.update(emailMessages).set({ status: "failed", error: gate.reason }).where(eq(emailMessages.id, msg.id));
    return { sent: false, reason: gate.reason!, retryAt: gate.retryAt, permanent: !gate.retryAt };
  }

  // Claim the message so two workers can never send it twice.
  const claimed = await db.update(emailMessages).set({ status: "sending" }).where(and(eq(emailMessages.id, msg.id), inArray(emailMessages.status, ["approved", "scheduled"]))).returning({ id: emailMessages.id });
  if (!claimed.length) return { sent: false, reason: "Message is no longer in an approved state.", permanent: true };

  const prior = await db.select({ rfc: emailMessages.rfcMessageId }).from(emailMessages).where(and(eq(emailMessages.threadId, thread.id), sql`${emailMessages.rfcMessageId} is not null`)).orderBy(asc(emailMessages.createdAt));
  const refs = prior.map((p) => p.rfc!).filter(Boolean);
  const url = unsubscribeUrl(thread.unsubscribeToken);
  const signature = org.settings.sender.signature?.trim();
  const text = `${msg.body.trim()}${signature ? `\n\n${signature}` : ""}${complianceFooter(org.settings, url)}`;
  try {
    const res = await sendEmail(account!, { to: thread.toEmail, subject: msg.subject, text, inReplyTo: refs.at(-1) ?? null, references: refs, unsubscribeUrl: url, providerThreadId: thread.providerThreadId });
    const now = new Date();
    await db.update(emailMessages).set({ status: "sent", sentAt: now, providerMessageId: res.providerMessageId, rfcMessageId: res.rfcMessageId, error: null }).where(eq(emailMessages.id, msg.id));
    await db.update(emailThreads).set({ status: "active", accountId: account!.id, lastMessageAt: now, providerThreadId: res.providerThreadId ?? thread.providerThreadId }).where(eq(emailThreads.id, thread.id));
    await db.update(emailAccounts).set({ lastSentAt: now, status: "connected", statusDetail: null }).where(eq(emailAccounts.id, account!.id));
    await db.update(leads).set({ emailStatus: lead.emailStatus === "replied" ? "replied" : "sent", lastContactAt: now }).where(eq(leads.id, lead.id));
    const stage = msg.step === "initial" ? "contacted" : msg.step === "follow_up_1" ? "follow_up_1" : msg.step === "insight" || msg.step === "final" || msg.step === "re_engage" ? "follow_up_2" : null;
    if (stage) await setStage(ctx.orgId, lead.id, stage, { actorType: "agent", actor: "followup" });
    await logActivity(ctx.orgId, lead.id, "email_sent", `Email sent: ${msg.subject}`, { actorType: "agent", actor: "email", detail: { step: msg.step, to: thread.toEmail, provider: account!.provider } });
    if (msg.step === "initial") await scheduleSequence(ctx, lead.id, thread.id, now);
    else await refreshNextFollowUp(lead.id);
    return { sent: true };
  } catch (e) {
    const error = (e as Error).message.slice(0, 500);
    const hardBounce = /\b55\d\b|user unknown|no such user|mailbox unavailable|invalid recipient|address rejected/i.test(error);
    await db.update(emailMessages).set({ status: hardBounce ? "bounced" : "approved", error }).where(eq(emailMessages.id, msg.id));
    if (hardBounce) { await handleBounce(ctx, thread, error); return { sent: false, reason: error, permanent: true }; }
    await db.update(emailAccounts).set({ statusDetail: error }).where(eq(emailAccounts.id, account!.id));
    return { sent: false, reason: error };
  }
}

async function handleBounce(ctx: Ctx, thread: EmailThread, detail: string) {
  await db.update(emailThreads).set({ status: "bounced" }).where(eq(emailThreads.id, thread.id));
  await db.update(followUps).set({ status: "cancelled", reason: "bounced" }).where(and(eq(followUps.threadId, thread.id), inArray(followUps.status, ["scheduled", "drafted"])));
  await suppress(ctx.orgId, thread.toEmail, "bounce", "delivery failure");
  await db.update(leads).set({ emailStatus: "bounced", nextFollowUpAt: null }).where(eq(leads.id, thread.leadId));
  await logActivity(ctx.orgId, thread.leadId, "system", `Email bounced — ${thread.toEmail} suppressed`, { detail: { detail }, actorType: "agent", actor: "followup" });
}

// ───────────────────────── Agent 9 — follow-up sequence ─────────────────────────
async function refreshNextFollowUp(leadId: string) {
  const [next] = await db.select({ dueAt: followUps.dueAt }).from(followUps).where(and(eq(followUps.leadId, leadId), eq(followUps.status, "scheduled"))).orderBy(asc(followUps.dueAt)).limit(1);
  await db.update(leads).set({ nextFollowUpAt: next?.dueAt ?? null }).where(eq(leads.id, leadId));
}

async function scheduleSequence(ctx: Ctx, leadId: string, threadId: string, sentAt: Date) {
  const { settings } = await getOrg(ctx.orgId);
  const [thread] = await db.select().from(emailThreads).where(eq(emailThreads.id, threadId)).limit(1);
  const camp = thread?.emailCampaignId ? (await db.select().from(emailCampaigns).where(eq(emailCampaigns.id, thread.emailCampaignId)).limit(1))[0] : null;
  const seq = (camp?.sequence as Array<{ step: string; day: number; enabled?: boolean }> | undefined) ?? FOLLOW_UP_SEQUENCE.map((s) => ({ step: s.step, day: s.day, enabled: s.step !== "re_engage" || settings.limits.reEngageEnabled }));
  const rows = seq.filter((s) => s.step !== "initial" && s.enabled !== false).map((s) => {
    const due = new Date(sentAt.getTime() + s.day * 86400_000);
    // Land on a weekday morning.
    if (due.getDay() === 6) due.setDate(due.getDate() + 2);
    if (due.getDay() === 0) due.setDate(due.getDate() + 1);
    due.setHours(9, 30, 0, 0);
    return { organizationId: ctx.orgId, leadId, threadId, step: s.step, dueAt: due };
  });
  if (rows.length) await db.insert(followUps).values(rows);
  await refreshNextFollowUp(leadId);
}

const InsightEmail = z.object({ subject: z.string(), body: z.string().describe("Under 80 words, plain text, no signature"), observationIds: z.array(z.string()) });

/** Turns a due follow-up into a draft (or an approved message when automation is permitted). */
export async function draftFollowUp(ctx: Ctx, followUpId: string): Promise<{ status: string }> {
  const [fu] = await db.select().from(followUps).where(and(eq(followUps.id, followUpId), eq(followUps.organizationId, ctx.orgId))).limit(1);
  if (!fu || fu.status !== "scheduled" || !fu.threadId) return { status: "skipped" };
  const [thread] = await db.select().from(emailThreads).where(eq(emailThreads.id, fu.threadId)).limit(1);
  const [lead] = await db.select().from(leads).where(eq(leads.id, fu.leadId)).limit(1);
  // Adapt to what happened since: any reply, opt-out or bounce ends the automated sequence.
  if (!thread || thread.status !== "active" || lead.stageKey === "do_not_contact" || ["interested", "meeting_scheduled", "proposal_sent", "negotiation", "won", "lost"].includes(lead.stageKey)) {
    await db.update(followUps).set({ status: "cancelled", reason: `thread ${thread?.status ?? "missing"} / stage ${lead.stageKey}` }).where(eq(followUps.id, fu.id));
    await refreshNextFollowUp(fu.leadId);
    return { status: "cancelled" };
  }
  const [initial] = await db.select().from(emailMessages).where(and(eq(emailMessages.threadId, thread.id), eq(emailMessages.step, "initial"))).limit(1);
  const v = (initial?.variants ?? {}) as { followUp?: { subject: string; body: string }; finalFollowUp?: { subject: string; body: string }; observationIds?: string[] };
  let subject = `Re: ${thread.subject}`, body = "", generatedBy = "ai";

  if (fu.step === "follow_up_1" && v.followUp) { body = v.followUp.body; generatedBy = initial.generatedBy; }
  else if (fu.step === "final" && v.finalFollowUp) { body = v.finalFollowUp.body; generatedBy = initial.generatedBy; }
  else {
    // Day 7 / re-engagement: share one additional insight that was not used before.
    const d = await buildDossier(ctx, fu.leadId);
    const unused = d.observations.filter((o) => !(v.observationIds ?? []).includes(o.id));
    const ai = unused.length ? await runAgent(ctx, "email", {
      schema: InsightEmail, maxTokens: 2500, inputSummary: `Insight follow-up for ${d.biz.name}`,
      extraSystem: `This is a follow-up in an existing thread (${fu.step === "re_engage" ? "a re-engagement a month after the last note" : "one week after the first email"}). Share exactly one new, useful observation the first email did not mention and offer to send details. No pressure, no guilt-tripping about not replying.`,
      input: JSON.stringify({ business: d.biz.name, city: d.biz.city, firstEmail: initial?.body, unusedObservations: unused.slice(0, 6).map((o) => ({ id: o.id, finding: o.finding, evidence: o.evidence, ownerFriendly: o.plain })) }),
    }) : null;
    if (ai) body = ai.data.body;
    else {
      generatedBy = "template";
      body = unused[0] ? `Hi again,\n\nOne more thing I noticed while looking at ${d.biz.name}: ${unused[0].plain}. It's a fairly quick fix and I'm happy to send over the details if useful.` : `Hi again,\n\nJust checking whether my earlier note reached the right person at ${d.biz.name}. Happy to send a short summary of what I found if that's helpful.`;
      await recordRuleExecution(ctx, "followup", `Template follow-up (${fu.step})`, { leadId: fu.leadId });
    }
  }

  const org = await getOrg(ctx.orgId);
  const camp = thread.emailCampaignId ? (await db.select().from(emailCampaigns).where(eq(emailCampaigns.id, thread.emailCampaignId)).limit(1))[0] : null;
  const auto = org.settings.autonomyMode === "autonomous" || camp?.approvalMode === "auto_send_followups" || camp?.approvalMode === "auto_send_all";
  const [msg] = await db.insert(emailMessages).values({ organizationId: ctx.orgId, threadId: thread.id, leadId: fu.leadId, direction: "outbound", step: fu.step, approach: initial?.approach, subject, body, status: auto ? "approved" : "draft", generatedBy, approvedAt: auto ? new Date() : null }).returning({ id: emailMessages.id });
  await db.update(followUps).set({ status: "drafted", messageId: msg.id }).where(eq(followUps.id, fu.id));
  await refreshNextFollowUp(fu.leadId);
  if (auto) await enqueue({ orgId: ctx.orgId, agentKey: "email", type: "send_email", title: `Send ${fu.step.replace(/_/g, " ")}`, leadId: fu.leadId, payload: { messageId: msg.id }, dedupeKey: `send:${msg.id}`, priority: 50 });
  else await logActivity(ctx.orgId, fu.leadId, "system", `Follow-up drafted (${fu.step.replace(/_/g, " ")}) — awaiting approval`, { actorType: "agent", actor: "followup" });
  return { status: auto ? "approved" : "drafted" };
}

// ───────────────────────── Replies ─────────────────────────
const ReplyClass = z.object({
  intent: z.enum(["positive", "pricing_request", "info_request", "not_interested", "unsubscribe", "contact_later", "out_of_office", "bounce", "other"]),
  sentiment: z.enum(["positive", "neutral", "negative"]),
  summary: z.string(),
  followUpDate: z.string().describe("ISO date (YYYY-MM-DD) if they asked to be contacted at a later time, else empty string"),
  suggestedReply: z.string().describe("Draft reply body (plain text, no signature) when a response is warranted, else empty string"),
});
export type ReplyClassT = z.infer<typeof ReplyClass>;

export function classifyByRules(subject: string, text: string, from = ""): ReplyClassT {
  const t = `${subject}\n${text}`.toLowerCase();
  const base = { sentiment: "neutral" as const, followUpDate: "", suggestedReply: "" };
  if (/mailer-daemon|postmaster/.test(from) || /undeliverable|delivery status notification|delivery (has )?failed|returned mail|address not found|message not delivered/.test(t)) return { ...base, intent: "bounce", summary: "Delivery failure notice." };
  if (/\b(unsubscribe|remove me|take me off|stop (emailing|contacting|sending)|do not (email|contact)|don't (email|contact)|opt.?out|reported? (as )?spam|cease)\b/.test(t)) return { ...base, intent: "unsubscribe", sentiment: "negative", summary: "Asked not to be contacted." };
  if (/out of (the )?office|on vacation|on leave|auto.?reply|automatic reply|away from my (desk|email)/.test(t)) return { ...base, intent: "out_of_office", summary: "Automatic out-of-office reply." };
  if (/\b(not interested|no thanks|no thank you|we('re| are) (all set|good|fine|happy)|not (right )?now thanks|already have (someone|an agency|a guy)|pass on this)\b/.test(t)) return { ...base, intent: "not_interested", sentiment: "negative", summary: "Declined." };
  if (/\b(reach out|contact me|check back|circle back|follow up|try (me|us) again|touch base)\b.*\b(later|next (week|month|quarter|year)|in (a|\d+) (week|month)s?|after|january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(t)) return { ...base, intent: "contact_later", summary: "Asked to be contacted later." };
  if (/\b(how much|pricing|price|cost|rates?|quote|budget|what do you charge)\b/.test(t)) return { ...base, intent: "pricing_request", sentiment: "positive", summary: "Asked about pricing." };
  if (/\b(more (info|information|details)|tell me more|send (me |it |that |over )?(the )?(details|summary|info|findings|report|what you found)|what did you find|examples?|portfolio)\b/.test(t)) return { ...base, intent: "info_request", sentiment: "positive", summary: "Asked for more information." };
  if (/\b(yes|sure|interested|sounds good|let'?s (talk|chat)|call me|give me a call|happy to (talk|chat)|set up a (call|time|meeting)|when are you available|love to)\b/.test(t)) return { ...base, intent: "positive", sentiment: "positive", summary: "Replied positively." };
  return { ...base, intent: "other", summary: "Reply needs human review." };
}

export async function handleInbound(ctx: Ctx, threadId: string, inbound: { from: string; subject: string; text: string; rfcMessageId?: string | null; inReplyTo?: string | null; date?: Date }): Promise<{ intent: string; messageId: string } | null> {
  const [thread] = await db.select().from(emailThreads).where(and(eq(emailThreads.id, threadId), eq(emailThreads.organizationId, ctx.orgId))).limit(1);
  if (!thread) return null;
  if (inbound.rfcMessageId) {
    const [dup] = await db.select({ id: emailMessages.id }).from(emailMessages).where(and(eq(emailMessages.organizationId, ctx.orgId), eq(emailMessages.rfcMessageId, inbound.rfcMessageId))).limit(1);
    if (dup) return null;
  }
  const lctx: Ctx = { ...ctx, leadId: thread.leadId };
  const [biz] = await db.select({ name: businesses.name }).from(leads).innerJoin(businesses, eq(leads.businessId, businesses.id)).where(eq(leads.id, thread.leadId)).limit(1);
  const history = await db.select({ direction: emailMessages.direction, body: emailMessages.body }).from(emailMessages).where(and(eq(emailMessages.threadId, thread.id), inArray(emailMessages.status, ["sent", "delivered", "received"]))).orderBy(asc(emailMessages.createdAt));
  const org = await getOrg(ctx.orgId);
  const [lead] = await db.select().from(leads).where(eq(leads.id, thread.leadId)).limit(1);
  const service = (lead.recommendedService as ServiceKey) ?? "local_seo";

  // Opt-outs and bounces are decided by rules first so they are honoured even if the AI is unavailable.
  const rule = classifyByRules(inbound.subject, inbound.text, inbound.from);
  let cls: ReplyClassT = rule, generatedBy = "rules";
  if (rule.intent !== "unsubscribe" && rule.intent !== "bounce") {
    const ai = await runAgent(lctx, "followup", {
      schema: ReplyClass, maxTokens: 3000, inputSummary: `Classify reply from ${biz?.name ?? inbound.from}`,
      input: JSON.stringify({ today: new Date().toISOString().slice(0, 10), business: biz?.name, thread: history.map((h) => ({ from: h.direction === "outbound" ? "us" : "prospect", text: h.body.slice(0, 1500) })), reply: { subject: inbound.subject, text: inbound.text.slice(0, 4000) }, serviceWePitched: SERVICES[service], priceBook: { [SERVICES[service]]: `from ${formatMoney(org.settings.priceBook[service])}` }, sender: org.settings.sender.name }),
    });
    if (ai) { cls = ai.data; generatedBy = "ai"; }
  }
  if (generatedBy === "rules") await recordRuleExecution(lctx, "followup", `Classify reply from ${biz?.name ?? inbound.from}`, { intent: cls.intent });

  const [msg] = await db.insert(emailMessages).values({ organizationId: ctx.orgId, threadId: thread.id, leadId: thread.leadId, direction: "inbound", step: "reply", subject: inbound.subject || `Re: ${thread.subject}`, body: inbound.text, status: "received", generatedBy: "human", rfcMessageId: inbound.rfcMessageId ?? null, inReplyTo: inbound.inReplyTo ?? null, sentAt: inbound.date ?? new Date(), classification: { ...cls, generatedBy } }).returning({ id: emailMessages.id });
  const cancelPending = async (reason: string) => {
    await db.update(followUps).set({ status: "cancelled", reason }).where(and(eq(followUps.threadId, thread.id), inArray(followUps.status, ["scheduled", "drafted"])));
    await db.update(emailMessages).set({ status: "cancelled", error: reason }).where(and(eq(emailMessages.threadId, thread.id), eq(emailMessages.direction, "outbound"), inArray(emailMessages.status, ["draft", "approved", "scheduled"])));
  };
  const actor = { actorType: "agent" as const, actor: "followup" };

  if (cls.intent === "bounce") { await handleBounce(lctx, thread, cls.summary); return { intent: cls.intent, messageId: msg.id }; }
  if (cls.intent === "out_of_office") {
    // Not a real reply: keep the sequence, just give them a few more days.
    await db.update(followUps).set({ dueAt: sql`${followUps.dueAt} + interval '5 days'` }).where(and(eq(followUps.threadId, thread.id), eq(followUps.status, "scheduled")));
    await refreshNextFollowUp(thread.leadId);
    await logActivity(ctx.orgId, thread.leadId, "email_received", "Out-of-office auto-reply — follow-ups pushed 5 days", actor);
    return { intent: cls.intent, messageId: msg.id };
  }

  await db.update(emailThreads).set({ status: cls.intent === "unsubscribe" ? "opted_out" : "replied", lastMessageAt: new Date() }).where(eq(emailThreads.id, thread.id));
  await db.update(leads).set({ emailStatus: cls.intent === "unsubscribe" ? "opted_out" : "replied", nextFollowUpAt: null }).where(eq(leads.id, thread.leadId));
  await logActivity(ctx.orgId, thread.leadId, "email_received", `Reply received: ${cls.summary}`, { ...actor, detail: { intent: cls.intent, sentiment: cls.sentiment } });

  if (cls.intent === "unsubscribe") {
    await cancelPending("opted out");
    await suppress(ctx.orgId, thread.toEmail, "unsubscribe", "reply");
    await setStage(ctx.orgId, thread.leadId, "do_not_contact", { ...actor, reason: "Opt-out reply" });
    await logActivity(ctx.orgId, thread.leadId, "opt_out", `${thread.toEmail} opted out — added to suppression list`, actor);
  } else if (cls.intent === "not_interested") {
    await cancelPending("not interested");
    await suppress(ctx.orgId, thread.toEmail, "not_interested", "reply");
    await setStage(ctx.orgId, thread.leadId, "lost", { ...actor, reason: "Prospect declined" });
  } else if (cls.intent === "contact_later") {
    await cancelPending("asked to be contacted later");
    const when = /^\d{4}-\d{2}-\d{2}/.test(cls.followUpDate) ? new Date(`${cls.followUpDate.slice(0, 10)}T09:30:00`) : new Date(Date.now() + 30 * 86400_000);
    const due = when.getTime() > Date.now() ? when : new Date(Date.now() + 30 * 86400_000);
    await db.insert(tasks).values({ organizationId: ctx.orgId, leadId: thread.leadId, title: `Follow up with ${biz?.name ?? thread.toEmail} (they asked to be contacted later)`, dueAt: due, notes: cls.summary });
    await db.update(leads).set({ nextFollowUpAt: due }).where(eq(leads.id, thread.leadId));
    await setStage(ctx.orgId, thread.leadId, "nurture", { ...actor, reason: "Asked to be contacted later" });
  } else if (cls.intent === "positive" || cls.intent === "pricing_request" || cls.intent === "info_request") {
    await cancelPending("prospect replied");
    await setStage(ctx.orgId, thread.leadId, "interested", { ...actor, reason: cls.summary });
    await db.insert(tasks).values({ organizationId: ctx.orgId, leadId: thread.leadId, title: `Reply to ${biz?.name ?? thread.toEmail}: ${cls.intent === "pricing_request" ? "pricing request" : cls.intent === "info_request" ? "wants more information" : "positive reply"}`, dueAt: new Date(Date.now() + 4 * 3600_000), notes: cls.summary });
    await db.update(leads).set({ priority: "high" }).where(eq(leads.id, thread.leadId));
    // Responses to real conversations always require human approval, in every autonomy mode.
    if (cls.suggestedReply.trim()) await db.insert(emailMessages).values({ organizationId: ctx.orgId, threadId: thread.id, leadId: thread.leadId, direction: "outbound", step: "reply", subject: /^re:/i.test(inbound.subject) ? inbound.subject : `Re: ${inbound.subject || thread.subject}`, body: cls.suggestedReply.trim(), status: "draft", generatedBy: "ai" });
  } else {
    await cancelPending("prospect replied");
    await db.insert(tasks).values({ organizationId: ctx.orgId, leadId: thread.leadId, title: `Review reply from ${biz?.name ?? thread.toEmail}`, dueAt: new Date(Date.now() + 24 * 3600_000), notes: cls.summary });
  }
  return { intent: cls.intent, messageId: msg.id };
}

async function matchThread(orgId: string, m: InboundEmail): Promise<EmailThread | null> {
  const ids = [m.inReplyTo, ...m.references].filter((x): x is string => Boolean(x));
  if (ids.length) {
    const [hit] = await db.select({ thread: emailThreads }).from(emailMessages).innerJoin(emailThreads, eq(emailMessages.threadId, emailThreads.id))
      .where(and(eq(emailMessages.organizationId, orgId), inArray(emailMessages.rfcMessageId, ids))).limit(1);
    if (hit) return hit.thread;
  }
  if (m.from && !/mailer-daemon|postmaster/.test(m.from)) {
    const [t] = await db.select().from(emailThreads).where(and(eq(emailThreads.organizationId, orgId), eq(emailThreads.toEmail, m.from), inArray(emailThreads.status, ["active", "replied"]))).orderBy(desc(emailThreads.lastMessageAt)).limit(1);
    if (t) return t;
  }
  // Bounce notices: find the original recipient quoted in the body.
  if (/mailer-daemon|postmaster/.test(m.from)) {
    const addrs = [...new Set((m.text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []).map((a) => a.toLowerCase()))].slice(0, 10);
    if (addrs.length) {
      const [t] = await db.select().from(emailThreads).where(and(eq(emailThreads.organizationId, orgId), inArray(emailThreads.toEmail, addrs), eq(emailThreads.status, "active"))).limit(1);
      if (t) return t;
    }
  }
  return null;
}

/** Reply monitoring: poll connected mailboxes and route new messages into their threads. */
export async function syncInbox(orgId: string): Promise<{ accounts: number; processed: number; errors: string[] }> {
  const accounts = await db.select().from(emailAccounts).where(and(eq(emailAccounts.organizationId, orgId), inArray(emailAccounts.status, ["connected", "unverified"])));
  let processed = 0, n = 0;
  const errors: string[] = [];
  for (const account of accounts) {
    const since = account.lastSyncedAt ? new Date(account.lastSyncedAt.getTime() - 10 * 60_000) : new Date(Date.now() - 3 * 86400_000);
    const res = await fetchInbound(account, since);
    if (!res.supported) continue;
    n++;
    if (res.error) { errors.push(`${account.label}: ${res.error}`); await db.update(emailAccounts).set({ statusDetail: `Inbox sync failed: ${res.error}` }).where(eq(emailAccounts.id, account.id)); continue; }
    for (const m of res.messages) {
      if (m.from === account.fromEmail.toLowerCase()) continue;
      const thread = await matchThread(orgId, m);
      if (!thread) continue; // Unrelated mail is never stored.
      const r = await handleInbound({ orgId, agentKey: "followup" }, thread.id, { from: m.from, subject: m.subject, text: m.text, rfcMessageId: m.rfcMessageId, inReplyTo: m.inReplyTo, date: m.date });
      if (r) processed++;
    }
    await db.update(emailAccounts).set({ lastSyncedAt: new Date() }).where(eq(emailAccounts.id, account.id));
  }
  return { accounts: n, processed, errors };
}

/** Scheduler tick: draft due follow-ups and queue approved/scheduled messages whose time has come. */
export async function tickOutreach(orgId: string) {
  const now = new Date();
  const due = await db.select({ id: followUps.id, leadId: followUps.leadId, step: followUps.step }).from(followUps)
    .where(and(eq(followUps.organizationId, orgId), eq(followUps.status, "scheduled"), eq(followUps.type, "email"), lte(followUps.dueAt, now))).limit(100);
  for (const f of due) await enqueue({ orgId, agentKey: "followup", type: "draft_followup", title: `Prepare ${f.step.replace(/_/g, " ")}`, leadId: f.leadId, payload: { followUpId: f.id }, dedupeKey: `fu:${f.id}`, priority: 60 });
  const ready = await db.select({ id: emailMessages.id, leadId: emailMessages.leadId, step: emailMessages.step }).from(emailMessages)
    .where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.direction, "outbound"), or(eq(emailMessages.status, "approved"), and(eq(emailMessages.status, "scheduled"), lte(emailMessages.scheduledAt, now))), gte(emailMessages.updatedAt, new Date(Date.now() - 30 * 86400_000)))).limit(200);
  for (const m of ready) await enqueue({ orgId, agentKey: "email", type: "send_email", title: `Send ${m.step.replace(/_/g, " ")} email`, leadId: m.leadId, payload: { messageId: m.id }, dedupeKey: `send:${m.id}`, priority: 50, maxAttempts: 4 });
  return { followUpsDue: due.length, messagesQueued: ready.length };
}

export type { EmailMessage };

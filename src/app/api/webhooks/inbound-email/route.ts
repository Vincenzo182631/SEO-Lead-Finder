import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { emailMessages, emailThreads, integrations } from "@/db/schema";
import { sha256 } from "@/lib/crypto";
import { handleInbound } from "@/agents/outreach";

export const runtime = "nodejs";

/**
 * Generic inbound-email webhook for providers that forward replies as JSON (Resend inbound, Postmark, Mailgun routes, Zapier…).
 * URL: /api/webhooks/inbound-email?org=<organization id>&token=<token shown in Integrations>
 * Body: { from, subject, text, messageId?, inReplyTo? }
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const orgId = url.searchParams.get("org") ?? "";
  const token = url.searchParams.get("token") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(orgId) || !token) return Response.json({ error: "Missing org or token." }, { status: 400 });
  const [hook] = await db.select().from(integrations).where(and(eq(integrations.organizationId, orgId), eq(integrations.provider, "inbound_webhook"))).limit(1);
  if (!hook || (hook.config as { tokenHash?: string }).tokenHash !== sha256(token)) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const pick = (...keys: string[]) => { for (const k of keys) { const v = body?.[k]; if (typeof v === "string" && v) return v; } return ""; };
  const fromRaw = pick("from", "From", "sender");
  const from = (fromRaw.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] ?? "").toLowerCase();
  const text = pick("text", "TextBody", "body-plain", "stripped-text", "body");
  if (!from || !text) return Response.json({ error: "Payload needs `from` and `text`." }, { status: 422 });
  const inReplyTo = pick("inReplyTo", "in_reply_to", "In-Reply-To") || null;

  let threadId: string | null = null;
  if (inReplyTo) {
    const [m] = await db.select({ threadId: emailMessages.threadId }).from(emailMessages).where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.rfcMessageId, inReplyTo))).limit(1);
    threadId = m?.threadId ?? null;
  }
  if (!threadId) {
    const [t] = await db.select({ id: emailThreads.id }).from(emailThreads).where(and(eq(emailThreads.organizationId, orgId), eq(emailThreads.toEmail, from), inArray(emailThreads.status, ["active", "replied"]))).orderBy(desc(emailThreads.lastMessageAt)).limit(1);
    threadId = t?.id ?? null;
  }
  if (!threadId) return Response.json({ ok: true, matched: false });
  const r = await handleInbound({ orgId, agentKey: "followup" }, threadId, { from, subject: pick("subject", "Subject"), text: text.slice(0, 20000), rfcMessageId: pick("messageId", "MessageID", "Message-Id") || null, inReplyTo });
  return Response.json({ ok: true, matched: true, intent: r?.intent ?? null });
}

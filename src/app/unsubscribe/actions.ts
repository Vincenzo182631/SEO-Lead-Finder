"use server";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { emailThreads, followUps } from "@/db/schema";
import { suppress } from "@/engine/compliance";
import { logActivity, setStage } from "@/server/crm";

/** Public, unauthenticated opt-out. The unguessable token identifies the thread; no login is ever required. */
export async function unsubscribeByToken(token: string): Promise<{ ok: boolean; email?: string }> {
  if (!token || token.length < 16) return { ok: false };
  const [t] = await db.select().from(emailThreads).where(eq(emailThreads.unsubscribeToken, token)).limit(1);
  if (!t) return { ok: false };
  if (t.status !== "opted_out") {
    await suppress(t.organizationId, t.toEmail, "unsubscribe", "unsubscribe link");
    await db.update(followUps).set({ status: "cancelled", reason: "unsubscribed" }).where(eq(followUps.threadId, t.id));
    await setStage(t.organizationId, t.leadId, "do_not_contact", { actorType: "system", reason: "Unsubscribe link" });
    await logActivity(t.organizationId, t.leadId, "opt_out", `${t.toEmail} unsubscribed via link — added to suppression list`);
  }
  return { ok: true, email: t.toEmail };
}

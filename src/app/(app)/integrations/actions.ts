"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { randomToken, sha256 } from "@/lib/crypto";
import { audit } from "@/server/crm";

/** Creates (or rotates) the inbound-email webhook token. The token is shown once; only its hash is stored. */
export async function rotateInboundWebhook(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  try {
    const s = await requirePermission("integrations.manage");
    const token = randomToken(24);
    const config = { tokenHash: sha256(token), rotatedAt: new Date().toISOString() };
    await db.insert(integrations).values({ organizationId: s.orgId, provider: "inbound_webhook", status: "connected", config, statusDetail: "Webhook token active." })
      .onConflictDoUpdate({ target: [integrations.organizationId, integrations.provider], set: { config, status: "connected", statusDetail: "Webhook token active." } });
    await audit(s.orgId, s.userId, "integration.webhook.rotate", "integration", "inbound_webhook");
    revalidatePath("/integrations");
    return { ok: true, url: `${process.env.APP_URL ?? "http://localhost:3000"}/api/webhooks/inbound-email?org=${s.orgId}&token=${token}` };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { provisionOrg } from "@/server/provision";

/**
 * Restores the default outreach sequence for a workspace that has none.
 * provisionOrg is idempotent and scoped to the caller's organization: it only inserts defaults that are missing.
 */
export async function restoreDefaultSequence(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const user = await requirePermission("settings.manage");
    await provisionOrg(user.orgId);
    revalidatePath("/email/campaigns");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "Could not restore the default sequence." };
  }
}

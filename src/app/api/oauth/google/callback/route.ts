import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { emailAccounts } from "@/db/schema";
import { can, getSession } from "@/lib/auth";
import { gmailExchangeCode } from "@/integrations/email";
import { audit } from "@/server/crm";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const user = await getSession();
  const url = new URL(req.url);
  const back = (q: string) => Response.redirect(new URL(`/email/campaigns?tab=accounts&${q}`, req.url));
  if (!user || !can(user.role, "integrations.manage")) return new Response("Unauthorized", { status: 401 });
  const [accountId, nonce] = (url.searchParams.get("state") ?? "").split(".");
  const jar = await cookies();
  // The state nonce binds the callback to the browser session that started the flow.
  if (!nonce || jar.get("le_oauth")?.value !== nonce) return back("oauth=invalid_state");
  jar.delete("le_oauth");
  const code = url.searchParams.get("code");
  if (!code) return back(`oauth=${encodeURIComponent(url.searchParams.get("error") ?? "denied")}`);
  const [acct] = await db.select({ id: emailAccounts.id }).from(emailAccounts).where(and(eq(emailAccounts.id, accountId), eq(emailAccounts.organizationId, user.orgId))).limit(1);
  if (!acct) return back("oauth=account_not_found");
  try {
    await gmailExchangeCode(user.orgId, accountId, code);
    await audit(user.orgId, user.userId, "email_account.gmail_connected", "email_account", accountId);
    return back("oauth=connected");
  } catch (e) {
    return back(`oauth=${encodeURIComponent((e as Error).message.slice(0, 120))}`);
  }
}

import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { emailAccounts } from "@/db/schema";
import { can, getSession } from "@/lib/auth";
import { randomToken } from "@/lib/crypto";
import { gmailAuthUrl } from "@/integrations/email";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const user = await getSession();
  if (!user || !can(user.role, "integrations.manage")) return new Response("Unauthorized", { status: 401 });
  const accountId = new URL(req.url).searchParams.get("accountId") ?? "";
  const [acct] = await db.select({ id: emailAccounts.id }).from(emailAccounts).where(and(eq(emailAccounts.id, accountId), eq(emailAccounts.organizationId, user.orgId))).limit(1);
  if (!acct) return new Response("Email account not found.", { status: 404 });
  const nonce = randomToken(16);
  const url = await gmailAuthUrl(user.orgId, `${accountId}.${nonce}`);
  if (!url) return Response.redirect(new URL("/integrations?error=google_oauth_not_configured", req.url));
  (await cookies()).set("le_oauth", nonce, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 600 });
  return Response.redirect(url);
}

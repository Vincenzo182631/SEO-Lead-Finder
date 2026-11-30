import { getSession } from "@/lib/auth";
import { getLeadDetail } from "@/server/queries";
import { renderAuditReport } from "@/server/report-pdf";
import { logActivity } from "@/server/crm";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  const detail = await getLeadDetail(user.orgId, id);
  if (!detail) return new Response("Not found", { status: 404 });
  if (!detail.lead.websiteStatus) return new Response("This lead has not been analysed yet.", { status: 409 });
  const pdf = await renderAuditReport(detail, user.settings);
  await logActivity(user.orgId, id, "system", "Audit report (PDF) generated", { actorType: "user", actor: user.name });
  const name = detail.biz.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "audit";
  return new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}-seo-audit.pdf"`, "cache-control": "private, no-store" } });
}

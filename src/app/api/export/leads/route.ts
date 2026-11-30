import { NextResponse, type NextRequest } from "next/server";
import { parseLeadFilters } from "@/app/(app)/leads/filters";
import { getSession } from "@/lib/auth";
import { SERVICES, WEBSITE_STATUSES, industryName, leadCategoryName, stageName, type ServiceKey, type WebsiteStatus } from "@/lib/constants";
import { toCsv } from "@/lib/utils";
import { listLeads } from "@/server/queries";

export const dynamic = "force-dynamic";

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const COLUMNS = ["Name", "Website", "Phone", "Email", "Address", "City", "State", "ZIP", "Industry", "Source", "Stage", "Website status", "Website score", "SEO score", "AEO score", "GEO score", "Lead score", "Category", "Recommended service", "Estimated value (USD)", "Last contact", "Next follow-up"];

export async function GET(req: NextRequest) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const filters = parseLeadFilters((k) => req.nextUrl.searchParams.get(k));
  const { rows } = await listLeads(user.orgId, { ...filters, page: 1, pageSize: 5000 });

  const out = rows.map((r) => ({
    "Name": r.name,
    "Website": r.website ?? "",
    "Phone": r.phone ?? "",
    "Email": r.email ?? "",
    "Address": r.address ?? "",
    "City": r.city ?? "",
    "State": r.state ?? "",
    "ZIP": r.zip ?? "",
    "Industry": r.industry ? industryName(r.industry) : "",
    "Source": r.source.replace(/_/g, " "),
    "Stage": stageName(r.stageKey),
    "Website status": r.websiteStatus ? WEBSITE_STATUSES[r.websiteStatus as WebsiteStatus] ?? r.websiteStatus : "Not analysed",
    "Website score": r.websiteScore ?? "",
    "SEO score": r.seoScore ?? "",
    "AEO score": r.aeoScore ?? "",
    "GEO score": r.geoScore ?? "",
    "Lead score": r.leadScore ?? "",
    "Category": r.leadCategory ? leadCategoryName(r.leadCategory) : "",
    "Recommended service": r.recommendedService ? SERVICES[r.recommendedService as ServiceKey] ?? r.recommendedService : "",
    "Estimated value (USD)": r.estimatedValueCents != null ? (r.estimatedValueCents / 100).toFixed(2) : "",
    "Last contact": day(r.lastContactAt),
    "Next follow-up": day(r.nextFollowUpAt),
  }));

  const csv = out.length ? toCsv(out) : COLUMNS.join(",");
  return new NextResponse(`﻿${csv}\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}

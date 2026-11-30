import Link from "next/link";
import { Download, FileText } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, EmptyState, Input, LinkButton, PageHeader, ScorePill, Table, Td, Th, Tr, buttonClass } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { WEBSITE_STATUSES, industryName, type WebsiteStatus } from "@/lib/constants";
import { timeAgo } from "@/lib/utils";
import { reportableLeads } from "@/server/queries";

export const metadata = { title: "Reports" };

const SECTIONS = ["Executive Summary", "Website Overview", "Technical SEO", "On-Page SEO", "Local SEO", "AEO Analysis", "GEO Analysis", "Competitor Analysis", "Keyword Opportunities", "Content Opportunities", "Recommended Improvements", "Prioritized Action Plan"];

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const { q } = await searchParams;
  const rows = await reportableLeads(user.orgId, q);
  const b = user.settings.branding;
  return (
    <>
      <PageHeader title="Reports" description="Client-ready SEO audit reports generated from each lead's verified findings. Every finding in a report cites its evidence; unmeasured items are listed as not measured." />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Audit reports" description="Any analysed lead can be exported as a branded PDF."
            action={<form className="flex gap-2"><Input name="q" defaultValue={q} placeholder="Search businesses…" className="h-8 w-48" /><button className={buttonClass("secondary", "sm")}>Search</button></form>} />
          {rows.length === 0 ? (
            <EmptyState icon={<FileText className="size-8" />} title={q ? "No analysed leads match that search" : "No analysed leads yet"} description="Reports are built from website, SEO, AEO/GEO and competitor audits. Run a discovery campaign or analyse a lead first." action={<LinkButton variant="primary" href="/discovery">Start a discovery campaign</LinkButton>} />
          ) : (
            <Table>
              <thead><tr><Th>Business</Th><Th>Status</Th><Th>Website</Th><Th>SEO</Th><Th>AEO</Th><Th>GEO</Th><Th>Analysed</Th><Th className="text-right">Report</Th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <Tr key={r.id}>
                    <Td><Link href={`/leads/${r.id}`} className="font-medium hover:text-accent">{r.name}</Link><div className="text-xs text-muted">{[r.city, r.state].filter(Boolean).join(", ")} · {industryName(r.industry)}</div></Td>
                    <Td><Badge>{WEBSITE_STATUSES[r.websiteStatus as WebsiteStatus] ?? "Pending"}</Badge></Td>
                    <Td><ScorePill value={r.websiteScore} /></Td><Td><ScorePill value={r.seoScore} /></Td><Td><ScorePill value={r.aeoScore} /></Td><Td><ScorePill value={r.geoScore} /></Td>
                    <Td className="text-xs text-muted">{timeAgo(r.analyzedAt)}</Td>
                    <Td className="text-right"><a href={`/api/reports/${r.id}/pdf`} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}><Download className="size-3.5" />PDF</a></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Report branding" action={<LinkButton size="sm" href="/settings?tab=branding">Edit</LinkButton>} />
            <CardBody className="space-y-3 text-sm">
              <div className="flex items-center gap-3 rounded-lg p-4" style={{ background: b.accentColor }}>
                {b.logoDataUrl ? <img src={b.logoDataUrl} alt="" className="h-8 max-w-28 object-contain" /> : null}
                <span className="font-semibold text-white">{b.companyName}</span>
              </div>
              <dl className="space-y-1 text-xs text-muted">
                <div className="flex justify-between gap-3"><dt>Prepared by</dt><dd className="text-fg">{user.settings.sender.name || "—"}</dd></div>
                <div className="flex justify-between gap-3"><dt>Website</dt><dd className="text-fg">{b.website || "—"}</dd></div>
                <div className="flex justify-between gap-3"><dt>Email</dt><dd className="text-fg">{b.email || "—"}</dd></div>
                <div className="flex justify-between gap-3"><dt>Phone</dt><dd className="text-fg">{b.phone || "—"}</dd></div>
              </dl>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="What each report contains" />
            <CardBody><ol className="space-y-1.5 text-sm">{SECTIONS.map((s, i) => <li key={s} className="flex gap-2.5"><span className="w-5 shrink-0 text-right tabular-nums text-subtle">{i + 1}</span>{s}</li>)}</ol>
              <p className="mt-3 text-xs text-muted">Includes score charts, issue severity, evidence, recommendations and potential business impact. Reports never predict rankings or traffic.</p></CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

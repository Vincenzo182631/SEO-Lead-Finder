import { ShieldCheck } from "lucide-react";
import { Card, CardBody, CardHeader, EmptyState, LinkButton, Notice, PageHeader, Table, Tabs, Td, Th, Tr } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { settingsData } from "@/server/queries";
import { BrandingForm, CustomFieldsForm, GeneralForm, PricingForm, ScoringForm, SenderForm, TeamManager } from "./settings-forms";

export const metadata = { title: "Settings" };

const TABS = [
  { key: "general", label: "Autonomy & limits" }, { key: "scoring", label: "Lead scoring" }, { key: "pricing", label: "Price book" }, { key: "sender", label: "Sender identity" },
  { key: "branding", label: "Branding" }, { key: "fields", label: "Custom fields" }, { key: "team", label: "Team & roles" }, { key: "compliance", label: "Compliance" }, { key: "audit", label: "Audit log" },
];

const COMPLIANCE: Array<[string, string]> = [
  ["Sender identity", "Every email carries your real name, company and physical postal address. Sending is blocked until they are set."],
  ["Opt-out", "Each email includes an unsubscribe link and an RFC 8058 one-click header. Replies asking to stop are detected by rules first, then AI."],
  ["Suppression list", "Opt-outs, bounces, declines and Do-Not-Contact leads are suppressed immediately and checked before every send, in every mode. Opt-outs cannot be removed."],
  ["Eligibility ≠ contact data", "A public address is only eligible when it is the business's own published inbox. Everything else waits for human review; administrative and no-reply mailboxes are never used."],
  ["Truthful content", "Emails may only cite findings recorded in the audits. Drafts that promise rankings, traffic or revenue are rejected automatically."],
  ["Sending limits", "Daily caps per workspace and per account, with a minimum gap between sends to protect deliverability."],
  ["Respectful crawling", "The crawler identifies itself, obeys robots.txt, fetches a handful of pages per site, and never attempts to pass logins, paywalls or CAPTCHAs."],
  ["Authorised data sources", "Discovery uses Google Places, OpenStreetMap and a licensed web-search API. No personal email harvesting; only contact details a business publishes about itself."],
  ["Privacy requests (CCPA/CPRA)", "Deleting a lead removes the business, its contacts, audits and message history. Suppression entries are retained so the contact is not emailed again."],
  ["Security", "Credentials are encrypted at rest with AES-256-GCM, passwords are hashed with scrypt, data is isolated per workspace, access is role-based and sensitive actions are audit-logged."],
];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const { tab = "general" } = await searchParams;
  const canEdit = can(user.role, "settings.manage");
  const data = await settingsData(user.orgId);
  const s = user.settings;
  const titles: Record<string, [string, string]> = {
    general: ["Autonomy & limits", "How much the agent team may do on its own, and the budgets it works within."],
    scoring: ["Lead scoring weights", "Adjust how much each factor contributes to the 0–100 lead score."],
    pricing: ["Price book", "Service values used for deal estimates and proposals."],
    sender: ["Sender identity", "Who outreach comes from."], branding: ["Branding", "Applied to PDF audit reports."],
    fields: ["Custom fields", "Additional lead fields."], team: ["Team & roles", "Who can access this workspace."],
  };
  return (
    <>
      <PageHeader title="Settings" description={`Workspace: ${user.orgName}`} />
      <Tabs tabs={TABS} active={tab} baseHref="/settings" />
      {!canEdit && !["team", "audit", "compliance"].includes(tab) ? <div className="mb-4"><Notice>Your role can view these settings but not change them.</Notice></div> : null}
      {titles[tab] ? (
        <Card className="max-w-4xl">
          <CardHeader title={titles[tab][0]} description={titles[tab][1]} />
          <CardBody>
            {tab === "general" ? <GeneralForm settings={s} canEdit={canEdit} /> : null}
            {tab === "scoring" ? <ScoringForm settings={s} canEdit={canEdit} /> : null}
            {tab === "pricing" ? <PricingForm settings={s} canEdit={canEdit} /> : null}
            {tab === "sender" ? <SenderForm settings={s} canEdit={canEdit} /> : null}
            {tab === "branding" ? <BrandingForm settings={s} canEdit={canEdit} /> : null}
            {tab === "fields" ? <CustomFieldsForm settings={s} canEdit={canEdit} /> : null}
            {tab === "team" ? <TeamManager team={data.team} currentUserId={user.userId} canManage={can(user.role, "team.manage")} /> : null}
          </CardBody>
        </Card>
      ) : null}
      {tab === "compliance" ? (
        <Card className="max-w-4xl">
          <CardHeader title="Compliance controls" description="Built-in safeguards that apply in every autonomy mode. This is a description of what the software enforces, not legal advice."
            action={<LinkButton size="sm" href="/email/campaigns?tab=suppression">Suppression list ({data.suppressionCount})</LinkButton>} />
          <CardBody className="space-y-4">
            {COMPLIANCE.map(([t, d]) => (
              <div key={t} className="flex gap-3"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" /><div><div className="text-sm font-medium">{t}</div><p className="text-sm text-muted">{d}</p></div></div>
            ))}
          </CardBody>
        </Card>
      ) : null}
      {tab === "audit" ? (
        <Card>
          <CardHeader title="Audit log" description="The most recent 60 security- and configuration-relevant actions." />
          {data.auditLogs.length === 0 ? <EmptyState title="No activity recorded yet" /> : (
            <Table>
              <thead><tr><Th>When</Th><Th>Who</Th><Th>Action</Th><Th>Target</Th><Th>Details</Th></tr></thead>
              <tbody>{data.auditLogs.map(({ l, user: who }) => (
                <Tr key={l.id}><Td className="whitespace-nowrap text-xs text-muted">{formatDate(l.createdAt, true)}</Td><Td>{who ?? l.actor}</Td><Td className="font-mono text-xs">{l.action}</Td><Td className="text-xs text-muted">{[l.entity, l.entityId?.slice(0, 18)].filter(Boolean).join(" · ") || "—"}</Td><Td className="max-w-md truncate font-mono text-xs text-muted">{l.meta ? JSON.stringify(l.meta) : ""}</Td></Tr>
              ))}</tbody>
            </Table>
          )}
        </Card>
      ) : null}
    </>
  );
}

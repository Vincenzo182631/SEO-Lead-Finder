import Link from "next/link";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { BarList } from "@/components/charts";
import { Card, CardBody, CardHeader, EmptyState, LinkButton, Notice, PageHeader, Stat, Table, Tabs, Td, Th, Tr } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { EMAIL_APPROACHES } from "@/lib/constants";
import { pct, titleCase } from "@/lib/utils";
import { emailSetup } from "@/server/queries";
import { AccountsPanel } from "./accounts";
import { RestoreSequenceButton, SequenceEditor, type SequenceStep } from "./sequences";
import { SuppressionPanel } from "./suppression";
import { TemplatesPanel } from "./templates";

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "accounts", label: "Accounts" },
  { key: "sequences", label: "Sequences" },
  { key: "templates", label: "Templates" },
  { key: "suppression", label: "Suppression list" },
];

const approachLabel = (key: string | null) => (key ? (EMAIL_APPROACHES as Record<string, string>)[key] ?? titleCase(key) : "Not recorded");

export default async function EmailCampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "overview";
  const data = await emailSetup(user.orgId);
  const { stats } = data;
  const dailyLimit = user.settings.limits.dailySendLimit;

  const checklist = [
    { ok: data.accounts.some((a) => a.status === "connected"), label: "Email account connected and verified", href: "/email/campaigns?tab=accounts", cta: "Open accounts" },
    { ok: Boolean(user.settings.sender.name.trim()), label: "Sender name set", href: "/settings", cta: "Open settings" },
    { ok: Boolean(user.settings.sender.postalAddress.trim()), label: "Physical postal address set (required by CAN-SPAM)", href: "/settings", cta: "Open settings" },
  ];
  const ready = checklist.every((c) => c.ok);
  const approaches = data.byApproach.map((a) => ({ key: a.approach ?? "none", label: approachLabel(a.approach), sent: a.sent, replied: a.replied, rate: pct(a.replied, a.sent) }));

  return (
    <>
      <PageHeader title="Email campaigns" description="Sending accounts, follow-up sequences, templates and the suppression list. Every email is approved by a person unless you choose otherwise, and suppressed contacts are never emailed."
        actions={<LinkButton href="/email/inbox?tab=approvals" variant="primary">Review approval queue</LinkButton>} />
      <Tabs tabs={TABS.map((t) => (t.key === "accounts" ? { ...t, count: data.accounts.length } : t.key === "suppression" ? { ...t, count: data.suppression.length } : t))} active={tab} baseHref="/email/campaigns" />

      {tab === "overview" ? (
        <div className="space-y-5">
          {!ready ? (
            <Notice tone="warning" title="Sending is blocked until setup is complete">
              No email can be approved or sent until an email account is connected and your sender name and postal address are set. Finish the checklist below.
            </Notice>
          ) : null}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Stat label="Emails sent" value={stats.sent.toLocaleString()} sub={`${stats.threads.toLocaleString()} conversation${stats.threads === 1 ? "" : "s"}`} />
            <Stat label="Sent today" value={`${stats.sentToday} / ${dailyLimit}`} sub="Against the daily send limit" tone={stats.sentToday >= dailyLimit ? "warning" : undefined} />
            <Stat label="Bounces" value={stats.bounced.toLocaleString()} sub={stats.sent ? `${pct(stats.bounced, stats.sent)}% bounce rate` : "No emails sent yet"} tone={stats.bounced ? "danger" : undefined} />
            <Stat label="Replies" value={stats.replies.toLocaleString()} sub={stats.threads ? `${pct(stats.replies, stats.threads)}% reply rate (replies / conversations)` : "No conversations yet"} />
            <Stat label="Positive replies" value={stats.positive.toLocaleString()} sub="Interested, pricing or info requests" tone={stats.positive ? "success" : undefined} />
            <Stat label="Negative replies" value={stats.negative.toLocaleString()} sub="Not interested or opted out" />
          </div>
          <Notice tone="info" title="Open tracking is intentionally not used">
            Lead Engine does not embed tracking pixels or rewrite links. Open rates are unreliable and tracking hurts deliverability and trust. Replies, meetings and conversions are the measures of whether outreach works.
          </Notice>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Performance by email approach" description="First emails that were sent, grouped by the angle used, and how many of those conversations got a reply." />
              {approaches.length ? (
                <Table>
                  <thead><tr><Th>Approach</Th><Th className="text-right">Sent</Th><Th className="text-right">Replied</Th><Th className="text-right">Reply rate</Th></tr></thead>
                  <tbody>
                    {approaches.map((a) => (
                      <Tr key={a.key}>
                        <Td className="font-medium">{a.label}</Td>
                        <Td className="text-right tabular-nums">{a.sent}</Td>
                        <Td className="text-right tabular-nums">{a.replied}</Td>
                        <Td className="text-right tabular-nums">{a.rate}%</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              ) : (
                <EmptyState title="No emails sent yet" description="Once first emails are approved and sent, this compares reply rates across approaches." action={<LinkButton href="/email/inbox?tab=approvals">Open approval queue</LinkButton>} />
              )}
            </Card>
            <Card>
              <CardHeader title="Reply rate by approach" description="Percent of sent first emails whose conversation received a reply." />
              <CardBody><BarList data={approaches.map((a) => ({ name: a.label, value: a.rate }))} valueLabel="Reply rate %" height={220} /></CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader title="Readiness checklist" description="All three are required before any email can be sent." />
            <ul className="divide-y">
              {checklist.map((c) => (
                <li key={c.label} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                  <span className="flex items-center gap-2">
                    {c.ok ? <CheckCircle2 className="size-4 text-success" /> : <CircleAlert className="size-4 text-warning" />}
                    <span className={c.ok ? "text-fg" : "font-medium text-fg"}>{c.label}</span>
                  </span>
                  <Link href={c.href} className="shrink-0 text-xs font-medium text-accent hover:underline">{c.ok ? "Review" : c.cta}</Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      {tab === "accounts" ? (
        <AccountsPanel canManage={can(user.role, "integrations.manage")}
          accounts={data.accounts.map((a) => ({ id: a.id, provider: a.provider, label: a.label, fromName: a.fromName, fromEmail: a.fromEmail, replyTo: a.replyTo, dailyLimit: a.dailyLimit, minSecondsBetweenSends: a.minSecondsBetweenSends, status: a.status, statusDetail: a.statusDetail, isDefault: a.isDefault, lastSentAt: a.lastSentAt, lastSyncedAt: a.lastSyncedAt, hasCredentials: a.hasCredentials, hints: a.credentialHints }))} />
      ) : null}

      {tab === "sequences" ? (
        <div className="space-y-5">
          <Notice tone="info" title="Sequences stop immediately on any reply, opt-out or bounce">
            As soon as a contact replies, unsubscribes or their address bounces, every remaining follow-up in that conversation is cancelled. This cannot be turned off.
          </Notice>
          {data.sequences.length ? data.sequences.map((s) => (
            <SequenceEditor key={s.id} canManage={can(user.role, "settings.manage")}
              sequence={{ id: s.id, name: s.name, status: s.status, approvalMode: s.approvalMode, dailyLimit: s.dailyLimit, steps: (s.sequence as unknown as SequenceStep[]).map((x) => ({ step: String(x.step), label: String(x.label ?? x.step), day: Number(x.day) || 0, enabled: x.enabled !== false })) }} />
          )) : (
            <Card><EmptyState title="No sequence found" description="Every workspace starts with a default outreach sequence (day 0, 3, 7 and 14, every email requiring approval). This workspace has none, so no follow-ups can be scheduled. Restore the default to configure its timing and approval mode here." action={<RestoreSequenceButton disabled={!can(user.role, "settings.manage")} />} /></Card>
          )}
        </div>
      ) : null}

      {tab === "templates" ? (
        <TemplatesPanel canEdit={can(user.role, "outreach.approve")} templates={data.templates.map((t) => ({ id: t.id, name: t.name, approach: t.approach, step: t.step, subject: t.subject, body: t.body, updatedAt: t.updatedAt }))} />
      ) : null}

      {tab === "suppression" ? (
        <SuppressionPanel canAdd={can(user.role, "outreach.approve")} canRemove={can(user.role, "settings.manage")}
          rows={data.suppression.map((s) => ({ id: s.id, value: s.value, kind: s.kind, reason: s.reason, source: s.source, createdAt: s.createdAt }))} />
      ) : null}
    </>
  );
}

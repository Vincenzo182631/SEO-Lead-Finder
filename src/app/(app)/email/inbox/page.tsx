import Link from "next/link";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, DataBadge, EmptyState, LinkButton, PageHeader, StatusBadge, Table, Tabs, Td, Th, Tr, type Tone } from "@/components/ui";
import { complianceFooter } from "@/engine/compliance";
import { can, requireUser } from "@/lib/auth";
import { stageName } from "@/lib/constants";
import { formatDate, timeAgo, titleCase, truncate } from "@/lib/utils";
import { inbox, type InboxRow } from "@/server/queries";
import { ApprovalQueue, type DraftView, type DraftVariants } from "./approvals";
import { ApproveAgainButton, DiscardButton, LogReplyButton, SyncButton } from "./inbox-actions";
import { STEP_LABELS } from "./labels";

const TAB_KEYS = ["approvals", "replies", "scheduled", "sent", "problems"] as const;
const TAB_LABELS: Record<string, string> = { approvals: "Approvals", replies: "Replies", scheduled: "Scheduled", sent: "Sent", problems: "Problems" };

const INTENT_TONE: Record<string, Tone> = { positive: "success", pricing_request: "success", info_request: "success", not_interested: "danger", unsubscribe: "danger", contact_later: "warning", out_of_office: "warning" };

const stepLabel = (step: string) => STEP_LABELS[step] ?? titleCase(step);
const place = (r: InboxRow) => [r.city, r.state].filter(Boolean).join(", ") || "—";
const leadHref = (id: string) => `/leads/${id}?tab=outreach`;

function Business({ r }: { r: InboxRow }) {
  return (
    <div className="min-w-0">
      <Link href={leadHref(r.leadId)} className="font-medium text-fg hover:text-accent hover:underline">{r.name}</Link>
      <div className="text-xs text-subtle">{place(r)}</div>
    </div>
  );
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const tab = (TAB_KEYS as readonly string[]).includes(sp.tab ?? "") ? sp.tab! : "approvals";
  const { rows, counts } = await inbox(user.orgId, tab);
  const canApprove = can(user.role, "outreach.approve");
  const signature = user.settings.sender.signature?.trim();
  const footer = `${signature ? `${signature}\n\n` : ""}${complianceFooter(user.settings, "[unsubscribe link unique to this recipient]").trim()}`;
  const footerComplete = Boolean(user.settings.sender.name.trim() && user.settings.sender.postalAddress.trim());

  return (
    <>
      <AutoRefresh seconds={8} />
      <PageHeader title="Inbox and replies" description="Review and approve drafts before anything is sent, see replies and how they were classified, and deal with anything that failed."
        actions={<SyncButton disabled={!canApprove} />} />
      <Tabs tabs={TAB_KEYS.map((k) => ({ key: k, label: TAB_LABELS[k], count: counts[k] }))} active={tab} baseHref="/email/inbox" />

      {tab === "approvals" ? (
        rows.length ? (
          <ApprovalQueue canApprove={canApprove} footer={footer} footerComplete={footerComplete} drafts={rows.map(toDraft)} />
        ) : (
          <Card><EmptyState title="Nothing is waiting for approval" description="Drafts written by the Sales agent appear here for a person to review, edit and approve. Qualified leads get a draft once their analysis finishes; you can also request one from any lead page." action={<LinkButton href="/leads">Browse leads</LinkButton>} /></Card>
        )
      ) : null}

      {tab === "replies" ? (
        rows.length ? (
          <div className="space-y-3">
            {rows.map((r) => {
              const c = (r.msg.classification ?? null) as { intent?: string; sentiment?: string; summary?: string; generatedBy?: string } | null;
              return (
                <Card key={r.msg.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <Business r={r} />
                    <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
                      <span title={formatDate(r.msg.sentAt ?? r.msg.createdAt, true)}>Received {timeAgo(r.msg.sentAt ?? r.msg.createdAt)}</span>
                      <Badge>{stageName(r.stageKey)}</Badge>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {c?.intent ? <Badge tone={INTENT_TONE[c.intent] ?? "neutral"}>{titleCase(c.intent)}</Badge> : <Badge>Not classified</Badge>}
                    {c?.sentiment ? <span className="text-xs capitalize text-muted">{c.sentiment} sentiment</span> : null}
                    {c?.generatedBy ? <DataBadge status={c.generatedBy} /> : null}
                  </div>
                  {c?.summary ? <p className="mt-2 text-sm text-fg">{c.summary}</p> : null}
                  <div className="mt-3 rounded-lg border bg-surface-2 p-3">
                    <div className="text-xs font-medium text-muted">{r.msg.subject}</div>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg">{r.msg.body}</p>
                  </div>
                  <div className="mt-3 flex justify-end"><LinkButton size="sm" href={leadHref(r.leadId)}>Open lead</LinkButton></div>
                </Card>
              );
            })}
          </div>
        ) : (
          <Card><EmptyState title="No replies yet" description="Replies are picked up automatically from accounts with IMAP or Gmail connected. Use Check for replies now, or log a reply by hand from the Sent tab if it arrived somewhere else." action={<LinkButton href="/email/inbox?tab=sent">Go to sent</LinkButton>} /></Card>
        )
      ) : null}

      {tab === "scheduled" ? (
        <Card>
          {rows.length ? (
            <Table>
              <thead><tr><Th>Business</Th><Th>Step</Th><Th>Subject</Th><Th>To</Th><Th>Status</Th><Th>Sends</Th><Th className="text-right">Actions</Th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <Tr key={r.msg.id}>
                    <Td><Business r={r} /></Td>
                    <Td className="whitespace-nowrap text-muted">{stepLabel(r.msg.step)}</Td>
                    <Td className="text-muted">{truncate(r.msg.subject, 60)}</Td>
                    <Td className="text-muted">{r.thread.toEmail}</Td>
                    <Td><StatusBadge status={r.msg.status} /></Td>
                    <Td className="whitespace-nowrap text-xs text-muted">{r.msg.scheduledAt ? formatDate(r.msg.scheduledAt, true) : "As soon as sending limits allow"}</Td>
                    <Td><div className="flex justify-end">{r.msg.status === "sending" ? <span className="text-xs text-subtle">Sending now</span> : <DiscardButton id={r.msg.id} disabled={!canApprove} label="Discard" confirm={`Discard this email to ${r.name}? It will not be sent.`} />}</div></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="Nothing is scheduled" description="Approved emails wait here until they are sent, respecting the daily limit and the gap between sends. Approve a draft to queue it." action={<LinkButton href="/email/inbox?tab=approvals">Open approvals</LinkButton>} />
          )}
        </Card>
      ) : null}

      {tab === "sent" ? (
        <Card>
          {rows.length ? (
            <Table>
              <thead><tr><Th>Business</Th><Th>Step</Th><Th>Subject</Th><Th>Sent</Th><Th>Conversation</Th><Th className="text-right">Actions</Th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <Tr key={r.msg.id}>
                    <Td><Business r={r} /></Td>
                    <Td className="whitespace-nowrap text-muted">{stepLabel(r.msg.step)}</Td>
                    <Td className="text-muted">{truncate(r.msg.subject, 60)}</Td>
                    <Td className="whitespace-nowrap text-xs text-muted">{formatDate(r.msg.sentAt, true)}</Td>
                    <Td><StatusBadge status={r.thread.status} /></Td>
                    <Td><div className="flex justify-end"><LogReplyButton threadId={r.thread.id} name={r.name} disabled={!canApprove} /></div></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="No emails sent yet" description="Emails appear here once they have been approved and sent. From here you can also log a reply that arrived outside a connected mailbox." action={<LinkButton href="/email/inbox?tab=approvals">Open approvals</LinkButton>} />
          )}
        </Card>
      ) : null}

      {tab === "problems" ? (
        <Card>
          {rows.length ? (
            <Table>
              <thead><tr><Th>Business</Th><Th>Step</Th><Th>To</Th><Th>Status</Th><Th>What happened</Th><Th className="text-right">Actions</Th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <Tr key={r.msg.id}>
                    <Td><Business r={r} /></Td>
                    <Td className="whitespace-nowrap text-muted">{stepLabel(r.msg.step)}</Td>
                    <Td className="text-muted">{r.thread.toEmail}</Td>
                    <Td><StatusBadge status={r.msg.status} /></Td>
                    <Td className="max-w-md text-xs text-danger">{r.msg.error ?? "No error detail was recorded."}</Td>
                    <Td>
                      <div className="flex justify-end gap-2">
                        {r.msg.status === "failed" ? (
                          <>
                            <ApproveAgainButton id={r.msg.id} disabled={!canApprove} />
                            <DiscardButton id={r.msg.id} disabled={!canApprove} label="Discard" confirm={`Discard this failed email to ${r.name}?`} />
                          </>
                        ) : <span className="text-xs text-subtle">Sequence stopped</span>}
                      </div>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="No problems" description="Emails that fail to send or bounce are listed here with the reason, so you can retry or discard them. Bounces stop the sequence for that contact." />
          )}
        </Card>
      ) : null}
    </>
  );
}

function toDraft(r: InboxRow): DraftView {
  const variants = (r.msg.variants ?? null) as DraftVariants | null;
  return {
    id: r.msg.id, leadId: r.leadId, name: r.name, place: place(r), leadScore: r.leadScore, step: r.msg.step, to: r.thread.toEmail,
    hasContact: Boolean(r.contact), eligibility: r.contact?.emailEligibility ?? variants?.eligibility ?? null, eligibilityReason: r.contact?.eligibilityReason ?? variants?.eligibilityReason ?? null,
    generatedBy: r.msg.generatedBy, subject: r.msg.subject, body: r.msg.body, variants, createdAt: r.msg.createdAt,
  };
}

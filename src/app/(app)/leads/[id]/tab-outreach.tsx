import { Badge, Card, DataBadge, EmptyState, Notice, Stat, StatusBadge, Table, Td, Th, Tr } from "@/components/ui";
import { EMAIL_APPROACHES } from "@/lib/constants";
import { cn, formatDate, timeAgo, titleCase } from "@/lib/utils";
import { QueueButton } from "./lead-controls";
import { INTENT_LABELS, STEP_LABELS } from "./labels";
import { DraftEditor, FollowUpControls, RegenerateButton, ReplyLogger, type DraftVariants } from "./outreach-client";
import { Section, str, type TabProps } from "./parts";

type Message = TabProps["d"]["messages"][number];

function when(m: Message): string {
  if (m.direction === "inbound") return `Received ${formatDate(m.createdAt, true)}`;
  if (m.sentAt) return `Sent ${formatDate(m.sentAt, true)}`;
  if (m.scheduledAt && ["scheduled", "approved"].includes(m.status)) return `Scheduled for ${formatDate(m.scheduledAt, true)}`;
  if (m.status === "approved" || m.status === "sending") return `Approved ${formatDate(m.approvedAt ?? m.createdAt, true)} — waiting to send`;
  return `Drafted ${formatDate(m.createdAt, true)}`;
}

function Bubble({ m, leadId, canOutreach }: { m: Message; leadId: string; canOutreach: boolean }) {
  const inbound = m.direction === "inbound";
  const editable = !inbound && (m.status === "draft" || m.status === "failed");
  const cls = (m.classification ?? null) as { intent?: string; sentiment?: string; summary?: string; suggestedAction?: string } | null;
  return (
    <li className={cn("flex", inbound ? "justify-start" : "justify-end")}>
      <div className={cn("w-full rounded-xl border p-4", editable ? "bg-surface" : "max-w-3xl", inbound ? "bg-surface-2" : !editable && "bg-accent-soft/40", m.status === "cancelled" && "opacity-60")}>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="font-medium text-fg">{inbound ? "Prospect reply" : STEP_LABELS[m.step] ?? titleCase(m.step)}</span>
          <StatusBadge status={m.status} />
          {inbound ? null : <DataBadge status={m.generatedBy} />}
          {m.approach && !inbound ? <Badge>{EMAIL_APPROACHES[m.approach as keyof typeof EMAIL_APPROACHES] ?? titleCase(m.approach)}</Badge> : null}
          <span className="ml-auto tabular-nums">{when(m)}</span>
        </div>
        {m.error ? <div className="mb-3"><Notice tone={m.status === "cancelled" ? "neutral" : "danger"} title={m.status === "cancelled" ? undefined : "Delivery problem"}>{m.error}</Notice></div> : null}
        {editable ? (
          <DraftEditor key={m.id} messageId={m.id} leadId={leadId} subject={m.subject} body={m.body} variants={(m.variants ?? null) as DraftVariants | null} canOutreach={canOutreach} failed={m.status === "failed"} />
        ) : (
          <>
            <div className="text-sm font-medium">{m.subject}</div>
            <p className="mt-1.5 whitespace-pre-line break-words text-sm leading-relaxed">{m.body}</p>
          </>
        )}
        {inbound && cls ? (
          <div className="mt-3 space-y-1 border-t pt-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Classification</span>
              {cls.intent ? <Badge tone={["positive", "pricing_request", "info_request"].includes(cls.intent) ? "success" : ["not_interested", "unsubscribe", "bounce"].includes(cls.intent) ? "danger" : "neutral"}>{INTENT_LABELS[cls.intent] ?? titleCase(cls.intent)}</Badge> : null}
              {cls.sentiment ? <span className="text-xs capitalize text-subtle">{cls.sentiment} sentiment</span> : null}
            </div>
            {str(cls.summary) ? <p className="break-words text-muted">{cls.summary}</p> : null}
            {str(cls.suggestedAction) ? <p className="break-words text-xs text-subtle"><span className="font-medium">Suggested next step: </span>{cls.suggestedAction}</p> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function OutreachTab({ d, canWrite, canOutreach }: TabProps) {
  const { lead } = d;
  const isDnc = lead.stageKey === "do_not_contact";
  const drafts = d.messages.filter((m) => m.direction === "outbound" && m.status === "draft").length;

  return (
    <div className="space-y-5">
      {isDnc ? <Notice tone="danger" title="Do Not Contact">This lead is marked Do Not Contact. Its addresses are on the suppression list, follow-ups are cancelled and approvals are blocked.</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Email status" value={<span className="text-lg capitalize">{lead.emailStatus === "none" ? "No outreach yet" : lead.emailStatus.replace(/_/g, " ")}</span>} sub={drafts ? `${drafts} draft${drafts === 1 ? "" : "s"} awaiting your approval` : "Nothing waiting for approval"} />
        <Stat label="Last contact" value={<span className="text-lg">{lead.lastContactAt ? formatDate(lead.lastContactAt) : "—"}</span>} sub={lead.lastContactAt ? timeAgo(lead.lastContactAt) : "No email has been sent"} />
        <Stat label="Next follow-up" value={<span className="text-lg">{lead.nextFollowUpAt ? formatDate(lead.nextFollowUpAt) : "—"}</span>} sub={lead.nextFollowUpAt ? timeAgo(lead.nextFollowUpAt) : "Nothing scheduled"} />
      </div>

      {d.threads.length ? d.threads.map((t) => {
        const msgs = d.messages.filter((m) => m.threadId === t.id);
        const contact = d.contacts.find((c) => c.id === t.contactId);
        return (
          <Section key={t.id} title={t.subject} flush
            description={<>To {contact?.name ? `${contact.name} · ` : ""}{t.toEmail} · started {formatDate(t.createdAt)}</>}
            action={<><StatusBadge status={t.status} />{msgs.some((m) => m.status === "draft") ? null : <RegenerateButton leadId={lead.id} canOutreach={canOutreach && !isDnc} />}</>}>
            {msgs.length ? <ol className="space-y-3 p-5">{msgs.map((m) => <Bubble key={m.id} m={m} leadId={lead.id} canOutreach={canOutreach && !isDnc} />)}</ol>
              : <p className="px-5 py-6 text-center text-sm text-muted">This thread has no messages yet.</p>}
            <div className="border-t px-5 py-3.5"><ReplyLogger threadId={t.id} canOutreach={canOutreach} /></div>
          </Section>
        );
      }) : (
        <Card>
          <EmptyState title="No outreach yet" description="Preparing outreach runs the sales review and drafts a personalised email from the audit findings. Nothing is sent until you approve it here."
            action={<QueueButton leadId={lead.id} action="draft" canWrite={canWrite && !isDnc} variant="primary">Prepare outreach</QueueButton>} />
        </Card>
      )}

      <Section title="Follow-up schedule" description="Follow-ups are drafted when due and wait for approval. They stop automatically when the prospect replies or opts out." flush>
        {d.followUps.length ? (
          <Table>
            <thead><tr><Th>Step</Th><Th>Type</Th><Th>Due</Th><Th>Status</Th><Th>Reason</Th><Th className="text-right">Actions</Th></tr></thead>
            <tbody>
              {d.followUps.map((f) => (
                <Tr key={f.id}>
                  <Td className="font-medium">{STEP_LABELS[f.step] ?? titleCase(f.step)}</Td>
                  <Td className="capitalize text-muted">{f.type}</Td>
                  <Td className="whitespace-nowrap tabular-nums">{formatDate(f.dueAt, true)} <span className="text-xs text-subtle">({timeAgo(f.dueAt)})</span></Td>
                  <Td><StatusBadge status={f.status} /></Td>
                  <Td className="min-w-40 text-muted">{f.reason ?? "—"}</Td>
                  <Td><FollowUpControls id={f.id} status={f.status} canOutreach={canOutreach} /></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : <EmptyState title="No follow-ups scheduled" description="A follow-up sequence is scheduled automatically once the first email to this lead has been sent." />}
      </Section>
    </div>
  );
}

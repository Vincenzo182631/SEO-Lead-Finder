"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { ActionButton, Modal, useAction } from "@/components/client";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select, StatusBadge, buttonClass } from "@/components/ui";
import { formatDate, timeAgo } from "@/lib/utils";
import { emailAccountControl, saveEmailAccount } from "@/server/actions";

export interface AccountView {
  id: string; provider: string; label: string; fromName: string; fromEmail: string; replyTo: string | null;
  dailyLimit: number; minSecondsBetweenSends: number; status: string; statusDetail: string | null; isDefault: boolean;
  lastSentAt: Date | null; lastSyncedAt: Date | null; hasCredentials: boolean;
  hints: { host: string | null; user: string | null; imapHost: string | null; email: string | null } | null;
}

const PROVIDERS: Record<string, string> = { smtp: "SMTP", resend: "Resend", gmail: "Gmail API (OAuth)" };
const gmailConnectHref = (id: string) => `/api/oauth/google/start?accountId=${id}`;

export function AccountsPanel({ accounts, canManage }: { accounts: AccountView[]; canManage: boolean }) {
  const [editing, setEditing] = useState<AccountView | "new" | null>(null);
  const addButton = (
    <Button variant="primary" size="sm" disabled={!canManage} title={canManage ? undefined : "Only owners and admins can manage email accounts"} onClick={() => setEditing("new")}>
      <Plus className="size-4" />Add account
    </Button>
  );
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Sending accounts" description="Emails are sent from the default account, within its daily limit and minimum gap between sends." action={addButton} />
        {accounts.length ? (
          <ul className="divide-y">
            {accounts.map((a) => (
              <li key={a.id} className="space-y-3 px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg">{a.label}</span>
                      <Badge>{PROVIDERS[a.provider] ?? a.provider}</Badge>
                      <StatusBadge status={a.status} />
                      {a.isDefault ? <Badge tone="accent">Default</Badge> : null}
                    </div>
                    <div className="mt-1 text-sm text-muted">{a.fromName ? `${a.fromName} ` : ""}{a.fromEmail ? `<${a.fromEmail}>` : "From address not set"}</div>
                    {a.statusDetail ? <div className={a.status === "error" ? "mt-1 text-xs text-danger" : "mt-1 text-xs text-subtle"}>{a.statusDetail}</div> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {a.provider === "gmail" && a.status !== "connected" ? <a href={gmailConnectHref(a.id)} className={buttonClass("primary", "sm")}>Connect Gmail</a> : null}
                    <ActionButton size="sm" disabled={!canManage} action={() => emailAccountControl(a.id, "verify")} success="Connection checked.">Verify</ActionButton>
                    {!a.isDefault ? <ActionButton size="sm" disabled={!canManage} action={() => emailAccountControl(a.id, "default")} success="Default account updated.">Set default</ActionButton> : null}
                    <Button size="sm" disabled={!canManage} onClick={() => setEditing(a)}>Edit</Button>
                    {a.status !== "disabled" ? <ActionButton size="sm" disabled={!canManage} action={() => emailAccountControl(a.id, "disable")} success="Account disabled. Verify it to re-enable." confirm={`Disable ${a.label}? Nothing will be sent from it until it is verified again.`}>Disable</ActionButton> : null}
                    <ActionButton size="sm" variant="danger" disabled={!canManage} action={() => emailAccountControl(a.id, "delete")} success="Account deleted." confirm={`Delete ${a.label}? Its saved credentials are removed.`}>Delete</ActionButton>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
                  <Meta label="Reply-to" value={a.replyTo ?? "Same as from"} />
                  <Meta label="Daily limit" value={`${a.dailyLimit} emails`} />
                  <Meta label="Min. gap between sends" value={`${a.minSecondsBetweenSends}s`} />
                  <Meta label="Last sent" value={a.lastSentAt ? timeAgo(a.lastSentAt) : "Never"} title={a.lastSentAt ? formatDate(a.lastSentAt, true) : undefined} />
                  <Meta label="Last synced" value={a.lastSyncedAt ? timeAgo(a.lastSyncedAt) : "Never"} title={a.lastSyncedAt ? formatDate(a.lastSyncedAt, true) : undefined} />
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No email account connected" description="Connect an SMTP mailbox, Resend or Gmail to send approved emails. Nothing can be sent until an account is connected and verified." action={addButton} />
        )}
      </Card>
      {editing ? <AccountModal key={editing === "new" ? "new" : editing.id} account={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function Meta({ label, value, title }: { label: string; value: string; title?: string }) {
  return <div><dt className="text-subtle">{label}</dt><dd className="mt-0.5 tabular-nums text-fg" title={title}>{value}</dd></div>;
}

function AccountModal({ account, onClose }: { account: AccountView | null; onClose: () => void }) {
  const { pending, run } = useAction();
  const [provider, setProvider] = useState(account?.provider ?? "smtp");
  const [f, setF] = useState({
    label: account?.label ?? "", fromName: account?.fromName ?? "", fromEmail: account?.fromEmail ?? "", replyTo: account?.replyTo ?? "",
    dailyLimit: String(account?.dailyLimit ?? 40), minSeconds: String(account?.minSecondsBetweenSends ?? 90),
    host: account?.hints?.host ?? "", port: "465", user: account?.hints?.user ?? "", pass: "",
    imapHost: account?.hints?.imapHost ?? "", imapPort: "993", imapUser: "", imapPass: "", apiKey: "",
  });
  const [result, setResult] = useState<{ id: string; detail: string; connected: boolean } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const editing = Boolean(account);
  const keepHint = editing && account?.hasCredentials;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let credentials: Record<string, string> | undefined;
    if (provider === "smtp" && f.pass) credentials = { host: f.host.trim(), port: f.port.trim(), user: f.user.trim(), pass: f.pass, imapHost: f.imapHost.trim(), imapPort: f.imapPort.trim(), imapUser: f.imapUser.trim(), imapPass: f.imapPass };
    if (provider === "resend" && f.apiKey) credentials = { apiKey: f.apiKey.trim() };
    run(() => saveEmailAccount({
      ...(account ? { id: account.id } : {}), provider, label: f.label, fromName: f.fromName, fromEmail: f.fromEmail, replyTo: f.replyTo,
      dailyLimit: Number(f.dailyLimit) || 40, minSecondsBetweenSends: Number(f.minSeconds) || 90, ...(credentials ? { credentials } : {}),
    }), { onDone: (r) => { if (r.ok) setResult({ id: r.id, detail: r.detail, connected: r.connected }); } });
  };

  if (result) {
    return (
      <Modal open onClose={onClose} title="Account saved">
        <div className="space-y-4">
          <Notice tone={result.connected ? "success" : "warning"} title={result.connected ? "Connected" : provider === "gmail" ? "One more step" : "Saved, but not connected"}>{result.detail}</Notice>
          {provider === "gmail" && !result.connected ? (
            <div className="space-y-2 text-sm text-muted">
              <p>Authorize this account with Google to finish connecting. This requires the Google OAuth client to be configured under Integrations.</p>
              <a href={gmailConnectHref(result.id)} className={buttonClass("primary")}>Connect Gmail</a>
            </div>
          ) : null}
          <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} wide title={editing ? `Edit ${account!.label}` : "Add email account"} description="Credentials are encrypted at rest and never shown again after saving.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Provider" hint={editing ? "The provider cannot be changed. Add a new account instead." : undefined}>
            <Select value={provider} onChange={(e) => setProvider(e.target.value)} disabled={editing}>
              {Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Label" hint="A name for this account inside Lead Engine."><Input value={f.label} onChange={set("label")} placeholder="Outreach mailbox" /></Field>
          <Field label="From name"><Input value={f.fromName} onChange={set("fromName")} placeholder="Jordan at Acme Digital" required /></Field>
          <Field label="From email" hint={provider === "resend" ? "Must be on a domain verified in Resend." : provider === "gmail" ? "The Gmail or Google Workspace address you will authorize." : undefined}>
            <Input type="email" value={f.fromEmail} onChange={set("fromEmail")} placeholder="jordan@acmedigital.com" required={provider !== "gmail"} />
          </Field>
          <Field label="Reply-to (optional)"><Input type="email" value={f.replyTo} onChange={set("replyTo")} placeholder="Same as from address" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Daily limit" hint="1 to 500"><Input type="number" min={1} max={500} value={f.dailyLimit} onChange={set("dailyLimit")} /></Field>
            <Field label="Min. seconds between sends" hint="At least 10"><Input type="number" min={10} value={f.minSeconds} onChange={set("minSeconds")} /></Field>
          </div>
        </div>

        {provider === "smtp" ? (
          <div className="space-y-4 rounded-lg border p-4">
            <div>
              <div className="text-sm font-medium text-fg">SMTP (sending)</div>
              <p className="mt-0.5 text-xs text-muted">Works with Gmail and Google Workspace app passwords: smtp.gmail.com port 465, and imap.gmail.com port 993 for replies.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Host" className="sm:col-span-3"><Input value={f.host} onChange={set("host")} placeholder="smtp.gmail.com" required={!editing || Boolean(f.pass)} /></Field>
              <Field label="Port"><Input value={f.port} onChange={set("port")} inputMode="numeric" /></Field>
              <Field label="Username" className="sm:col-span-2"><Input value={f.user} onChange={set("user")} autoComplete="off" required={!editing || Boolean(f.pass)} /></Field>
              <Field label="Password" className="sm:col-span-2"><Input type="password" value={f.pass} onChange={set("pass")} autoComplete="new-password" placeholder={keepHint ? "Leave blank to keep existing" : ""} required={!keepHint} /></Field>
            </div>
            <div>
              <div className="text-sm font-medium text-fg">IMAP (optional, for automatic reply detection)</div>
              <p className="mt-0.5 text-xs text-muted">Without IMAP, replies are not detected automatically and must be logged by hand from the inbox. Username and password default to the SMTP ones when left blank.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="IMAP host" className="sm:col-span-3"><Input value={f.imapHost} onChange={set("imapHost")} placeholder="imap.gmail.com" /></Field>
              <Field label="IMAP port"><Input value={f.imapPort} onChange={set("imapPort")} inputMode="numeric" /></Field>
              <Field label="IMAP username" className="sm:col-span-2"><Input value={f.imapUser} onChange={set("imapUser")} autoComplete="off" /></Field>
              <Field label="IMAP password" className="sm:col-span-2"><Input type="password" value={f.imapPass} onChange={set("imapPass")} autoComplete="new-password" /></Field>
            </div>
            {keepHint ? <p className="text-xs text-subtle">Leave the SMTP password blank to keep the saved connection details unchanged. Entering a password replaces all saved details, including the IMAP settings, with what is in this form.</p> : null}
          </div>
        ) : null}

        {provider === "resend" ? (
          <div className="space-y-3 rounded-lg border p-4">
            <Field label="Resend API key (optional)" hint={keepHint ? "Leave blank to keep the saved key." : "Leave blank to use the key saved under Integrations."}>
              <Input type="password" value={f.apiKey} onChange={set("apiKey")} autoComplete="new-password" placeholder="re_..." />
            </Field>
            <p className="text-xs text-muted">The from address must be on a domain you have verified in Resend. Resend does not receive mail, so replies are logged by hand from the inbox unless your reply-to mailbox is also connected.</p>
          </div>
        ) : null}

        {provider === "gmail" ? (
          <Notice tone="info" title="Gmail connects with Google sign-in">
            Saving creates the account, then shows a Connect Gmail link to authorize it with Google. This needs the Google OAuth client to be configured under Integrations first. No password is stored.
          </Notice>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={pending}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}{editing ? "Save and verify" : "Add and verify"}</Button>
        </div>
      </form>
    </Modal>
  );
}

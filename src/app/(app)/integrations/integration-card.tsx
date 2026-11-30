"use client";

import { useState } from "react";
import { ExternalLink, KeyRound } from "lucide-react";
import { ActionButton, CopyButton, Modal, useAction } from "@/components/client";
import { Badge, Button, Card, Field, Input, StatusBadge } from "@/components/ui";
import { formatCost, timeAgo } from "@/lib/utils";
import { removeIntegration, saveIntegration } from "@/server/actions";
import { rotateInboundWebhook } from "./actions";

export interface IntegrationView {
  key: string; name: string; category: string; description: string; unlocks: string; docsUrl?: string; envVar?: string; keyless?: boolean;
  fields: Array<{ key: string; label: string; secret?: boolean; placeholder?: string }>;
  source: string; status: string; statusDetail: string | null; lastVerifiedAt: Date | null; masked: Record<string, string>;
  usage: { calls: number; costMicros: number; last: Date | null } | null;
}

export function IntegrationCard({ item, canManage }: { item: IntegrationView; canManage: boolean }) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const { pending, run } = useAction();
  const connected = item.status === "connected";
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">{item.name}</div>
          <div className="mt-0.5 text-xs text-muted">{item.description}</div>
        </div>
        <StatusBadge status={connected ? "connected" : item.status} />
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted"><span className="font-medium text-fg">Unlocks: </span>{item.unlocks}</p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
        <Badge tone={item.source === "none" ? "neutral" : "info"}>{item.source === "workspace" ? "Workspace credentials" : item.source === "environment" ? "Server environment" : item.source === "keyless" ? "No key needed" : "No credentials"}</Badge>
        {Object.entries(item.masked).map(([k, v]) => <Badge key={k} className="font-mono"><KeyRound className="size-3" />{v}</Badge>)}
        {item.usage ? <Badge title="Last 30 days">{item.usage.calls.toLocaleString()} calls · {formatCost(item.usage.costMicros)}</Badge> : null}
      </div>
      {item.statusDetail ? <p className="mt-2 text-xs text-subtle">{item.statusDetail}{item.lastVerifiedAt ? ` · checked ${timeAgo(item.lastVerifiedAt)}` : ""}</p> : null}
      <div className="mt-4 flex items-center gap-2 pt-1">
        {item.fields.length ? <Button size="sm" variant={connected && item.source !== "keyless" ? "secondary" : "primary"} disabled={!canManage} onClick={() => setOpen(true)}>{item.source === "workspace" ? "Update credentials" : item.source === "environment" ? "Override for this workspace" : "Connect"}</Button> : null}
        {item.source === "workspace" ? <ActionButton size="sm" variant="ghost" disabled={!canManage} confirm={`Remove stored credentials for ${item.name}?`} action={() => removeIntegration(item.key)} success="Credentials removed.">Remove</ActionButton> : null}
        {item.docsUrl ? <a href={item.docsUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-fg">Docs<ExternalLink className="size-3" /></a> : null}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={`Connect ${item.name}`} description="Credentials are encrypted at rest (AES-256-GCM) and never shown again in full.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => saveIntegration(item.key, values), { success: (r) => (r as { detail?: string }).detail ?? "Saved.", onDone: () => { setOpen(false); setValues({}); } }); }}>
          {item.fields.map((f) => (
            <Field key={f.key} label={f.label}>
              <Input type={f.secret ? "password" : "text"} autoComplete="off" placeholder={f.placeholder ?? (item.masked[f.key] ? `Current: ${item.masked[f.key]}` : "")} value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
            </Field>
          ))}
          {item.envVar ? <p className="text-xs text-subtle">Alternatively set <code className="font-mono">{item.envVar}</code> on the server.</p> : null}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" disabled={pending}>{pending ? "Verifying…" : "Save & verify"}</Button></div>
        </form>
      </Modal>
    </Card>
  );
}

export function InboundWebhook({ active, canManage }: { active: boolean; canManage: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const { pending, run } = useAction();
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">For email providers without an inbox API (Resend, Postmark, Mailgun…), forward replies as JSON to this endpoint. Body: <code className="font-mono text-xs">{`{ "from", "subject", "text", "inReplyTo"? }`}</code>. Replies are matched to their thread and classified.</p>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={active ? "connected" : "not_connected"} />
        <Button size="sm" disabled={!canManage || pending} onClick={() => { if (active && !window.confirm("Rotate the token? The current webhook URL will stop working.")) return; run(() => rotateInboundWebhook(), { onDone: (r) => setUrl((r as { url?: string }).url ?? null), success: "Webhook URL generated." }); }}>{active ? "Rotate token" : "Generate webhook URL"}</Button>
      </div>
      {url ? <div className="rounded-lg border bg-surface-2 p-3"><div className="mb-1 text-xs font-medium text-warning">Copy this URL now — it is shown only once.</div><div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all font-mono text-xs">{url}</code><CopyButton text={url} /></div></div> : null}
    </div>
  );
}

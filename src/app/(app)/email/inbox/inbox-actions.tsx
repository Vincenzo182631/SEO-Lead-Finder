"use client";

import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { ActionButton, Modal, useAction } from "@/components/client";
import { Button, Notice, Textarea } from "@/components/ui";
import { titleCase } from "@/lib/utils";
import { approveMessages, discardMessage, logReply, syncInboxNow } from "@/server/actions";

export function SyncButton({ disabled }: { disabled?: boolean }) {
  const { pending, run } = useAction();
  return (
    <Button disabled={pending || disabled} onClick={() => run(() => syncInboxNow(), {
      success: (r) => !r.ok ? "" : r.accounts === 0
        ? "No connected account supports reply detection. Add IMAP details or connect Gmail under Email campaigns → Accounts."
        : `Checked ${r.accounts} account${r.accounts === 1 ? "" : "s"}, processed ${r.processed} new repl${r.processed === 1 ? "y" : "ies"}${r.errors.length ? `. ${r.errors.length} error${r.errors.length === 1 ? "" : "s"}: ${r.errors.join("; ")}` : "."}`,
    })}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-4" />}Check for replies now
    </Button>
  );
}

export function DiscardButton({ id, disabled, label, confirm }: { id: string; disabled?: boolean; label: string; confirm: string }) {
  return <ActionButton size="sm" variant="danger" disabled={disabled} action={() => discardMessage(id)} success="Email discarded." confirm={confirm}>{label}</ActionButton>;
}

export function ApproveAgainButton({ id, disabled }: { id: string; disabled?: boolean }) {
  const { pending, run } = useAction();
  const [blocked, setBlocked] = useState<string | null>(null);
  return (
    <span className="flex flex-col items-end gap-1">
      <Button size="sm" variant="primary" disabled={pending || disabled} onClick={() => run(() => approveMessages([id]), {
        success: (r) => (r.ok && r.approved ? "Approved again and queued to send." : "Not approved. See the reason shown."),
        onDone: (r) => setBlocked(r.ok ? r.blocked[0]?.reason ?? null : null),
      })}>
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Approve again
      </Button>
      {blocked ? <span className="max-w-56 text-right text-xs text-danger">{blocked}</span> : null}
    </span>
  );
}

export function LogReplyButton({ threadId, name, disabled }: { threadId: string; name: string; disabled?: boolean }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [intent, setIntent] = useState<string | null>(null);
  const close = () => { setOpen(false); setText(""); setIntent(null); };
  return (
    <>
      <Button size="sm" disabled={disabled} onClick={() => setOpen(true)}>Log reply</Button>
      <Modal open={open} onClose={close} title={`Log a reply from ${name}`} description="Paste the reply text. It is classified like any other reply, and an opt-out is added to the suppression list.">
        {intent ? (
          <div className="space-y-4">
            <Notice tone="success" title="Reply logged">Detected intent: {titleCase(intent)}. {intent === "out_of_office" ? "Auto-replies do not stop the sequence; its follow-ups were pushed back a few days." : "The lead and its follow-ups have been updated to match."} The reply is now in the Replies tab.</Notice>
            <div className="flex justify-end"><Button onClick={close}>Done</Button></div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => logReply(threadId, text), { onDone: (r) => { if (r.ok) setIntent(r.intent); } }); }}>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder="Paste the reply here" required autoFocus />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={pending || !text.trim()}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Log reply</Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

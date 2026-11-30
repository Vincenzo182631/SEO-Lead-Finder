"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { ActionButton, CopyButton, Modal, useAction } from "@/components/client";
import { Badge, Button, DataBadge, Field, Input, Markdown, Textarea } from "@/components/ui";
import { cn, formatDate, timeAgo } from "@/lib/utils";
import { deleteAsset, saveAsset } from "@/server/actions";

export interface AssetView { id: string; type: string; typeName: string; title: string; content: string; generatedBy: string; createdAt: Date; campaignName: string | null }

function download(a: AssetView) {
  const url = URL.createObjectURL(new Blob([a.content], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "asset"}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function AssetGrid({ assets, canEdit, compact }: { assets: AssetView[]; canEdit: boolean; compact?: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = assets.find((a) => a.id === openId) ?? null;
  return (
    <>
      <div className={cn("grid gap-3", compact ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2")}>
        {assets.map((a) => (
          <button key={a.id} type="button" onClick={() => setOpenId(a.id)} className="rounded-lg border bg-surface p-3.5 text-left transition-colors hover:border-border-strong hover:bg-surface-2/50 focus:outline-none focus:ring-2 focus:ring-accent/40">
            <span className="flex flex-wrap items-center gap-1.5"><Badge tone="accent">{a.typeName}</Badge><DataBadge status={a.generatedBy} /></span>
            <span className="mt-2 block text-sm font-medium text-fg">{a.title}</span>
            <span className="mt-1 block text-xs text-subtle" title={formatDate(a.createdAt, true)}>Created {timeAgo(a.createdAt)}{!compact && a.campaignName ? ` · ${a.campaignName}` : ""}</span>
          </button>
        ))}
      </div>
      {open ? <AssetModal key={open.id} asset={open} canEdit={canEdit} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function AssetModal({ asset, canEdit, onClose }: { asset: AssetView; canEdit: boolean; onClose: () => void }) {
  const { pending, run } = useAction();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(asset.title);
  const [content, setContent] = useState(asset.content);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => saveAsset(asset.id, { title, content }), { success: "Asset saved.", onDone: () => setEditing(false) });
  };
  return (
    <Modal open onClose={onClose} wide title={editing ? "Edit asset" : asset.title} description={`${asset.typeName} · created ${formatDate(asset.createdAt, true)}${asset.campaignName ? ` · ${asset.campaignName}` : ""}`}>
      {editing ? (
        <form onSubmit={save} className="space-y-4">
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} required /></Field>
          <Field label="Content (Markdown)"><Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={20} className="font-mono text-xs" /></Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => { setTitle(asset.title); setContent(asset.content); setEditing(false); }}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={pending}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save</Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5"><Badge tone="accent">{asset.typeName}</Badge><DataBadge status={asset.generatedBy} /></span>
            <span className="flex flex-wrap items-center gap-1.5">
              <CopyButton text={asset.content} label="Copy Markdown" />
              <Button size="sm" onClick={() => download(asset)}><Download className="size-4" />Download .md</Button>
              <Button size="sm" disabled={!canEdit} onClick={() => setEditing(true)}>Edit</Button>
              <ActionButton size="sm" variant="danger" disabled={!canEdit} action={async () => { const r = await deleteAsset(asset.id); if (r.ok) onClose(); return r; }} success="Asset deleted." confirm={`Delete "${asset.title}"? This cannot be undone.`}>Delete</ActionButton>
            </span>
          </div>
          {asset.generatedBy === "rules" ? <p className="rounded-lg border bg-surface-2 px-3 py-2 text-xs text-muted">This is a data brief produced without AI. It summarizes your pipeline numbers for this asset type; connect an AI provider under Integrations and regenerate for written copy.</p> : null}
          {asset.content.trim() ? <Markdown text={asset.content} /> : <p className="text-sm text-muted">This asset has no content. Use Edit to write it.</p>}
        </div>
      )}
    </Modal>
  );
}

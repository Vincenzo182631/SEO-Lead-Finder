"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useAction } from "@/components/client";
import { Button, Card, CardBody, CardHeader, Field, Select, Textarea } from "@/components/ui";
import { generateMarketingAsset } from "@/server/actions";

export function AssetGenerator({ types, campaigns, pending: generating, canLaunch }: { types: Array<{ key: string; name: string }>; campaigns: Array<{ id: string; name: string }>; pending: number; canLaunch: boolean }) {
  const { pending, run } = useAction();
  const [type, setType] = useState(types[0]?.key ?? "strategy");
  const [campaignId, setCampaignId] = useState("");
  const [brief, setBrief] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => generateMarketingAsset({ type, brief, campaignId: campaignId || null }), { success: "Queued. The asset will appear in the library when it is ready.", onDone: () => setBrief("") });
  };
  return (
    <Card>
      <CardHeader title="Generate an asset" description="The Marketing agent writes from your pipeline data and price book. It does not invent client results." />
      <CardBody>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={!canLaunch} className="space-y-4">
            <Field label="Asset type">
              <Select value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</Select>
            </Field>
            <Field label="Campaign (optional)" hint="Files the asset under that campaign.">
              <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                <option value="">No campaign</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Brief" hint="Who it is for, what you are offering and anything it must include.">
              <Textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={5} maxLength={3000} placeholder="Roofers in Austin without a website. Offer a fixed-price starter site." required />
            </Field>
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-xs text-muted" aria-live="polite">
              {generating > 0 ? <><Loader2 className="size-3.5 animate-spin" />{generating} asset{generating === 1 ? "" : "s"} generating…</> : !canLaunch ? "Your role cannot generate assets." : null}
            </span>
            <Button type="submit" variant="primary" disabled={pending || !canLaunch || !brief.trim()}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Generate</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

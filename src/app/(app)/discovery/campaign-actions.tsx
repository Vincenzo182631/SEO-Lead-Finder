"use client";

import { ActionButton } from "@/components/client";
import { approveCampaign, cancelCampaign } from "@/server/actions";

export function CampaignActions({ campaignId, status, canLaunch }: { campaignId: string; status: string; canLaunch: boolean }) {
  const canApprove = status === "awaiting_approval" || status === "draft";
  const canCancel = status === "running" || status === "awaiting_approval";
  const title = canLaunch ? undefined : "Your role cannot launch or cancel campaigns";
  return (
    <>
      {canApprove ? (
        <ActionButton size="sm" variant="primary" disabled={!canLaunch} title={title} action={() => approveCampaign(campaignId)} success="Campaign launched. Discovery is queued.">
          Approve &amp; launch
        </ActionButton>
      ) : null}
      {canCancel ? (
        <ActionButton size="sm" variant="danger" disabled={!canLaunch} title={title} action={() => cancelCampaign(campaignId)} success="Campaign cancelled."
          confirm={status === "running" ? "Cancel this campaign? Queued work stops; businesses already discovered are kept." : "Discard this campaign plan?"}>
          {status === "running" ? "Cancel" : "Discard"}
        </ActionButton>
      ) : null}
    </>
  );
}

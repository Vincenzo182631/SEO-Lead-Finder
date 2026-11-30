"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ActionButton, useAction } from "@/components/client";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, Notice, Select, Table, Td, Th, Tr, type Tone } from "@/components/ui";
import { formatDate, titleCase } from "@/lib/utils";
import { addSuppression, removeSuppression } from "@/server/actions";

export interface SuppressionView { id: string; value: string; kind: string; reason: string; source: string | null; createdAt: Date }

const REASON_TONE: Record<string, Tone> = { unsubscribe: "danger", complaint: "danger", bounce: "warning", not_interested: "warning", do_not_contact: "danger", manual: "neutral" };
const PERMANENT = ["unsubscribe", "complaint"];

export function SuppressionPanel({ rows, canAdd, canRemove }: { rows: SuppressionView[]; canAdd: boolean; canRemove: boolean }) {
  const { pending, run } = useAction();
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("manual");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => addSuppression(value, reason), { success: "Added to the suppression list.", onDone: () => setValue("") });
  };
  return (
    <div className="space-y-5">
      <Notice tone="info" title="Suppressed contacts are never emailed, in any mode">
        Every send is checked against this list first, including in Autonomous mode. Unsubscribes, bounces and complaints are added automatically. Opt-outs and complaints cannot be removed, because the recipient asked not to be contacted.
      </Notice>
      <Card>
        <CardHeader title="Add to suppression list" description="Suppress a single address, or a whole domain to block everyone at that company." />
        <CardBody>
          <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
            <Field label="Email address or domain" className="min-w-56 flex-1"><Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="owner@example.com or example.com" required disabled={!canAdd} /></Field>
            <Field label="Reason" className="w-48">
              <Select value={reason} onChange={(e) => setReason(e.target.value)} disabled={!canAdd}>
                <option value="manual">Manual</option>
                <option value="do_not_contact">Do not contact</option>
                <option value="complaint">Complaint</option>
              </Select>
            </Field>
            <Button type="submit" variant="primary" disabled={pending || !canAdd}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Suppress</Button>
          </form>
          {reason === "complaint" ? <p className="mt-2 text-xs text-warning">Complaints are permanent and cannot be removed later.</p> : null}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Suppression list" description={rows.length >= 200 ? "Showing the 200 most recent entries." : `${rows.length} entr${rows.length === 1 ? "y" : "ies"}.`} />
        {rows.length ? (
          <Table>
            <thead><tr><Th>Value</Th><Th>Kind</Th><Th>Reason</Th><Th>Source</Th><Th>Added</Th><Th className="text-right">Actions</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td className="font-medium">{r.value}</Td>
                  <Td className="capitalize text-muted">{r.kind}</Td>
                  <Td><Badge tone={REASON_TONE[r.reason] ?? "neutral"}>{titleCase(r.reason)}</Badge></Td>
                  <Td className="text-muted">{r.source ? titleCase(r.source) : "—"}</Td>
                  <Td className="whitespace-nowrap text-xs text-subtle">{formatDate(r.createdAt)}</Td>
                  <Td>
                    <div className="flex justify-end">
                      <ActionButton size="sm" disabled={!canRemove} action={() => removeSuppression(r.id)} success="Removed from the suppression list."
                        title={PERMANENT.includes(r.reason) ? "Opt-outs and complaints cannot be removed" : canRemove ? undefined : "Only owners and admins can remove entries"}
                        confirm={`Remove ${r.value} from the suppression list? This address could be emailed again.`}>Remove</ActionButton>
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title="Nothing is suppressed yet" description="Addresses appear here automatically when someone unsubscribes, bounces or complains. You can also add an address or domain with the form above." />
        )}
      </Card>
    </div>
  );
}

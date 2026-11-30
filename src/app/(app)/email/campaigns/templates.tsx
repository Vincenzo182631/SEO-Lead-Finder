"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { ActionButton, Modal, useAction } from "@/components/client";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select, Table, Td, Textarea, Th, Tr } from "@/components/ui";
import { EMAIL_APPROACHES, FOLLOW_UP_SEQUENCE } from "@/lib/constants";
import { formatDate, titleCase, truncate } from "@/lib/utils";
import { deleteTemplate, saveTemplate } from "@/server/actions";

export interface TemplateView { id: string; name: string; approach: string; step: string; subject: string; body: string; updatedAt: Date }

const APPROACHES: Record<string, string> = { ...EMAIL_APPROACHES, custom: "Custom" };
const STEPS: Record<string, string> = Object.fromEntries(FOLLOW_UP_SEQUENCE.map((s) => [s.step, s.label]));

export function TemplatesPanel({ templates, canEdit }: { templates: TemplateView[]; canEdit: boolean }) {
  const [editing, setEditing] = useState<TemplateView | "new" | null>(null);
  const add = <Button variant="primary" size="sm" disabled={!canEdit} onClick={() => setEditing("new")}><Plus className="size-4" />New template</Button>;
  return (
    <div className="space-y-5">
      <Notice tone="info" title="How templates are used">
        Templates are used to write drafts when AI is not connected, and as tone references for the Sales agent when it is. Drafts filled from a template are labelled as such in the approval queue.
      </Notice>
      <Card>
        <CardHeader title="Email templates" description="One per approach and sequence step works best." action={add} />
        {templates.length ? (
          <Table>
            <thead><tr><Th>Name</Th><Th>Approach</Th><Th>Step</Th><Th>Subject</Th><Th>Updated</Th><Th className="text-right">Actions</Th></tr></thead>
            <tbody>
              {templates.map((t) => (
                <Tr key={t.id}>
                  <Td className="font-medium">{t.name}</Td>
                  <Td><Badge>{APPROACHES[t.approach] ?? titleCase(t.approach)}</Badge></Td>
                  <Td className="text-muted">{STEPS[t.step] ?? titleCase(t.step)}</Td>
                  <Td className="text-muted">{truncate(t.subject, 60)}</Td>
                  <Td className="whitespace-nowrap text-xs text-subtle">{formatDate(t.updatedAt)}</Td>
                  <Td>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" onClick={() => setEditing(t)}>{canEdit ? "Edit" : "View"}</Button>
                      <ActionButton size="sm" variant="danger" disabled={!canEdit} action={() => deleteTemplate(t.id)} success="Template deleted." confirm={`Delete the template "${t.name}"?`}>Delete</ActionButton>
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title="No templates yet" description="Add a template so drafts can still be produced when AI is not connected, and to show the Sales agent the tone you want." action={add} />
        )}
      </Card>
      {editing ? <TemplateModal key={editing === "new" ? "new" : editing.id} template={editing === "new" ? null : editing} canEdit={canEdit} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function TemplateModal({ template, canEdit, onClose }: { template: TemplateView | null; canEdit: boolean; onClose: () => void }) {
  const { pending, run } = useAction();
  const [f, setF] = useState({ name: template?.name ?? "", approach: template?.approach ?? "no_website", step: template?.step ?? "initial", subject: template?.subject ?? "", body: template?.body ?? "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => saveTemplate({ ...(template ? { id: template.id } : {}), ...f }), { success: "Template saved.", onDone: onClose });
  };
  return (
    <Modal open onClose={onClose} wide title={template ? "Edit template" : "New template"} description="Write it the way you would write to one business owner. The compliance footer is added automatically when sending.">
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={!canEdit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Name"><Input value={f.name} onChange={set("name")} required /></Field>
            <Field label="Approach">
              <Select value={f.approach} onChange={set("approach")}>
                {Object.entries(APPROACHES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                {!(f.approach in APPROACHES) ? <option value={f.approach}>{titleCase(f.approach)}</option> : null}
              </Select>
            </Field>
            <Field label="Sequence step">
              <Select value={f.step} onChange={set("step")}>
                {Object.entries(STEPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                {!(f.step in STEPS) ? <option value={f.step}>{titleCase(f.step)}</option> : null}
              </Select>
            </Field>
          </div>
          <Field label="Subject"><Input value={f.subject} onChange={set("subject")} required /></Field>
          <Field label="Body" hint="Variables: {{business}} is the business name, {{city}} its city, and {{observation}} a verified finding from the lead's audit.">
            <Textarea value={f.body} onChange={set("body")} rows={12} required />
          </Field>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{canEdit ? "Cancel" : "Close"}</Button>
          {canEdit ? <Button type="submit" variant="primary" disabled={pending}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save template</Button> : null}
        </div>
      </form>
    </Modal>
  );
}

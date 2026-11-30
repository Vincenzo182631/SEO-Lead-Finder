"use client";

import Link from "next/link";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ActionButton, useAction } from "@/components/client";
import { Button, Card, CardHeader, EmptyState, Field, Input } from "@/components/ui";
import { cn, formatDate } from "@/lib/utils";
import { addTask, completeTask, followUpControl } from "@/server/actions";

const pad = (n: number) => String(n).padStart(2, "0");
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function FollowUpControls({ id, status, due, name, canAct }: { id: string; status: string; due: Date; name: string; canAct: boolean }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(dateValue(new Date(due)));
  const reschedule = (e: React.FormEvent) => {
    e.preventDefault();
    const [y, m, d] = date.split("-").map(Number);
    if (!y || !m || !d) return;
    const prev = new Date(due);
    // Keep the original time of day; only the date moves.
    const at = new Date(y, m - 1, d, prev.getHours(), prev.getMinutes());
    run(() => followUpControl(id, "reschedule", at.toISOString()), { success: `Rescheduled to ${formatDate(at)}.`, onDone: () => setOpen(false) });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "scheduled" ? (
        <>
          <ActionButton size="sm" disabled={!canAct} action={() => followUpControl(id, "now")} success="Marked due now. The draft will be prepared on the next run and appear in the approval queue." title="Make this follow-up due immediately">Prepare now</ActionButton>
          {open ? (
            <form onSubmit={reschedule} className="flex items-center gap-1.5">
              <Input type="date" className="h-7 w-36 text-xs" value={date} onChange={(e) => setDate(e.target.value)} required aria-label={`New date for ${name}`} />
              <Button size="sm" type="submit" variant="primary" disabled={pending}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Save</Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </form>
          ) : <Button size="sm" disabled={!canAct} onClick={() => setOpen(true)}>Reschedule</Button>}
        </>
      ) : null}
      {!open ? <ActionButton size="sm" variant="danger" disabled={!canAct} action={() => followUpControl(id, "cancel")} success="Follow-up cancelled." confirm={`Cancel this follow-up for ${name}? It will not be sent.`}>Cancel</ActionButton> : null}
    </div>
  );
}

export interface TaskView { id: string; title: string; notes: string | null; dueAt: Date | null; status: string; leadId: string | null; leadName: string | null; overdue: boolean }

export function TaskPanel({ tasks, canWrite }: { tasks: TaskView[]; canWrite: boolean }) {
  const { pending, run } = useAction();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const open = tasks.filter((t) => t.status === "open");
  const done = tasks.filter((t) => t.status !== "open");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // Noon local time keeps the chosen calendar day stable across time zones.
    run(() => addTask({ title: title.trim(), dueAt: due ? new Date(`${due}T12:00`).toISOString() : undefined, leadId: null }), { success: "Task added.", onDone: () => { setTitle(""); setDue(""); } });
  };
  return (
    <Card>
      <CardHeader title="Tasks" description="Things a person needs to do. Tasks for a specific lead are added from its page." />
      <form onSubmit={submit} className="space-y-3 border-b p-4">
        <Field label="Add task"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Call back about the proposal" required disabled={!canWrite} /></Field>
        <div className="flex items-end gap-2">
          <Field label="Due date (optional)" className="flex-1"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} disabled={!canWrite} /></Field>
          <Button type="submit" variant="primary" disabled={pending || !canWrite || !title.trim()}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : null}Add task</Button>
        </div>
      </form>
      {open.length ? (
        <ul className="divide-y">{open.map((t) => <TaskRow key={t.id} task={t} canWrite={canWrite} />)}</ul>
      ) : (
        <EmptyState title="No open tasks" description="Add a task above, or from any lead page to tie it to that lead. Tasks with a due date also show on the month calendar." />
      )}
      {done.length ? (
        <div className="border-t">
          <div className="px-5 pt-3 text-xs font-medium text-muted">Completed in the last 3 days</div>
          <ul className="divide-y">{done.map((t) => <TaskRow key={t.id} task={t} canWrite={canWrite} />)}</ul>
        </div>
      ) : null}
    </Card>
  );
}

function TaskRow({ task: t, canWrite }: { task: TaskView; canWrite: boolean }) {
  const { pending, run } = useAction();
  const isDone = t.status !== "open";
  return (
    <li className="flex items-start gap-3 px-5 py-3">
      {pending ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-muted" /> : (
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={isDone} disabled={!canWrite}
          onChange={() => run(() => completeTask(t.id, !isDone), { success: isDone ? "Task reopened." : "Task completed." })} aria-label={isDone ? `Reopen ${t.title}` : `Complete ${t.title}`} />
      )}
      <div className="min-w-0 flex-1">
        <div className={cn("text-sm", isDone ? "text-subtle line-through" : "text-fg")}>{t.title}</div>
        {t.notes && !isDone ? <div className="mt-0.5 text-xs text-muted">{t.notes}</div> : null}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
          <span className={cn("tabular-nums", t.overdue && "font-medium text-danger")}>{t.dueAt ? `${t.overdue ? "Overdue, due" : "Due"} ${formatDate(t.dueAt)}` : "No due date"}</span>
          {t.leadId ? <Link href={`/leads/${t.leadId}`} className="text-accent hover:underline">{t.leadName ?? "Open lead"}</Link> : null}
        </div>
      </div>
      {isDone ? <Button size="sm" variant="ghost" disabled={pending || !canWrite} onClick={() => run(() => completeTask(t.id, false), { success: "Task reopened." })}>Undo</Button> : null}
    </li>
  );
}

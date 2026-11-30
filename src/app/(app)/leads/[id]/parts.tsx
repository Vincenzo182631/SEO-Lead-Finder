import type { ReactNode } from "react";
import type { LeadDetail } from "@/server/queries";
import { AGENTS } from "@/agents/definitions";
import { Card, CardBody, CardHeader } from "@/components/ui";
import { cn } from "@/lib/utils";

export interface TabProps { d: LeadDetail; canWrite: boolean; canOutreach: boolean }

export const agentName = (key: string | null | undefined) => (key ? AGENTS.find((a) => a.key === key)?.name ?? key.replace(/_/g, " ") : "System");
export const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

export function Section({ title, description, action, children, className, flush }: { title: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <Card className={className}>
      <CardHeader title={title} description={description} action={action} />
      {flush ? children : <CardBody>{children}</CardBody>}
    </Card>
  );
}

/** Label / value grid. `null` values render as an em dash, never as invented data. */
export function KV({ rows, cols = 2 }: { rows: Array<[string, ReactNode]>; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 text-sm", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-2 lg:grid-cols-3")}>
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-muted">{k}</dt>
          <dd className="mt-0.5 break-words text-fg">{v == null || v === "" ? "—" : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Bullets({ items, empty = "—" }: { items: string[]; empty?: string }) {
  if (!items.length) return <p className="text-sm text-muted">{empty}</p>;
  return <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg marker:text-subtle">{items.map((x, i) => <li key={i} className="break-words">{x}</li>)}</ul>;
}

export function Prose({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-fg">{children ?? "—"}</div>
    </div>
  );
}

export const ExtLink = ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={cn("text-accent hover:underline", className)}>{children}</a>
);
/** Only http(s) URLs are ever rendered as links. */
export const safeUrl = (u: string | null | undefined): string | null => {
  if (!u) return null;
  const s = /^https?:\/\//i.test(u) ? u : /^[a-z][a-z0-9+.-]*:/i.test(u) ? null : `https://${u}`;
  if (!s) return null;
  try { return new URL(s).toString(); } catch { return null; }
};

import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { BarList } from "@/components/charts";
import { Button, Card, CardBody, CardHeader, Input, LinkButton, SeverityBadge } from "@/components/ui";
import { truncate } from "@/lib/utils";

export type SearchParams = Promise<Record<string, string | undefined>>;
export const pageOf = (v: string | undefined) => Math.max(1, Number.parseInt(v ?? "1", 10) || 1);
/** Builds a URL for this list that keeps the active search and filters. */
export const hrefWith = (base: string, params: Record<string, string | number | undefined>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "" && !(k === "page" && Number(v) <= 1)) qs.set(k, String(v));
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
};
export const location = (city: string | null, state: string | null) => [city, state].filter(Boolean).join(", ") || "—";
export const avg = (values: Array<number | null | undefined>): number | null => {
  const v = values.filter((x): x is number => x != null);
  return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
};

export function SearchBar({ action, q, placeholder = "Search by business name", children, active }: { action: string; q?: string; placeholder?: string; children?: ReactNode; active: boolean }) {
  return (
    <form method="get" action={action} className="flex flex-wrap items-center gap-2 border-b px-5 py-3">
      <div className="relative min-w-52 flex-1 sm:max-w-xs">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-subtle" />
        <Input name="q" defaultValue={q ?? ""} placeholder={placeholder} aria-label="Search" className="pl-8" />
      </div>
      {children}
      <Button type="submit">Apply</Button>
      {active ? <LinkButton variant="ghost" href={action}>Clear</LinkButton> : null}
    </form>
  );
}

export interface Issue { id: string; label: string; area: string; severity: string; n: number }

/** Chart plus a readable list of the most frequent failing checks across the latest audits. */
export function CommonIssues({ title, description, issues, emptyLabel }: { title: string; description: string; issues: Issue[]; emptyLabel: string }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {issues.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <CardBody><BarList data={issues.slice(0, 8).map((i) => ({ name: truncate(i.label, 22), value: i.n }))} valueLabel="Businesses affected" height={Math.max(180, Math.min(8, issues.length) * 32)} /></CardBody>
          <ul className="divide-y border-t lg:border-l lg:border-t-0">
            {issues.map((i) => (
              <li key={`${i.id}-${i.severity}`} className="flex items-center gap-3 px-5 py-2 text-sm">
                <span className="min-w-0 flex-1"><span className="break-words">{i.label}</span> <span className="text-xs text-subtle">· {i.area}</span></span>
                <SeverityBadge severity={i.severity} />
                <span className="w-8 text-right font-medium tabular-nums">{i.n}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="px-5 py-8 text-center text-sm text-muted">{emptyLabel}</p>}
    </Card>
  );
}

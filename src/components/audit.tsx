import type { ReactNode } from "react";
import { CircleCheck, CircleDashed, CircleSlash, CircleX, TriangleAlert } from "lucide-react";
import type { Check, Severity } from "@/engine/audits";
import { cn, titleCase } from "@/lib/utils";
import { Badge, DataBadge, SeverityBadge } from "./ui";

/** Narrow a loosely typed jsonb `findings` column to its list of checks. */
export const checksOf = (findings: unknown): Check[] => {
  const c = (findings as { checks?: unknown } | null)?.checks;
  return Array.isArray(c) ? (c as Check[]) : [];
};
export const isIssue = (c: Check) => c.status === "fail" || c.status === "warn";
const SEVERITY_ORDER: Severity[] = ["critical", "high", "medium", "low"];
const STATUS_ORDER: Record<string, number> = { fail: 0, warn: 1, unavailable: 2, not_tested: 3, pass: 4 };
/** The single most important confirmed failure (falls back to a warning). */
export const topIssue = (checks: Check[]): Check | null => {
  const rank = (c: Check) => SEVERITY_ORDER.indexOf(c.severity) + (c.status === "fail" ? 0 : 10);
  return checks.filter(isIssue).sort((a, b) => rank(a) - rank(b))[0] ?? null;
};

const STATUS = {
  pass: { Icon: CircleCheck, cls: "text-success", label: "Pass" },
  warn: { Icon: TriangleAlert, cls: "text-warning", label: "Warning" },
  fail: { Icon: CircleX, cls: "text-danger", label: "Fail" },
  unavailable: { Icon: CircleSlash, cls: "text-subtle", label: "Unavailable" },
  not_tested: { Icon: CircleDashed, cls: "text-subtle", label: "Not tested" },
} as const;

export function CheckStatusIcon({ status }: { status: string }) {
  const s = STATUS[status as keyof typeof STATUS] ?? STATUS.unavailable;
  return <s.Icon className={cn("size-4 shrink-0", s.cls)} aria-label={s.label} />;
}

function CheckRow({ check }: { check: Check }) {
  const untested = check.status === "unavailable" || check.status === "not_tested";
  return (
    <li className={cn("grid gap-x-4 gap-y-1.5 px-5 py-3 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]", untested && "bg-surface-2/50")}>
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="mt-0.5"><CheckStatusIcon status={check.status} /></span>
        <div className="min-w-0">
          <div className={cn("text-sm font-medium", untested ? "text-muted" : "text-fg")}>{check.label}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {untested ? <Badge className="border-dashed">{check.status === "not_tested" ? "Not tested" : "Unavailable"} — not a failure</Badge> : null}
            {isIssue(check) ? <SeverityBadge severity={check.severity} /> : null}
            {check.status === "warn" ? <Badge tone="warning">Warning</Badge> : null}
            {untested ? null : <DataBadge status={check.data} />}
          </div>
        </div>
      </div>
      <div className="min-w-0 space-y-1 pl-6.5 text-sm md:pl-0">
        <p className={cn("break-words", untested ? "text-muted" : "text-fg")}>
          {untested ? <span className="font-medium">Reason: </span> : null}
          {check.evidence || (untested ? "No data source returned a result for this check." : "—")}
        </p>
        {check.recommendation ? <p className="break-words text-muted"><span className="font-medium text-fg">Fix: </span>{check.recommendation}</p> : null}
        {check.impact ? <p className="break-words text-xs text-subtle"><span className="font-medium">Impact: </span>{check.impact}</p> : null}
      </div>
    </li>
  );
}

/**
 * Every check of an audit, grouped by `area`. Failures first inside each group; unavailable and
 * not-tested checks are rendered muted with their reason so they never read as failures.
 */
export function ChecksTable({ checks, areaOrder, emptyLabel = "No checks were recorded for this audit." }: { checks: Check[]; areaOrder?: string[]; emptyLabel?: string }) {
  if (!checks.length) return <p className="px-5 py-8 text-center text-sm text-muted">{emptyLabel}</p>;
  const areas = [...new Set([...(areaOrder ?? []).filter((a) => checks.some((c) => c.area === a)), ...checks.map((c) => c.area)])];
  return (
    <div className="divide-y">
      {areas.map((area) => {
        const rows = checks.filter((c) => c.area === area).sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) || SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
        const n = (s: string) => rows.filter((c) => c.status === s).length;
        const untested = n("unavailable") + n("not_tested");
        return (
          <section key={area}>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-2/60 px-5 py-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{area}</h4>
              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-muted">
                {n("fail") ? <span className="text-danger">{n("fail")} failed</span> : null}
                {n("warn") ? <span className="text-warning">{n("warn")} warning{n("warn") === 1 ? "" : "s"}</span> : null}
                <span className="text-success">{n("pass")} passed</span>
                {untested ? <span>{untested} unavailable</span> : null}
              </div>
            </div>
            <ul className="divide-y">{rows.map((c, i) => <CheckRow key={`${c.id}-${i}`} check={c} />)}</ul>
          </section>
        );
      })}
    </div>
  );
}

const BUCKET_TITLES: Record<Severity, string> = { critical: "Critical issues", high: "High priority", medium: "Medium priority", low: "Low priority" };
const BUCKET_TONE: Record<Severity, string> = { critical: "border-danger/30", high: "border-warning/30", medium: "border-info/25", low: "" };

/** Failing and warning checks bucketed by severity. Unavailable checks are deliberately excluded. */
export function IssueGroups({ checks, titles }: { checks: Check[]; titles?: Partial<Record<Severity, string>> }) {
  const issues = checks.filter(isIssue);
  if (!issues.length) return <p className="text-sm text-muted">No failing or warning checks were found in this audit.</p>;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {SEVERITY_ORDER.map((sev) => {
        const rows = issues.filter((c) => c.severity === sev).sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9));
        return (
          <div key={sev} className={cn("rounded-lg border", BUCKET_TONE[sev])}>
            <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
              <div className="flex items-center gap-2"><SeverityBadge severity={sev} /><span className="text-sm font-medium">{titles?.[sev] ?? BUCKET_TITLES[sev]}</span></div>
              <span className="text-xs tabular-nums text-muted">{rows.length}</span>
            </div>
            {rows.length ? (
              <ul className="divide-y">
                {rows.map((c, i) => (
                  <li key={`${c.id}-${i}`} className="flex items-start gap-2.5 px-4 py-2.5">
                    <span className="mt-0.5"><CheckStatusIcon status={c.status} /></span>
                    <div className="min-w-0 text-sm">
                      <div className="font-medium">{c.label} <span className="font-normal text-subtle">· {c.area}</span></div>
                      <p className="mt-0.5 break-words text-muted">{c.evidence}</p>
                      {c.recommendation ? <p className="mt-0.5 break-words text-xs text-subtle"><span className="font-medium">Fix: </span>{c.recommendation}</p> : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3 text-sm text-subtle">None found.</p>}
          </div>
        );
      })}
    </div>
  );
}

/** Provenance of an audit: one chip per data source with its status and, when present, the reason. */
export function SourcesRow({ sources, label = "Data sources" }: { sources: unknown; label?: ReactNode }) {
  const entries = Object.entries((sources ?? {}) as Record<string, { status?: string; reason?: string; via?: string } | null>).filter(([, v]) => v && typeof v === "object");
  if (!entries.length) return null;
  return (
    <div className="flex flex-wrap items-start gap-x-5 gap-y-2 text-xs text-muted">
      <span className="pt-0.5 font-medium text-fg">{label}</span>
      {entries.map(([key, v]) => (
        <span key={key} className="flex max-w-full flex-wrap items-center gap-1.5">
          <span>{titleCase(key.replace(/([a-z])([A-Z])/g, "$1 $2"))}</span>
          <DataBadge status={v?.status ?? "unavailable"} />
          {v?.via ? <span className="text-subtle">via {v.via}</span> : null}
          {v?.reason ? <span className="break-words text-subtle">— {v.reason}</span> : null}
        </span>
      ))}
    </div>
  );
}

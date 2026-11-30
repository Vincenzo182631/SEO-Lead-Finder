import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

// ───────────────────────── Primitives ─────────────────────────
const BTN = {
  base: "inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap",
  variant: {
    primary: "bg-accent text-accent-fg hover:opacity-90",
    secondary: "border bg-surface text-fg hover:bg-surface-2",
    ghost: "text-muted hover:text-fg hover:bg-surface-2",
    danger: "border border-danger/30 bg-danger-soft text-danger hover:opacity-90",
  },
  size: { sm: "h-7 px-2.5 text-xs", md: "h-9 px-3.5", icon: "h-8 w-8" },
};
export type ButtonVariant = keyof typeof BTN.variant;
export const buttonClass = (variant: ButtonVariant = "secondary", size: keyof typeof BTN.size = "md", className?: string) => cn(BTN.base, BTN.variant[variant], BTN.size[size], className);

export function Button({ variant = "secondary", size = "md", className, ...props }: ComponentProps<"button"> & { variant?: ButtonVariant; size?: keyof typeof BTN.size }) {
  return <button className={buttonClass(variant, size, className)} {...props} />;
}
export function LinkButton({ variant = "secondary", size = "md", className, ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: keyof typeof BTN.size }) {
  return <Link className={buttonClass(variant, size, className)} {...props} />;
}

export const inputClass = "h-9 w-full rounded-md border bg-surface px-3 text-sm text-fg placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-60";
export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(inputClass, className)} {...p} />;
export const Select = ({ className, ...p }: ComponentProps<"select">) => <select className={cn(inputClass, "pr-8", className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea className={cn(inputClass, "h-auto min-h-24 py-2 leading-relaxed", className)} {...p} />;
export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-subtle">{hint}</span> : null}
    </label>
  );
}

export function Card({ className, ...p }: ComponentProps<"div">) {
  return <div className={cn("rounded-xl border bg-surface", className)} {...p} />;
}
export function CardHeader({ title, description, action, className }: { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 border-b px-5 py-3.5", className)}>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}
export const CardBody = ({ className, ...p }: ComponentProps<"div">) => <div className={cn("p-5", className)} {...p} />;

const TONES = {
  neutral: "bg-surface-2 text-muted border-border",
  accent: "bg-accent-soft text-accent border-accent/20",
  success: "bg-success-soft text-success border-success/20",
  warning: "bg-warning-soft text-warning border-warning/25",
  danger: "bg-danger-soft text-danger border-danger/20",
  info: "bg-info-soft text-info border-info/20",
};
export type Tone = keyof typeof TONES;
export function Badge({ tone = "neutral", className, ...p }: ComponentProps<"span"> & { tone?: Tone }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap", TONES[tone], className)} {...p} />;
}

// ───────────────────────── Layout ─────────────────────────
export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-fg">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Stat({ label, value, sub, tone, href }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; href?: string }) {
  const body = (
    <Card className={cn("p-4", href && "transition-colors hover:border-border-strong")}>
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cn("mt-1.5 text-2xl font-semibold tabular-nums tracking-tight", tone === "success" && "text-success", tone === "danger" && "text-danger", tone === "warning" && "text-warning", tone === "accent" && "text-accent")}>{value}</div>
      {sub ? <div className="mt-1 text-xs text-subtle">{sub}</div> : null}
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon ? <div className="mb-3 text-subtle">{icon}</div> : null}
      <div className="text-sm font-medium text-fg">{title}</div>
      {description ? <p className="mt-1 max-w-md text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Notice({ tone = "info", title, children, action }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 rounded-lg border px-4 py-3 text-sm", TONES[tone])}>
      <div>
        {title ? <div className="font-medium">{title}</div> : null}
        {children ? <div className={cn(title && "mt-0.5", "opacity-90")}>{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

// ───────────────────────── Tables ─────────────────────────
export const Table = ({ className, ...p }: ComponentProps<"table">) => (
  <div className="scroll-thin w-full overflow-x-auto"><table className={cn("w-full text-sm", className)} {...p} /></div>
);
export const Th = ({ className, ...p }: ComponentProps<"th">) => <th className={cn("border-b bg-surface-2/60 px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted whitespace-nowrap first:pl-5 last:pr-5", className)} {...p} />;
export const Td = ({ className, ...p }: ComponentProps<"td">) => <td className={cn("border-b px-3 py-2.5 align-middle first:pl-5 last:pr-5", className)} {...p} />;
export const Tr = ({ className, ...p }: ComponentProps<"tr">) => <tr className={cn("transition-colors hover:bg-surface-2/50", className)} {...p} />;

// ───────────────────────── Scores & status ─────────────────────────
export const scoreTone = (n: number | null | undefined): Tone => (n == null ? "neutral" : n >= 75 ? "success" : n >= 50 ? "warning" : "danger");
/** For lead score, high = hot opportunity. */
export const leadTone = (n: number | null | undefined): Tone => (n == null ? "neutral" : n >= 75 ? "accent" : n >= 60 ? "success" : n >= 40 ? "warning" : "neutral");

export function ScorePill({ value, kind = "health" }: { value: number | null | undefined; kind?: "health" | "lead" }) {
  if (value == null) return <span className="text-xs text-subtle">—</span>;
  return <Badge tone={kind === "lead" ? leadTone(value) : scoreTone(value)} className="tabular-nums">{value}</Badge>;
}

export function ScoreRing({ value, label, size = 76, kind = "health" }: { value: number | null | undefined; label?: string; size?: number; kind?: "health" | "lead" }) {
  const r = (size - 8) / 2, c = 2 * Math.PI * r;
  const tone = kind === "lead" ? leadTone(value) : scoreTone(value);
  const color = { neutral: "var(--subtle)", accent: "var(--accent)", success: "var(--success)", warning: "var(--warning)", danger: "var(--danger)", info: "var(--info)" }[tone];
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={6} />
          {value != null ? <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} /> : null}
        </svg>
        <div className="absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums">{value ?? "—"}</div>
      </div>
      {label ? <div className="text-xs text-muted">{label}</div> : null}
    </div>
  );
}

export function ProgressBar({ value, max = 100, tone = "accent", className }: { value: number; max?: number; tone?: Tone; className?: string }) {
  const color = { neutral: "bg-subtle", accent: "bg-accent", success: "bg-success", warning: "bg-warning", danger: "bg-danger", info: "bg-info" }[tone];
  return <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-2", className)}><div className={cn("h-full rounded-full", color)} style={{ width: `${Math.max(0, Math.min(100, (value / (max || 1)) * 100))}%` }} /></div>;
}

const DATA_LABEL: Record<string, [string, Tone, string]> = {
  live: ["Live", "success", "Fetched from the source during this analysis"],
  cached: ["Cached", "info", "Reused from a recent fetch"],
  estimated: ["Estimated", "warning", "Derived or modelled — not a measured value"],
  unavailable: ["Unavailable", "neutral", "No data source connected or the source returned nothing"],
  not_tested: ["Not tested", "neutral", "No test was run, so no claim is made"],
  rules: ["Rule-based", "neutral", "Computed by deterministic checks, no AI"],
  "rules+ai": ["Rules + AI", "accent", "Measured by checks, interpreted by an AI agent"],
  ai: ["AI", "accent", "Written by an AI agent from verified findings"],
  template: ["Template", "neutral", "Filled from a template (AI not connected)"],
  human: ["Edited", "info", "Written or edited by a person"],
};
export function DataBadge({ status }: { status: string | null | undefined }) {
  const [label, tone, title] = DATA_LABEL[status ?? "unavailable"] ?? [status ?? "—", "neutral" as Tone, ""];
  return <Badge tone={tone} title={title}>{label}</Badge>;
}

const SEV: Record<string, Tone> = { critical: "danger", high: "warning", medium: "info", low: "neutral" };
export const SeverityBadge = ({ severity }: { severity: string }) => <Badge tone={SEV[severity] ?? "neutral"} className="capitalize">{severity}</Badge>;

const TASK_TONE: Record<string, Tone> = { queued: "neutral", running: "accent", succeeded: "success", completed: "success", failed: "danger", cancelled: "neutral", paused: "warning", awaiting_approval: "warning", draft: "neutral", approved: "info", scheduled: "info", sent: "success", delivered: "success", bounced: "danger", received: "accent", sending: "accent", connected: "success", error: "danger", unverified: "warning", disabled: "neutral", not_connected: "neutral", active: "success", replied: "accent", opted_out: "danger", open: "info", done: "success", won: "success", lost: "neutral", pending: "neutral", drafted: "info" };
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={TASK_TONE[status] ?? "neutral"} className="capitalize">{status.replace(/_/g, " ")}</Badge>;

export function Tabs({ tabs, active, baseHref, param = "tab" }: { tabs: Array<{ key: string; label: string; count?: number }>; active: string; baseHref: string; param?: string }) {
  const sep = baseHref.includes("?") ? "&" : "?";
  return (
    <div className="scroll-thin mb-5 flex gap-1 overflow-x-auto border-b">
      {tabs.map((t) => (
        <Link key={t.key} href={`${baseHref}${sep}${param}=${t.key}`} scroll={false}
          className={cn("-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors", active === t.key ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg")}>
          {t.label}
          {t.count != null ? <span className="rounded-full bg-surface-2 px-1.5 text-[11px] tabular-nums text-muted">{t.count}</span> : null}
        </Link>
      ))}
    </div>
  );
}

export function Pagination({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between px-5 py-3 text-xs text-muted">
      <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total.toLocaleString()}</span>
      <div className="flex gap-2">
        {page > 1 ? <LinkButton size="sm" href={hrefFor(page - 1)}>Previous</LinkButton> : null}
        {page < pages ? <LinkButton size="sm" href={hrefFor(page + 1)}>Next</LinkButton> : null}
      </div>
    </div>
  );
}

/** Minimal, safe Markdown renderer for agent-written assets (headings, lists, tables, bold, quotes). */
export function Markdown({ text }: { text: string }) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|\W)\*(?!\s)(.+?)\*(?=\W|$)/g, "$1<em>$2</em>").replace(/`([^`]+)`/g, "<code>$1</code>");
  const out: string[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*$/.test(l)) { i++; continue; }
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) { const n = Math.min(3, h[1].length); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
      const row = (r: string) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      let html = `<table><thead><tr>${row(l).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>`;
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { html += `<tr>${row(lines[i]).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`; i++; }
      out.push(`${html}</tbody></table>`); continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) { items.push(`<li>${inline(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""))}</li>`); i++; }
      out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`); continue;
    }
    if (/^\s*>/.test(l)) { const q: string[] = []; while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(inline(lines[i].replace(/^\s*>\s?/, ""))); i++; } out.push(`<blockquote>${q.join("<br/>")}</blockquote>`); continue; }
    const para: string[] = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,4})\s|^\s*([-*]|\d+\.)\s|^\s*>|^\s*\|/.test(lines[i])) { para.push(inline(lines[i])); i++; }
    out.push(`<p>${para.join("<br/>")}</p>`);
  }
  // Content is HTML-escaped above before any tags are added.
  return <div className="prose-md" dangerouslySetInnerHTML={{ __html: out.join("") }} />;
}

# UI build brief (shared conventions)

You are building pages for **Lead Engine**, a Next.js 16 App Router + TypeScript + Tailwind v4 app (premium, minimal enterprise SaaS).
The backend, auth, design system, server actions and queries already exist and typecheck. Your job is pages only.

## Read first (in this order)
- `src/components/ui.tsx` — server-safe primitives: `Button, LinkButton, Input, Select, Textarea, Field, Card, CardHeader, CardBody, Badge, PageHeader, Stat, EmptyState, Notice, Table/Th/Td/Tr, ScorePill, ScoreRing, ProgressBar, DataBadge, SeverityBadge, StatusBadge, Tabs, Pagination, Markdown, buttonClass, inputClass`.
- `src/components/client.tsx` — client helpers: `useAction()` (`run(() => serverAction(...), { success, onDone })`), `ActionButton`, `AutoRefresh`, `Modal`, `useToast`, `CopyButton`.
- `src/components/charts.tsx` — Recharts wrappers: `BarList, GroupedBars, Donut, TrendArea, ScoreRadar`.
- `src/server/queries.ts` — ALL read queries (first arg is always `orgId`). `src/server/actions.ts` — ALL mutations (server actions returning `{ ok: true, ... } | { ok: false, error }`).
- `src/lib/constants.ts` — stages, services, industries, website statuses, `OrgSettings`, helpers (`stageName`, `industryName`, `leadCategoryName`, `SERVICES`, `WEBSITE_STATUSES`, `US_STATES`, `INDUSTRIES`).
- `src/lib/utils.ts` — `cn, formatMoney(cents), formatCost(micros), formatDate, timeAgo, pct, titleCase, truncate`.
- `src/db/schema.ts` — table shapes (jsonb columns are loosely typed; cast narrowly where you read them).
- Shapes of jsonb findings: `src/engine/audits.ts` (`Check`, `WebsiteAuditResult`, `SeoAuditResult`, `AeoGeoResult`, `PlatformTest`), `src/engine/scoring.ts` (`FactorScore`), `src/agents/intelligence.ts` (`CompetitorRow`), `src/agents/sales.ts` (`StrategyReportT`, email `variants`), `src/queue/workflow.ts` (`WorkflowStep`, `CostEstimate`, `DEFAULT_STEPS`), `src/agents/definitions.ts` (`AGENTS`, `MODELS`).

## Rules
1. Pages live under `src/app/(app)/<route>/page.tsx` and are **async server components**. Start with `const user = await requireUser()` (`@/lib/auth`), then call queries with `user.orgId`. Use `can(user.role, "<permission>")` to disable controls the role cannot use. `searchParams`/`params` are Promises in Next 16: `({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> })` then `await`.
2. Interactivity goes in small `"use client"` components in the same route folder (e.g. `./lead-actions.tsx`). Client components call server actions through `useAction()`/`ActionButton` — never fetch internal JSON APIs. Never import `@/db`, `@/server/queries` or anything server-only into a client component; pass plain serializable props (Dates are fine).
3. Filters, tabs, pagination and sorting are URL search params (`<form method="get">` or `Tabs`), so pages are shareable and server-rendered.
4. Every list needs a real **empty state** (what it is + the action that fills it), and every action shows **pending + error** feedback (the helpers do this). Pages showing running work include `<AutoRefresh seconds={5} />`.
5. **Honesty about data.** Never invent numbers. `null` → "—". Show `DataBadge` for provenance wherever the data carries a status (`live | cached | estimated | unavailable | not_tested`) or a `generatedBy` (`rules | rules+ai | ai | template | human`). Checks with status `unavailable` must be shown as unavailable with their reason, never as failures.
6. Every button and control must work. No placeholder buttons, no "coming soon", no TODO comments, no dead links. If something genuinely needs a mutation that does not exist in `src/server/actions.ts`, add it in a `"use server"` file inside your route folder (`./actions.ts`) using `requirePermission` from `@/lib/auth` and scoping every query by `organizationId`.
7. Do NOT edit shared files: `src/components/*`, `src/server/*`, `src/lib/*`, `src/db/*`, `src/agents/*`, `src/engine/*`, `src/queue/*`, `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `globals.css`. If a shared file has a real bug that blocks you, report it in your final message instead of changing it.
8. Styling: Tailwind tokens only — `bg-bg bg-surface bg-surface-2 border text-fg text-muted text-subtle text-accent bg-accent-soft text-success/warning/danger/info` and their `-soft` backgrounds. No hard-coded hex colours, no new fonts, no gradients, no emoji. Dense but calm: `text-sm` body, `text-xs` meta, `tabular-nums` for numbers, `rounded-xl` cards, icons from `lucide-react` at `size-4`. Must work in dark mode (tokens handle it) and down to mobile width (tables scroll horizontally via `Table`).
9. Verify with `npx tsc --noEmit` and fix every error **in your own files**. Do not run `next build`, `next dev` or the worker (other agents are working in the same checkout). Do not commit.
10. Keep files focused; prefer a few well-named components over one giant file. No new npm dependencies.

## Final message
List the files you created, any action you added in a route-local `actions.ts`, and anything in shared code you believe is wrong (with file:line).

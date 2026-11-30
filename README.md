# Lead Engine

AI-powered lead generation, sales intelligence and CRM for a digital agency selling websites, SEO, AEO and GEO to US local businesses.

A team of specialised agents discovers businesses city by city, verifies and audits their digital presence, scores them, debates the best sales angle, drafts personalised outreach, and manages follow-up — with a human approving what gets sent.

```
Discovery → Duplicate check → Website verification → Website audit → SEO audit → AEO/GEO audit
→ Competitor research → Lead qualification → AI sales review → Email draft → Human approval
→ Sending → Reply monitoring → Reply classification → CRM update → Follow-up scheduling → Conversion tracking
```

## Quick start

Requirements: Node 20+, PostgreSQL 14+.

```bash
cp .env.example .env        # set DATABASE_URL and APP_ENCRYPTION_KEY at minimum
npm install
npm run db:setup            # applies migrations, seeds 16k US cities and a demo workspace
npm run dev                 # http://localhost:3000  (the job worker runs in-process in dev)
```

Sign in with `demo@leadengine.local` / `demo-password`, or create your own workspace at `/signup`.
`npm run db:seed -- --sample` adds eight clearly-labelled SAMPLE leads so dashboards are not empty.

Then:

1. **Integrations** — connect Anthropic (AI), and Google Places and/or Firecrawl (discovery + search).
2. **Settings → Sender identity** — your name and physical postal address (required before any email can be sent).
3. **Email → Accounts** — add an SMTP, Resend or Gmail account.
4. **Business Discovery** — pick Orlando, FL × Roofing Companies, request a lead count, review the cost estimate, approve.
5. Watch **AI Command Center**, then approve drafts in **Inbox & Replies**.

### Production

```bash
npm run build && npm start   # web
npm run worker               # job worker (separate long-running process)
```

Set `RUN_WORKER_IN_PROCESS=false` for the web process when running a separate worker. On serverless hosting with no worker, schedule `GET /api/cron/tick` every minute with `Authorization: Bearer $CRON_SECRET`.

Works with any Postgres, including Supabase (use the pooler connection string; prepared statements are disabled for compatibility).

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `APP_ENCRYPTION_KEY` | yes (prod) | 16+ chars; encrypts stored integration credentials (AES-256-GCM) |
| `APP_URL` | yes (prod) | Public base URL — unsubscribe links, OAuth callback |
| `ANTHROPIC_API_KEY` | recommended | AI agents. Without it: rule-based analysis + template emails, clearly labelled |
| `GOOGLE_PLACES_API_KEY` | recommended | Discovery incl. businesses without websites, ratings, reviews |
| `FIRECRAWL_API_KEY` | recommended | Web search (discovery, 2nd-source website verification, visibility checks), JS rendering |
| `GOOGLE_PAGESPEED_API_KEY` | optional | Lighthouse / Core Web Vitals (keyless is heavily rate-limited) |
| `AHREFS_API_KEY` | optional | Domain Rating, referring domains |
| `RESEND_API_KEY` | optional | Sending via Resend |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | optional | Gmail API mailboxes (redirect URI: `$APP_URL/api/oauth/google/callback`) |
| `RUN_WORKER_IN_PROCESS` | optional | `true` runs the worker inside Next.js (default in dev) |
| `WORKER_CONCURRENCY` | optional | Parallel tasks per worker (default 4) |
| `CRON_SECRET` | optional | Protects `/api/cron/tick` |
| `ANTHROPIC_API_BASE_URL` | optional | Override the Anthropic endpoint (gateways) |

Every key can instead be entered per workspace under **Integrations** (stored encrypted). Nothing is hard-coded.

## Architecture

| Layer | Choice |
|---|---|
| Web | Next.js 16 App Router, React 19, TypeScript, Tailwind v4, Recharts |
| Data | PostgreSQL via Drizzle ORM — 41 tables, SQL migrations in `drizzle/` |
| Jobs | Postgres-backed queue (`agent_tasks`, `FOR UPDATE SKIP LOCKED`) with retries, back-off, dedupe keys, pause/resume/cancel, stale-lock recovery |
| AI | Anthropic Claude via the official SDK, schema-constrained JSON output, per-agent model + effort, versioned prompts |
| Auth | Email + password (scrypt), DB sessions in an httpOnly cookie, roles: owner / admin / member / viewer |
| PDF | `@react-pdf/renderer`, generated on demand |

```
src/
  agents/        definitions (11 agents), llm runtime, discovery, intelligence (website/SEO/AEO-GEO/competitor/qualification),
                 sales (multi-agent review + email writer), outreach (send, follow-ups, replies), marketing, orchestrator
  engine/        deterministic core: HTML extraction, crawler, audit checks, scoring, compliance gates
  integrations/  page fetcher (robots.txt, SSRF guard), Google Places, OpenStreetMap, Firecrawl, PageSpeed, Ahrefs, email (SMTP/IMAP, Resend, Gmail)
  queue/         queue, worker + scheduler, workflow definitions, cost estimation
  server/        server actions (all mutations), queries (all reads), CRM helpers, PDF report, provisioning
  app/           21 pages + API routes
  db/            schema, migrations runner, seed
tests/           engine unit tests, full-pipeline integration test, AI-path tests (43 tests)
```

### How the agents work

Each agent has a role, responsibilities, tools, input/output schema, a model, an effort level, versioned prompts, execution history and metrics (**Agent Management**).

**Measured first, interpreted second.** Scores come from deterministic checks on fetched pages — each check records its evidence and a data status (`live`, `cached`, `unavailable`, `not_tested`). The AI agents then interpret those findings; they are given only the evidence and must cite finding ids, which are verified against the audit record. If AI is not connected, the pipeline still runs end to end in rule-based mode.

**Multi-agent review.** For qualified leads: the Strategy agent drafts a sales report → the SEO and Qualification agents challenge it → cited evidence is verified deterministically (invented citations are removed) → Strategy revises → the Orchestrator rules. Rounds are capped (Settings, 1–3). The transcript is stored and shown on the lead.

| Agent | Default model |
|---|---|
| Orchestrator, Discovery, Competitor, Follow-up | `claude-haiku-5-5` |
| Website, SEO, AEO/GEO, Qualification, Email Writer, Marketing | `claude-sonnet-5-5` |
| Sales Research & Strategy | `claude-opus-5-5` |

### Data honesty rules (enforced in code and tests)

- A missing data source yields **“unavailable”**, never a guess: no Google Business Profile claims without Google Places, no off-page score without a backlink provider, no keyword volumes without a keyword provider.
- A business is only “No Website” after a **second source** (web search) also finds none; otherwise it is “Needs Further Investigation”.
- AI platforms (AI Overviews, ChatGPT, Perplexity, Copilot…) are shown **“not tested”** unless a documented test ran. An optional Claude web-search test can be enabled in Settings.
- Search positions come from one web-search sample and are labelled as not being rank tracking.
- Deal value = your **price book** for the recommended service. Revenue, budget and buying intent are never inferred.
- Template emails only state confirmed failures; drafts that promise rankings/traffic are rejected.

### Compliance

- CAN-SPAM: real sender identity + postal address in every email (sending is blocked without them), unsubscribe link + RFC 8058 one-click header, opt-outs honoured immediately by rule (not dependent on AI) and permanently.
- Suppression list checked before every send in every mode; bounces and declines are suppressed too.
- Contact data ≠ eligibility: only a business's own published inbox is auto-eligible; free-mail and off-domain addresses wait for human review; admin/no-reply mailboxes are never used.
- Crawler identifies itself, obeys robots.txt, never passes logins/paywalls/CAPTCHAs, refuses private network addresses.
- Daily limits per workspace and per account, minimum gap between sends, monthly spend cap that pauses research tasks.
- Tenant isolation on every table, role-based permissions, encrypted credentials, audit log.

### Autonomy modes

| Mode | Behaviour |
|---|---|
| Manual | Campaigns only discover; you trigger analysis and outreach prep, and approve everything |
| Semi-autonomous (default) | Agents research, qualify and draft; nothing is sent without approval |
| Autonomous | Also sends first-touch and follow-ups to **eligible** contacts within limits. Replies to real conversations always need approval |

The **Pause all agents** switch in the header stops every task and send in all modes.

## Commands

```bash
npm run dev          # web + in-process worker
npm run worker       # standalone worker
npm run db:generate  # generate a migration after editing src/db/schema.ts
npm run db:migrate   # apply migrations
npm run db:seed      # reference data + demo workspace (add `-- --sample` for sample leads)
npm test             # 43 tests (needs a Postgres test DB: TEST_DATABASE_URL, default leadengine_test)
npm run typecheck
npx tsx scripts/e2e.ts Orlando FL roofing 5   # run the first workflow against live providers from the CLI
```

## Known limits

- **Discovery without Google Places** relies on web search (finds only businesses that have websites) and OpenStreetMap (coverage varies). Add a Places key for complete results and Business Profile data.
- **Not integrated in this version:** Google Search Console and the Business Profile management API (both need the site owner's authorisation, so they apply to clients rather than prospects), Semrush/DataForSEO (keyword volumes are shown as unavailable).
- **Visual design is not seen.** The Website agent judges design from page structure, not screenshots.
- **Reply detection** needs IMAP (SMTP accounts), the Gmail API, or the inbound webhook; otherwise log replies manually on the lead.
- **Row-level security** is enforced in the application layer (every query is scoped by `organization_id`), not with Postgres RLS policies.
- Third-party costs are estimated from list prices; Anthropic spend is metered from real token usage.

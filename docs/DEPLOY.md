# Deploying Lead Engine

Three pieces: **Supabase** (database), **Vercel** (website), and a small always-on **worker** (Railway, Render or Fly).

## 1. Database — Supabase
Already migrated if you used the setup in this repo. Otherwise: `DATABASE_URL=<connection string> npm run db:setup`.

Connection string: Supabase dashboard → **Connect** → *Session pooler* URI. Replace `[YOUR-PASSWORD]` with the database password (percent-encode special characters).

## 2. Shared settings
Both the website and the worker need the same values:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase session-pooler connection string |
| `APP_ENCRYPTION_KEY` | A long random string (32+ chars). Must be identical on both. Never change it after integrations are saved |
| `APP_URL` | The public site URL, e.g. `https://your-app.vercel.app` |
| `ANTHROPIC_API_KEY`, `GOOGLE_PLACES_API_KEY`, `FIRECRAWL_API_KEY`, … | Optional here — they can be entered in the app under Integrations instead |

## 3. Website — Vercel
1. Import the GitHub repository in Vercel (framework: Next.js, defaults are fine).
2. Add the variables above, plus `RUN_WORKER_IN_PROCESS=false`.
3. Deploy, then open `/signup` to create your workspace.

## 4. Worker — Railway / Render / Fly
Run the same repository as a background service (no public port needed):

- **Start command:** `npm run worker`  (or build `Dockerfile.worker`)
- **Variables:** the shared settings above, plus `WORKER_CONCURRENCY=4`

The worker picks up queued tasks within a second or two, drafts due follow-ups, sends approved emails and checks mailboxes for replies.

### Without a worker host
Set `CRON_SECRET` on Vercel and schedule `GET /api/cron/tick` every minute with header `Authorization: Bearer <CRON_SECRET>`. Campaigns then process in one-minute bursts.

## 5. After the first deploy
1. Sign up at `/signup`.
2. Integrations → connect Anthropic and a discovery source.
3. Settings → Sender identity → name and postal address.
4. Email → Accounts → add a sending account.

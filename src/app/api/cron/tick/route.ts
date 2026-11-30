import { drain, tick } from "@/queue/worker";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * For serverless hosting without a long-running worker: call this every minute from a scheduler
 * (e.g. Vercel Cron) with `Authorization: Bearer $CRON_SECRET`. It runs housekeeping and drains the queue.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "Unauthorized" }, { status: 401 });
  await tick();
  const processed = await drain({ maxMs: 45_000, concurrency: 4 });
  return Response.json({ ok: true, processed });
}

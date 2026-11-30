import { unsubscribeByToken } from "../actions";

const page = (title: string, body: string, form = "") => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#f7f7f8;color:#111827;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:16px}main{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:32px;max-width:420px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{color:#6b7280;font-size:14px;line-height:1.5;margin:0 0 16px}button{background:#111827;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:14px;cursor:pointer}</style></head><body><main><h1>${title}</h1><p>${body}</p>${form}</main></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** GET shows a confirmation button (so link scanners don't unsubscribe people by accident). */
export async function GET() {
  return page("Unsubscribe", "Click below and you will not receive any further emails from us.", `<form method="post"><button type="submit">Unsubscribe me</button></form>`);
}

/** POST performs the opt-out. Also serves RFC 8058 one-click unsubscribe from mail clients. */
export async function POST(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await unsubscribeByToken(token);
  return r.ok ? page("You're unsubscribed", "You won't receive any more emails from us. Sorry for the interruption.") : page("Link not recognised", "This unsubscribe link is invalid or has expired. Reply to the email with “unsubscribe” and we will remove you.");
}

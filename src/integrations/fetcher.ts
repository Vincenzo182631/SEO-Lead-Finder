import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import robotsParser from "robots-parser";
import { getApiKey, recordUsage, type Ctx } from "@/lib/integrations";

export const BOT_NAME = "LeadEngineBot";
export const USER_AGENT = `Mozilla/5.0 (compatible; ${BOT_NAME}/1.0; +${process.env.APP_URL ?? "http://localhost:3000"}/bot)`;
const MAX_BYTES = 2_500_000;

export interface FetchResult {
  url: string;
  finalUrl: string;
  status: number;
  ok: boolean;
  html: string;
  headers: Record<string, string>;
  ttfbMs: number | null;
  totalMs: number | null;
  bytes: number;
  via: "direct" | "firecrawl";
  /** true only when the page had no content until JavaScript ran (a real crawlability issue) */
  jsRendered?: boolean;
  blockedBy?: "robots" | "private_address" | "network";
  error?: string;
}

function isPrivateIp(ip: string): boolean {
  if (ip.includes(":")) return ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80") || ip.startsWith("::ffff:127.") || ip.startsWith("::ffff:10.") || ip.startsWith("::ffff:192.168.");
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
}

/** SSRF guard: discovered URLs are untrusted input, never fetch internal addresses. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Unsupported protocol");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("Private address");
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error("Private address");
    return u;
  }
  // When an egress proxy is in use, DNS happens at the proxy; a local lookup failure is not fatal.
  try {
    const addrs = await lookup(host, { all: true });
    if (addrs.some((a) => isPrivateIp(a.address))) throw new Error("Private address");
  } catch (e) {
    if ((e as Error).message === "Private address") throw e;
  }
  return u;
}

const robotsCache = new Map<string, { at: number; robots: ReturnType<typeof robotsParser> | null; raw: string | null; status: number }>();

export async function getRobots(origin: string) {
  const hit = robotsCache.get(origin);
  if (hit && Date.now() - hit.at < 3600_000) return hit;
  let entry: { at: number; robots: ReturnType<typeof robotsParser> | null; raw: string | null; status: number };
  try {
    const res = await fetch(`${origin}/robots.txt`, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000), redirect: "follow" });
    const text = res.ok ? (await res.text()).slice(0, 200_000) : null;
    const looksLikeRobots = text != null && !/<html/i.test(text.slice(0, 500));
    entry = { at: Date.now(), raw: looksLikeRobots ? text : null, status: res.status, robots: looksLikeRobots ? robotsParser(`${origin}/robots.txt`, text!) : null };
  } catch {
    entry = { at: Date.now(), raw: null, status: 0, robots: null };
  }
  robotsCache.set(origin, entry);
  return entry;
}

export async function isAllowedByRobots(url: string): Promise<boolean> {
  const u = new URL(url);
  const { robots } = await getRobots(u.origin);
  if (!robots) return true;
  return robots.isAllowed(url, BOT_NAME) !== false;
}

function looksLikeJsShell(html: string): boolean {
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return body.length < 250 && /<script/i.test(html);
}

async function directFetch(url: string, timeoutMs: number): Promise<FetchResult> {
  const started = performance.now();
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "accept-language": "en-US,en;q=0.8" },
    redirect: "follow", signal: AbortSignal.timeout(timeoutMs),
  });
  const ttfbMs = Math.round(performance.now() - started);
  const type = res.headers.get("content-type") ?? "";
  let html = "";
  if (!type || /html|xml|text/i.test(type)) {
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      chunks.push(value);
      if (size > MAX_BYTES) { await reader.cancel(); break; }
    }
    html = Buffer.concat(chunks).toString("utf8");
  }
  return {
    url, finalUrl: res.url || url, status: res.status, ok: res.ok, html,
    headers: Object.fromEntries(res.headers.entries()), ttfbMs, totalMs: Math.round(performance.now() - started),
    bytes: Buffer.byteLength(html), via: "direct",
  };
}

async function firecrawlFetch(ctx: Ctx, url: string, key: string): Promise<FetchResult | null> {
  const started = performance.now();
  try {
    const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ url, formats: ["rawHtml"], onlyMainContent: false, timeout: 30000 }),
      signal: AbortSignal.timeout(45000),
    });
    const json = (await res.json()) as { success?: boolean; data?: { rawHtml?: string; metadata?: { statusCode?: number; sourceURL?: string; url?: string } } };
    await recordUsage(ctx, "firecrawl", "scrape");
    if (!json.success || !json.data?.rawHtml) return null;
    const html = json.data.rawHtml;
    return {
      url, finalUrl: json.data.metadata?.url ?? json.data.metadata?.sourceURL ?? url, status: json.data.metadata?.statusCode ?? 200, ok: true, html,
      headers: {}, ttfbMs: null, totalMs: Math.round(performance.now() - started), bytes: Buffer.byteLength(html), via: "firecrawl",
    };
  } catch {
    return null;
  }
}

/**
 * Polite page fetch: validates the address, honours robots.txt, never bypasses access controls.
 * Falls back to Firecrawl rendering only for pages that are publicly reachable but JS-rendered or refuse plain HTTP clients.
 */
export async function fetchPage(ctx: Ctx, rawUrl: string, opts: { timeoutMs?: number; allowRender?: boolean; skipRobots?: boolean } = {}): Promise<FetchResult> {
  const empty = (extra: Partial<FetchResult>): FetchResult => ({
    url: rawUrl, finalUrl: rawUrl, status: 0, ok: false, html: "", headers: {}, ttfbMs: null, totalMs: null, bytes: 0, via: "direct", ...extra,
  });
  let u: URL;
  try { u = await assertPublicUrl(rawUrl); } catch (e) { return empty({ blockedBy: "private_address", error: (e as Error).message }); }
  if (!opts.skipRobots && !(await isAllowedByRobots(u.href))) return empty({ blockedBy: "robots", error: "Disallowed by robots.txt" });

  let direct: FetchResult | null = null;
  try {
    direct = await directFetch(u.href, opts.timeoutMs ?? 15000);
    await recordUsage(ctx, "fetch", "page");
  } catch (e) {
    direct = empty({ blockedBy: "network", error: (e as Error).name === "TimeoutError" ? "Timed out" : (e as Error).message });
  }
  // 401/407/captcha walls are access restrictions: do not try to get around them.
  const worthRendering = opts.allowRender !== false && (direct.status === 0 || direct.status === 403 || direct.status === 503 || (direct.ok && looksLikeJsShell(direct.html)));
  if (worthRendering && direct.status !== 401) {
    const key = await getApiKey(ctx.orgId, "firecrawl");
    if (key) {
      const rendered = await firecrawlFetch(ctx, u.href, key);
      if (rendered) return { ...rendered, ttfbMs: direct.ok ? direct.ttfbMs : null, headers: direct.headers, jsRendered: direct.ok && looksLikeJsShell(direct.html) };
    }
  }
  return direct;
}

/** Lightweight existence check for links. Tries HEAD, falls back to GET for servers that reject HEAD. */
export async function checkLink(url: string): Promise<{ url: string; status: number }> {
  try {
    await assertPublicUrl(url);
    let res = await fetch(url, { method: "HEAD", headers: { "user-agent": USER_AGENT }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    if (res.status === 405 || res.status === 403 || res.status === 501) {
      res = await fetch(url, { method: "GET", headers: { "user-agent": USER_AGENT, range: "bytes=0-2048" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
      await res.body?.cancel();
    }
    return { url, status: res.status };
  } catch {
    return { url, status: 0 };
  }
}

export function normalizeUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = input.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!u.hostname.includes(".")) return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|gclid|fbclid|srsltid|y_source|ref$)/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch {
    return null;
  }
}

export function domainOf(url: string | null | undefined): string | null {
  const n = normalizeUrl(url);
  if (!n) return null;
  return new URL(n).hostname.toLowerCase().replace(/^www\./, "");
}

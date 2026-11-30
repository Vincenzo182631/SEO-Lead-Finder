import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { crawlCache } from "@/db/schema";
import { sha256 } from "@/lib/crypto";
import type { Ctx } from "@/lib/integrations";
import { checkLink, domainOf, fetchPage, getRobots, normalizeUrl, USER_AGENT } from "@/integrations/fetcher";
import { classifyPath, extractPage, type PageSignals } from "./extract";

export interface SiteSnapshot {
  domain: string;
  requestedUrl: string;
  finalUrl: string;
  reachable: boolean;
  status: number;
  error?: string;
  blockedBy?: string;
  via: "direct" | "firecrawl";
  jsRendered: boolean;
  https: { served: boolean; httpRedirects: boolean | null; hsts: boolean };
  timing: { ttfbMs: number | null; totalMs: number | null; htmlBytes: number };
  compression: string | null;
  robots: { exists: boolean; status: number; blocksAll: boolean; sitemapRefs: string[]; disallowsUs: boolean };
  sitemap: { exists: boolean; url: string | null; urlCount: number | null };
  pages: PageSignals[];
  brokenLinks: Array<{ url: string; status: number }>;
  linksChecked: number;
  wwwConsistent: boolean | null;
  contentHash: string;
  fetchedAt: string;
  cached?: boolean;
}

const WANTED = ["contact", "services", "about", "faq", "location", "blog", "reviews"];

function pickPages(home: PageSignals, max: number): string[] {
  const chosen: string[] = [];
  const byKind = new Map<string, string[]>();
  for (const l of home.internalLinks) {
    let path: string;
    try { path = new URL(l.href).pathname; } catch { continue; }
    if (path === "/" || path.split("/").filter(Boolean).length > 3) continue;
    const kind = classifyPath(path, l.text);
    if (!byKind.has(kind)) byKind.set(kind, []);
    byKind.get(kind)!.push(l.href);
  }
  for (const kind of WANTED) {
    const list = (byKind.get(kind) ?? []).sort((a, b) => a.length - b.length);
    const take = kind === "services" ? 2 : 1;
    for (const href of list.slice(0, take)) if (chosen.length < max && !chosen.includes(href)) chosen.push(href);
  }
  return chosen;
}

async function fetchSitemap(origin: string, refs: string[]): Promise<SiteSnapshot["sitemap"]> {
  const candidates = [...new Set([...refs, `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`])].slice(0, 3);
  for (const url of candidates) {
    try {
      const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000), redirect: "follow" });
      if (!res.ok) continue;
      const text = (await res.text()).slice(0, 1_500_000);
      if (/<(urlset|sitemapindex)/i.test(text)) return { exists: true, url, urlCount: (text.match(/<loc>/gi) ?? []).length };
    } catch { /* try next */ }
  }
  return { exists: false, url: null, urlCount: null };
}

/**
 * Crawls a small, representative slice of a site: homepage + up to `maxPages` key pages
 * (contact / services / about / FAQ / locations / blog), robots.txt, sitemap and a sample of internal links.
 * Results are cached per domain so unchanged sites are not re-crawled within the cache window.
 */
export async function crawlSite(ctx: Ctx, rawUrl: string, opts: { maxPages?: number; cacheDays?: number; force?: boolean; linkSample?: number } = {}): Promise<SiteSnapshot> {
  const url = normalizeUrl(rawUrl);
  const domain = domainOf(rawUrl);
  if (!url || !domain) throw new Error(`Invalid URL: ${rawUrl}`);
  const cacheMs = (opts.cacheDays ?? 30) * 86400_000;

  const [hit] = await db.select().from(crawlCache)
    .where(and(eq(crawlCache.organizationId, ctx.orgId), eq(crawlCache.kind, "site"), eq(crawlCache.key, domain))).limit(1);
  if (hit && !opts.force && Date.now() - hit.fetchedAt.getTime() < cacheMs) return { ...(hit.data as unknown as SiteSnapshot), cached: true };

  const home = await fetchPage(ctx, url);
  const fetchedAt = new Date().toISOString();
  const base: SiteSnapshot = {
    domain, requestedUrl: url, finalUrl: home.finalUrl, reachable: home.ok && home.html.length > 0, status: home.status, error: home.error, blockedBy: home.blockedBy, via: home.via, jsRendered: Boolean(home.jsRendered),
    https: { served: home.finalUrl.startsWith("https://"), httpRedirects: null, hsts: Boolean(home.headers["strict-transport-security"]) },
    timing: { ttfbMs: home.ttfbMs, totalMs: home.totalMs, htmlBytes: home.bytes },
    compression: home.headers["content-encoding"] ?? null,
    robots: { exists: false, status: 0, blocksAll: false, sitemapRefs: [], disallowsUs: home.blockedBy === "robots" },
    sitemap: { exists: false, url: null, urlCount: null },
    pages: [], brokenLinks: [], linksChecked: 0, wwwConsistent: null, contentHash: "", fetchedAt,
  };
  if (!base.reachable) {
    // Unreachable results are cached briefly so a temporary outage doesn't stick for 30 days.
    await saveCache(ctx, domain, { ...base, contentHash: sha256(`${home.status}:${home.error ?? ""}`) }, hit?.id);
    return base;
  }

  const origin = new URL(home.finalUrl).origin;
  const homeSignals = extractPage(home.html, home.finalUrl, home.status);
  homeSignals.kind = "home";

  const [robots, httpCheck, wwwCheck] = await Promise.all([
    getRobots(origin),
    base.https.served ? checkLink(`http://${new URL(home.finalUrl).hostname}/`).then(async (r) => {
      try {
        const res = await fetch(`http://${new URL(home.finalUrl).hostname}/`, { method: "HEAD", redirect: "manual", headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000) });
        return res.status >= 300 && res.status < 400 && (res.headers.get("location") ?? "").startsWith("https://");
      } catch { return r.status === 0 ? null : false; }
    }) : Promise.resolve(false),
    (async () => {
      const host = new URL(home.finalUrl).hostname;
      const alt = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
      try {
        const res = await fetch(`https://${alt}/`, { method: "HEAD", redirect: "follow", headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000) });
        return new URL(res.url).hostname === host;
      } catch { return null; }
    })(),
  ]);
  base.https.httpRedirects = httpCheck;
  base.wwwConsistent = wwwCheck;
  const sitemapRefs = robots.robots?.getSitemaps() ?? [];
  base.robots = {
    exists: Boolean(robots.raw), status: robots.status, sitemapRefs,
    blocksAll: robots.robots ? robots.robots.isAllowed(`${origin}/`, "Googlebot") === false : false,
    disallowsUs: false,
  };

  const targets = pickPages(homeSignals, opts.maxPages ?? 6);
  const [sitemap, ...subPages] = await Promise.all([
    fetchSitemap(origin, sitemapRefs),
    ...targets.map(async (href) => {
      // Sites that refuse plain HTTP clients need rendering for their sub-pages too; others never pay for it.
      const r = await fetchPage(ctx, href, { allowRender: home.via === "firecrawl" });
      return r.ok && r.html ? extractPage(r.html, r.finalUrl, r.status) : null;
    }),
  ]);
  base.sitemap = sitemap;
  base.pages = [homeSignals, ...subPages.filter((p): p is PageSignals => p !== null)];

  const crawled = new Set(base.pages.map((p) => p.url));
  const toCheck = homeSignals.internalLinks.map((l) => l.href).filter((h) => !crawled.has(h)).slice(0, opts.linkSample ?? 12);
  const checks = await Promise.all(toCheck.map(checkLink));
  base.linksChecked = checks.length;
  base.brokenLinks = checks.filter((c) => c.status === 404 || c.status === 410 || c.status >= 500);

  base.contentHash = sha256(base.pages.map((p) => `${p.url}|${p.title}|${p.wordCount}|${p.h1.join("/")}|${p.schemaTypes.join(",")}`).join("\n"));
  await saveCache(ctx, domain, base, hit?.id);
  return base;
}

async function saveCache(ctx: Ctx, domain: string, snap: SiteSnapshot, existingId?: string) {
  const data = snap as unknown as Record<string, unknown>;
  // Failed crawls are back-dated so they expire after ~1 day instead of the full window.
  const fetchedAt = snap.reachable ? new Date() : new Date(Date.now() - 29 * 86400_000);
  if (existingId) await db.update(crawlCache).set({ data, contentHash: snap.contentHash, fetchedAt }).where(eq(crawlCache.id, existingId));
  else await db.insert(crawlCache).values({ organizationId: ctx.orgId, domain, kind: "site", key: domain, data, contentHash: snap.contentHash, fetchedAt }).onConflictDoNothing();
}

export const pageOfKind = (snap: SiteSnapshot, kind: string) => snap.pages.find((p) => p.kind === kind);
export const homeOf = (snap: SiteSnapshot) => snap.pages[0];

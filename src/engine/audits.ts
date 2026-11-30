import { clamp } from "@/lib/utils";
import { industryByKey, type WebsiteStatus } from "@/lib/constants";
import type { DataStatus } from "@/lib/integrations";
import type { BacklinkData, PsiResult, SearchResult } from "@/integrations/providers";
import { homeOf, type SiteSnapshot } from "./crawl";
import { normalizeName, normalizePhone, type PageSignals } from "./extract";

export type Severity = "critical" | "high" | "medium" | "low";
export type CheckStatus = "pass" | "warn" | "fail" | "unavailable" | "not_tested";

export interface Check {
  id: string;
  area: string;
  label: string;
  status: CheckStatus;
  severity: Severity;
  evidence: string;
  recommendation?: string;
  impact?: string;
  data: DataStatus;
}

export interface BizFacts {
  name: string;
  city: string | null;
  state: string | null;
  industry: string | null;
  phone: string | null;
  address: string | null;
  gbp: Record<string, unknown> | null;
  domain: string | null;
}

const W: Record<Severity, number> = { critical: 5, high: 3, medium: 2, low: 1 };

export function scoreChecks(checks: Check[], area?: string): number | null {
  const list = checks.filter((c) => (!area || c.area === area) && (c.status === "pass" || c.status === "warn" || c.status === "fail"));
  if (!list.length) return null;
  const total = list.reduce((s, c) => s + W[c.severity], 0);
  const got = list.reduce((s, c) => s + W[c.severity] * (c.status === "pass" ? 1 : c.status === "warn" ? 0.5 : 0), 0);
  return clamp((got / total) * 100);
}

export const issuesOf = (checks: Check[]) => checks.filter((c) => c.status === "fail" || c.status === "warn")
  .sort((a, b) => W[b.severity] - W[a.severity] || (a.status === "fail" ? -1 : 1));

type Mk = (id: string, area: string, label: string, severity: Severity, status: CheckStatus, evidence: string, recommendation?: string, impact?: string, data?: DataStatus) => void;
function builder(defaultData: DataStatus): { checks: Check[]; mk: Mk } {
  const checks: Check[] = [];
  const mk: Mk = (id, area, label, severity, status, evidence, recommendation, impact, data) =>
    checks.push({ id, area, label, severity, status, evidence, recommendation: status === "pass" ? undefined : recommendation, impact: status === "pass" ? undefined : impact, data: data ?? (status === "unavailable" || status === "not_tested" ? "unavailable" : defaultData) });
  return { checks, mk };
}
const yn = (cond: boolean, warn = false): CheckStatus => (cond ? "pass" : warn ? "warn" : "fail");
const all = (snap: SiteSnapshot) => snap.pages;
const anyPage = (snap: SiteSnapshot, fn: (p: PageSignals) => boolean) => snap.pages.some(fn);
const kinds = (snap: SiteSnapshot) => new Set([...snap.pages.map((p) => p.kind), ...homeOf(snap).internalLinks.map((l) => classify(l.href, l.text))]);
function classify(href: string, text: string): string {
  let path = "";
  try { path = new URL(href).pathname; } catch { return "other"; }
  const p = `${path} ${text}`.toLowerCase();
  if (/contact/.test(p)) return "contact";
  if (/faq|frequently/.test(p)) return "faq";
  if (/about|our-story|team/.test(p)) return "about";
  if (/blog|news|articles|resources/.test(p)) return "blog";
  if (/service-area|areas-we-serve|locations?/.test(p)) return "location";
  if (/service|treatments?|practice-areas?|repair|install|replacement|residential|commercial/.test(p)) return "services";
  if (/review|testimonial/.test(p)) return "reviews";
  return "other";
}

// ═════════════════════════ Website audit ═════════════════════════
export interface WebsiteAuditResult {
  score: number;
  category: WebsiteStatus;
  areaScores: Record<string, number | null>;
  checks: Check[];
  facts: { platform: string | null; pagesAnalyzed: number; via: string; cached: boolean; finalUrl: string; copyrightYear: number | null; wordCountHome: number; ctas: string[]; phones: string[]; emails: string[]; social: Record<string, string> };
}

export function auditWebsite(snap: SiteSnapshot, psi: { status: string; data: PsiResult | null; reason?: string }): WebsiteAuditResult {
  const dataStatus: DataStatus = snap.cached ? "cached" : "live";
  const { checks, mk } = builder(dataStatus);
  const home = homeOf(snap);
  const year = new Date().getFullYear();
  const k = kinds(snap);

  // Design & technology
  mk("design.outdated_markup", "Design", "Modern markup", "high", yn(home.tech.outdatedMarkup.length === 0, home.tech.outdatedMarkup.length === 1),
    home.tech.outdatedMarkup.length ? `Legacy patterns found: ${home.tech.outdatedMarkup.join(", ")}.` : "No legacy HTML patterns detected.",
    "Rebuild the front end on a modern, responsive foundation.", "Dated markup usually signals a site that has not been redesigned in years and renders poorly on phones.");
  const cy = home.tech.copyrightYear ?? null;
  mk("design.copyright", "Design", "Site appears maintained", "medium", cy == null ? "unavailable" : yn(cy >= year - 1, cy >= year - 3),
    cy == null ? "No copyright year found in the footer." : `Footer copyright year: ${cy}.`, "Update the site and keep visible dates current.", "A stale copyright year tells visitors the business may not be active.");
  mk("design.favicon", "Design", "Favicon present", "low", yn(home.hasFavicon), home.hasFavicon ? "Favicon declared." : "No favicon link found.", "Add a favicon for brand recognition in tabs and search results.");
  mk("design.og", "Design", "Social sharing preview", "low", yn(Boolean(home.og.title && home.og.image), Boolean(home.og.title)), home.og.image ? "Open Graph title and image set." : "Open Graph tags missing or incomplete.", "Add Open Graph title, description and image.");

  // Mobile
  const vp = home.viewport ?? "";
  mk("mobile.viewport", "Mobile", "Mobile viewport configured", "critical", yn(/width\s*=\s*device-width/i.test(vp)), vp ? `viewport: ${vp}` : "No viewport meta tag — the page will not scale on phones.",
    "Add a responsive viewport and make layouts fluid.", "Most local searches happen on phones; a non-responsive site loses those visitors.");
  mk("mobile.tap_to_call", "Mobile", "Tap-to-call phone link", "medium", yn(home.telLinks.length > 0, home.phones.length > 0), home.telLinks.length ? `${home.telLinks.length} tel: link(s).` : home.phones.length ? "Phone number shown as plain text only." : "No phone number found on the homepage.",
    "Make the phone number a tap-to-call link in the header.", "Mobile visitors expect to call with one tap.");

  // Performance
  if (psi.data?.performance != null) {
    mk("perf.lighthouse", "Performance", "Mobile performance score", "high", yn(psi.data.performance >= 70, psi.data.performance >= 45), `Lighthouse mobile performance: ${psi.data.performance}/100.`, "Compress images, defer scripts and cut unused code.", "Slow pages lose visitors before they see the offer.", psi.status as DataStatus);
    if (psi.data.lcpMs != null) mk("perf.lcp", "Performance", "Largest Contentful Paint", "high", yn(psi.data.lcpMs <= 2500, psi.data.lcpMs <= 4000), `LCP ${(psi.data.lcpMs / 1000).toFixed(1)}s (lab, mobile).`, "Optimise the hero image and server response.", undefined, psi.status as DataStatus);
  } else {
    mk("perf.lighthouse", "Performance", "Mobile performance score / Core Web Vitals", "high", "unavailable", psi.reason ?? "PageSpeed data unavailable.");
  }
  if (snap.timing.ttfbMs != null) mk("perf.ttfb", "Performance", "Server response time", "medium", yn(snap.timing.ttfbMs < 800, snap.timing.ttfbMs < 1800), `Measured response time ${snap.timing.ttfbMs} ms (single request from our server).`, "Improve hosting, caching or add a CDN.");
  mk("perf.page_weight", "Performance", "HTML size", "low", yn(home.htmlBytes < 300_000, home.htmlBytes < 800_000), `Homepage HTML is ${Math.round(home.htmlBytes / 1024)} KB.`, "Reduce inline code and page-builder bloat.");
  mk("perf.render_blocking", "Performance", "Render-blocking scripts", "medium", yn(home.renderBlockingScripts <= 3, home.renderBlockingScripts <= 8), `${home.renderBlockingScripts} blocking script(s) in <head>; ${home.scripts} external scripts in total.`, "Defer or async non-critical scripts.");
  mk("perf.images", "Performance", "Image loading", "low", home.images.total === 0 ? "unavailable" : yn(home.images.lazy / home.images.total >= 0.3 || home.images.total <= 4, true), `${home.images.lazy}/${home.images.total} images lazy-loaded.`, "Lazy-load below-the-fold images and serve modern formats.");

  // Security
  mk("sec.https", "Security", "HTTPS", "critical", yn(snap.https.served), snap.https.served ? "Site is served over HTTPS." : "Site is served over insecure HTTP.", "Install an SSL certificate and force HTTPS.", "Browsers flag HTTP sites as “Not secure”, which costs trust and rankings.");
  if (snap.https.served) mk("sec.redirect", "Security", "HTTP redirects to HTTPS", "medium", snap.https.httpRedirects == null ? "unavailable" : yn(snap.https.httpRedirects), snap.https.httpRedirects == null ? "Could not test the HTTP version." : snap.https.httpRedirects ? "HTTP requests redirect to HTTPS." : "HTTP version does not redirect to HTTPS.", "301-redirect all HTTP URLs to HTTPS.");
  if (home.mixedContent > 0) mk("sec.mixed", "Security", "Mixed content", "medium", "fail", `${home.mixedContent} insecure (http://) resource(s) on an HTTPS page.`, "Serve every asset over HTTPS.");

  // Navigation & UX
  mk("ux.broken_links", "Navigation & UX", "Broken internal links", "high", snap.linksChecked === 0 ? "unavailable" : yn(snap.brokenLinks.length === 0, snap.brokenLinks.length <= 1),
    snap.linksChecked === 0 ? "No internal links available to test." : snap.brokenLinks.length ? `${snap.brokenLinks.length} of ${snap.linksChecked} sampled links are broken: ${snap.brokenLinks.slice(0, 3).map((b) => `${b.url} (${b.status})`).join("; ")}` : `${snap.linksChecked} sampled internal links all resolve.`,
    "Fix or redirect broken URLs.", "Broken links frustrate visitors and waste crawl budget.");
  mk("ux.nav_depth", "Navigation & UX", "Navigation breadth", "medium", yn(home.internalLinks.length >= 8, home.internalLinks.length >= 4), `${home.internalLinks.length} internal links on the homepage.`, "Add clear navigation to services, about and contact pages.");
  const missing = ["contact", "about", "services"].filter((x) => !k.has(x));
  mk("ux.core_pages", "Navigation & UX", "Core pages exist", "high", yn(missing.length === 0, missing.length === 1), missing.length ? `No ${missing.join(" / ")} page found in the navigation.` : "Contact, about and services pages are present.", "Create dedicated contact, about and service pages.", "Missing pages leave buyers' basic questions unanswered.");

  // Conversion
  mk("cro.cta", "Conversion", "Clear call to action", "high", yn(home.ctas.length >= 2, home.ctas.length === 1), home.ctas.length >= 2 ? `CTAs found: ${home.ctas.slice(0, 4).join(", ")}.` : home.ctas.length === 1 ? `Only one call to action on the homepage (“${home.ctas[0]}”).` : "No clear call-to-action button or link on the homepage.", "Add a prominent primary CTA above the fold (e.g. “Get a free estimate”).", "Without a clear next step, interested visitors leave without contacting the business.");
  const anyForm = anyPage(snap, (p) => p.hasContactForm);
  mk("cro.form", "Conversion", "Lead capture form", "high", yn(anyForm), anyForm ? "A contact/lead form was found." : `No lead capture form found on ${snap.pages.length} analysed page(s).`, "Add a short quote/contact form on the homepage and contact page.", "Visitors who prefer not to call have no way to enquire.");
  mk("cro.phone_visible", "Conversion", "Phone number visible", "medium", yn(home.phones.length > 0), home.phones.length ? "Phone number shown on the homepage." : "No phone number on the homepage.", "Show the phone number in the header.");

  // Content
  mk("content.depth", "Content", "Homepage content depth", "medium", yn(home.wordCount >= 400, home.wordCount >= 180), `Homepage has about ${home.wordCount} words of visible text.`, "Expand the homepage with service, area and proof content.", "Thin pages give search engines and buyers little to work with.");
  mk("content.h1", "Content", "Clear headline", "medium", yn(home.h1.length >= 1 && home.h1[0].length > 8), home.h1.length ? `H1: “${home.h1[0].slice(0, 90)}”` : "No H1 headline on the homepage.", "Add one descriptive H1 stating what the business does and where.");
  mk("content.blog", "Content", "Ongoing content", "low", yn(k.has("blog"), true), k.has("blog") ? "Blog/resources section linked." : "No blog or resources section found.", "Publish helpful articles answering customer questions.");

  // Trust
  const t = all(snap).reduce((acc, p) => ({ testimonials: acc.testimonials || p.trust.testimonials, reviews: acc.reviews || p.trust.reviewsMentioned, licensed: acc.licensed || p.trust.licensed, years: acc.years || p.trust.yearsInBusiness, awards: acc.awards || p.trust.awards, privacy: acc.privacy || p.trust.privacyPolicy }), { testimonials: false, reviews: false, licensed: false, years: false, awards: false, privacy: false });
  mk("trust.reviews", "Trust", "Reviews or testimonials shown", "high", yn(t.testimonials || t.reviews), t.testimonials || t.reviews ? "Testimonials or review ratings referenced on site." : "No testimonials or review ratings found on analysed pages.", "Showcase customer reviews near calls to action.", "Social proof is one of the strongest conversion drivers for local services.");
  mk("trust.credentials", "Trust", "Credentials / experience", "medium", yn(t.licensed || t.years || t.awards, false), [t.licensed && "licensing/insurance", t.years && "years in business", t.awards && "awards/affiliations"].filter(Boolean).join(", ") || "No licensing, experience or award statements found.", "State licences, insurance, years in business and affiliations.");
  mk("trust.privacy", "Trust", "Privacy policy", "low", yn(t.privacy), t.privacy ? "Privacy policy linked." : "No privacy policy link found.", "Add a privacy policy page.");

  const areas = ["Design", "Mobile", "Performance", "Security", "Navigation & UX", "Conversion", "Content", "Trust"];
  const areaScores = Object.fromEntries(areas.map((a) => [a, scoreChecks(checks, a)]));
  const score = scoreChecks(checks) ?? 0;

  const design = Math.min(areaScores["Design"] ?? 100, areaScores["Mobile"] ?? 100);
  const redesign = home.tech.outdatedMarkup.length >= 2 || !/device-width/i.test(vp) || (cy != null && cy <= year - 4) || (design < 50 && (areaScores["Conversion"] ?? 100) < 50) || score < 45;
  const technical = !snap.https.served || snap.brokenLinks.length >= 2 || (psi.data?.performance != null && psi.data.performance < 35) || (snap.timing.ttfbMs ?? 0) > 4000 || snap.jsRendered;
  const category: WebsiteStatus = redesign ? "needs_redesign" : technical ? "technical_issues" : score >= 78 ? "strong" : "needs_seo";

  return {
    score, category, areaScores, checks,
    facts: {
      platform: home.tech.platform ?? null, pagesAnalyzed: snap.pages.length, via: snap.via, cached: Boolean(snap.cached), finalUrl: snap.finalUrl, copyrightYear: cy, wordCountHome: home.wordCount,
      ctas: home.ctas, phones: [...new Set(all(snap).flatMap((p) => p.phones))], emails: [...new Set(all(snap).flatMap((p) => p.emails))],
      social: Object.assign({}, ...all(snap).map((p) => p.social).reverse()),
    },
  };
}

// ═════════════════════════ SEO audit ═════════════════════════
export interface KeywordIdea { keyword: string; intent: string; kind: "targeted" | "opportunity" }
export interface SeoAuditResult {
  score: number;
  technicalScore: number | null;
  onPageScore: number | null;
  localScore: number | null;
  offPageScore: number | null;
  checks: Check[];
  keywords: KeywordIdea[];
  complexity: "low" | "medium" | "high";
  contentGaps: string[];
  searchPosition: { query: string; position: number | null; status: DataStatus } | null;
}

export function keywordIdeas(biz: BizFacts, snap: SiteSnapshot | null): KeywordIdea[] {
  const ind = biz.industry ? industryByKey(biz.industry) : null;
  const term = ind?.search ?? biz.industry?.replace(/_/g, " ");
  if (!term || !biz.city) return [];
  const city = biz.city, st = biz.state ?? "";
  const hay = snap ? snap.pages.map((p) => `${p.title ?? ""} ${p.h1.join(" ")} ${p.h2.join(" ")}`).join(" ").toLowerCase() : "";
  const ideas: Array<[string, string]> = [
    [`${term} ${city}`, "commercial"], [`${term} ${city} ${st}`.trim(), "commercial"], [`best ${term} in ${city}`, "commercial"],
    [`${term} near me`, "transactional"], [`${term} cost ${city}`, "commercial investigation"], [`emergency ${term} ${city}`, "transactional"],
    [`affordable ${term} ${city}`, "commercial"], [`how to choose a ${term} in ${city}`, "informational"], [`${term} reviews ${city}`, "commercial investigation"],
  ];
  return ideas.map(([keyword, intent]) => {
    const core = keyword.toLowerCase().replace(/\b(best|in|near me|cost|emergency|affordable|how to choose a|reviews)\b/g, "").replace(/\s+/g, " ").trim().split(" ");
    const targeted = Boolean(hay) && core.every((w) => hay.includes(w)) && /best|cost|emergency|affordable|reviews|how/.test(keyword) === false;
    return { keyword, intent, kind: targeted ? "targeted" : "opportunity" };
  });
}

export function auditSeo(input: { biz: BizFacts; snap: SiteSnapshot; psi: { status: string; data: PsiResult | null; reason?: string }; backlinks: { status: string; data: BacklinkData | null; reason?: string }; ranking: { query: string; results: SearchResult[]; status: DataStatus; reason?: string } | null }): SeoAuditResult {
  const { biz, snap, psi, backlinks, ranking } = input;
  const dataStatus: DataStatus = snap.cached ? "cached" : "live";
  const { checks, mk } = builder(dataStatus);
  const home = homeOf(snap);
  const pages = snap.pages;
  const k = kinds(snap);
  const ind = biz.industry ? industryByKey(biz.industry) : null;
  const termWords = (ind?.search ?? biz.industry ?? "").toLowerCase().split(/[\s_]+/).filter((w) => w.length > 3 && w !== "company" && w !== "firm" && w !== "shop");
  const city = (biz.city ?? "").toLowerCase();
  const has = (s: string | null | undefined, w: string) => Boolean(s && w && s.toLowerCase().includes(w));
  const hasTerm = (s: string | null | undefined) => termWords.some((w) => has(s, w.replace(/(ing|ers?|s)$/, "")));

  // ── Technical
  const T = "Technical SEO";
  const noindex = pages.filter((p) => /noindex/.test(p.metaRobots ?? ""));
  mk("tech.indexable", T, "Indexability", "critical", yn(!snap.robots.blocksAll && !/noindex/.test(home.metaRobots ?? "")), snap.robots.blocksAll ? "robots.txt disallows the whole site for Googlebot." : /noindex/.test(home.metaRobots ?? "") ? "Homepage carries a noindex directive." : "Homepage is indexable.", "Remove the blocking directive so search engines can index the site.", "A blocked site cannot appear in search results at all.");
  mk("tech.meta_robots", T, "Meta robots", "high", yn(noindex.length === 0), noindex.length ? `noindex on: ${noindex.map((p) => new URL(p.url).pathname).join(", ")}` : "No unintended noindex directives on analysed pages.", "Remove noindex from pages that should rank.");
  mk("tech.robots_txt", T, "robots.txt", "low", yn(snap.robots.exists, true), snap.robots.exists ? "robots.txt found." : `No valid robots.txt (HTTP ${snap.robots.status || "error"}).`, "Publish a robots.txt that references the XML sitemap.");
  mk("tech.sitemap", T, "XML sitemap", "medium", yn(snap.sitemap.exists), snap.sitemap.exists ? `Sitemap at ${snap.sitemap.url} (${snap.sitemap.urlCount} URLs listed).` : "No XML sitemap found at standard locations or in robots.txt.", "Generate an XML sitemap and submit it in Search Console.", "Sitemaps help search engines discover every page.");
  const noCanon = pages.filter((p) => !p.canonical);
  mk("tech.canonical", T, "Canonical tags", "medium", yn(noCanon.length === 0, noCanon.length < pages.length), noCanon.length ? `${noCanon.length} of ${pages.length} pages have no canonical tag.` : "All analysed pages declare a canonical URL.", "Add self-referencing canonical tags.");
  mk("tech.redirects", T, "Redirects & host consistency", "medium", snap.wwwConsistent == null && snap.https.httpRedirects == null ? "unavailable" : yn(snap.wwwConsistent !== false && snap.https.httpRedirects !== false), [snap.https.httpRedirects === false && "HTTP does not redirect to HTTPS", snap.wwwConsistent === false && "www and non-www versions do not resolve to one host"].filter(Boolean).join("; ") || "HTTP→HTTPS and www/non-www resolve to a single version.", "301-redirect all variants to one canonical host.", "Split versions dilute link equity and can cause duplicate content.");
  mk("tech.crawlability", T, "Crawlability (internal links)", "medium", yn(home.internalLinks.length >= 5, home.internalLinks.length > 0), `${home.internalLinks.length} crawlable internal links from the homepage.`, "Link to every important page with plain HTML links.");
  mk("tech.broken", T, "Broken links", "high", snap.linksChecked === 0 ? "unavailable" : yn(snap.brokenLinks.length === 0, snap.brokenLinks.length <= 1), snap.linksChecked ? `${snap.brokenLinks.length} broken of ${snap.linksChecked} sampled.` : "No links sampled.", "Fix or redirect broken URLs.");
  mk("tech.https", T, "HTTPS", "critical", yn(snap.https.served), snap.https.served ? "HTTPS enabled." : "No HTTPS.", "Install SSL and redirect to HTTPS.");
  if (psi.data?.performance != null) {
    mk("tech.speed", T, "Page speed (mobile)", "high", yn(psi.data.performance >= 70, psi.data.performance >= 45), `Lighthouse performance ${psi.data.performance}/100.`, "Improve Core Web Vitals.", undefined, psi.status as DataStatus);
    const f = psi.data.field;
    mk("tech.cwv", T, "Core Web Vitals (field data)", "high", f?.overall ? yn(f.overall === "FAST", f.overall === "AVERAGE") : "unavailable", f?.overall ? `Chrome UX Report: ${f.overall}${f.lcpMs ? `, LCP ${(f.lcpMs / 1000).toFixed(1)}s` : ""}${f.inpMs ? `, INP ${f.inpMs}ms` : ""}.` : "Not enough real-user traffic for Chrome UX Report field data.", "Address LCP, INP and CLS issues.", undefined, f?.overall ? (psi.status as DataStatus) : "unavailable");
  } else {
    mk("tech.speed", T, "Page speed (mobile)", "high", snap.timing.ttfbMs == null ? "unavailable" : yn(snap.timing.ttfbMs < 800, snap.timing.ttfbMs < 1800), snap.timing.ttfbMs == null ? "Not measured." : `Lighthouse unavailable; measured server response ${snap.timing.ttfbMs} ms.`, "Improve server response time.");
    mk("tech.cwv", T, "Core Web Vitals", "high", "unavailable", psi.reason ?? "PageSpeed Insights data unavailable.");
  }
  mk("tech.mobile", T, "Mobile usability", "critical", yn(/device-width/i.test(home.viewport ?? "")), home.viewport ? "Responsive viewport set." : "No responsive viewport.", "Make the site responsive.");
  const schemaAll = [...new Set(pages.flatMap((p) => p.schemaTypes))];
  mk("tech.schema", T, "Structured data", "high", yn(schemaAll.length >= 2, schemaAll.length === 1), schemaAll.length ? `Schema types found: ${schemaAll.slice(0, 8).join(", ")}.` : "No structured data (JSON-LD or microdata) on analysed pages.", "Add LocalBusiness, Service, FAQ and Review schema.", "Structured data powers rich results and helps AI systems understand the business.");
  const titles = pages.map((p) => p.title ?? "").filter(Boolean);
  const dupTitles = titles.length - new Set(titles).size;
  const descs = pages.map((p) => p.metaDescription ?? "").filter(Boolean);
  const dupDescs = descs.length - new Set(descs).size;
  mk("tech.duplicate", T, "Duplicate titles / descriptions", "medium", pages.length < 2 ? "unavailable" : yn(dupTitles === 0 && dupDescs === 0, dupTitles <= 1), pages.length < 2 ? "Only one page analysed." : `${dupTitles} duplicate title(s), ${dupDescs} duplicate description(s) across ${pages.length} pages.`, "Write a unique title and description for each page.");
  mk("tech.js_rendering", T, "JavaScript rendering", "medium", yn(!snap.jsRendered), !snap.jsRendered ? "Content is present in the initial HTML." : "Content only appeared after JavaScript rendering — crawlers that do not render JS will see an empty page.", "Server-render or pre-render key content.", "Some crawlers and AI bots do not execute JavaScript.");

  // ── On-page
  const O = "On-Page SEO";
  const title = home.title ?? "";
  mk("onpage.title", O, "Title tag", "high", !title ? "fail" : yn(title.length >= 25 && title.length <= 65, true), title ? `“${title}” (${title.length} chars).` : "Homepage has no title tag.", "Write a 50–60 character title with the main service and city.", "The title is the strongest on-page ranking signal and the headline in search results.");
  const noDesc = pages.filter((p) => !p.metaDescription);
  mk("onpage.meta_desc", O, "Meta descriptions", "medium", yn(noDesc.length === 0, Boolean(home.metaDescription)), noDesc.length ? `${noDesc.length} of ${pages.length} pages lack a meta description${home.metaDescription ? "" : " (including the homepage)"}.` : "All analysed pages have meta descriptions.", "Write compelling 140–160 character descriptions.");
  const h1Bad = pages.filter((p) => p.h1.length !== 1);
  mk("onpage.h1", O, "H1 headings", "medium", yn(h1Bad.length === 0, home.h1.length >= 1), h1Bad.length ? `${h1Bad.length} page(s) have ${home.h1.length === 0 ? "no" : "missing or multiple"} H1 headings.` : "Each analysed page has exactly one H1.", "Use one descriptive H1 per page.");
  mk("onpage.hierarchy", O, "H2/H3 hierarchy", "low", yn(home.h2.length >= 2, home.h2.length >= 1), `${home.h2.length} H2 and ${home.h3Count} H3 headings on the homepage.`, "Structure content with descriptive subheadings.");
  if (termWords.length) mk("onpage.keyword", O, "Keyword targeting", "high", yn(hasTerm(title) && hasTerm(home.h1[0]), hasTerm(title) || hasTerm(home.h1[0]) || hasTerm(home.metaDescription)), `Core service term (“${ind?.search ?? biz.industry}”) ${hasTerm(title) ? "appears" : "is missing"} in the title and ${hasTerm(home.h1[0]) ? "appears" : "is missing"} in the H1.`, "Target the primary service keyword in the title, H1 and opening copy.", "Pages that never name the service struggle to rank for it.");
  const servicePages = pages.filter((p) => p.kind === "services").length + homeOf(snap).internalLinks.filter((l) => classify(l.href, l.text) === "services").length;
  mk("onpage.intent", O, "Search intent coverage (service pages)", "high", yn(servicePages >= 3, servicePages >= 1), servicePages ? `${servicePages} service-related page link(s) found.` : "No dedicated service pages — every service competes on a single page.", "Create one page per core service matching how customers search.", "Dedicated service pages are how local businesses rank for specific commercial searches.");
  const avgWords = Math.round(pages.reduce((s, p) => s + p.wordCount, 0) / pages.length);
  mk("onpage.content", O, "Content quality (depth)", "medium", yn(avgWords >= 450, avgWords >= 220), `Average ${avgWords} words across ${pages.length} analysed pages.`, "Add specific, useful copy to thin pages.");
  mk("onpage.internal_links", O, "Internal linking", "low", yn(home.internalLinks.length >= 15, home.internalLinks.length >= 6), `${home.internalLinks.length} internal links on the homepage.`, "Cross-link services, locations and supporting articles.");
  const imgTotal = pages.reduce((s, p) => s + p.images.total, 0), imgNoAlt = pages.reduce((s, p) => s + p.images.missingAlt, 0);
  mk("onpage.alt", O, "Image alt attributes", "medium", imgTotal === 0 ? "unavailable" : yn(imgNoAlt / imgTotal <= 0.1, imgNoAlt / imgTotal <= 0.4), imgTotal ? `${imgNoAlt} of ${imgTotal} images are missing alt text.` : "No images found.", "Add descriptive alt text to every meaningful image.");
  const uglyUrls = home.internalLinks.filter((l) => /[?&](p|page_id|id)=\d+|\.(php|aspx?)\b|[A-Z]|_/.test(new URL(l.href).pathname + new URL(l.href).search)).length;
  mk("onpage.urls", O, "URL structure", "low", home.internalLinks.length === 0 ? "unavailable" : yn(uglyUrls / home.internalLinks.length < 0.15, uglyUrls / home.internalLinks.length < 0.5), `${uglyUrls} of ${home.internalLinks.length} internal URLs use parameters, file extensions, capitals or underscores.`, "Use short, lowercase, hyphenated URLs.");
  const contentGaps = [!k.has("services") && "Dedicated service pages", !k.has("location") && "Location / service-area pages", !k.has("faq") && "FAQ content", !k.has("blog") && "Blog or resource content", !k.has("about") && "About page", !k.has("reviews") && "Reviews / testimonials page"].filter((x): x is string => Boolean(x));
  mk("onpage.gaps", O, "Content gaps", "medium", yn(contentGaps.length <= 1, contentGaps.length <= 3), contentGaps.length ? `Missing: ${contentGaps.join(", ")}.` : "No major content gaps in site structure.", "Build the missing page types.");

  // ── Local
  const L = "Local SEO";
  const gbp = biz.gbp as { rating?: number | null; reviewCount?: number | null; hasHours?: boolean; placeId?: string } | null;
  if (gbp?.placeId) {
    mk("local.gbp", L, "Google Business Profile", "critical", yn(Boolean(gbp.hasHours) && (gbp.reviewCount ?? 0) > 0, true), `Profile found via Google Places${gbp.hasHours ? ", hours listed" : ", no opening hours"}.`, "Complete every GBP field: hours, services, photos, description.", "The Business Profile drives map-pack visibility.");
    mk("local.reviews", L, "Review visibility", "high", gbp.rating == null ? "fail" : yn((gbp.reviewCount ?? 0) >= 40 && (gbp.rating ?? 0) >= 4.3, (gbp.reviewCount ?? 0) >= 10), gbp.rating == null ? "No Google reviews yet." : `${gbp.rating}★ from ${gbp.reviewCount} Google reviews.`, "Run a consistent review-request process.", "Review count and rating strongly influence map rankings and click-through.");
  } else {
    mk("local.gbp", L, "Google Business Profile", "critical", "unavailable", "Not checked — requires the Google Places integration. No claim is made about this business's profile.");
    mk("local.reviews", L, "Review visibility (Google)", "high", "unavailable", "Google rating and review count unavailable without the Google Places integration.");
  }
  if (city) {
    mk("local.keyword", L, "Local keyword targeting", "high", yn(has(title, city) && (has(home.h1[0], city) || has(home.metaDescription, city)), has(title, city) || has(home.h1[0], city) || has(home.textSample, city)), `City name “${biz.city}” ${has(title, city) ? "is" : "is not"} in the title tag and ${has(home.h1[0], city) ? "is" : "is not"} in the H1.`, `Include “${biz.city}” in the title, H1 and copy.`, "Pages that do not name the city rarely rank for “service + city” searches.");
    const mentions = (pages.map((p) => p.textSample.toLowerCase()).join(" ").match(new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? []).length;
    mk("local.geo", L, "Geographic relevance", "medium", yn(mentions >= 4 || home.mapEmbed, mentions >= 1), `${mentions} mention(s) of ${biz.city} in sampled copy${home.mapEmbed ? "; map embedded" : ""}.`, "Reference neighbourhoods, service areas and local landmarks.");
  }
  mk("local.pages", L, "Location / service-area pages", "medium", yn(k.has("location"), true), k.has("location") ? "Location or service-area page found." : "No location or service-area pages.", "Create a page for each city or area served.");
  const sitePhones = new Set(pages.flatMap((p) => p.phones));
  const srcPhone = normalizePhone(biz.phone);
  const schemaPhone = normalizePhone(pages.find((p) => p.localBusiness?.telephone)?.localBusiness?.telephone);
  const napEvidence: string[] = [];
  let nap: CheckStatus = "pass";
  if (sitePhones.size === 0) { nap = "fail"; napEvidence.push("no phone number on the site"); }
  if (sitePhones.size > 2) { nap = "warn"; napEvidence.push(`${sitePhones.size} different phone numbers on the site`); }
  if (srcPhone && sitePhones.size && !sitePhones.has(srcPhone)) { nap = "fail"; napEvidence.push("the listing phone number does not match any number on the site"); }
  if (schemaPhone && sitePhones.size && !sitePhones.has(schemaPhone)) { nap = "warn"; napEvidence.push("schema phone differs from the visible number"); }
  const addrOnSite = pages.some((p) => /\b\d{2,5}\s+\w+(\s\w+){0,3}\s(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|hwy|highway|pkwy|parkway|ct|court|suite|ste)\b/i.test(p.textSample)) || pages.some((p) => p.localBusiness?.address);
  if (!addrOnSite) { nap = nap === "pass" ? "warn" : nap; napEvidence.push("no street address found on analysed pages"); }
  mk("local.nap", L, "NAP consistency (site vs. listing)", "high", nap, napEvidence.length ? `Checked site against discovery listing: ${napEvidence.join("; ")}.` : "Name, address and phone on the site are consistent with the listing data we hold.", "Use one exact name, address and phone everywhere.", "Inconsistent NAP data undermines local ranking trust.");
  const profiles = Object.keys(Object.assign({}, ...pages.map((p) => p.social)));
  mk("local.citations", L, "Local citations & profiles", "medium", yn(profiles.length >= 3, profiles.length >= 1), profiles.length ? `Site links to: ${profiles.join(", ")}. (Third-party citation databases not queried.)` : "No social or directory profiles linked from the site. (Third-party citation databases not queried.)", "Claim and link core profiles (Google, Facebook, Yelp, industry directories).");
  const lb = pages.find((p) => p.localBusiness)?.localBusiness;
  mk("local.schema", L, "LocalBusiness schema", "high", yn(Boolean(lb?.address && lb?.telephone), Boolean(lb)), lb ? `LocalBusiness schema present${lb.address ? "" : ", no address"}${lb.telephone ? "" : ", no phone"}${lb.openingHours ? "" : ", no hours"}${lb.geo ? "" : ", no geo"}.` : "No LocalBusiness schema.", "Add complete LocalBusiness JSON-LD (name, address, phone, hours, geo, sameAs).");
  let searchPosition: SeoAuditResult["searchPosition"] = null;
  if (ranking && ranking.status !== "unavailable" && biz.domain) {
    const pos = ranking.results.find((r) => r.domain === biz.domain)?.position ?? null;
    searchPosition = { query: ranking.query, position: pos, status: ranking.status };
    mk("local.competition", L, "Local search positioning", "high", yn(pos != null && pos <= 5, pos != null), pos != null ? `Ranks #${pos} for “${ranking.query}” in our web search sample (${ranking.results.length} results; not Google rank tracking).` : `Not in the top ${ranking.results.length} results for “${ranking.query}” in our web search sample (not Google rank tracking).`, "Build local relevance and authority for core commercial queries.", "Competitors above this business capture most of the search demand.", ranking.status);
  } else {
    mk("local.competition", L, "Local search positioning", "high", "unavailable", ranking?.reason ?? "No search provider connected.");
  }

  // ── Off-page
  const F = "Off-Page SEO";
  if (backlinks.data) {
    const b = backlinks.data;
    mk("off.authority", F, "Domain authority", "medium", b.domainRating == null ? "unavailable" : yn(b.domainRating >= 25, b.domainRating >= 10), `Ahrefs Domain Rating ${b.domainRating ?? "n/a"}.`, "Earn links from local organisations, suppliers and press.", "Authority is a core ranking factor in competitive markets.", "live");
    mk("off.refdomains", F, "Referring domains", "medium", b.referringDomains == null ? "unavailable" : yn(b.referringDomains >= 50, b.referringDomains >= 15), `${b.referringDomains ?? "n/a"} referring domains, ${b.backlinks ?? "n/a"} backlinks (Ahrefs).`, "Run a local link-building programme.", undefined, "live");
  } else {
    mk("off.authority", F, "Backlink profile & authority", "medium", "unavailable", backlinks.reason ?? "No backlink data provider connected.");
    mk("off.refdomains", F, "Referring domains & link quality", "medium", "unavailable", "Requires a backlink data provider (Ahrefs / Semrush / DataForSEO).");
  }

  const technicalScore = scoreChecks(checks, T), onPageScore = scoreChecks(checks, O), localScore = scoreChecks(checks, L), offPageScore = scoreChecks(checks, F);
  const parts: Array<[number | null, number]> = [[technicalScore, 0.3], [onPageScore, 0.3], [localScore, 0.3], [offPageScore, 0.1]];
  const avail = parts.filter(([s]) => s != null) as Array<[number, number]>;
  const score = clamp(avail.reduce((s, [v, w]) => s + v * w, 0) / (avail.reduce((s, [, w]) => s + w, 0) || 1));
  const issues = issuesOf(checks);
  const weight = issues.reduce((s, c) => s + W[c.severity], 0);
  return { score, technicalScore, onPageScore, localScore, offPageScore, checks, keywords: keywordIdeas(biz, snap), complexity: weight >= 45 ? "high" : weight >= 22 ? "medium" : "low", contentGaps, searchPosition };
}

// ═════════════════════════ AEO / GEO audit ═════════════════════════
export interface PlatformTest { platform: string; status: "tested" | "not_tested"; result?: string; query?: string; detail: string }
export interface AeoGeoResult {
  aeoScore: number;
  geoScore: number;
  score: number;
  checks: Check[];
  opportunities: Array<{ area: string; detail: string }>;
  platforms: PlatformTest[];
}

export function auditAeoGeo(input: { biz: BizFacts; snap: SiteSnapshot; brandMentions: { status: DataStatus; thirdPartyDomains: string[]; reason?: string } | null; ranking: { query: string; results: SearchResult[]; status: DataStatus } | null; aiTest?: PlatformTest | null }): AeoGeoResult {
  const { biz, snap, brandMentions, ranking, aiTest } = input;
  const { checks, mk } = builder(snap.cached ? "cached" : "live");
  const pages = snap.pages, home = homeOf(snap);
  const k = kinds(snap);
  const schemaAll = new Set(pages.flatMap((p) => p.schemaTypes));
  const lb = pages.find((p) => p.localBusiness)?.localBusiness;
  const q = pages.flatMap((p) => p.questionHeadings);
  const text = pages.map((p) => p.textSample).join(" ");
  const A = "AEO", G = "GEO";

  const entityBits = [Boolean(lb?.name), Boolean(lb?.address), Boolean(lb?.telephone), Boolean(lb?.sameAs?.length), home.textSample.toLowerCase().includes(normalizeName(biz.name).split(" ")[0] ?? "~")].filter(Boolean).length;
  mk("geo.entity", G, "1. Clear entity information", "critical", yn(entityBits >= 4, entityBits >= 2), lb ? `Organization/LocalBusiness schema ${lb.name ? "names the entity" : "lacks a name"}; address ${lb.address ? "present" : "missing"}, phone ${lb.telephone ? "present" : "missing"}, sameAs profile links: ${lb.sameAs?.length ?? 0}.` : "No machine-readable entity definition (Organization/LocalBusiness schema) on analysed pages.", "Publish complete Organization/LocalBusiness schema with sameAs links to official profiles.", "AI systems rely on unambiguous entity data to recognise and recommend a business.");
  mk("aeo.questions", A, "2. Answers common customer questions", "high", yn(q.length >= 5, q.length >= 2), q.length ? `${q.length} question-style heading(s), e.g. “${q[0].slice(0, 90)}”.` : "No question-style headings found on analysed pages.", "Add sections that answer the questions customers ask before buying (cost, timing, process, warranty).", "Answer engines quote pages that state the question and answer it directly.");
  const directAnswers = pages.filter((p) => p.questionHeadings.length >= 2 && p.wordCount > 300).length;
  mk("aeo.direct", A, "3. Content structured for direct answers", "high", yn(directAnswers >= 2 && home.h2.length >= 3, directAnswers >= 1 || home.h2.length >= 4), `${directAnswers} page(s) pair question headings with substantive answers; ${home.h2.length} descriptive H2 sections on the homepage.`, "Lead each section with a 40–60 word direct answer, then elaborate.");
  mk("aeo.faq", A, "4. FAQ content", "high", yn(pages.some((p) => p.hasFaqSection) && k.has("faq"), pages.some((p) => p.hasFaqSection) || k.has("faq")), k.has("faq") ? "FAQ page linked in navigation." : pages.some((p) => p.hasFaqSection) ? "FAQ-style section on a page but no dedicated FAQ page." : "No FAQ content found.", "Create a dedicated FAQ page plus service-specific FAQs.");
  const rich = ["FAQPage", "Service", "Review", "AggregateRating", "HowTo", "Article", "BlogPosting", "BreadcrumbList", "Product", "Offer"].filter((t) => schemaAll.has(t));
  mk("aeo.schema", A, "5. Relevant schema markup", "high", yn(rich.length >= 2 && Boolean(lb), rich.length >= 1 || Boolean(lb)), schemaAll.size ? `Schema present: ${[...schemaAll].slice(0, 8).join(", ")}. Answer-oriented types: ${rich.join(", ") || "none"}.` : "No schema markup.", "Implement FAQPage, Service and Review schema alongside LocalBusiness.");
  const t = pages.reduce((a, p) => ({ lic: a.lic || p.trust.licensed, yrs: a.yrs || p.trust.yearsInBusiness, aw: a.aw || p.trust.awards, team: a.team || p.trust.teamOrAbout, test: a.test || p.trust.testimonials }), { lic: false, yrs: false, aw: false, team: false, test: false });
  const eeat = [t.lic, t.yrs, t.aw, t.team, t.test, k.has("about")].filter(Boolean).length;
  mk("geo.expertise", G, "6. Demonstrated expertise and authority", "high", yn(eeat >= 5, eeat >= 3), `E-E-A-T signals found: ${[t.lic && "credentials", t.yrs && "experience", t.aw && "awards/affiliations", t.team && "team/owner info", t.test && "testimonials", k.has("about") && "about page"].filter(Boolean).join(", ") || "none"}.`, "Publish named experts, credentials, project evidence and first-hand experience.", "Generative engines prefer sources that demonstrate real expertise.");
  if (brandMentions && brandMentions.status !== "unavailable") {
    const sitePhones = new Set(pages.flatMap((p) => p.phones));
    mk("geo.consistency", G, "7. Consistent business information across the web", "medium", yn(brandMentions.thirdPartyDomains.length >= 4 && sitePhones.size <= 2, brandMentions.thirdPartyDomains.length >= 2), `Brand search surfaced ${brandMentions.thirdPartyDomains.length} third-party profile/listing domain(s)${brandMentions.thirdPartyDomains.length ? `: ${brandMentions.thirdPartyDomains.slice(0, 5).join(", ")}` : ""}. Field-level consistency of those listings was not verified.`, "Audit and align name, address, phone and description across all listings.", undefined, brandMentions.status);
    mk("geo.mentions", G, "10. Authoritative third-party mentions", "high", yn(brandMentions.thirdPartyDomains.length >= 6, brandMentions.thirdPartyDomains.length >= 3), `${brandMentions.thirdPartyDomains.length} distinct third-party domains mention the brand in a web search sample.`, "Earn mentions on local news, associations, supplier and review sites.", "AI answers draw heavily on third-party corroboration.", brandMentions.status);
  } else {
    mk("geo.consistency", G, "7. Consistent business information across the web", "medium", "unavailable", brandMentions?.reason ?? "Requires a web search provider.");
    mk("geo.mentions", G, "10. Authoritative third-party mentions", "high", "unavailable", brandMentions?.reason ?? "Requires a web search provider.");
  }
  const cityIn = Boolean(biz.city && text.toLowerCase().includes(biz.city.toLowerCase()));
  mk("geo.location_service", G, "8. Location and service information clearly defined", "high", yn(cityIn && k.has("services") && Boolean(lb?.address || home.mapEmbed), cityIn || k.has("services")), `City named in copy: ${cityIn ? "yes" : "no"}; service pages: ${k.has("services") ? "yes" : "no"}; address in schema or map: ${lb?.address || home.mapEmbed ? "yes" : "no"}.`, "State exactly which services are offered in which areas, in text and schema.");
  const citable = pages.filter((p) => p.wordCount >= 500 && p.h2.length >= 3).length;
  mk("geo.citable", G, "9. Content useful for AI retrieval and citation", "high", yn(citable >= 3 && !snap.jsRendered, citable >= 1), `${citable} of ${pages.length} analysed pages have substantial, well-sectioned content${snap.jsRendered ? "; content requires JavaScript to render, which many AI crawlers skip" : ""}.`, "Publish specific facts, figures, processes and comparisons that an AI can quote.");
  const svc = pages.filter((p) => p.kind === "services");
  const commercial = svc.filter((p) => /\b(cost|price|pricing|\$\d|free (estimate|quote|consultation)|financing|warranty|how long|process|what to expect)\b/i.test(p.textSample)).length;
  mk("aeo.commercial", A, "11. Service pages answer commercial queries", "high", svc.length === 0 ? "fail" : yn(commercial === svc.length, commercial > 0), svc.length ? `${commercial} of ${svc.length} analysed service page(s) address cost, process, timing or guarantees.` : "No service pages to evaluate.", "Cover pricing factors, process, timelines and guarantees on each service page.", "Commercial questions are exactly what buyers ask AI assistants.");
  const depth = (snap.sitemap.urlCount ?? home.internalLinks.length);
  mk("geo.depth", G, "12. Topical depth", "medium", yn(depth >= 40 && k.has("blog"), depth >= 15), `${snap.sitemap.urlCount != null ? `${snap.sitemap.urlCount} URLs in sitemap` : `${home.internalLinks.length} internal links (no sitemap)`}; blog/resources: ${k.has("blog") ? "yes" : "no"}.`, "Build topic clusters around each service with supporting articles.", "Topical authority makes a site the default source for its subject.");
  mk("aeo.conversational", A, "Conversational search readiness", "medium", yn(q.length >= 4 && /\b(you|your)\b/i.test(home.textSample), q.length >= 1), `${q.length} natural-language question(s) addressed; copy ${/\b(you|your)\b/i.test(home.textSample) ? "speaks" : "does not speak"} directly to the reader.`, "Write in the natural language customers use when asking assistants.");

  const aeoScore = scoreChecks(checks, A) ?? 0, geoScore = scoreChecks(checks, G) ?? 0;
  const failing = issuesOf(checks);
  const map: Array<[string, string[]]> = [
    ["Answer Engine Optimization", ["aeo.questions", "aeo.direct", "aeo.faq", "aeo.commercial"]], ["Generative Engine Optimization", ["geo.citable", "geo.mentions", "geo.expertise"]],
    ["Entity SEO", ["geo.entity", "geo.consistency"]], ["Semantic SEO", ["geo.depth", "geo.location_service"]], ["Structured data", ["aeo.schema"]],
    ["Conversational search", ["aeo.conversational"]], ["AI citation visibility", ["geo.citable", "geo.mentions"]], ["Topical authority", ["geo.depth"]],
  ];
  const opportunities = map.flatMap(([area, ids]) => {
    const hit = failing.filter((c) => ids.includes(c.id));
    return hit.length ? [{ area, detail: hit.map((c) => c.recommendation).filter(Boolean).slice(0, 2).join(" ") }] : [];
  });

  const notTested = (platform: string): PlatformTest => ({ platform, status: "not_tested", detail: "No documented test was run on this platform, so no claim is made about visibility there." });
  const platforms: PlatformTest[] = [];
  if (ranking && ranking.status !== "unavailable" && biz.domain) {
    const pos = ranking.results.find((r) => r.domain === biz.domain)?.position;
    platforms.push({ platform: "Web search index (Firecrawl)", status: "tested", query: ranking.query, result: pos ? `Listed at #${pos}` : "Not in sampled results", detail: `Sample of ${ranking.results.length} results. Indicates classic search retrievability, which AI engines build on.` });
  }
  if (aiTest) platforms.push(aiTest);
  else platforms.push(notTested("Claude (web search)"));
  platforms.push(notTested("Google AI Overviews"), notTested("Google AI Mode"), notTested("ChatGPT search"), notTested("Perplexity"), notTested("Bing Copilot"));

  return { aeoScore, geoScore, score: clamp((aeoScore + geoScore) / 2), checks, opportunities, platforms };
}

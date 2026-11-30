import * as cheerio from "cheerio";
import { SOCIAL_HOSTS } from "@/lib/constants";

export interface PageSignals {
  url: string;
  status: number;
  kind: string; // home | contact | about | services | location | faq | blog | other
  title: string | null;
  metaDescription: string | null;
  canonical: string | null;
  metaRobots: string | null;
  viewport: string | null;
  lang: string | null;
  h1: string[];
  h2: string[];
  h3Count: number;
  wordCount: number;
  textSample: string;
  images: { total: number; missingAlt: number; lazy: number; withDimensions: number };
  internalLinks: Array<{ href: string; text: string }>;
  externalLinkCount: number;
  telLinks: string[];
  mailtoLinks: string[];
  emails: string[];
  phones: string[];
  forms: number;
  hasContactForm: boolean;
  ctas: string[];
  schemaTypes: string[];
  localBusiness: { name?: string; telephone?: string; address?: string; sameAs?: string[]; rating?: number; reviewCount?: number; openingHours?: boolean; geo?: boolean } | null;
  og: { title?: string; description?: string; image?: string };
  social: Record<string, string>;
  scripts: number;
  renderBlockingScripts: number;
  stylesheets: number;
  inlineStyleAttrs: number;
  hasFavicon: boolean;
  hreflang: number;
  mixedContent: number;
  mapEmbed: boolean;
  questionHeadings: string[];
  hasFaqSection: boolean;
  tech: { generator?: string; platform?: string; jqueryVersion?: string; outdatedMarkup: string[]; copyrightYear?: number };
  trust: { testimonials: boolean; reviewsMentioned: boolean; licensed: boolean; yearsInBusiness: boolean; awards: boolean; guarantees: boolean; teamOrAbout: boolean; privacyPolicy: boolean };
  htmlBytes: number;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?[2-9]\d{2}[\s.-]?\d{4}\b/g;
const CTA_RE = /\b(get (a |your )?(free )?(quote|estimate|inspection|consultation)|free (quote|estimate|inspection|consultation)|request (a |an )?(quote|estimate|appointment|consultation|service)|book (now|online|an appointment|a call|a consultation)?|schedule (now|online|service|an appointment|a consultation|a visit)?|call (us|now|today)|contact us|get started|make an appointment|reserve|check availability|start now|talk to|speak (with|to)|get in touch)\b/i;
const JUNK_EMAIL = /(example\.|sentry|wixpress|\.png|\.jpg|\.gif|\.webp|\.svg|@2x|godaddy|domain\.com|email\.com|yourname|your@|name@|user@|test@|@sentry|schema\.org|w3\.org)/i;

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.replace(/\D/g, "");
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return ten.length === 10 ? ten : null;
}
export const formatPhone = (ten: string | null | undefined) => (ten && ten.length === 10 ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : ten ?? null);

export function classifyPath(pathname: string, text = ""): string {
  const p = `${pathname} ${text}`.toLowerCase();
  if (pathname === "/" || pathname === "") return "home";
  if (/contact|get-in-touch|reach-us/.test(p)) return "contact";
  if (/faq|frequently|questions/.test(p)) return "faq";
  if (/about|our-story|our-team|who-we-are|meet/.test(p)) return "about";
  if (/blog|news|articles|resources|insights/.test(p)) return "blog";
  if (/service-area|areas-we-serve|locations?|cities|near-me/.test(p)) return "location";
  if (/service|what-we-do|treatments?|practice-areas?|solutions|rooms|menu|repair|install|replacement|cleaning|residential|commercial/.test(p)) return "services";
  if (/review|testimonial/.test(p)) return "reviews";
  return "other";
}

function flattenLd(node: unknown, out: Array<Record<string, unknown>>) {
  if (Array.isArray(node)) node.forEach((n) => flattenLd(n, out));
  else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (o["@type"]) out.push(o);
    if (o["@graph"]) flattenLd(o["@graph"], out);
  }
}

export function extractPage(html: string, url: string, status = 200): PageSignals {
  const $ = cheerio.load(html);
  const base = new URL(url);
  const origin = base.hostname.replace(/^www\./, "");

  const ld: Array<Record<string, unknown>> = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try { flattenLd(JSON.parse($(el).contents().text()), ld); } catch { /* invalid JSON-LD is reported via missing types */ }
  });
  const schemaTypes = [...new Set(ld.flatMap((o) => (Array.isArray(o["@type"]) ? (o["@type"] as string[]) : [String(o["@type"])])))];
  $("[itemtype]").each((_, el) => {
    const t = ($(el).attr("itemtype") ?? "").split("/").pop();
    if (t && !schemaTypes.includes(t)) schemaTypes.push(t);
  });
  const lbNode = ld.find((o) => {
    const t = Array.isArray(o["@type"]) ? (o["@type"] as string[]).join(" ") : String(o["@type"]);
    return /LocalBusiness|Organization|Dentist|Attorney|LegalService|RoofingContractor|Plumber|Electrician|HVACBusiness|Hotel|LodgingBusiness|Restaurant|MedicalBusiness|HomeAndConstructionBusiness|ProfessionalService|AutoRepair|GeneralContractor|RealEstateAgent/i.test(t);
  });
  let localBusiness: PageSignals["localBusiness"] = null;
  if (lbNode) {
    const addr = lbNode.address as Record<string, string> | string | undefined;
    const agg = lbNode.aggregateRating as Record<string, unknown> | undefined;
    localBusiness = {
      name: typeof lbNode.name === "string" ? lbNode.name : undefined,
      telephone: typeof lbNode.telephone === "string" ? lbNode.telephone : undefined,
      address: typeof addr === "string" ? addr : addr ? [addr.streetAddress, addr.addressLocality, addr.addressRegion, addr.postalCode].filter(Boolean).join(", ") : undefined,
      sameAs: Array.isArray(lbNode.sameAs) ? (lbNode.sameAs as string[]) : typeof lbNode.sameAs === "string" ? [lbNode.sameAs] : undefined,
      rating: agg?.ratingValue != null ? Number(agg.ratingValue) : undefined,
      reviewCount: agg?.reviewCount != null ? Number(agg.reviewCount) : agg?.ratingCount != null ? Number(agg.ratingCount) : undefined,
      openingHours: Boolean(lbNode.openingHours || lbNode.openingHoursSpecification),
      geo: Boolean(lbNode.geo),
    };
  }

  const scripts = $("script[src]").length;
  const renderBlockingScripts = $("head script[src]").filter((_, el) => !$(el).attr("async") && !$(el).attr("defer") && $(el).attr("type") !== "module").length;
  const generator = $('meta[name="generator"]').attr("content") ?? undefined;
  const lower = html.toLowerCase();
  const platform =
    /wp-content|wp-includes/.test(lower) ? "WordPress" : /static\.wixstatic|wix\.com/.test(lower) ? "Wix" :
    /squarespace/.test(lower) ? "Squarespace" : /cdn\.shopify/.test(lower) ? "Shopify" : /webflow/.test(lower) ? "Webflow" :
    /godaddy|wsimg\.com/.test(lower) ? "GoDaddy Website Builder" : /weebly/.test(lower) ? "Weebly" : /duda|dudaone|multiscreensite/.test(lower) ? "Duda" :
    /hubspot/.test(lower) && /hs-scripts/.test(lower) ? "HubSpot CMS" : /__next/.test(lower) ? "Next.js" : generator?.split(" ")[0];
  const jq = lower.match(/jquery[.-/]v?(\d+\.\d+(?:\.\d+)?)/);

  const outdatedMarkup: string[] = [];
  if ($("font").length) outdatedMarkup.push("<font> tags");
  if ($("center").length) outdatedMarkup.push("<center> tags");
  if ($("marquee, blink").length) outdatedMarkup.push("<marquee>/<blink>");
  if ($("frameset, frame").length) outdatedMarkup.push("framesets");
  if ($("object[type*=flash], embed[src$='.swf']").length || /\.swf["']/.test(lower)) outdatedMarkup.push("Flash content");
  if ($("table table").length >= 2 && $("div").length < 25) outdatedMarkup.push("table-based layout");
  if ($("[bgcolor]").length) outdatedMarkup.push("bgcolor attributes");
  if (!/<!doctype html>/i.test(html.slice(0, 300))) outdatedMarkup.push("non-HTML5 doctype");
  if (jq && Number(jq[1].split(".")[0]) < 2) outdatedMarkup.push(`jQuery ${jq[1]}`);

  // Work on visible text only.
  const $body = cheerio.load(html);
  $body("script, style, noscript, svg, template, iframe").remove();
  const text = $body("body").text().replace(/\s+/g, " ").trim();
  const yearMatches = [...text.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)].map((m) => Number(m[1])).filter((y) => y > 1995 && y <= new Date().getFullYear() + 1);

  const internalLinks: PageSignals["internalLinks"] = [];
  const social: Record<string, string> = {};
  const telLinks: string[] = [], mailtoLinks: string[] = [];
  let externalLinkCount = 0;
  const seen = new Set<string>();
  $("a[href]").each((_, el) => {
    const href = ($(el).attr("href") ?? "").trim();
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
    if (href.startsWith("tel:")) { telLinks.push(href.slice(4)); return; }
    if (href.startsWith("mailto:")) { mailtoLinks.push(decodeURIComponent(href.slice(7).split("?")[0]).trim().toLowerCase()); return; }
    try {
      const u = new URL(href, base);
      if (!/^https?:$/.test(u.protocol)) return;
      const host = u.hostname.replace(/^www\./, "");
      if (host === origin) {
        u.hash = "";
        if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3)$/i.test(u.pathname)) return;
        if (!seen.has(u.href)) { seen.add(u.href); internalLinks.push({ href: u.href, text: $(el).text().replace(/\s+/g, " ").trim().slice(0, 80) }); }
      } else {
        externalLinkCount++;
        const key = Object.keys(SOCIAL_HOSTS).find((h) => host === h || host.endsWith(`.${h}`));
        if (key && !social[SOCIAL_HOSTS[key]] && u.pathname.length > 1 && !/sharer|share\?|intent\/tweet/.test(u.href)) social[SOCIAL_HOSTS[key]] = u.href;
      }
    } catch { /* malformed href */ }
  });

  const ctaSet = new Set<string>();
  $("a, button, input[type=submit]").each((_, el) => {
    const t = ($(el).text() || $(el).attr("value") || "").replace(/\s+/g, " ").trim();
    if (t && t.length < 60 && CTA_RE.test(t)) ctaSet.add(t);
  });

  const imgs = $("img");
  const emails = [...new Set([...mailtoLinks, ...(text.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase())])].filter((e) => !JUNK_EMAIL.test(e) && e.length < 80);
  const phones = [...new Set([...telLinks, ...(text.match(PHONE_RE) ?? [])].map(normalizePhone).filter((p): p is string => Boolean(p)))];
  const questionHeadings = $("h1, h2, h3, h4, summary, dt").map((_, el) => $(el).text().replace(/\s+/g, " ").trim()).get().filter((t) => t.endsWith("?") && t.length > 12 && t.length < 200);
  const forms = $("form");
  const hasContactForm = forms.filter((_, f) => $(f).find("textarea, input[type=email], input[name*=email i], input[type=tel], input[name*=phone i]").length > 0).length > 0
    || /gravity-?forms|wpforms|wpcf7|hs-form|typeform|jotform|formstack|calendly/.test(lower);

  return {
    url, status,
    kind: classifyPath(base.pathname),
    title: $("head title").first().text().replace(/\s+/g, " ").trim() || null,
    metaDescription: $('meta[name="description"]').attr("content")?.trim() || null,
    canonical: $('link[rel="canonical"]').attr("href")?.trim() || null,
    metaRobots: $('meta[name="robots"]').attr("content")?.trim().toLowerCase() || null,
    viewport: $('meta[name="viewport"]').attr("content")?.trim() || null,
    lang: $("html").attr("lang")?.trim() || null,
    h1: $("h1").map((_, el) => $(el).text().replace(/\s+/g, " ").trim()).get().filter(Boolean).slice(0, 8),
    h2: $("h2").map((_, el) => $(el).text().replace(/\s+/g, " ").trim()).get().filter(Boolean).slice(0, 30),
    h3Count: $("h3").length,
    wordCount: text ? text.split(" ").length : 0,
    textSample: text.slice(0, 3500),
    images: {
      total: imgs.length,
      missingAlt: imgs.filter((_, el) => !($(el).attr("alt") ?? "").trim()).length,
      lazy: imgs.filter((_, el) => $(el).attr("loading") === "lazy" || Boolean($(el).attr("data-src"))).length,
      withDimensions: imgs.filter((_, el) => Boolean($(el).attr("width") && $(el).attr("height"))).length,
    },
    internalLinks: internalLinks.slice(0, 250),
    externalLinkCount, telLinks, mailtoLinks, emails: emails.slice(0, 10), phones: phones.slice(0, 6),
    forms: forms.length, hasContactForm,
    ctas: [...ctaSet].slice(0, 12),
    schemaTypes,
    localBusiness,
    og: { title: $('meta[property="og:title"]').attr("content"), description: $('meta[property="og:description"]').attr("content"), image: $('meta[property="og:image"]').attr("content") },
    social,
    scripts, renderBlockingScripts,
    stylesheets: $('link[rel="stylesheet"]').length,
    inlineStyleAttrs: $("[style]").length,
    hasFavicon: $('link[rel~="icon"]').length > 0,
    hreflang: $('link[rel="alternate"][hreflang]').length,
    mixedContent: base.protocol === "https:" ? $('img[src^="http://"], script[src^="http://"], link[rel=stylesheet][href^="http://"]').length : 0,
    mapEmbed: $('iframe[src*="google.com/maps"], iframe[src*="maps.google"]').length > 0,
    questionHeadings: questionHeadings.slice(0, 20),
    hasFaqSection: schemaTypes.includes("FAQPage") || questionHeadings.length >= 3 || /frequently asked questions/i.test(text),
    tech: { generator, platform, jqueryVersion: jq?.[1], outdatedMarkup, copyrightYear: yearMatches.length ? Math.max(...yearMatches) : undefined },
    trust: {
      testimonials: /testimonial|what our (clients|customers|patients|guests) say|customer stories/i.test(text),
      reviewsMentioned: /\b(\d(\.\d)?\s*(stars?|\/\s*5)|google reviews?|5-star|five star|rated)\b/i.test(text),
      licensed: /\b(licensed|insured|bonded|certified|accredited|board[- ]certified|license\s*#)\b/i.test(text),
      yearsInBusiness: /\b(since (19|20)\d{2}|established (in )?(19|20)\d{2}|over \d+ years|\d+\+? years (of )?(experience|in business)|family[- ]owned)\b/i.test(text),
      awards: /\b(award|best of|top rated|a\+ rating|bbb|angi|super lawyers|preferred contractor|master elite)\b/i.test(text),
      guarantees: /\b(guarantee|warranty|satisfaction)\b/i.test(text),
      teamOrAbout: /\b(our team|meet (the|our)|about us|our story|founder|owner)\b/i.test(text),
      privacyPolicy: /privacy policy/i.test(text),
    },
    htmlBytes: Buffer.byteLength(html),
  };
}

export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(llc|inc|incorporated|corp|corporation|co|company|ltd|pllc|pc|pa|lp|llp|the|group|of)\b/g, " ")
    .replace(/\s+/g, " ").trim();
}

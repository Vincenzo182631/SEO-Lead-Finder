import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { integrations, usageRecords } from "@/db/schema";
import { decryptJson } from "./crypto";

export interface Ctx {
  orgId: string;
  campaignId?: string | null;
  leadId?: string | null;
  taskId?: string | null;
  agentKey?: string | null;
}

export interface ProviderMeta {
  key: string;
  name: string;
  category: "AI" | "Discovery" | "Research" | "SEO data" | "Email";
  description: string;
  envVar?: string;
  fields: Array<{ key: string; label: string; secret?: boolean; placeholder?: string }>;
  keyless?: boolean;
  docsUrl?: string;
  unlocks: string;
}

export const PROVIDERS: ProviderMeta[] = [
  { key: "anthropic", name: "Anthropic Claude", category: "AI", envVar: "ANTHROPIC_API_KEY",
    description: "Primary AI engine for all agents.", fields: [{ key: "apiKey", label: "API key", secret: true, placeholder: "sk-ant-…" }],
    docsUrl: "https://platform.claude.com/", unlocks: "AI analysis, multi-agent review, personalised emails, reply classification, command parsing. Without it agents use rule-based fallbacks and templates." },
  { key: "google_places", name: "Google Places API (New)", category: "Discovery", envVar: "GOOGLE_PLACES_API_KEY",
    description: "Authoritative business discovery.", fields: [{ key: "apiKey", label: "API key", secret: true }],
    docsUrl: "https://developers.google.com/maps/documentation/places/web-service/text-search", unlocks: "Businesses with and without websites, phone, address, rating, review count, business status." },
  { key: "firecrawl", name: "Firecrawl", category: "Research", envVar: "FIRECRAWL_API_KEY",
    description: "Web search + JavaScript rendering.", fields: [{ key: "apiKey", label: "API key", secret: true, placeholder: "fc-…" }],
    docsUrl: "https://firecrawl.dev", unlocks: "Web-search discovery, second-source website verification, search visibility checks, competitor identification, rendering of JS-only sites." },
  { key: "osm", name: "OpenStreetMap (Overpass)", category: "Discovery", keyless: true,
    description: "Open business data, no key required.", fields: [], docsUrl: "https://wiki.openstreetmap.org/wiki/Overpass_API",
    unlocks: "Free discovery source. Coverage varies by city; data is ODbL-licensed." },
  { key: "pagespeed", name: "Google PageSpeed Insights", category: "SEO data", envVar: "GOOGLE_PAGESPEED_API_KEY", keyless: true,
    description: "Lighthouse + Core Web Vitals.", fields: [{ key: "apiKey", label: "API key (recommended)", secret: true }],
    docsUrl: "https://developers.google.com/speed/docs/insights/v5/get-started", unlocks: "Performance score, LCP, CLS, INP field data. Keyless calls are heavily rate limited." },
  { key: "ahrefs", name: "Ahrefs API", category: "SEO data", envVar: "AHREFS_API_KEY",
    description: "Backlink and authority metrics.", fields: [{ key: "apiKey", label: "API token", secret: true }],
    docsUrl: "https://docs.ahrefs.com/", unlocks: "Domain Rating, referring domains, backlink counts for leads and competitors." },
  { key: "resend", name: "Resend", category: "Email", envVar: "RESEND_API_KEY",
    description: "Transactional email API.", fields: [{ key: "apiKey", label: "API key", secret: true, placeholder: "re_…" }],
    docsUrl: "https://resend.com", unlocks: "Sending through a verified domain. Add the sending identity under Email → Accounts." },
  { key: "google_oauth", name: "Google OAuth (Gmail API)", category: "Email", envVar: "GOOGLE_OAUTH_CLIENT_ID",
    description: "OAuth client used to connect Gmail mailboxes.",
    fields: [{ key: "clientId", label: "OAuth client ID" }, { key: "clientSecret", label: "OAuth client secret", secret: true }],
    docsUrl: "https://developers.google.com/gmail/api/quickstart", unlocks: "Gmail sending and reply detection with user consent (gmail.send + gmail.readonly scopes)." },
];

const ENV_EXTRA: Record<string, Record<string, string>> = {
  google_oauth: { clientId: "GOOGLE_OAUTH_CLIENT_ID", clientSecret: "GOOGLE_OAUTH_CLIENT_SECRET" },
};

/** Organization-level credentials first, then environment variables. */
export async function getCredentials(orgId: string, provider: string): Promise<Record<string, string> | null> {
  const [row] = await db.select().from(integrations)
    .where(and(eq(integrations.organizationId, orgId), eq(integrations.provider, provider))).limit(1);
  const stored = decryptJson<Record<string, string>>(row?.credentials);
  if (stored && Object.values(stored).some(Boolean)) return stored;
  const meta = PROVIDERS.find((p) => p.key === provider);
  const extra = ENV_EXTRA[provider];
  if (extra) {
    const out = Object.fromEntries(Object.entries(extra).map(([k, env]) => [k, process.env[env] ?? ""]));
    return Object.values(out).every(Boolean) ? out : null;
  }
  const v = meta?.envVar ? process.env[meta.envVar] : undefined;
  return v ? { apiKey: v } : null;
}

export async function getApiKey(orgId: string, provider: string): Promise<string | null> {
  return (await getCredentials(orgId, provider))?.apiKey ?? null;
}

/** Published list prices, used to *estimate* third-party spend. Anthropic spend is computed from real token counts. */
export const UNIT_COST_MICROS: Record<string, number> = {
  "google_places.text_search": 32_000,
  "firecrawl.scrape": 1_000,
  "firecrawl.search": 2_000,
  "pagespeed.run": 0,
  "ahrefs.domain_rating": 0,
  "osm.query": 0,
  "fetch.page": 0,
};

export async function recordUsage(ctx: Ctx, provider: string, operation: string, opts: { units?: number; costMicros?: number; estimated?: boolean } = {}) {
  const units = opts.units ?? 1;
  const costMicros = opts.costMicros ?? Math.round((UNIT_COST_MICROS[`${provider}.${operation}`] ?? 0) * units);
  await db.insert(usageRecords).values({
    organizationId: ctx.orgId, provider, operation, units, costMicros,
    estimated: opts.estimated ?? opts.costMicros == null,
    agentKey: ctx.agentKey ?? null, leadId: ctx.leadId ?? null, campaignId: ctx.campaignId ?? null, taskId: ctx.taskId ?? null,
  });
}

/** Marks every data point so the UI can distinguish live / cached / estimated / unavailable. */
export type DataStatus = "live" | "cached" | "estimated" | "unavailable" | "not_tested";
export interface Sourced<T> { value: T | null; status: DataStatus; source?: string; reason?: string; fetchedAt?: string }
export const live = <T>(value: T, source: string): Sourced<T> => ({ value, status: "live", source, fetchedAt: new Date().toISOString() });
export const unavailable = <T = never>(reason: string, source?: string): Sourced<T> => ({ value: null, status: "unavailable", reason, source });

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { emailAccounts, integrations } from "@/db/schema";
import { Card, CardBody, CardHeader, LinkButton, Notice, PageHeader, StatusBadge } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { integrationStatus } from "@/server/queries";
import { InboundWebhook, IntegrationCard } from "./integration-card";

export const metadata = { title: "Integrations" };
const ORDER = ["AI", "Discovery", "Research", "SEO data", "Email"];
const NOT_BUILT = [
  ["Google Search Console", "Requires the site owner's authorisation, so it applies to clients, not prospects. Not connected in this version."],
  ["Google Business Profile API", "Owner-authorised API for managing a profile. Public profile data (rating, reviews, hours) comes through Google Places instead."],
  ["Semrush / DataForSEO", "Backlink data is supported through Ahrefs. Keyword search volumes are reported as unavailable until a keyword data provider is added."],
];

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const canManage = can(user.role, "integrations.manage");
  const [items, accounts, [hook]] = await Promise.all([
    integrationStatus(user.orgId),
    db.select().from(emailAccounts).where(eq(emailAccounts.organizationId, user.orgId)),
    db.select().from(integrations).where(and(eq(integrations.organizationId, user.orgId), eq(integrations.provider, "inbound_webhook"))).limit(1),
  ]);
  const ai = items.find((i) => i.key === "anthropic")!;
  const discovery = items.filter((i) => ["google_places", "firecrawl"].includes(i.key) && i.status === "connected");
  return (
    <>
      <PageHeader title="Integrations" description="Connect the data and delivery services the agents use. Anything not connected is reported as unavailable in audits — it is never estimated or invented." />
      <div className="mb-6 space-y-3">
        {sp.error === "google_oauth_not_configured" ? <Notice tone="warning" title="Google OAuth client is not configured">Add the OAuth client ID and secret below before connecting a Gmail mailbox.</Notice> : null}
        {ai.status !== "connected" ? <Notice tone="warning" title="AI is not connected">Agents are running in rule-based mode: audits and scoring still work from measured data, but narrative analysis, multi-agent review and personalised emails use rules and templates. Connect Anthropic to enable them.</Notice> : null}
        {discovery.length === 0 ? <Notice tone="warning" title="No keyed discovery source connected">OpenStreetMap is available without a key but coverage varies. Connect Google Places (finds businesses with and without websites) or Firecrawl (web-search discovery) for reliable results.</Notice> : null}
        {!canManage ? <Notice>Your role can view integrations but not change them.</Notice> : null}
      </div>
      <div className="space-y-8">
        {ORDER.map((cat) => (
          <section key={cat}>
            <h2 className="mb-3 text-sm font-semibold">{cat}</h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {items.filter((i) => i.category === cat).map((i) => <IntegrationCard key={i.key} canManage={canManage} item={{ key: i.key, name: i.name, category: i.category, description: i.description, unlocks: i.unlocks, docsUrl: i.docsUrl, envVar: i.envVar, keyless: i.keyless, fields: i.fields, source: i.source, status: i.status, statusDetail: i.statusDetail, lastVerifiedAt: i.lastVerifiedAt, masked: i.masked, usage: i.usage }} />)}
            </div>
          </section>
        ))}
        <section className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Email accounts" description="Sending identities and reply detection" action={<LinkButton size="sm" href="/email/campaigns?tab=accounts">Manage</LinkButton>} />
            <CardBody className="space-y-2">
              {accounts.length === 0 ? <p className="text-sm text-muted">No email account connected. Approved emails cannot be sent until one is added (SMTP, Resend or Gmail).</p> : accounts.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-3 text-sm"><div className="min-w-0"><div className="truncate font-medium">{a.label}</div><div className="truncate text-xs text-muted">{a.provider.toUpperCase()} · {a.fromEmail}</div></div><StatusBadge status={a.status} /></div>
              ))}
            </CardBody>
          </Card>
          <Card><CardHeader title="Inbound reply webhook" description="Reply detection for API-only email providers" /><CardBody><InboundWebhook active={Boolean(hook)} canManage={canManage} /></CardBody></Card>
        </section>
        <section>
          <h2 className="mb-3 text-sm font-semibold">Not connected in this version</h2>
          <Card><CardBody className="space-y-3">{NOT_BUILT.map(([n, d]) => <div key={n} className="text-sm"><span className="font-medium">{n}. </span><span className="text-muted">{d}</span></div>)}</CardBody></Card>
        </section>
      </div>
    </>
  );
}

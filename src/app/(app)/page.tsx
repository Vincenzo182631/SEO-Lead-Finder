import Link from "next/link";
import { ArrowRight, CalendarClock, CheckSquare, Mail, MessageSquare, Plug, Search, Terminal } from "lucide-react";
import { BarList, Donut } from "@/components/charts";
import { Badge, Card, CardBody, CardHeader, EmptyState, LinkButton, PageHeader, ScorePill, Stat, Table, Td, Th, Tr } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { SERVICES, WEBSITE_STATUSES, stageName } from "@/lib/constants";
import { formatCost, formatDate, formatMoney, pct, timeAgo, titleCase, truncate } from "@/lib/utils";
import { overview } from "@/server/queries";
import { CompleteTaskButton } from "./_components/controls";

const websiteLabel = (key: string | null) => (key ? (WEBSITE_STATUSES as Record<string, string>)[key] ?? titleCase(key) : "Not analysed yet");
const serviceLabel = (key: string | null) => (key ? (SERVICES as Record<string, string>)[key] ?? titleCase(key) : "—");

export default async function OverviewPage() {
  const user = await requireUser();
  const o = await overview(user.orgId);
  const t = o.totals;

  if (t.total === 0) return <GettingStarted orgName={user.orgName} />;

  const budgetCents = user.settings.limits.monthlyBudgetCents;
  const spendCents = o.monthSpendMicros / 10_000;
  const website = [...Object.keys(WEBSITE_STATUSES), "pending"].map((key) => ({ key, name: key === "pending" ? "Not analysed yet" : websiteLabel(key), value: (o.website as Record<string, number>)[key] ?? 0 }));
  const canWrite = can(user.role, "leads.write");
  const attention = o.email.drafts + o.dueLeads.length + o.dueTasks.length + o.recentReplies.length;

  return (
    <>
      <PageHeader title="Dashboard" description={`Where ${user.orgName} stands today: what the agents found, what is in the pipeline and what needs you.`}
        actions={<><LinkButton href="/command"><Terminal className="size-4" />Command center</LinkButton><LinkButton href="/discovery" variant="primary"><Search className="size-4" />New discovery</LinkButton></>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Businesses discovered" value={t.total.toLocaleString()} sub={`${t.contacted.toLocaleString()} contacted`} href="/leads" />
        <Stat label="Qualified leads" value={t.qualified.toLocaleString()} sub={`Lead score 60+ · ${formatMoney(t.qualifiedValue, { compact: true })} potential`} tone="success" href="/leads?minScore=60" />
        <Stat label="Hot leads" value={t.hot.toLocaleString()} sub="Lead score 75+" tone="accent" href="/leads?minScore=75" />
        <Stat label="Pipeline value" value={formatMoney(t.pipelineValue, { compact: true })} sub={`${o.interested} lead${o.interested === 1 ? "" : "s"} from interested to negotiation`} href="/pipeline" />
        <Stat label="Emails sent" value={o.email.sent.toLocaleString()} sub={o.email.bounced ? `${o.email.bounced} bounced` : "No bounces recorded"} href="/email/inbox?tab=sent" />
        <Stat label="Replies" value={o.email.replies.toLocaleString()} sub={o.email.sent ? `${pct(o.email.replies, o.email.sent)}% of emails sent` : "No emails sent yet"} href="/email/inbox?tab=replies" />
        <Stat label="Deals won" value={o.deals.won.toLocaleString()} sub={`${formatMoney(o.deals.revenue)} revenue · ${o.deals.open} open`} tone={o.deals.won ? "success" : undefined} href="/pipeline?stage=won" />
        <Stat label="Spend this month" value={formatCost(o.monthSpendMicros)} sub={`of ${formatMoney(budgetCents)} budget${budgetCents > 0 ? ` · ${Math.round((spendCents / budgetCents) * 100)}% used` : ""}`}
          tone={budgetCents > 0 && spendCents >= budgetCents ? "danger" : budgetCents > 0 && spendCents >= budgetCents * 0.8 ? "warning" : undefined} href="/command" />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Needs your attention" description="Approvals, follow-ups, tasks and replies waiting on a person." />
          {attention === 0 ? (
            <EmptyState icon={<CheckSquare className="size-5" />} title="Nothing is waiting on you" description="Drafts to approve, follow-ups due, open tasks and new replies will be listed here as the agents produce them." />
          ) : (
            <div className="grid divide-y md:grid-cols-2 md:divide-x md:divide-y-0">
              <div className="divide-y">
                <Link href="/email/inbox?tab=approvals" className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-surface-2/50">
                  <span className="flex items-center gap-2.5 text-sm"><Mail className="size-4 text-muted" />Email drafts awaiting approval</span>
                  <span className="flex items-center gap-2"><Badge tone={o.email.drafts ? "warning" : "neutral"} className="tabular-nums">{o.email.drafts}</Badge><ArrowRight className="size-4 text-subtle" /></span>
                </Link>
                <section className="px-5 py-3.5">
                  <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><CalendarClock className="size-4" />Follow-ups due today</h4>
                  {o.dueLeads.length ? (
                    <ul className="mt-2 space-y-1.5">
                      {o.dueLeads.map((l) => (
                        <li key={l.id} className="flex items-center justify-between gap-3 text-sm">
                          <Link href={`/leads/${l.id}`} className="truncate text-fg hover:text-accent">{l.name}</Link>
                          <span className="shrink-0 text-xs text-muted">{stageName(l.stageKey)} · {timeAgo(l.nextFollowUpAt)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-xs text-subtle">No follow-ups are due. They are scheduled automatically after outreach is sent.</p>}
                  <Link href="/follow-ups" className="mt-2 inline-block text-xs text-accent hover:underline">Open follow-up calendar</Link>
                </section>
                <section className="px-5 py-3.5">
                  <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><CheckSquare className="size-4" />Open tasks</h4>
                  {o.dueTasks.length ? (
                    <ul className="mt-2 space-y-2">
                      {o.dueTasks.map((task) => (
                        <li key={task.id} className="flex items-center justify-between gap-3 text-sm">
                          <div className="min-w-0">
                            {task.leadId ? <Link href={`/leads/${task.leadId}`} className="block truncate text-fg hover:text-accent">{task.title}</Link> : <span className="block truncate text-fg">{task.title}</span>}
                            <span className="text-xs text-muted">{task.dueAt ? `Due ${formatDate(task.dueAt)}` : "No due date"}</span>
                          </div>
                          <CompleteTaskButton taskId={task.id} allowed={canWrite} />
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-xs text-subtle">No open tasks. Add tasks from any lead, or let reply handling create them.</p>}
                </section>
              </div>
              <section className="px-5 py-3.5">
                <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><MessageSquare className="size-4" />Recent replies</h4>
                {o.recentReplies.length ? (
                  <ul className="mt-2 divide-y">
                    {o.recentReplies.map((r) => {
                      const intent = (r.classification as { intent?: unknown } | null)?.intent;
                      return (
                        <li key={r.id} className="py-2.5 first:pt-0">
                          <Link href={`/leads/${r.leadId}?tab=outreach`} className="group block">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-fg group-hover:text-accent">{r.name}</span>
                              {typeof intent === "string" && intent ? <Badge tone="accent" className="capitalize">{intent.replace(/_/g, " ")}</Badge> : <Badge title="This reply has not been classified">Unclassified</Badge>}
                              <span className="text-xs text-subtle">{timeAgo(r.at)}</span>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-muted">{truncate(r.body.replace(/\s+/g, " ").trim(), 120)}</p>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="mt-2 text-xs text-subtle">No replies yet. Replies are pulled from connected mailboxes and classified automatically.</p>}
              </section>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Website opportunity" description="Lead count by website condition. Click a row to filter the lead database." />
          <CardBody className="pb-2"><Donut data={website.map((w) => ({ name: w.name, value: w.value }))} height={220} /></CardBody>
          <ul className="border-t">
            {website.map((w) => (
              <li key={w.key}>
                <Link href={`/leads?websiteStatus=${w.key}`} className="flex items-center justify-between gap-3 border-b px-5 py-2 text-sm transition-colors last:border-b-0 hover:bg-surface-2/50">
                  <span className={w.key === "pending" ? "text-muted" : "text-fg"}>{w.name}</span>
                  <span className="tabular-nums text-muted">{w.value.toLocaleString()} <span className="text-xs text-subtle">· {pct(w.value, t.total)}%</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Card>
          <CardHeader title="Pipeline funnel" description="Leads currently in each stage." action={<LinkButton size="sm" href="/pipeline">Open pipeline</LinkButton>} />
          <CardBody><BarList data={o.stages.map((s) => ({ name: s.name, value: s.count }))} valueLabel="Leads" height={460} /></CardBody>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title="Most valuable leads" description="Highest lead scores among open leads." action={<LinkButton size="sm" href="/leads?sort=score">All leads</LinkButton>} />
          {o.topLeads.length ? (
            <Table>
              <thead><tr><Th>Business</Th><Th>City</Th><Th>Website</Th><Th>Lead score</Th><Th>Recommended service</Th><Th className="text-right">Est. value</Th></tr></thead>
              <tbody>
                {o.topLeads.map((l) => (
                  <Tr key={l.id}>
                    <Td><Link href={`/leads/${l.id}`} className="font-medium text-fg hover:text-accent">{l.name}</Link></Td>
                    <Td className="whitespace-nowrap text-muted">{[l.city, l.state].filter(Boolean).join(", ") || "—"}</Td>
                    <Td className="text-muted">{websiteLabel(l.websiteStatus)}</Td>
                    <Td><ScorePill value={l.leadScore} kind="lead" /></Td>
                    <Td className="text-muted">{serviceLabel(l.recommendedService)}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">
                      {formatMoney(l.estimatedValueCents)}
                      {l.estimatedValueCents != null ? <span className="ml-1.5 text-[11px] text-subtle" title="Taken from your price book for the recommended service — not a claim about this business's budget">price book</span> : null}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="No scored leads yet" description="Leads appear here once the qualification agent has scored them. Scoring runs automatically after the audits finish." action={<LinkButton href="/agents/activity">View agent activity</LinkButton>} />}
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-t px-5 py-3 text-xs text-muted">
            <Link href="/targeting" className="hover:text-accent"><span className="font-medium tabular-nums text-fg">{o.coverage?.researched ?? 0}</span> cities researched · <span className="font-medium tabular-nums text-fg">{o.coverage?.pending ?? 0}</span> pending</Link>
            <Link href="/audits/aeo-geo" className="hover:text-accent"><span className="font-medium tabular-nums text-fg">{t.aeoOpp}</span> AEO/GEO opportunities</Link>
            <Link href="/leads?hasEmail=eligible" className="hover:text-accent"><span className="font-medium tabular-nums text-fg">{t.contactable}</span> contactable leads</Link>
            <span>Average SEO score <span className="font-medium tabular-nums text-fg">{t.avgSeo ?? "—"}</span></span>
          </div>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Recent activity" description="Latest actions by people and agents across all leads." action={<LinkButton size="sm" href="/agents/activity">Agent activity</LinkButton>} />
        {o.recentActivity.length ? (
          <ul className="divide-y">
            {o.recentActivity.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge className="capitalize">{a.type.replace(/_/g, " ")}</Badge>
                  <span className="text-fg">{a.title}</span>
                  {a.leadId && a.name ? <Link href={`/leads/${a.leadId}`} className="text-muted hover:text-accent">{a.name}</Link> : null}
                </div>
                <span className="shrink-0 text-xs text-subtle">{a.actor ? `${a.actor} · ` : a.actorType !== "user" ? `${titleCase(a.actorType)} · ` : ""}{timeAgo(a.at)}</span>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No activity yet" description="Stage changes, audits, emails and notes are logged here as they happen." />}
      </Card>
    </>
  );
}

function GettingStarted({ orgName }: { orgName: string }) {
  const steps = [
    { icon: Plug, title: "Connect your integrations", body: "Add an AI key for agent analysis, a business data source for discovery and an email account for outreach. Without AI the agents still run in rule-based mode.", href: "/integrations", cta: "Connect integrations", variant: "secondary" as const },
    { icon: Search, title: "Launch a discovery campaign", body: "Pick cities and industries. You get a cost estimate first; agents then find, verify, audit and score each business.", href: "/discovery", cta: "Launch discovery", variant: "primary" as const },
    { icon: Terminal, title: "Or just type a command", body: "Tell the orchestrator what you want in plain English, for example “Find 50 roofing companies in Orlando, Florida”.", href: "/command", cta: "Open command center", variant: "secondary" as const },
  ];
  return (
    <>
      <PageHeader title="Dashboard" description={`Welcome to ${orgName}. This workspace has no leads yet — three steps get the agent team working.`} />
      <Card>
        <CardHeader title="Get started" description="Nothing is shown here until real data exists; no sample numbers are used." />
        <div className="grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
          {steps.map((s, i) => (
            <div key={s.href} className="flex flex-col gap-3 p-5">
              <div className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold tabular-nums text-accent">{i + 1}</span>
                <s.icon className="size-4 text-muted" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-fg">{s.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{s.body}</p>
              </div>
              <div className="mt-auto pt-1"><LinkButton href={s.href} variant={s.variant}>{s.cta}<ArrowRight className="size-4" /></LinkButton></div>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

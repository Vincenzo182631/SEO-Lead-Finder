import { sql } from "drizzle-orm";
import {
  pgTable, uuid, text, integer, boolean, timestamp, jsonb, real, doublePrecision,
  index, uniqueIndex, primaryKey, bigint,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const created = () => ts("created_at").notNull().defaultNow();
const updated = () => ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date());
const j = <T>(name: string) => jsonb(name).$type<T>();
const org = () => uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" });

// ───────────────────────── Tenancy & auth ─────────────────────────
export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  settings: j<Record<string, unknown>>("settings").notNull().default({}),
  paused: boolean("paused").notNull().default(false),
  createdAt: created(),
  updatedAt: updated(),
});

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: created(),
  updatedAt: updated(),
});

export const memberships = pgTable("memberships", {
  organizationId: org(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("member"), // owner | admin | member | viewer
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.organizationId, t.userId] })]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  organizationId: org(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: created(),
});

// ───────────────────────── Geography ─────────────────────────
/** Shared reference data (US cities, GeoNames). Not tenant-scoped. */
export const locations = pgTable("locations", {
  id: id(),
  country: text("country").notNull().default("US"),
  state: text("state").notNull(), // 2-letter code
  city: text("city").notNull(),
  zip: text("zip"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  population: integer("population"),
  createdAt: created(),
}, (t) => [uniqueIndex("locations_state_city_uq").on(t.state, t.city), index("locations_pop_idx").on(t.population)]);

// ───────────────────────── Campaigns ─────────────────────────
export const campaigns = pgTable("campaigns", {
  id: id(),
  organizationId: org(),
  name: text("name").notNull(),
  type: text("type").notNull().default("discovery"), // discovery | marketing
  status: text("status").notNull().default("draft"), // draft | awaiting_approval | running | paused | completed | cancelled | failed
  mode: text("mode").notNull().default("semi_autonomous"), // manual | semi_autonomous | autonomous
  config: j<Record<string, unknown>>("config").notNull().default({}),
  budgetCents: integer("budget_cents"),
  estimatedCostCents: integer("estimated_cost_cents"),
  workflowDefinitionId: uuid("workflow_definition_id"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("campaigns_org_idx").on(t.organizationId, t.status)]);

export const campaignTargets = pgTable("campaign_targets", {
  id: id(),
  organizationId: org(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  industry: text("industry").notNull(),
  zip: text("zip"),
  radiusKm: real("radius_km"),
  status: text("status").notNull().default("pending"), // pending | running | completed | failed
  requestedCount: integer("requested_count").notNull().default(50),
  discoveredCount: integer("discovered_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  marketScan: j<Record<string, unknown>>("market_scan"),
  error: text("error"),
  lastRunAt: ts("last_run_at"),
  createdAt: created(),
}, (t) => [index("targets_campaign_idx").on(t.campaignId), index("targets_coverage_idx").on(t.organizationId, t.locationId, t.industry)]);

// ───────────────────────── Businesses, contacts, leads ─────────────────────────
export const businesses = pgTable("businesses", {
  id: id(),
  organizationId: org(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  website: text("website"),
  domain: text("domain"),
  phone: text("phone"),
  phoneNormalized: text("phone_normalized"),
  email: text("email"),
  address: text("address"),
  city: text("city"),
  state: text("state"),
  zip: text("zip"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  locationId: uuid("location_id").references(() => locations.id),
  industry: text("industry"),
  category: text("category"),
  source: text("source").notNull(), // google_places | osm | web_search | csv_import | manual | seed
  sourceIds: j<Record<string, string>>("source_ids").notNull().default({}),
  social: j<Record<string, string>>("social").notNull().default({}),
  /** Google Business Profile data when a provider returned it. null = not checked. */
  gbp: j<Record<string, unknown>>("gbp"),
  /** How the website (or its absence) was verified, with per-source evidence. */
  websiteVerification: j<Record<string, unknown>>("website_verification"),
  discoveredAt: ts("discovered_at").notNull().defaultNow(),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  index("biz_org_idx").on(t.organizationId),
  index("biz_domain_idx").on(t.organizationId, t.domain),
  index("biz_phone_idx").on(t.organizationId, t.phoneNormalized),
  index("biz_name_idx").on(t.organizationId, t.normalizedName, t.city),
  index("biz_geo_idx").on(t.organizationId, t.state, t.city, t.industry),
]);

export const contacts = pgTable("contacts", {
  id: id(),
  organizationId: org(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name"),
  position: text("position"),
  email: text("email"),
  phone: text("phone"),
  linkedin: text("linkedin"),
  source: text("source").notNull().default("website"),
  sourceUrl: text("source_url"),
  isPrimary: boolean("is_primary").notNull().default(false),
  /** Contact data ≠ outreach eligibility. eligible | needs_review | ineligible */
  emailEligibility: text("email_eligibility").notNull().default("needs_review"),
  eligibilityReason: text("eligibility_reason"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("contacts_biz_idx").on(t.businessId), index("contacts_email_idx").on(t.organizationId, t.email)]);

export const pipelineStages = pgTable("pipeline_stages", {
  id: id(),
  organizationId: org(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  kind: text("kind").notNull().default("open"), // open | won | lost | parked
  createdAt: created(),
}, (t) => [uniqueIndex("stages_org_key_uq").on(t.organizationId, t.key)]);

export const leads = pgTable("leads", {
  id: id(),
  organizationId: org(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  targetId: uuid("target_id").references(() => campaignTargets.id, { onDelete: "set null" }),
  stageKey: text("stage_key").notNull().default("discovered"),
  stageChangedAt: ts("stage_changed_at").notNull().defaultNow(),
  /** true when a human moved the lead; automation will not move it backwards. */
  stageLocked: boolean("stage_locked").notNull().default(false),
  websiteStatus: text("website_status"), // no_website | needs_redesign | technical_issues | needs_seo | strong | needs_investigation
  websiteScore: integer("website_score"),
  seoScore: integer("seo_score"),
  aeoScore: integer("aeo_score"),
  geoScore: integer("geo_score"),
  leadScore: integer("lead_score"),
  leadCategory: text("lead_category"), // hot | high_priority | qualified | nurture | low_priority
  recommendedService: text("recommended_service"),
  estimatedValueCents: integer("estimated_value_cents"),
  priority: text("priority").notNull().default("normal"),
  qualification: j<Record<string, unknown>>("qualification"),
  salesStrategy: j<Record<string, unknown>>("sales_strategy"),
  emailStatus: text("email_status").notNull().default("none"), // none | drafted | approved | sent | replied | bounced | opted_out
  lastContactAt: ts("last_contact_at"),
  nextFollowUpAt: ts("next_follow_up_at"),
  assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
  customFields: j<Record<string, unknown>>("custom_fields").notNull().default({}),
  notes: text("notes"),
  lastAnalyzedAt: ts("last_analyzed_at"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  uniqueIndex("leads_biz_uq").on(t.businessId),
  index("leads_org_stage_idx").on(t.organizationId, t.stageKey),
  index("leads_org_score_idx").on(t.organizationId, t.leadScore),
  index("leads_campaign_idx").on(t.campaignId),
  index("leads_followup_idx").on(t.organizationId, t.nextFollowUpAt),
]);

export const leadScores = pgTable("lead_scores", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  total: integer("total").notNull(),
  category: text("category").notNull(),
  breakdown: j<Record<string, unknown>>("breakdown").notNull(),
  weights: j<Record<string, number>>("weights").notNull(),
  explanation: text("explanation"),
  createdAt: created(),
}, (t) => [index("lead_scores_lead_idx").on(t.leadId, t.createdAt)]);

// ───────────────────────── Intelligence ─────────────────────────
const auditCols = () => ({
  id: id(),
  organizationId: org(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  score: integer("score"),
  summary: text("summary"),
  findings: j<Record<string, unknown>>("findings").notNull().default({}),
  /** per data source: live | cached | estimated | unavailable (+ reason) */
  dataSources: j<Record<string, unknown>>("data_sources").notNull().default({}),
  contentHash: text("content_hash"),
  generatedBy: text("generated_by").notNull().default("rules"), // rules | ai | rules+ai
  createdAt: created(),
});

export const websiteAudits = pgTable("website_audits", {
  ...auditCols(),
  category: text("category").notNull(),
  pagesAnalyzed: integer("pages_analyzed").notNull().default(0),
}, (t) => [index("website_audits_biz_idx").on(t.businessId, t.createdAt)]);

export const seoAudits = pgTable("seo_audits", {
  ...auditCols(),
  technicalScore: integer("technical_score"),
  onPageScore: integer("on_page_score"),
  localScore: integer("local_score"),
  offPageScore: integer("off_page_score"),
  complexity: text("complexity"),
}, (t) => [index("seo_audits_biz_idx").on(t.businessId, t.createdAt)]);

export const aeoGeoAudits = pgTable("aeo_geo_audits", {
  ...auditCols(),
  aeoScore: integer("aeo_score"),
  geoScore: integer("geo_score"),
}, (t) => [index("aeo_audits_biz_idx").on(t.businessId, t.createdAt)]);

export const competitorAnalyses = pgTable("competitor_analyses", {
  ...auditCols(),
  competitors: j<Array<Record<string, unknown>>>("competitors").notNull().default([]),
}, (t) => [index("competitor_biz_idx").on(t.businessId, t.createdAt)]);

export const keywords = pgTable("keywords", {
  id: id(),
  organizationId: org(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  keyword: text("keyword").notNull(),
  intent: text("intent"),
  kind: text("kind").notNull().default("opportunity"), // targeted | opportunity | competitor
  searchVolume: integer("search_volume"),
  difficulty: integer("difficulty"),
  position: integer("position"),
  dataStatus: text("data_status").notNull().default("unavailable"),
  source: text("source").notNull().default("derived"),
  createdAt: created(),
}, (t) => [index("keywords_biz_idx").on(t.businessId)]);

export const backlinkMetrics = pgTable("backlink_metrics", {
  id: id(),
  organizationId: org(),
  businessId: uuid("business_id").references(() => businesses.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  domainRating: real("domain_rating"),
  referringDomains: integer("referring_domains"),
  backlinks: integer("backlinks"),
  source: text("source").notNull(),
  dataStatus: text("data_status").notNull().default("live"),
  fetchedAt: ts("fetched_at").notNull().defaultNow(),
}, (t) => [index("backlinks_domain_idx").on(t.organizationId, t.domain, t.fetchedAt)]);

/** Cache of fetched pages + derived signals, so unchanged sites are not re-analysed. */
export const crawlCache = pgTable("crawl_cache", {
  id: id(),
  organizationId: org(),
  domain: text("domain").notNull(),
  kind: text("kind").notNull().default("site"), // site | search | psi
  key: text("key").notNull(),
  contentHash: text("content_hash"),
  data: j<Record<string, unknown>>("data").notNull(),
  fetchedAt: ts("fetched_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("crawl_cache_uq").on(t.organizationId, t.kind, t.key)]);

// ───────────────────────── Agents ─────────────────────────
export const aiAgents = pgTable("ai_agents", {
  id: id(),
  organizationId: org(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  role: text("role").notNull(),
  responsibilities: j<string[]>("responsibilities").notNull().default([]),
  model: text("model").notNull(),
  effort: text("effort").notNull().default("medium"),
  tools: j<string[]>("tools").notNull().default([]),
  inputSchema: j<Record<string, unknown>>("input_schema").notNull().default({}),
  outputSchema: j<Record<string, unknown>>("output_schema").notNull().default({}),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("agents_org_key_uq").on(t.organizationId, t.key)]);

export const prompts = pgTable("prompts", {
  id: id(),
  organizationId: org(),
  agentId: uuid("agent_id").notNull().references(() => aiAgents.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  content: text("content").notNull(),
  isActive: boolean("is_active").notNull().default(false),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
}, (t) => [uniqueIndex("prompts_agent_version_uq").on(t.agentId, t.version)]);

export const workflowDefinitions = pgTable("workflow_definitions", {
  id: id(),
  organizationId: org(),
  name: text("name").notNull(),
  description: text("description"),
  steps: j<Array<Record<string, unknown>>>("steps").notNull(),
  trigger: j<Record<string, unknown>>("trigger").notNull().default({ type: "manual" }),
  enabled: boolean("enabled").notNull().default(true),
  isDefault: boolean("is_default").notNull().default(false),
  lastTriggeredAt: ts("last_triggered_at"),
  createdAt: created(),
  updatedAt: updated(),
});

export const workflowExecutions = pgTable("workflow_executions", {
  id: id(),
  organizationId: org(),
  definitionId: uuid("definition_id").references(() => workflowDefinitions.id, { onDelete: "set null" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  command: text("command"),
  status: text("status").notNull().default("running"), // awaiting_approval | running | paused | completed | failed | cancelled
  input: j<Record<string, unknown>>("input").notNull().default({}),
  steps: j<Array<Record<string, unknown>>>("steps").notNull().default([]),
  result: j<Record<string, unknown>>("result"),
  estimatedCostCents: integer("estimated_cost_cents"),
  error: text("error"),
  startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
}, (t) => [index("wf_exec_org_idx").on(t.organizationId, t.startedAt)]);

/** The job queue. Claimed with FOR UPDATE SKIP LOCKED. */
export const agentTasks = pgTable("agent_tasks", {
  id: id(),
  organizationId: org(),
  workflowExecutionId: uuid("workflow_execution_id").references(() => workflowExecutions.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
  agentKey: text("agent_key").notNull(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  payload: j<Record<string, unknown>>("payload").notNull().default({}),
  status: text("status").notNull().default("queued"), // queued | running | succeeded | failed | cancelled | paused
  priority: integer("priority").notNull().default(100),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  runAfter: ts("run_after").notNull().defaultNow(),
  lockedAt: ts("locked_at"),
  lockedBy: text("locked_by"),
  dedupeKey: text("dedupe_key"),
  result: j<Record<string, unknown>>("result"),
  error: text("error"),
  createdAt: created(),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
}, (t) => [
  index("tasks_claim_idx").on(t.status, t.runAfter, t.priority),
  index("tasks_org_idx").on(t.organizationId, t.createdAt),
  index("tasks_lead_idx").on(t.leadId),
  index("tasks_wf_idx").on(t.workflowExecutionId, t.status),
  uniqueIndex("tasks_dedupe_uq").on(t.organizationId, t.dedupeKey).where(sql`dedupe_key is not null and status in ('queued','running','paused')`),
]);

export const agentExecutions = pgTable("agent_executions", {
  id: id(),
  organizationId: org(),
  taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
  agentKey: text("agent_key").notNull(),
  model: text("model"),
  promptVersion: integer("prompt_version"),
  status: text("status").notNull(), // succeeded | failed
  inputSummary: text("input_summary"),
  output: j<Record<string, unknown>>("output"),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  error: text("error"),
  createdAt: created(),
}, (t) => [index("exec_org_idx").on(t.organizationId, t.createdAt), index("exec_agent_idx").on(t.organizationId, t.agentKey)]);

export const agentReviews = pgTable("agent_reviews", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("in_progress"), // in_progress | approved | failed
  rounds: integer("rounds").notNull().default(0),
  maxRounds: integer("max_rounds").notNull().default(2),
  finalReport: j<Record<string, unknown>>("final_report"),
  generatedBy: text("generated_by").notNull().default("ai"),
  createdAt: created(),
  finishedAt: ts("finished_at"),
}, (t) => [index("reviews_lead_idx").on(t.leadId, t.createdAt)]);

export const agentMessages = pgTable("agent_messages", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
  reviewId: uuid("review_id").references(() => agentReviews.id, { onDelete: "cascade" }),
  workflowExecutionId: uuid("workflow_execution_id").references(() => workflowExecutions.id, { onDelete: "cascade" }),
  fromAgent: text("from_agent").notNull(),
  toAgent: text("to_agent"),
  kind: text("kind").notNull(), // finding | challenge | evidence | revision | decision | handoff | note
  round: integer("round").notNull().default(0),
  content: text("content").notNull(),
  evidence: j<unknown[]>("evidence"),
  createdAt: created(),
}, (t) => [index("messages_lead_idx").on(t.leadId, t.createdAt), index("messages_org_idx").on(t.organizationId, t.createdAt)]);

// ───────────────────────── Email & outreach ─────────────────────────
export const emailAccounts = pgTable("email_accounts", {
  id: id(),
  organizationId: org(),
  provider: text("provider").notNull(), // smtp | resend | gmail
  label: text("label").notNull(),
  fromName: text("from_name").notNull(),
  fromEmail: text("from_email").notNull(),
  replyTo: text("reply_to"),
  /** AES-256-GCM encrypted JSON credentials */
  credentials: text("credentials"),
  dailyLimit: integer("daily_limit").notNull().default(40),
  minSecondsBetweenSends: integer("min_seconds_between_sends").notNull().default(90),
  status: text("status").notNull().default("unverified"), // unverified | connected | error | disabled
  statusDetail: text("status_detail"),
  isDefault: boolean("is_default").notNull().default(false),
  lastSentAt: ts("last_sent_at"),
  lastSyncedAt: ts("last_synced_at"),
  syncState: j<Record<string, unknown>>("sync_state").notNull().default({}),
  createdAt: created(),
  updatedAt: updated(),
});

export const emailTemplates = pgTable("email_templates", {
  id: id(),
  organizationId: org(),
  name: text("name").notNull(),
  approach: text("approach").notNull(), // no_website | seo_issues | local_seo | aeo_geo | redesign | custom
  step: text("step").notNull().default("initial"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: created(),
  updatedAt: updated(),
});

export const emailCampaigns = pgTable("email_campaigns", {
  id: id(),
  organizationId: org(),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"), // active | paused | completed
  accountId: uuid("account_id").references(() => emailAccounts.id, { onDelete: "set null" }),
  sequence: j<Array<Record<string, unknown>>>("sequence").notNull(),
  /** require_approval | auto_send_followups | auto_send_all */
  approvalMode: text("approval_mode").notNull().default("require_approval"),
  dailyLimit: integer("daily_limit").notNull().default(30),
  filters: j<Record<string, unknown>>("filters").notNull().default({}),
  createdAt: created(),
  updatedAt: updated(),
});

export const emailThreads = pgTable("email_threads", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  accountId: uuid("account_id").references(() => emailAccounts.id, { onDelete: "set null" }),
  emailCampaignId: uuid("email_campaign_id").references(() => emailCampaigns.id, { onDelete: "set null" }),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  status: text("status").notNull().default("draft"), // draft | active | replied | closed | opted_out | bounced
  providerThreadId: text("provider_thread_id"),
  unsubscribeToken: text("unsubscribe_token").notNull(),
  lastMessageAt: ts("last_message_at"),
  createdAt: created(),
}, (t) => [index("threads_lead_idx").on(t.leadId), uniqueIndex("threads_unsub_uq").on(t.unsubscribeToken), index("threads_to_idx").on(t.organizationId, t.toEmail)]);

export const emailMessages = pgTable("email_messages", {
  id: id(),
  organizationId: org(),
  threadId: uuid("thread_id").notNull().references(() => emailThreads.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  direction: text("direction").notNull().default("outbound"), // outbound | inbound
  step: text("step").notNull().default("initial"), // initial | follow_up_1 | insight | final | re_engage | reply | manual
  approach: text("approach"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  /** alt subjects, short version, LinkedIn message */
  variants: j<Record<string, unknown>>("variants"),
  status: text("status").notNull().default("draft"), // draft | approved | scheduled | sending | sent | delivered | bounced | failed | received | cancelled
  generatedBy: text("generated_by").notNull().default("ai"), // ai | template | human
  scheduledAt: ts("scheduled_at"),
  sentAt: ts("sent_at"),
  approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
  approvedAt: ts("approved_at"),
  providerMessageId: text("provider_message_id"),
  rfcMessageId: text("rfc_message_id"),
  inReplyTo: text("in_reply_to"),
  /** inbound: AI classification {intent, sentiment, summary, suggestedAction} */
  classification: j<Record<string, unknown>>("classification"),
  error: text("error"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  index("messages_thread_idx").on(t.threadId, t.createdAt),
  index("messages_status_idx").on(t.organizationId, t.status, t.scheduledAt),
  index("messages_rfc_idx").on(t.rfcMessageId),
]);

export const followUps = pgTable("follow_ups", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id").references(() => emailThreads.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").references(() => emailMessages.id, { onDelete: "set null" }),
  step: text("step").notNull(),
  type: text("type").notNull().default("email"), // email | call | task
  dueAt: ts("due_at").notNull(),
  status: text("status").notNull().default("scheduled"), // scheduled | drafted | done | cancelled | skipped
  reason: text("reason"),
  createdAt: created(),
}, (t) => [index("followups_due_idx").on(t.organizationId, t.status, t.dueAt), index("followups_lead_idx").on(t.leadId)]);

export const suppressionLists = pgTable("suppression_lists", {
  id: id(),
  organizationId: org(),
  /** exact email address or a bare domain */
  value: text("value").notNull(),
  kind: text("kind").notNull().default("email"), // email | domain
  reason: text("reason").notNull(), // unsubscribe | bounce | complaint | not_interested | manual | do_not_contact
  source: text("source"),
  createdAt: created(),
}, (t) => [uniqueIndex("suppression_uq").on(t.organizationId, t.value)]);

// ───────────────────────── CRM ─────────────────────────
export const activities = pgTable("activities", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // stage_change | note | email_sent | email_received | audit | score | task | call | meeting | system | opt_out
  title: text("title").notNull(),
  detail: j<Record<string, unknown>>("detail"),
  actorType: text("actor_type").notNull().default("system"), // user | agent | system
  actor: text("actor"),
  createdAt: created(),
}, (t) => [index("activities_lead_idx").on(t.leadId, t.createdAt), index("activities_org_idx").on(t.organizationId, t.createdAt)]);

export const deals = pgTable("deals", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  service: text("service"),
  valueCents: integer("value_cents").notNull().default(0),
  recurring: boolean("recurring").notNull().default(false),
  status: text("status").notNull().default("open"), // open | won | lost
  probability: integer("probability"),
  expectedCloseAt: ts("expected_close_at"),
  closedAt: ts("closed_at"),
  lostReason: text("lost_reason"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("deals_org_idx").on(t.organizationId, t.status), index("deals_lead_idx").on(t.leadId)]);

export const proposals = pgTable("proposals", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  content: text("content").notNull(),
  amountCents: integer("amount_cents"),
  status: text("status").notNull().default("draft"), // draft | sent | accepted | declined
  generatedBy: text("generated_by").notNull().default("ai"),
  sentAt: ts("sent_at"),
  createdAt: created(),
  updatedAt: updated(),
});

export const tasks = pgTable("tasks", {
  id: id(),
  organizationId: org(),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  notes: text("notes"),
  dueAt: ts("due_at"),
  assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
  status: text("status").notNull().default("open"), // open | done
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  completedAt: ts("completed_at"),
}, (t) => [index("tasks_crm_org_idx").on(t.organizationId, t.status, t.dueAt)]);

export const marketingAssets = pgTable("marketing_assets", {
  id: id(),
  organizationId: org(),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // strategy | messaging | email_sequence | landing_page | offer | lead_magnet | case_study | proposal | social
  title: text("title").notNull(),
  content: text("content").notNull(),
  generatedBy: text("generated_by").notNull().default("ai"),
  createdAt: created(),
});

// ───────────────────────── Platform ─────────────────────────
export const integrations = pgTable("integrations", {
  id: id(),
  organizationId: org(),
  provider: text("provider").notNull(),
  credentials: text("credentials"), // encrypted
  config: j<Record<string, unknown>>("config").notNull().default({}),
  status: text("status").notNull().default("not_connected"), // connected | error | not_connected
  statusDetail: text("status_detail"),
  lastVerifiedAt: ts("last_verified_at"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("integrations_org_provider_uq").on(t.organizationId, t.provider)]);

export const usageRecords = pgTable("usage_records", {
  id: id(),
  organizationId: org(),
  provider: text("provider").notNull(),
  operation: text("operation").notNull(),
  units: real("units").notNull().default(1),
  /** millionths of a USD */
  costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
  estimated: boolean("estimated").notNull().default(false),
  agentKey: text("agent_key"),
  leadId: uuid("lead_id"),
  campaignId: uuid("campaign_id"),
  taskId: uuid("task_id"),
  createdAt: created(),
}, (t) => [index("usage_org_idx").on(t.organizationId, t.createdAt), index("usage_campaign_idx").on(t.campaignId)]);

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  organizationId: org(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  actor: text("actor").notNull().default("user"),
  action: text("action").notNull(),
  entity: text("entity"),
  entityId: text("entity_id"),
  meta: j<Record<string, unknown>>("meta"),
  createdAt: created(),
}, (t) => [index("audit_org_idx").on(t.organizationId, t.createdAt)]);

export type Lead = typeof leads.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type AgentTask = typeof agentTasks.$inferSelect;
export type Campaign = typeof campaigns.$inferSelect;
export type CampaignTarget = typeof campaignTargets.$inferSelect;
export type EmailMessage = typeof emailMessages.$inferSelect;
export type EmailThread = typeof emailThreads.$inferSelect;
export type EmailAccount = typeof emailAccounts.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type User = typeof users.$inferSelect;

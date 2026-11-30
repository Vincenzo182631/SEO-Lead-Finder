import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { emailAccounts, emailMessages, emailThreads, leads, suppressionLists, type EmailAccount } from "@/db/schema";
import { resolveSettings, type OrgSettings } from "@/lib/constants";

const ROLE_PREFIXES = ["info", "contact", "hello", "office", "sales", "admin", "support", "service", "services", "team", "inquiries", "enquiries", "mail", "booking", "bookings", "reservations", "frontdesk", "appointments", "estimates", "quotes", "help", "customerservice", "marketing", "general"];
const FREE_MAIL = ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "aol.com", "icloud.com", "live.com", "msn.com", "me.com", "comcast.net", "att.net", "verizon.net", "bellsouth.net", "sbcglobal.net", "protonmail.com", "proton.me"];
const BLOCKED_LOCAL = /^(abuse|postmaster|noreply|no-reply|donotreply|do-not-reply|mailer-daemon|privacy|legal|dmca|webmaster|hostmaster|security|unsubscribe|bounce|jobs|careers|hr|press|media|billing|accounts?)$/;

export const isValidEmail = (e: string) => /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(e) && e.length <= 254;

/**
 * Contact data ≠ outreach eligibility. A publicly listed address is only *eligible* for cold B2B email when it is
 * plausibly the business's own published inbox. Everything else is held for human review.
 */
export function assessEmailEligibility(email: string, businessDomain: string | null, source: string): { eligibility: "eligible" | "needs_review" | "ineligible"; reason: string } {
  const e = email.trim().toLowerCase();
  if (!isValidEmail(e)) return { eligibility: "ineligible", reason: "Malformed address." };
  const [local, domain] = e.split("@");
  if (BLOCKED_LOCAL.test(local)) return { eligibility: "ineligible", reason: "Administrative / no-reply mailbox — not an appropriate outreach target." };
  const onDomain = Boolean(businessDomain && (domain === businessDomain || domain.endsWith(`.${businessDomain}`)));
  const role = ROLE_PREFIXES.includes(local.replace(/[^a-z]/g, ""));
  const published = source === "website" || source === "google_places" || source === "osm" || source === "manual" || source === "csv_import";
  if (!published) return { eligibility: "needs_review", reason: "Address did not come from a source the business publishes itself." };
  if (onDomain && role) return { eligibility: "eligible", reason: "Role-based business inbox published on the company's own website." };
  if (onDomain) return { eligibility: "eligible", reason: "Business-domain address published on the company's own website." };
  if (FREE_MAIL.includes(domain)) return { eligibility: "needs_review", reason: "Free-mail address published by the business — may be a personal inbox; confirm before emailing." };
  return { eligibility: "needs_review", reason: "Address is on a different domain than the business website." };
}

export async function isSuppressed(orgId: string, email: string): Promise<{ suppressed: boolean; reason?: string }> {
  const e = email.trim().toLowerCase();
  const domain = e.split("@")[1] ?? "";
  const [row] = await db.select().from(suppressionLists)
    .where(and(eq(suppressionLists.organizationId, orgId), or(eq(suppressionLists.value, e), eq(suppressionLists.value, domain)))).limit(1);
  return row ? { suppressed: true, reason: row.reason } : { suppressed: false };
}

export async function suppress(orgId: string, value: string, reason: string, source?: string) {
  const v = value.trim().toLowerCase();
  if (!v) return;
  await db.insert(suppressionLists).values({ organizationId: orgId, value: v, kind: v.includes("@") ? "email" : "domain", reason, source }).onConflictDoNothing();
  // Stop everything already queued for this address.
  const threads = await db.select({ id: emailThreads.id, leadId: emailThreads.leadId }).from(emailThreads)
    .where(and(eq(emailThreads.organizationId, orgId), v.includes("@") ? eq(emailThreads.toEmail, v) : sql`split_part(${emailThreads.toEmail}, '@', 2) = ${v}`));
  if (!threads.length) return;
  const ids = threads.map((t) => t.id);
  await db.update(emailMessages).set({ status: "cancelled", error: `Suppressed: ${reason}` })
    .where(and(inArray(emailMessages.threadId, ids), inArray(emailMessages.status, ["draft", "approved", "scheduled"])));
  await db.update(emailThreads).set({ status: "opted_out" }).where(inArray(emailThreads.id, ids));
  await db.update(leads).set({ emailStatus: "opted_out", nextFollowUpAt: null }).where(inArray(leads.id, threads.map((t) => t.leadId)));
}

export interface SendGate { allowed: boolean; reason?: string; retryAt?: Date }

/** Every outbound email passes through this gate — in all autonomy modes. */
export async function canSend(args: { orgId: string; orgPaused: boolean; settings: OrgSettings; account: EmailAccount | null; toEmail: string; messageStatus: string; leadStage: string }): Promise<SendGate> {
  const { orgId, settings, account, toEmail } = args;
  if (args.orgPaused) return { allowed: false, reason: "The agent team is paused." };
  if (!account) return { allowed: false, reason: "No email account connected." };
  if (account.status === "disabled" || account.status === "error") return { allowed: false, reason: `Email account is ${account.status}.` };
  if (args.messageStatus !== "approved" && args.messageStatus !== "scheduled") return { allowed: false, reason: "Message has not been approved." };
  if (args.leadStage === "do_not_contact") return { allowed: false, reason: "Lead is marked Do Not Contact." };
  if (!isValidEmail(toEmail)) return { allowed: false, reason: "Recipient address is invalid." };
  const sup = await isSuppressed(orgId, toEmail);
  if (sup.suppressed) return { allowed: false, reason: `Recipient is on the suppression list (${sup.reason}).` };
  if (!settings.sender.postalAddress.trim()) return { allowed: false, reason: "CAN-SPAM: add your physical postal address under Settings → Sender identity before sending." };
  if (!settings.sender.name.trim()) return { allowed: false, reason: "Set a sender name under Settings → Sender identity before sending." };

  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(emailMessages)
    .where(and(eq(emailMessages.organizationId, orgId), eq(emailMessages.direction, "outbound"), gte(emailMessages.sentAt, dayStart)));
  const limit = Math.min(settings.limits.dailySendLimit, account.dailyLimit);
  if (n >= limit) {
    const tomorrow = new Date(dayStart.getTime() + 86400_000 + 9 * 3600_000);
    return { allowed: false, reason: `Daily sending limit reached (${n}/${limit}).`, retryAt: tomorrow };
  }
  if (account.lastSentAt) {
    const next = account.lastSentAt.getTime() + account.minSecondsBetweenSends * 1000;
    if (next > Date.now()) return { allowed: false, reason: "Throttled to protect deliverability.", retryAt: new Date(next) };
  }
  return { allowed: true };
}

export async function defaultAccount(orgId: string): Promise<EmailAccount | null> {
  const rows = await db.select().from(emailAccounts).where(eq(emailAccounts.organizationId, orgId));
  return rows.find((r) => r.isDefault && r.status === "connected") ?? rows.find((r) => r.status === "connected") ?? rows[0] ?? null;
}

/** Appends the legally required footer: sender identity, postal address and a working opt-out. */
export function complianceFooter(settings: OrgSettings, unsubscribeUrl: string): string {
  const s = settings.sender;
  return `\n\n—\n${s.name}${s.title ? `, ${s.title}` : ""}\n${settings.branding.companyName}\n${s.postalAddress}\n\nIf you'd rather not hear from me, reply "unsubscribe" or opt out here: ${unsubscribeUrl}`;
}

export { resolveSettings };

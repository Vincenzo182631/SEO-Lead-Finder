import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { emailAccounts, type EmailAccount } from "@/db/schema";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { getCredentials } from "@/lib/integrations";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  inReplyTo?: string | null;
  references?: string[];
  unsubscribeUrl?: string;
  providerThreadId?: string | null;
}
export interface SendResult { providerMessageId: string | null; rfcMessageId: string; providerThreadId?: string | null }
export interface InboundEmail { from: string; to?: string; subject: string; text: string; rfcMessageId: string | null; inReplyTo: string | null; references: string[]; date: Date; autoSubmitted: boolean }

export interface SmtpCreds { host: string; port: string; user: string; pass: string; imapHost?: string; imapPort?: string; imapUser?: string; imapPass?: string }
export interface GmailCreds { refreshToken: string; email: string }

const domainOfEmail = (e: string) => e.split("@")[1] ?? "localhost";
const newMessageId = (from: string) => `<${randomUUID()}@${domainOfEmail(from)}>`;

function headersFor(m: OutgoingEmail): Record<string, string> {
  const h: Record<string, string> = {};
  // RFC 8058 one-click unsubscribe — honoured by Gmail/Yahoo bulk-sender rules.
  if (m.unsubscribeUrl) { h["List-Unsubscribe"] = `<${m.unsubscribeUrl}>`; h["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"; }
  return h;
}

async function gmailAccessToken(orgId: string, creds: GmailCreds): Promise<string> {
  const oauth = await getCredentials(orgId, "google_oauth");
  if (!oauth?.clientId || !oauth.clientSecret) throw new Error("Google OAuth client is not configured (Integrations → Google OAuth).");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: oauth.clientId, client_secret: oauth.clientSecret, refresh_token: creds.refreshToken, grant_type: "refresh_token" }),
  });
  const json = (await res.json()) as { access_token?: string; error_description?: string };
  if (!json.access_token) throw new Error(`Gmail authorisation failed: ${json.error_description ?? res.status}. Reconnect the mailbox.`);
  return json.access_token;
}

export async function sendEmail(account: EmailAccount, m: OutgoingEmail): Promise<SendResult> {
  const from = `"${account.fromName.replace(/"/g, "")}" <${account.fromEmail}>`;
  const rfcMessageId = newMessageId(account.fromEmail);
  const headers = headersFor(m);
  const base = { from, to: m.to, subject: m.subject, text: m.text, replyTo: account.replyTo ?? undefined, messageId: rfcMessageId, inReplyTo: m.inReplyTo ?? undefined, references: m.references?.length ? m.references : undefined, headers };

  if (account.provider === "smtp") {
    const c = decryptJson<SmtpCreds>(account.credentials);
    if (!c) throw new Error("SMTP credentials are missing.");
    const port = Number(c.port || 587);
    const transport = nodemailer.createTransport({ host: c.host, port, secure: port === 465, auth: { user: c.user, pass: c.pass }, connectionTimeout: 20000 });
    const info = await transport.sendMail(base);
    return { providerMessageId: info.messageId ?? null, rfcMessageId };
  }
  if (account.provider === "resend") {
    const creds = decryptJson<{ apiKey?: string }>(account.credentials);
    const key = creds?.apiKey || (await getCredentials(account.organizationId, "resend"))?.apiKey;
    if (!key) throw new Error("Resend API key is missing.");
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, reply_to: account.replyTo ?? account.fromEmail, headers: { ...headers, "Message-ID": rfcMessageId, ...(m.inReplyTo ? { "In-Reply-To": m.inReplyTo, References: (m.references ?? [m.inReplyTo]).join(" ") } : {}) } }),
    });
    const json = (await res.json()) as { id?: string; message?: string };
    if (!res.ok || !json.id) throw new Error(`Resend rejected the message: ${json.message ?? res.status}`);
    return { providerMessageId: json.id, rfcMessageId };
  }
  if (account.provider === "gmail") {
    const c = decryptJson<GmailCreds>(account.credentials);
    if (!c?.refreshToken) throw new Error("Gmail mailbox is not connected.");
    const token = await gmailAccessToken(account.organizationId, c);
    const raw = await new MailComposer(base).compile().build();
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw: raw.toString("base64url"), ...(m.providerThreadId ? { threadId: m.providerThreadId } : {}) }),
    });
    const json = (await res.json()) as { id?: string; threadId?: string; error?: { message?: string } };
    if (!res.ok || !json.id) throw new Error(`Gmail rejected the message: ${json.error?.message ?? res.status}`);
    return { providerMessageId: json.id, rfcMessageId, providerThreadId: json.threadId ?? null };
  }
  throw new Error(`Unsupported email provider: ${account.provider}`);
}

export async function verifyAccount(account: EmailAccount): Promise<{ ok: boolean; detail: string }> {
  try {
    if (account.provider === "smtp") {
      const c = decryptJson<SmtpCreds>(account.credentials);
      if (!c) return { ok: false, detail: "Credentials missing." };
      const port = Number(c.port || 587);
      await nodemailer.createTransport({ host: c.host, port, secure: port === 465, auth: { user: c.user, pass: c.pass }, connectionTimeout: 15000 }).verify();
      return { ok: true, detail: c.imapHost ? "SMTP verified. Reply detection via IMAP is configured." : "SMTP verified. Add IMAP details to enable automatic reply detection." };
    }
    if (account.provider === "resend") {
      const creds = decryptJson<{ apiKey?: string }>(account.credentials);
      const key = creds?.apiKey || (await getCredentials(account.organizationId, "resend"))?.apiKey;
      if (!key) return { ok: false, detail: "Resend API key missing." };
      const res = await fetch("https://api.resend.com/domains", { headers: { authorization: `Bearer ${key}` } });
      if (!res.ok) return { ok: false, detail: `Resend returned ${res.status}.` };
      const json = (await res.json()) as { data?: Array<{ name: string; status: string }> };
      const d = json.data?.find((x) => domainOfEmail(account.fromEmail).endsWith(x.name));
      return d?.status === "verified" ? { ok: true, detail: `Domain ${d.name} verified. Replies arrive at the reply-to mailbox; use the inbound webhook or log replies manually.` } : { ok: false, detail: `Sending domain ${domainOfEmail(account.fromEmail)} is not verified in Resend.` };
    }
    if (account.provider === "gmail") {
      const c = decryptJson<GmailCreds>(account.credentials);
      if (!c?.refreshToken) return { ok: false, detail: "Mailbox not connected yet — use Connect Gmail." };
      const token = await gmailAccessToken(account.organizationId, c);
      const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${token}` } });
      const json = (await res.json()) as { emailAddress?: string };
      return res.ok ? { ok: true, detail: `Connected as ${json.emailAddress}.` } : { ok: false, detail: `Gmail returned ${res.status}.` };
    }
    return { ok: false, detail: "Unknown provider." };
  } catch (e) {
    return { ok: false, detail: (e as Error).message.slice(0, 240) };
  }
}

async function parseRaw(source: Buffer | string): Promise<InboundEmail> {
  const p = await simpleParser(source);
  const refs = p.references ? (Array.isArray(p.references) ? p.references : [p.references]) : [];
  return {
    from: p.from?.value[0]?.address?.toLowerCase() ?? "", to: (Array.isArray(p.to) ? p.to[0] : p.to)?.value[0]?.address?.toLowerCase(),
    subject: p.subject ?? "", text: (p.text ?? "").slice(0, 20000), rfcMessageId: p.messageId ?? null, inReplyTo: p.inReplyTo ?? null, references: refs, date: p.date ?? new Date(),
    autoSubmitted: /auto-(replied|generated)/i.test(String(p.headers.get("auto-submitted") ?? "")),
  };
}

/** Pulls new inbox messages for accounts that support reply detection (IMAP, Gmail API). */
export async function fetchInbound(account: EmailAccount, since: Date): Promise<{ supported: boolean; messages: InboundEmail[]; error?: string }> {
  try {
    if (account.provider === "smtp") {
      const c = decryptJson<SmtpCreds>(account.credentials);
      if (!c?.imapHost) return { supported: false, messages: [] };
      const client = new ImapFlow({ host: c.imapHost, port: Number(c.imapPort || 993), secure: true, auth: { user: c.imapUser || c.user, pass: c.imapPass || c.pass }, logger: false });
      await client.connect();
      const out: InboundEmail[] = [];
      const lock = await client.getMailboxLock("INBOX");
      try {
        const uids = (await client.search({ since }, { uid: true })) || [];
        for (const uid of uids.slice(-200)) {
          const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (msg && msg.source) out.push(await parseRaw(msg.source));
        }
      } finally { lock.release(); await client.logout(); }
      return { supported: true, messages: out.filter((m) => m.date >= since) };
    }
    if (account.provider === "gmail") {
      const c = decryptJson<GmailCreds>(account.credentials);
      if (!c?.refreshToken) return { supported: false, messages: [] };
      const token = await gmailAccessToken(account.organizationId, c);
      const q = `in:inbox after:${Math.floor(since.getTime() / 1000)}`;
      const list = (await (await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=100&q=${encodeURIComponent(q)}`, { headers: { authorization: `Bearer ${token}` } })).json()) as { messages?: Array<{ id: string }> };
      const out: InboundEmail[] = [];
      for (const m of list.messages ?? []) {
        const full = (await (await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=raw`, { headers: { authorization: `Bearer ${token}` } })).json()) as { raw?: string };
        if (full.raw) out.push(await parseRaw(Buffer.from(full.raw, "base64url")));
      }
      return { supported: true, messages: out };
    }
    return { supported: false, messages: [] };
  } catch (e) {
    return { supported: true, messages: [], error: (e as Error).message.slice(0, 240) };
  }
}

export const GMAIL_SCOPES = "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly";

export async function gmailAuthUrl(orgId: string, state: string): Promise<string | null> {
  const oauth = await getCredentials(orgId, "google_oauth");
  if (!oauth?.clientId) return null;
  const redirect = `${process.env.APP_URL ?? "http://localhost:3000"}/api/oauth/google/callback`;
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: oauth.clientId, redirect_uri: redirect, response_type: "code", scope: `${GMAIL_SCOPES} email`, access_type: "offline", prompt: "consent", state })}`;
}

export async function gmailExchangeCode(orgId: string, accountId: string, code: string): Promise<void> {
  const oauth = await getCredentials(orgId, "google_oauth");
  if (!oauth?.clientId || !oauth.clientSecret) throw new Error("Google OAuth client is not configured.");
  const redirect = `${process.env.APP_URL ?? "http://localhost:3000"}/api/oauth/google/callback`;
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: oauth.clientId, client_secret: oauth.clientSecret, redirect_uri: redirect, grant_type: "authorization_code" }) });
  const json = (await res.json()) as { access_token?: string; refresh_token?: string; error_description?: string };
  if (!json.refresh_token || !json.access_token) throw new Error(json.error_description ?? "Google did not return a refresh token.");
  const profile = (await (await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${json.access_token}` } })).json()) as { emailAddress?: string };
  await db.update(emailAccounts).set({ credentials: encryptJson({ refreshToken: json.refresh_token, email: profile.emailAddress ?? "" }), fromEmail: profile.emailAddress ?? undefined, status: "connected", statusDetail: `Connected as ${profile.emailAddress}.` }).where(eq(emailAccounts.id, accountId));
}

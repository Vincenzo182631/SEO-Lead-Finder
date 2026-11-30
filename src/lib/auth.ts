import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { memberships, organizations, sessions, users } from "@/db/schema";
import { resolveSettings, type OrgSettings } from "./constants";
import { randomToken, sha256 } from "./crypto";

const COOKIE = "le_session";
const TTL_DAYS = 30;

export type Role = "owner" | "admin" | "member" | "viewer";
export interface SessionUser { userId: string; orgId: string; role: Role; name: string; email: string; orgName: string; orgPaused: boolean; settings: OrgSettings }

/** What each role may do. Viewers are read-only; members run the day-to-day; admins manage configuration. */
const PERMISSIONS: Record<string, Role[]> = {
  "leads.write": ["owner", "admin", "member"],
  "campaigns.launch": ["owner", "admin", "member"],
  "outreach.approve": ["owner", "admin", "member"],
  "agents.control": ["owner", "admin", "member"],
  "agents.configure": ["owner", "admin"],
  "integrations.manage": ["owner", "admin"],
  "settings.manage": ["owner", "admin"],
  "team.manage": ["owner"],
};
export const can = (role: Role, permission: keyof typeof PERMISSIONS | string) => (PERMISSIONS[permission] ?? ["owner"]).includes(role);

export async function createSession(userId: string, orgId: string) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + TTL_DAYS * 86400_000);
  await db.insert(sessions).values({ id: sha256(token), userId, organizationId: orgId, expiresAt });
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires: expiresAt });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.id, sha256(token)));
  jar.delete(COOKIE);
}

export const getSession = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [row] = await db.select({ s: sessions, u: users, o: organizations, m: memberships }).from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id)).innerJoin(organizations, eq(sessions.organizationId, organizations.id))
    .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.organizationId, sessions.organizationId)))
    .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, new Date()))).limit(1);
  if (!row) return null;
  return { userId: row.u.id, orgId: row.o.id, role: row.m.role as Role, name: row.u.name, email: row.u.email, orgName: row.o.name, orgPaused: row.o.paused, settings: resolveSettings(row.o.settings) };
});

export async function requireUser(): Promise<SessionUser> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

/** For server actions: throws instead of redirecting so the caller can show an error. */
export async function requirePermission(permission: string): Promise<SessionUser> {
  const s = await getSession();
  if (!s) throw new Error("You are signed out. Please sign in again.");
  if (!can(s.role, permission)) throw new Error("Your role does not allow this action.");
  return s;
}

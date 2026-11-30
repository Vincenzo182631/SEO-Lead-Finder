"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  Activity, BarChart3, Bot, Building2, CalendarClock, FileText, Gauge, GitBranch, Globe, Inbox, KanbanSquare, LayoutDashboard, LogOut, Mail, Map, Megaphone,
  Menu, Plug, Search, Settings, Sparkles, Swords, Terminal, Users, X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { logoutAction } from "@/server/actions";
import { PauseToggle, ThemeToggle } from "./client";
import { Badge } from "./ui";

const NAV: Array<{ group: string; items: Array<{ href: string; label: string; icon: typeof Gauge; badge?: "approvals" | "replies" | "due" }> }> = [
  { group: "Overview", items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }, { href: "/command", label: "AI Command Center", icon: Terminal }] },
  { group: "Agents", items: [{ href: "/agents", label: "Agent Management", icon: Bot }, { href: "/agents/activity", label: "Agent Activity", icon: Activity }, { href: "/workflows", label: "Workflows", icon: GitBranch }] },
  { group: "Prospecting", items: [{ href: "/discovery", label: "Business Discovery", icon: Search }, { href: "/targeting", label: "Geographic Targeting", icon: Map }, { href: "/leads", label: "Lead Database", icon: Building2 }] },
  { group: "Intelligence", items: [{ href: "/audits/website", label: "Website Audit", icon: Globe }, { href: "/audits/seo", label: "SEO Intelligence", icon: Gauge }, { href: "/audits/aeo-geo", label: "AEO / GEO Intelligence", icon: Sparkles }, { href: "/audits/competitors", label: "Competitor Analysis", icon: Swords }] },
  { group: "Sales", items: [{ href: "/pipeline", label: "CRM Pipeline", icon: KanbanSquare }, { href: "/email/campaigns", label: "Email Campaigns", icon: Mail }, { href: "/email/inbox", label: "Inbox & Replies", icon: Inbox, badge: "approvals" }, { href: "/follow-ups", label: "Follow-up Calendar", icon: CalendarClock, badge: "due" }] },
  { group: "Growth", items: [{ href: "/marketing", label: "Marketing Campaigns", icon: Megaphone }, { href: "/reports", label: "Reports", icon: FileText }, { href: "/analytics", label: "Analytics", icon: BarChart3 }] },
  { group: "Workspace", items: [{ href: "/integrations", label: "Integrations", icon: Plug }, { href: "/settings", label: "Settings", icon: Settings }] },
];

export interface ShellProps {
  user: { name: string; email: string; role: string; orgName: string };
  paused: boolean;
  canControl: boolean;
  mode: string;
  counts: { approvals: number; replies: number; due: number; running: number };
  aiConnected: boolean;
  children: ReactNode;
}

export function Shell({ user, paused, canControl, mode, counts, aiConnected, children }: ShellProps) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (href: string) => (href === "/" ? path === "/" : path === href || (path.startsWith(`${href}/`) && !(href === "/agents" && path.startsWith("/agents/activity"))));
  const badge = (b?: "approvals" | "replies" | "due") => (b === "approvals" ? counts.approvals + counts.replies : b === "due" ? counts.due : 0);

  const nav = (
    <nav className="scroll-thin flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {NAV.map((g) => (
        <div key={g.group}>
          <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-subtle">{g.group}</div>
          <div className="space-y-0.5">
            {g.items.map((it) => {
              const n = badge(it.badge);
              return (
                <Link key={it.href} href={it.href} onClick={() => setOpen(false)}
                  className={cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors", isActive(it.href) ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-fg")}>
                  <it.icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{it.label}</span>
                  {n > 0 ? <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold tabular-nums text-accent-fg">{n}</span> : null}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const side = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2.5 border-b px-4">
        <div className="flex size-7 items-center justify-center rounded-lg bg-accent text-accent-fg"><Sparkles className="size-4" /></div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold leading-tight">{user.orgName}</div>
          <div className="text-[11px] leading-tight text-subtle">Lead Engine</div>
        </div>
      </div>
      {nav}
      <div className="border-t p-3">
        <div className="flex items-center gap-2.5 px-1">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold text-muted">{user.name.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{user.name}</div>
            <div className="truncate text-[11px] capitalize text-subtle">{user.role}</div>
          </div>
          <form action={logoutAction}><button className="rounded p-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Sign out" title="Sign out"><LogOut className="size-4" /></button></form>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r bg-surface lg:block">{side}</aside>
      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 border-r bg-surface">{side}</aside>
        </div>
      ) : null}
      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-bg/85 px-4 backdrop-blur lg:px-8">
          <button className="rounded p-1.5 text-muted hover:bg-surface-2 lg:hidden" onClick={() => setOpen((v) => !v)} aria-label="Menu">{open ? <X className="size-5" /> : <Menu className="size-5" />}</button>
          <div className="flex flex-1 items-center gap-2 overflow-hidden">
            <Badge tone={paused ? "warning" : counts.running > 0 ? "accent" : "neutral"}>
              <span className={cn("size-1.5 rounded-full", paused ? "bg-warning" : counts.running > 0 ? "animate-pulse bg-accent" : "bg-subtle")} />
              {paused ? "Agents paused" : counts.running > 0 ? `${counts.running} task${counts.running === 1 ? "" : "s"} active` : "Agents idle"}
            </Badge>
            <Badge className="hidden capitalize sm:inline-flex" title="Autonomy mode — change in Settings"><Users className="size-3" />{mode.replace(/_/g, "-")}</Badge>
            {!aiConnected ? <Link href="/integrations"><Badge tone="warning" className="hidden md:inline-flex">AI not connected — rule-based mode</Badge></Link> : null}
          </div>
          <PauseToggle paused={paused} allowed={canControl} />
          <ThemeToggle />
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}

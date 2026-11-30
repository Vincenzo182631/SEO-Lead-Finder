import { Shell } from "@/components/shell";
import { can, requireUser } from "@/lib/auth";
import { shellCounts } from "@/server/queries";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const counts = await shellCounts(user.orgId);
  return (
    <Shell user={{ name: user.name, email: user.email, role: user.role, orgName: user.orgName }} paused={user.orgPaused} canControl={can(user.role, "agents.control")}
      mode={user.settings.autonomyMode} counts={counts} aiConnected={counts.aiConnected}>
      {children}
    </Shell>
  );
}

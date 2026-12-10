import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { PageName } from "@/lib/contracts";
import { currentSession } from "@/server/auth";
import { dashboard, directory } from "@/server/read";
import { WorkspaceApp } from "@/components/workspace";

const pages: PageName[] = ["dashboard", "calendar", "availability", "my-leave", "records", "staff", "users", "settings"];

export default async function Section({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!pages.includes(section as PageName)) notFound();
  if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET) redirect("/login");
  const session = await currentSession(await headers());
  if (!session) redirect("/login");
  const { actor, config } = session;
  if (["users", "settings"].includes(section) && actor.role !== "admin") redirect("/dashboard");
  if (["records", "staff"].includes(section) && !["admin", "manager"].includes(actor.role)) redirect("/dashboard");
  if (section === "my-leave" && actor.role === "viewer") redirect("/dashboard");
  // No key: remounting WorkspaceApp on every section change discarded the
  // sidebar, filters and cached tab data. Tab switches are handled in
  // client state (see WorkspaceApp); this server component still runs on
  // direct loads, refreshes and role redirects.
  const workspace = directory(actor, config);
  // Stream the dashboard independently so the workspace shell can render first.
  const initialDashboard = section === "dashboard" ? dashboard(actor, config).catch(() => null) : undefined;
  return <WorkspaceApp page={section as PageName} initial={await workspace} initialDashboard={initialDashboard} />;
}

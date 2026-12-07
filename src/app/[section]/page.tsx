import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { PageName } from "@/lib/contracts";
import { currentActor } from "@/server/auth";
import { directory } from "@/server/read";
import { WorkspaceApp } from "@/components/workspace";

const pages: PageName[] = ["dashboard", "calendar", "availability", "my-leave", "records", "staff", "users", "settings"];

export default async function Section({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!pages.includes(section as PageName)) notFound();
  if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET) redirect("/login");
  const actor = await currentActor(await headers());
  if (!actor) redirect("/login");
  if (["users", "settings"].includes(section) && actor.role !== "admin") redirect("/dashboard");
  if (["records", "staff"].includes(section) && !["admin", "manager"].includes(actor.role)) redirect("/dashboard");
  if (section === "my-leave" && actor.role === "viewer") redirect("/dashboard");
  return <WorkspaceApp key={section} page={section as PageName} initial={await directory(actor)} />;
}

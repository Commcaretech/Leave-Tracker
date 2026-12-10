import Link from "next/link";
import { AuthForm } from "@/components/auth-form";
import { setupOpen } from "@/server/auth";
import { settings } from "@/server/db";
import { defaults } from "@/lib/domain";

export const dynamic = "force-dynamic";

export default async function Login({ searchParams }: { searchParams: Promise<{ setup?: string }> }) {
  let open = false;
  let branding = defaults;
  let status = "";
  if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET) status = "The tracker is waiting for database and authentication configuration.";
  else {
    try {
      [open, branding] = await Promise.all([setupOpen(), settings()]);
    } catch { status = "The tracker cannot reach its database. Check the connection and run the database migration."; }
  }
  return <AuthForm mode="login" branding={branding} status={status} notice={!open && (await searchParams).setup === "complete" ? "Administrator setup is complete. Sign in to continue." : undefined}
    footer={open ? <Link href="/setup">Set up the first administrator</Link> : null} />;
}

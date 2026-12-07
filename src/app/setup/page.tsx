import { notFound } from "next/navigation";
import Link from "next/link";
import { setupOpen } from "@/server/auth";
import { AuthForm } from "@/components/auth-form";
export const dynamic = "force-dynamic";

export default async function Setup() {
  if (!await setupOpen()) notFound();
  return <AuthForm mode="setup" footer={<Link href="/login">Back to sign in</Link>} />;
}

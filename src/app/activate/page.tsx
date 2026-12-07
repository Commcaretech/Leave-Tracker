import Link from "next/link";
import { AuthForm } from "@/components/auth-form";
export default function Activate() {
  return <AuthForm mode="activate" footer={<Link href="/login">Back to sign in</Link>} />;
}

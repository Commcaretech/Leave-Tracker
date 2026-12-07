"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { defaults, type Settings } from "@/lib/domain";
import { navigateAfterAuth, request, tracker } from "./client";
import { Brand, Button, ErrorMessage, InputField, inputValue } from "./ui";

export function AuthForm({ mode, branding = defaults, status, notice, footer }: { mode: "login" | "setup" | "activate"; branding?: Pick<Settings, "appName" | "logo" | "organisation">; status?: string; notice?: string; footer: ReactNode }) {
  const [show, toggle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [success, setSuccess] = useState("");
  const login = mode === "login";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = inputValue(fields, "password");
    const confirm = inputValue(fields, "confirm");
    if (!login && password !== confirm) { setError("Passwords must match."); return; }
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (login) {
        await request("/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: inputValue(fields, "email"), password }) });
        navigateAfterAuth("/dashboard");
        return;
      }
      if (mode === "setup") await tracker("setup", { name: inputValue(fields, "name"), email: inputValue(fields, "email"), password, confirm, secret: inputValue(fields, "secret") });
      else await tracker("activate", { token: new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "", password, confirm });
      if (mode === "setup") {
        navigateAfterAuth("/login?setup=complete");
        return;
      }
      window.history.replaceState(null, "", "/activate");
      setSuccess("Password saved. Sign in to continue.");
    } catch (error) {
      setError((error as { status?: number }).status === 401 ? "The email or password is incorrect, or the account is disabled." : (error as Error).message);
    } finally { setBusy(false); }
  }
  return <main className="auth-wrap"><div className="auth-shell">
    <div className="auth-brand"><Brand settings={branding} /></div>
    <section className="panel auth-card">
      <div className="auth-icon"><ShieldCheck size={24} /></div>
      <h1>{login ? "Sign in" : mode === "setup" ? "Create the first administrator" : "Set your password"}</h1>
      <p className="muted">{login ? "Access your staff availability workspace." : mode === "setup" ? "Use the setup secret configured by your organisation." : "Choose a password to activate or recover your account."}</p>
      <ErrorMessage message={status ?? ""} />
      {notice && <p className="success" role="status">{notice}</p>}
      {success ? <p className="success" role="status">{success}</p> : <form onSubmit={submit} className="auth-form">
        {mode === "setup" && <InputField label="Full name"><input name="name" required maxLength={120} autoComplete="name" /></InputField>}
        {mode !== "activate" && <InputField label="Email address"><input name="email" type="email" placeholder="name@organisation.com" autoComplete="username" required maxLength={254} /></InputField>}
        <InputField label="Password"><span className="password-input"><input name="password" type={show ? "text" : "password"} required
          minLength={login ? undefined : 12} maxLength={128} autoComplete={login ? "current-password" : "new-password"} />
          <button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => toggle(!show)}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </span></InputField>
        {!login && <InputField label="Confirm password"><input name="confirm" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /></InputField>}
        {mode === "setup" && <InputField label="Initial setup secret"><input name="secret" type="password" required autoComplete="off" /></InputField>}
        <ErrorMessage message={error} />
        <Button variant="primary" disabled={busy || !!status}>{busy ? "Please wait…" : login ? "Sign in" : mode === "setup" ? "Create administrator" : "Save password"}</Button>
        {login && <><button type="button" className="text-link" aria-expanded={recovery} onClick={() => setRecovery(!recovery)}>Need to reset your password?</button>
          {recovery && <p className="muted">Ask your administrator for a one-time password reset link.</p>}</>}
      </form>}
      {footer && <div className="auth-footer">{footer}</div>}
    </section>
  </div></main>;
}

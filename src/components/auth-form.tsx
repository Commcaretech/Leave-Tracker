"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { defaults, type Settings } from "@/lib/domain";
import { navigateAfterAuth, request, tracker } from "./client";
import { Brand, Button, ErrorMessage, InputField, inputValue } from "./ui";

export function AuthForm({ mode, branding = defaults, status, notice, footer }: { mode: "login" | "setup"; branding?: Pick<Settings, "appName" | "logo" | "organisation">; status?: string; notice?: string; footer: ReactNode }) {
  const [show, toggle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState<"start" | "email" | "password" | "reset">("start");
  const [address, setAddress] = useState("");
  const [success, setSuccess] = useState("");
  const setup = mode === "setup";
  const settingPassword = setup || step === "reset";

  function goTo(next: typeof step) {
    setError("");
    setSuccess("");
    toggle(false);
    setStep(next);
  }

  async function sendCode() {
    if (busy) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await tracker("password-reset-request", { email: address });
      setStep("reset");
      toggle(false);
      setSuccess("If an enabled account uses this email, you’ll receive an eight-digit code. Check your spam folder if it doesn’t arrive.");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (!setup && step === "email") {
      setAddress(inputValue(fields, "email").trim().toLowerCase());
      goTo("password");
      return;
    }
    const password = inputValue(fields, "password");
    const confirm = inputValue(fields, "confirm");
    if (settingPassword && password !== confirm) { setError("Passwords must match."); return; }
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (setup) {
        await tracker("setup", { name: inputValue(fields, "name"), email: inputValue(fields, "email"), password, confirm, secret: inputValue(fields, "secret") });
        navigateAfterAuth("/login?setup=complete");
      } else if (step === "reset") {
        await tracker("password-reset", { email: address, code: inputValue(fields, "code"), password, confirm });
        goTo("password");
        setSuccess("Password saved. Sign in to continue.");
      } else {
        await request("/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: address, password }) });
        navigateAfterAuth("/dashboard");
      }
    } catch (error) {
      setError((error as { status?: number }).status === 401 ? "The email or password is incorrect, or the account is disabled." : (error as Error).message);
    } finally { setBusy(false); }
  }
  return <main className="auth-wrap"><div className="auth-shell">
    <div className="auth-brand"><Brand settings={branding} /></div>
    <section className="panel auth-card">
      <div className="auth-icon"><ShieldCheck size={24} /></div>
      <h1>{setup ? "Create the first administrator" : step === "reset" ? "Reset your password" : step === "start" ? "Welcome" : "Sign in"}</h1>
      {setup && <p className="muted">Use the setup secret configured by your organisation.</p>}
      {!setup && (step === "password" || step === "reset") && <p className="muted">{address}</p>}
      <ErrorMessage message={status ?? ""} />
      {notice && <p className="success" role="status">{notice}</p>}
      {success && <p className="success" role="status">{success}</p>}
      {!setup && step === "start" ? <div className="auth-form">
        <Button variant="primary" disabled={!!status} onClick={() => goTo("email")}>Sign in</Button>
      </div> : <form key={step} onSubmit={submit} className="auth-form">
        {setup && <InputField label="Full name"><input name="name" required maxLength={120} autoComplete="name" /></InputField>}
        {(setup || step === "email") && <InputField label="Email address"><input name="email" type="email" placeholder="name@organisation.com" autoComplete="username" defaultValue={address} required maxLength={254} /></InputField>}
        {step === "password" && <input name="email" type="email" autoComplete="username" value={address} readOnly hidden />}
        {step === "reset" && <InputField label="Email code"><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8} required /></InputField>}
        {(setup || step !== "email") && <InputField label={step === "reset" ? "New password" : "Password"}><span className="password-input"><input name="password" type={show ? "text" : "password"} required
          minLength={settingPassword ? 12 : undefined} maxLength={128} autoComplete={settingPassword ? "new-password" : "current-password"} />
          <button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => toggle(!show)}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </span></InputField>}
        {settingPassword && <InputField label="Confirm password"><input name="confirm" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /></InputField>}
        {setup && <InputField label="Initial setup secret"><input name="secret" type="password" required autoComplete="off" /></InputField>}
        <ErrorMessage message={error} />
        <Button variant="primary" disabled={busy || !!status}>{busy ? "Please wait…" : setup ? "Create administrator" : step === "email" ? "Continue" : step === "reset" ? "Save password" : "Sign in"}</Button>
        {step === "password" && <Button type="button" disabled={busy || !!status} onClick={sendCode}>Reset password</Button>}
        {step === "password" && <p className="muted">First time signing in? Use Reset password to set your password.</p>}
        {step === "reset" && <Button type="button" disabled={busy || !!status} onClick={sendCode}>Send a new code</Button>}
        {(step === "password" || step === "reset") && <button type="button" className="text-link" disabled={busy} onClick={() => goTo("email")}>Change email address</button>}
      </form>}
      {footer && <div className="auth-footer">{footer}</div>}
    </section>
  </div></main>;
}

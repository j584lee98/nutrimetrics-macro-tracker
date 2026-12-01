"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function PasswordRecoveryRequest() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const result = await authClient.requestPasswordReset({
        email: email.trim(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (result.error) throw new Error(result.error.message || "Could not request a password reset.");
      setMessage("If an account exists for that email, a password reset link has been sent.");
    } catch (cause) {
      console.error("Password reset request failed", cause);
      setError(cause instanceof Error ? cause.message : "Could not request a password reset.");
    } finally {
      setPending(false);
    }
  }

  return <section className="auth-card">
    <p className="eyebrow">ACCOUNT RECOVERY</p>
    <h1>Reset your password.</h1>
    <p className="auth-description">Enter your account email and we&apos;ll send a reset link if it matches an account.</p>
    <form className="auth-form" onSubmit={submit}>
      <label>Email<input type="email" autoComplete="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="field-hint" role="status">{message}</p>}
      <button className="button" disabled={pending}>{pending ? "Sending..." : "Send reset link"}</button>
    </form>
    <p className="auth-switch"><Link href="/sign-in">Back to sign in</Link></p>
  </section>;
}

export function PasswordRecoveryForm({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) throw new Error(result.error.message || "Could not reset your password.");
      setMessage("Your password has been updated. Sign in with your new password.");
    } catch (cause) {
      console.error("Password reset failed", cause);
      setError(cause instanceof Error ? cause.message : "Could not reset your password.");
    } finally {
      setPending(false);
    }
  }

  return <section className="auth-card">
    <p className="eyebrow">ACCOUNT RECOVERY</p>
    <h1>Choose a new password.</h1>
    <form className="auth-form" onSubmit={submit}>
      <label>New password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="field-hint" role="status">{message}</p>}
      {!message && <button className="button" disabled={pending || !token}>{pending ? "Updating..." : "Update password"}</button>}
      {!token && <p className="form-error" role="alert">This reset link is invalid or expired. Request a new one.</p>}
    </form>
    <p className="auth-switch"><Link href="/sign-in">Back to sign in</Link></p>
  </section>;
}

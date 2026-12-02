"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function DeleteAccount() {
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!window.confirm("Request deletion of your account and all associated data?")) return;
    setPending(true);
    setMessage("");
    setError("");
    try {
      const result = await authClient.deleteUser({
        password,
        callbackURL: `${window.location.origin}/`,
      });
      if (result.error) throw new Error(result.error.message || "Could not request account deletion.");
      setMessage("Check your email to confirm account deletion. Your account remains active until you confirm.");
      setPassword("");
    } catch (cause) {
      console.error("Account deletion request failed", cause);
      setError(cause instanceof Error ? cause.message : "Could not request account deletion.");
    } finally {
      setPending(false);
    }
  }

  return <section className="search-panel account-data" aria-labelledby="delete-account-heading">
    <p className="eyebrow">ACCOUNT</p>
    <h2 id="delete-account-heading">Delete your account.</h2>
    <p className="auth-description">This permanently deletes your account and associated meals, plans, custom foods, preferences, and food log after you confirm by email. Open the confirmation link in this signed-in browser.</p>
    <p className="auth-description">Existing backups and files you have downloaded may retain copies of your data.</p>
    <form className="auth-form" onSubmit={submit}>
      <label>Confirm your password<input type="password" autoComplete="current-password" maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="field-hint" role="status">{message}</p>}
      <button className="button button-danger" disabled={pending}>{pending ? "Sending..." : "Request account deletion"}</button>
    </form>
  </section>;
}

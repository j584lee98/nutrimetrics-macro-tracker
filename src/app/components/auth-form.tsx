"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [registeredEmail, setRegisteredEmail] = useState("");
  const [pending, setPending] = useState(false);
  const isSignUp = mode === "sign-up";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");

    try {
      const result = isSignUp
        ? await authClient.signUp.email({
            name: String(form.get("name") ?? "").trim(),
            email,
            password,
            callbackURL: "/dashboard",
          })
        : await authClient.signIn.email({ email, password });

      if (result.error) {
        setError(result.error.message || "Unable to authenticate. Please try again.");
        return;
      }

      if (isSignUp) {
        setRegisteredEmail(email);
        setMessage("Check your email for a verification link before signing in.");
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch (cause) {
      console.error("Authentication request failed", cause);
      setError("Unable to reach the server. Please try again.");
    } finally {
      setPending(false);
    }
  }

  async function resendVerification() {
    setPending(true);
    setError("");
    try {
      const result = await authClient.sendVerificationEmail({
        email: registeredEmail,
        callbackURL: "/",
      });
      if (result.error) throw new Error(result.error.message || "Could not send the verification email.");
      setMessage("If the account needs verification, a new link has been sent.");
    } catch (cause) {
      console.error("Verification email request failed", cause);
      setError(cause instanceof Error ? cause.message : "Could not send the verification email.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="auth-card">
      <p className="eyebrow">YOUR PERSONAL SPACE</p>
      <h1>{isSignUp ? "Create your account." : "Welcome back."}</h1>
      <p className="auth-description">
        {isSignUp ? "Start building a more personal approach to nutrition." : "Sign in to your NutriMetrics account."}
      </p>
      <form className="auth-form" onSubmit={handleSubmit}>
        {isSignUp && (
          <label>
            Name
            <input name="name" type="text" autoComplete="name" required maxLength={100} />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={isSignUp ? "new-password" : "current-password"}
            required
            minLength={isSignUp ? 12 : undefined}
            maxLength={128}
            aria-describedby={isSignUp ? "password-hint" : undefined}
          />
        </label>
        {isSignUp && <p className="field-hint" id="password-hint">Use at least 12 characters.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="field-hint" role="status">{message}</p>}
        <button className="button" type="submit" disabled={pending}>
          {pending ? "Please wait..." : isSignUp ? "Create account" : "Sign in"}
        </button>
      </form>
      {registeredEmail && <button className="text-button" type="button" onClick={resendVerification} disabled={pending}>Resend verification email</button>}
      {!isSignUp && <p className="auth-switch"><Link href="/forgot-password">Forgot your password?</Link></p>}
      <p className="auth-switch">
        {isSignUp ? "Already have an account? " : "New to NutriMetrics? "}
        <Link href={isSignUp ? "/sign-in" : "/sign-up"}>
          {isSignUp ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </div>
  );
}

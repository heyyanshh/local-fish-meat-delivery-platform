"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "lucide-react";

export default function ForgotPasswordClient() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [resetUrl, setResetUrl] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    setResetUrl("");
    const email = new FormData(event.currentTarget).get("email");
    try {
      const response = await fetch("/api/v1/auth/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const result = await response.json();
      if (!response.ok) {
        const problem = result.error === "password_reset_email_not_configured"
          ? "Password reset email is not set up yet. Please contact the project administrator."
          : result.error === "rate_limited"
            ? "Too many reset requests. Please wait a little and try again."
            : "We couldn’t start a password reset. Please try again shortly.";
        throw new Error(problem);
      }
      setMessage(result.message || "If an account matches that email, reset instructions will be sent shortly.");
      setResetUrl(result.resetUrl || "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn’t start a password reset. Please try again shortly.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="subpage"><div className="eyebrow" style={{ justifyContent: "center" }}><span className="eyebrow-line" /> ACCOUNT RECOVERY</div><section className="auth-card"><h1>Let’s get you<br /><em>back in.</em></h1><p className="page-lede">Enter the email address on your account. We’ll send a single-use password reset link.</p><form onSubmit={submit}><div className="field"><label htmlFor="email">Email address</label><input required id="email" name="email" type="email" autoComplete="email" maxLength={254} /></div>{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="notice" role="status">{message}</p>}{resetUrl && <a className="button button-dark" href={resetUrl}><span>Open local reset link</span><ArrowRight size={15} /></a>}{!resetUrl && <button className="button button-dark" disabled={busy} type="submit"><span>{busy ? "Sending…" : "Send reset link"}</span><ArrowRight size={15} /></button>}</form><div className="auth-links"><Link href="/sign-in">Back to sign in</Link></div><p className="small-note">Reset links expire after 30 minutes and can only be used once.</p></section></main>;
}

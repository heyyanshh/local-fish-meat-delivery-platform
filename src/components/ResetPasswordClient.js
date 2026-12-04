"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight } from "lucide-react";

export default function ResetPasswordClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const newPassword = form.get("newPassword");
    if (newPassword !== form.get("confirmPassword")) {
      setError("Those passwords don’t match yet.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/v1/auth/password-reset/consume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword }),
      });
      const result = await response.json();
      if (!response.ok) {
        const problem = result.error === "reset_link_invalid_or_expired"
          ? "This reset link has expired or has already been used. Request a new link to continue."
          : result.error === "rate_limited"
            ? "Too many attempts. Please wait a little and try again."
            : result.error === "invalid_reset_request"
              ? "Choose a password with at least 10 characters."
              : "We couldn’t change your password. Please try again shortly.";
        throw new Error(problem);
      }
      router.replace("/sign-in?reset=success");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn’t change your password. Please try again shortly.");
      setBusy(false);
    }
  }

  return <main className="subpage"><div className="eyebrow" style={{ justifyContent: "center" }}><span className="eyebrow-line" /> ACCOUNT RECOVERY</div><section className="auth-card"><h1>Choose a new<br /><em>password.</em></h1>{token ? <><p className="page-lede">Use at least 10 characters. Your other signed-in sessions will be ended after the change.</p><form onSubmit={submit}><div className="field"><label htmlFor="newPassword">New password</label><input required id="newPassword" name="newPassword" type="password" autoComplete="new-password" minLength={10} maxLength={128} /></div><div className="field"><label htmlFor="confirmPassword">Confirm new password</label><input required id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" minLength={10} maxLength={128} /></div>{error && <p className="form-error" role="alert">{error}</p>}<button className="button button-dark" disabled={busy} type="submit"><span>{busy ? "Changing password…" : "Change password"}</span><ArrowRight size={15} /></button></form></> : <><p className="page-lede">This reset link is incomplete. Request a fresh link to continue.</p><Link className="button button-dark" href="/forgot-password">Request a reset link <ArrowRight size={15} /></Link></>}<div className="auth-links"><Link href="/sign-in">Back to sign in</Link></div></section></main>;
}

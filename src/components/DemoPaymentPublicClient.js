"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Clock3 } from "lucide-react";
import { formatPrice } from "@/lib/products";

const terminalStatuses = new Set(["SUCCESS", "FAILED", "CANCELLED", "EXPIRED"]);
const apiErrors = {
  demo_payment_disabled: "Demo payments are not enabled on this local app.",
  database_not_configured: "The demo database is not configured.",
  authentication_required: "The checkout session is no longer available. Reopen the QR from checkout.",
  order_payment_window_expired: "This demo payment window has expired.",
  payment_intent_not_found: "This demo link is no longer available. Reopen a current QR from checkout.",
  payment_intent_not_pending: "This demo payment attempt has already ended.",
  payment_intent_not_payable: "This demo payment attempt cannot continue.",
  rate_limited: "Please wait a moment, then try again.",
  demo_payment_secret_missing: "Demo payments are not fully configured on this local app yet.",
  demo_payment_unavailable: "The demo payment service is temporarily unavailable.",
  invalid_demo_payment_action: "That demo action could not be completed. Please try again.",
};
const statusCopy = {
  CREATED: "Demo payment ready. This page does not charge you.",
  PENDING: "Waiting for your simulated confirmation.",
  SUCCESS: "Demo payment approved. No money was moved.",
  FAILED: "This demo attempt failed. Ask the checkout device to create a new QR.",
  CANCELLED: "This demo attempt was cancelled.",
  EXPIRED: "This demo link expired. Ask the checkout device to create a new QR.",
};

async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || apiErrors[data.error] || "This demo payment link is unavailable.");
  return data;
}

function formatCountdown(expiresAt, now) {
  if (!expiresAt) return "--:--";
  const seconds = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function DemoPaymentPublicClient({ intentId, token }) {
  const [intent, setIntent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const intentIdValue = intent?.id;
  const intentStatus = intent?.status;

  const refresh = useCallback(async () => {
    if (!token) throw new Error("This demo link is missing its access token. Reopen it from the checkout QR code.");
    const data = await readJson(await fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(intentId)}?token=${encodeURIComponent(token)}`, { cache: "no-store" }));
    return data.paymentIntent;
  }, [intentId, token]);

  useEffect(() => {
    let active = true;
    async function load() {
      try { const current = await refresh(); if (active) { setIntent(current); setNow(Date.now()); setError(""); } }
      catch (cause) { if (active) setError(cause.message || "This demo payment link could not be opened."); }
      finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!intentIdValue || terminalStatuses.has(intentStatus)) return undefined;
    let active = true;
    const timer = window.setInterval(async () => {
      try { const current = await refresh(); if (active) { setIntent(current); setError(""); } }
      catch (cause) { if (active) setError(cause.message || "Could not refresh this demo payment."); }
    }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [intentIdValue, intentStatus, refresh]);

  useEffect(() => {
    if (!intentIdValue) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [intentIdValue]);

  async function simulate(action) {
    setBusy(true); setError("");
    try {
      const data = await readJson(await fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(intentId)}/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, token }),
      }));
      if (data.paymentIntent) setIntent(data.paymentIntent);
    } catch (cause) { setError(cause.message || "This demo action could not be completed."); }
    finally { setBusy(false); }
  }

  return <main className="subpage demo-public-page">
    <div className="demo-public-card">
      <div className="demo-payment-banner"><strong>DEMO ONLY · NO REAL PAYMENT</strong><span>This QR opens a payment simulation. It cannot transfer money.</span></div>
      <div className="eyebrow"><span className="eyebrow-line" /> CUT &amp; CATCH CHECKOUT</div>
      <h1 className="page-title">Confirm the<br /><em>demo payment.</em></h1>
      {loading ? <p className="notice" role="status">Loading the payment simulation…</p> : error && !intent ? <p className="form-error" role="alert">{error}</p> : intent && <>
        {intent.order?.orderNumber && <p className="demo-payment-intro">Order {intent.order.orderNumber}</p>}
        <div className="demo-public-summary"><span>Demo amount</span><strong>{formatPrice(intent.amountPaise)}</strong></div>
        <p className={`demo-payment-status ${intent.status.toLowerCase()}`} role="status" aria-live="polite">{intent.status === "SUCCESS" && <Check size={16} />}{statusCopy[intent.status] || "Checking demo payment status…"}</p>
        <p className="demo-public-countdown"><Clock3 size={15} /> Link expires in <b>{formatCountdown(intent.expiresAt, now)}</b></p>
        {error && <p className="demo-poll-note" role="status">{error}</p>}
        {["CREATED", "PENDING"].includes(intent.status) && <div className="demo-public-actions">
          <button className="button button-dark" type="button" disabled={busy} onClick={() => simulate("success")}>{busy ? "Confirming…" : "Simulate Scan & Pay"}</button>
          <button className="button button-outline" type="button" disabled={busy} onClick={() => simulate("fail")}>Simulate failure</button>
          <button className="demo-cancel-link" type="button" disabled={busy} onClick={() => simulate("cancel")}>Cancel this demo attempt</button>
        </div>}
        {intent.status === "SUCCESS" && <p className="demo-public-finish">Return to the checkout device to view the order status.</p>}
        {intent.status === "FAILED" && <p className="demo-public-finish">Return to checkout and create a new payment attempt.</p>}
      </>}
    </div>
  </main>;
}

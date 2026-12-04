"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, Clock3, QrCode, Smartphone } from "lucide-react";
import Image from "next/image";
import { formatPrice } from "@/lib/products";

const apps = [
  ["MOCK_UPI_APP_A", "PhonePe · demo"],
  ["MOCK_UPI_APP_B", "Google Pay · demo"],
  ["MOCK_UPI_APP_C", "Paytm · demo"],
];
const terminalStatuses = new Set(["SUCCESS", "FAILED", "CANCELLED", "EXPIRED"]);
const apiErrors = {
  demo_payment_disabled: "Demo payments are not enabled on this local app. Choose another payment method.",
  database_not_configured: "Demo UPI and QR need the local database to be running. Choose another payment method for now.",
  authentication_required: "Your sign-in has expired. Sign in again, then return to checkout.",
  order_not_found: "This order is no longer available. Return to checkout and try again.",
  order_not_payable: "This order cannot accept another payment attempt. Check its order status.",
  order_payment_window_expired: "The payment window for this order has expired. Return to checkout to start again.",
  payment_attempt_already_active: "A demo payment attempt is already active for this order. Continue with the current attempt.",
  payment_intent_not_found: "This demo payment attempt is no longer available. Return to checkout and try again.",
  payment_intent_not_pending: "This demo payment attempt has already ended. Start a new attempt from checkout.",
  payment_intent_not_payable: "This demo payment attempt cannot continue. Start a new attempt from checkout.",
  qr_not_available: "The demo QR is not available yet. Please try again.",
  rate_limited: "Please wait a moment, then try the demo payment again.",
  demo_payment_secret_missing: "Demo payments are not fully configured on this local app yet.",
  demo_payment_unavailable: "The demo payment service is temporarily unavailable. Please try again.",
  invalid_demo_payment_request: "The payment details could not be read. Return to checkout and try again.",
  invalid_demo_payment_action: "That demo action could not be completed. Please try again.",
  idempotency_key_conflict: "This order request changed. Return to checkout and start a fresh attempt.",
};
const statusCopy = {
  CREATED: "Preparing your demo payment…",
  PENDING: "Waiting for your confirmation.",
  SUCCESS: "Demo payment approved. No money was moved.",
  FAILED: "This demo payment attempt failed. You can try again.",
  CANCELLED: "This demo payment was cancelled. You can try again.",
  EXPIRED: "This demo payment link expired. Start a new attempt.",
};

async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || apiErrors[data.error] || "The demo payment service is unavailable. Please try again.");
  return data;
}

function countdown(expiresAt, now) {
  if (!expiresAt) return "05:00";
  const seconds = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function intentStatusLabel(status) {
  return statusCopy[status] || "Checking demo payment status…";
}

export default function DemoPaymentFlow({ order, onViewOrder, onBack }) {
  const [method, setMethod] = useState("UPI_APP");
  const [app, setApp] = useState("MOCK_UPI_APP_A");
  const [intent, setIntent] = useState(null);
  const [qr, setQr] = useState(null);
  const [creating, setCreating] = useState(false);
  const [opening, setOpening] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [now, setNow] = useState(0);
  const intentId = intent?.id;
  const intentStatus = intent?.status;

  const updateIntent = useCallback(async (id, token) => {
    const query = token ? `?token=${encodeURIComponent(token)}` : "";
    const data = await readJson(await fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(id)}${query}`, { cache: "no-store" }));
    return data.paymentIntent;
  }, []);

  useEffect(() => {
    if (!intentId || terminalStatuses.has(intentStatus)) return undefined;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const current = await updateIntent(intentId);
        if (active && current) { setIntent(current); setPollError(""); }
      } catch {
        if (active) setPollError("Connection interrupted. We’ll keep checking while this payment link is open.");
      }
    }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [intentId, intentStatus, updateIntent]);

  useEffect(() => {
    if (!intentId) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [intentId]);

  async function beginPayment() {
    setCreating(true); setError(""); setPollError(""); setIntent(null); setQr(null); setOpening(false);
    try {
      const data = await readJson(await fetch("/api/v1/payments/demo/intents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, method, ...(method === "UPI_APP" ? { app } : {}), idempotencyKey: crypto.randomUUID() }),
      }));
      if (!data.paymentIntent?.id) throw new Error("The demo payment could not be started. Please try again.");
      setIntent(data.paymentIntent);
      setNow(Date.now());
      if (method === "UPI_APP") {
        setOpening(true);
        window.setTimeout(() => setOpening(false), 2600);
      } else {
        try {
          const qrData = await readJson(await fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(data.paymentIntent.id)}/qr`, { cache: "no-store" }));
          setQr(qrData);
        } catch (cause) {
          setError(cause.message || "The demo QR could not be loaded.");
        }
      }
    } catch (cause) {
      setError(cause.message || "The demo payment could not be started. Please try again.");
    } finally { setCreating(false); }
  }

  async function simulate(action) {
    if (!intent) return;
    setActionBusy(true); setError("");
    try {
      const data = await readJson(await fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(intent.id)}/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      }));
      if (data.paymentIntent) setIntent(data.paymentIntent);
    } catch (cause) { setError(cause.message || "This demo action could not be completed."); }
    finally { setActionBusy(false); }
  }

  const canRetry = intent && ["FAILED", "CANCELLED", "EXPIRED"].includes(intent.status);

  return <section className="form-panel demo-payment-panel" aria-labelledby="demo-payment-title">
    <div className="demo-payment-banner"><strong>DEMO ONLY · NO REAL PAYMENT</strong><span>This experience does not open a UPI app, move money, or collect payment credentials.</span></div>
    <h2 id="demo-payment-title">Demo payment</h2>
    <p className="demo-payment-intro">Order {order.orderNumber || order.id} · {formatPrice(intent?.amountPaise ?? order.totalPaise ?? order.total ?? 0)}</p>

    {!intent && <>
      {onBack && <button className="payment-method-back" type="button" onClick={onBack}><ArrowLeft size={14} /> Back to payment choices</button>}
      <div className="demo-payment-tabs" role="group" aria-label="Choose demo payment method">
        <button type="button" aria-pressed={method === "UPI_APP"} className={method === "UPI_APP" ? "active" : ""} onClick={() => setMethod("UPI_APP")}><Smartphone size={16} /> UPI app</button>
        <button type="button" aria-pressed={method === "QR"} className={method === "QR" ? "active" : ""} onClick={() => setMethod("QR")}><QrCode size={16} /> QR code</button>
      </div>
      {method === "UPI_APP" ? <fieldset className="demo-app-list"><legend>Choose a mock app</legend>{apps.map(([value, label]) => <label key={value} className="demo-app-option"><input type="radio" name="demoApp" value={value} checked={app === value} onChange={() => setApp(value)} /><span>{label}</span></label>)}</fieldset> : <div className="notice demo-explainer">A demo link will appear as a QR code. Open it on another device to try the simulated scan flow.</div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button-dark demo-start-button" type="button" onClick={beginPayment} disabled={creating}>{creating ? "Preparing demo payment…" : method === "QR" ? "Show demo QR" : `Continue with ${apps.find(([value]) => value === app)?.[1]}`}<span aria-hidden="true">→</span></button>
    </>}

    {intent && <div className="demo-payment-session">
      <div className="demo-payment-meta"><div><small>AMOUNT</small><strong>{formatPrice(intent.amountPaise)}</strong></div><div className="demo-countdown" aria-label={`Payment link expires in ${countdown(intent.expiresAt, now)}`}><Clock3 size={15} /><span>{countdown(intent.expiresAt, now)}</span></div></div>
      <p className={`demo-payment-status ${intent.status.toLowerCase()}`} role="status" aria-live="polite">{intent.status === "SUCCESS" && <Check size={16} />}{intentStatusLabel(intent.status)}</p>
      {method === "QR" && <div className="demo-qr-area">
        {qr?.qrDataUrl ? <Image className="demo-payment-qr" src={qr.qrDataUrl} alt="Demo QR code that opens a non-payable payment simulation" width={250} height={250} unoptimized /> : <div className="demo-qr-loading" role="status">Loading the demo QR…</div>}
        <p>This QR opens a demo page only. It is not a UPI payment QR and cannot transfer money.</p>
        {qr?.paymentUrl && <a className="demo-public-link" href={qr.paymentUrl} target="_blank" rel="noreferrer">Open the demo on another device <span aria-hidden="true">↗</span></a>}
        <button className="button button-dark demo-start-button" type="button" disabled={actionBusy || !["CREATED", "PENDING"].includes(intent.status)} onClick={() => simulate("success")}>{actionBusy ? "Confirming demo payment…" : "Simulate Scan & Pay"}</button>
      </div>}
      {method === "UPI_APP" && <div className="demo-app-panel">
        {opening ? <div className="demo-opening" role="status" aria-live="polite">Opening {apps.find(([value]) => value === app)?.[1]}…<span>The app connection is simulated inside this page.</span></div> : ["CREATED", "PENDING"].includes(intent.status) ? <div className="demo-sim-controls"><button className="button button-dark" type="button" disabled={actionBusy} onClick={() => simulate("success")}>{actionBusy ? "Confirming…" : "Approve demo payment"}</button><button className="button button-outline" type="button" disabled={actionBusy} onClick={() => simulate("fail")}>Simulate failure</button></div> : null}
      </div>}
      {(intent.status === "CREATED" || intent.status === "PENDING") && <button className="demo-cancel-link" type="button" disabled={actionBusy} onClick={() => simulate("cancel")}>Cancel this demo attempt</button>}
      {pollError && <p className="demo-poll-note" role="status">{pollError}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {intent.status === "SUCCESS" && <button className="button button-dark demo-start-button" type="button" onClick={onViewOrder}>View order status <span aria-hidden="true">→</span></button>}
      {canRetry && <div className="demo-retry-actions"><button className="button button-dark" type="button" onClick={beginPayment} disabled={creating}>{creating ? "Starting a new attempt…" : "Retry demo payment"}</button><button className="button button-outline" type="button" onClick={() => { setIntent(null); setQr(null); setError(""); setOpening(false); }}>Choose another method</button></div>}
    </div>}
  </section>;
}

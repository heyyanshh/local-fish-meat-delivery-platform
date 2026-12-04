"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Clock3, LoaderCircle, QrCode, Smartphone, X } from "lucide-react";
import { useCart } from "@/components/CartProvider";
import { formatPrice } from "@/lib/products";

const terminalStatuses = new Set(["SUCCESS", "FAILED", "CANCELLED", "EXPIRED"]);
const appLabels = {
  MOCK_UPI_APP_A: "PhonePe · demo",
  MOCK_UPI_APP_B: "Google Pay · demo",
  MOCK_UPI_APP_C: "Paytm · demo",
};
const apiErrors = {
  demo_payment_disabled: "Demo payments are not enabled on this site.",
  database_not_configured: "The order database is unavailable. Please try again later.",
  authentication_required: "Your sign-in is no longer available. Sign in and reopen checkout.",
  payment_intent_not_found: "This demo payment attempt could not be found. Return to checkout and try again.",
  payment_intent_not_pending: "This demo payment attempt has already ended.",
  payment_intent_not_payable: "This demo payment attempt can no longer continue.",
  demo_payment_secret_missing: "Demo payments are not configured on this site yet.",
  rate_limited: "Please wait a moment, then try again.",
};
const statusCopy = {
  CREATED: "Preparing your demo payment…",
  PENDING: "Waiting for your simulated confirmation.",
  SUCCESS: "Demo payment succeeded. No money was moved.",
  FAILED: "The demo payment failed. You can try another method or retry.",
  CANCELLED: "The demo payment was cancelled. You can choose another method.",
  EXPIRED: "The demo payment window expired. Start a new attempt to continue.",
};

async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || apiErrors[data.error] || "The demo payment service is temporarily unavailable.");
  return data;
}

function formatCountdown(expiresAt, now) {
  if (!expiresAt) return "--:--";
  const seconds = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function DemoPaymentResultClient({ intentId, resumed = false }) {
  const router = useRouter();
  const { clear } = useCart();
  const qrRequested = useRef(false);
  const [intent, setIntent] = useState(null);
  const [order, setOrder] = useState(null);
  const [qr, setQr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [qrLoading, setQrLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const status = intent?.status;
  const intentIsTerminal = terminalStatuses.has(status);
  const isQr = intent?.method === "QR";
  const providerLabel = isQr ? "QR scan · demo" : appLabels[intent?.app] || "UPI app · demo";

  const refresh = useCallback(async () => {
    const data = await readJson(await fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(intentId)}`, { cache: "no-store" }));
    return data;
  }, [intentId]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await refresh();
        if (active) {
          setIntent(data.paymentIntent);
          setOrder(data.order);
          setNow(Date.now());
          setError("");
        }
      } catch (cause) {
        if (active) setError(cause.message || "This demo payment could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!intent?.id || intentIsTerminal) return undefined;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const data = await refresh();
        if (active && data.paymentIntent) {
          setIntent(data.paymentIntent);
          setOrder(data.order);
          setPollError("");
        }
      } catch {
        if (active) setPollError("Connection interrupted. We’ll keep checking the payment status.");
      }
    }, 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [intent?.id, intentIsTerminal, refresh]);

  useEffect(() => {
    if (!intent?.id || intent.method !== "QR" || !["CREATED", "PENDING"].includes(intent.status) || qr || qrRequested.current) return undefined;
    let active = true;
    qrRequested.current = true;
    setQrLoading(true);
    fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(intent.id)}/qr`, { cache: "no-store" })
      .then(readJson)
      .then((data) => { if (active) setQr(data); })
      .catch((cause) => { if (active) setError(cause.message || "The demo QR could not be loaded."); })
      .finally(() => { if (active) setQrLoading(false); });
    return () => { active = false; };
  }, [intent?.id, intent?.method, intent?.status, qr]);

  useEffect(() => {
    if (!intent?.id) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [intent?.id]);

  async function simulate(action) {
    if (!intent || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await readJson(await fetch(`/api/v1/payments/demo/intents/${encodeURIComponent(intent.id)}/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      }));
      if (data.paymentIntent) setIntent(data.paymentIntent);
      if (data.order) setOrder(data.order);
    } catch (cause) {
      setError(cause.message || "This demo action could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  function viewOrder() {
    if (!order?.id) return;
    clear();
    router.push(`/orders/${encodeURIComponent(order.id)}`);
  }

  function tryAgain() {
    if (!order?.id) return;
    router.push(`/payment/${encodeURIComponent(order.id)}`);
  }

  if (loading) return <main className="subpage demo-result-page"><div className="demo-result-card"><p className="notice" role="status">Loading your payment page…</p></div></main>;
  if (!intent) return <main className="subpage demo-result-page"><div className="demo-result-card"><div className="eyebrow"><span className="eyebrow-line" /> DEMO CHECKOUT</div><h1 className="page-title">Payment page<br /><em>unavailable.</em></h1><p className="form-error" role="alert">{error || "This payment attempt could not be loaded."}</p><Link className="button button-dark" href="/checkout"><ArrowLeft size={15} /> Return to checkout</Link></div></main>;

  const succeeded = status === "SUCCESS";
  const failed = ["FAILED", "CANCELLED", "EXPIRED"].includes(status);
  const outcomeClass = succeeded ? "success" : failed ? "failed" : "waiting";
  const amount = intent.amountPaise ?? order?.totalPaise ?? 0;

  return <main className="subpage demo-result-page">
    <div className="breadcrumbs"><Link href={`/payment/${encodeURIComponent(order?.id || "")}`}><ArrowLeft size={13} /> Payment choices</Link><span>/</span><span>Demo result</span></div>
    <section className={`demo-result-card ${outcomeClass}`} aria-live="polite" aria-labelledby="demo-result-title">
      <div className="demo-payment-banner"><strong>DEMO ONLY · NO REAL PAYMENT</strong><span>This is a simulation. No UPI app is opened and no money is moved.</span></div>
      <div className={`demo-result-icon ${outcomeClass}`} aria-hidden="true">
        {succeeded ? <Check size={34} strokeWidth={2.5} /> : failed ? <X size={32} strokeWidth={2.5} /> : <LoaderCircle size={31} strokeWidth={2} />}
      </div>
      <div className="eyebrow"><span className="eyebrow-line" /> {providerLabel.toUpperCase()}</div>
      <h1 id="demo-result-title" className="page-title">{succeeded ? <>Payment<br /><em>succeeded.</em></> : failed ? <>Payment<br /><em>{status === "FAILED" ? "failed." : status === "CANCELLED" ? "cancelled." : "expired."}</em></> : <>Confirm your<br /><em>demo payment.</em></>}</h1>
      <p className="page-lede">{statusCopy[status] || "Waiting for the demo payment service."}</p>
      <div className="demo-result-summary"><span>{order?.orderNumber ? `Order ${order.orderNumber}` : "Demo order"}</span><strong>{formatPrice(amount)}</strong></div>
      {resumed && <p className="notice">Reopened your existing payment attempt.</p>}
      {!intentIsTerminal && <p className="demo-result-countdown"><Clock3 size={15} /> Payment link expires in <b>{formatCountdown(intent.expiresAt, now)}</b></p>}

      {isQr && !intentIsTerminal && <div className="demo-result-qr">
        {qr?.qrDataUrl ? <Image className="demo-payment-qr" src={qr.qrDataUrl} alt="Demo QR code that opens this non-payable payment simulation" width={250} height={250} unoptimized /> : <div className="demo-qr-loading" role="status">{qrLoading ? "Preparing your demo QR…" : "The demo QR will appear here."}</div>}
        <p>Scan to open the demo confirmation page on your phone. This is not a UPI QR and cannot transfer money.</p>
        {qr?.paymentUrl && <a className="demo-public-link" href={qr.paymentUrl} target="_blank" rel="noreferrer">Open the demo page on another device <span aria-hidden="true">↗</span></a>}
      </div>}

      {pollError && <p className="demo-poll-note" role="status">{pollError}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!intentIsTerminal && <>
        <div className="demo-result-progress" aria-hidden="true"><span /></div>
        <p className="demo-result-help">{isQr ? "Use your phone to open the demo QR, or simulate its result here." : `This is a pretend ${providerLabel.replace(" · demo", "")} handoff. Choose an outcome below.`}</p>
        <div className="demo-result-actions">
          <button className="button button-dark" type="button" disabled={busy || (isQr && !qr?.qrDataUrl)} onClick={() => simulate("success")}>
            {busy ? "Updating…" : isQr ? "Simulate Scan & Pay" : "Simulate successful payment"}<ArrowRight size={15} />
          </button>
          <button className="button button-outline" type="button" disabled={busy} onClick={() => simulate("fail")}>Simulate payment failure</button>
        </div>
        <button className="demo-cancel-link" type="button" disabled={busy} onClick={() => simulate("cancel")}>Cancel this demo payment</button>
      </>}
      {succeeded && <button className="button button-dark demo-result-primary" type="button" onClick={viewOrder}>View order status <ArrowRight size={15} /></button>}
      {failed && <div className="demo-result-actions">
        <button className="button button-dark" type="button" onClick={tryAgain}>Try another payment method <ArrowRight size={15} /></button>
        <Link className="button button-outline" href={`/payment/${encodeURIComponent(order?.id || "")}`}><Smartphone size={15} /> Return to payment choices</Link>
      </div>}
    </section>
  </main>;
}

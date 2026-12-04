"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUpRight, QrCode, Smartphone } from "lucide-react";
import { formatPrice } from "@/lib/products";

const providers = [
  { app: "MOCK_UPI_APP_A", label: "PhonePe", mark: "P", detail: "Open a simulated PhonePe checkout." },
  { app: "MOCK_UPI_APP_B", label: "Google Pay", mark: "G", detail: "Open a simulated Google Pay checkout." },
  { app: "MOCK_UPI_APP_C", label: "Paytm", mark: "₹", detail: "Open a simulated Paytm checkout." },
  { app: null, label: "Scan a QR code", mark: "QR", detail: "Show a demo QR that opens this payment simulation." },
];

const apiErrors = {
  demo_payment_disabled: "Demo payments are not enabled on this site. Choose another payment method.",
  database_not_configured: "The order database is unavailable. Please try again later.",
  authentication_required: "Sign in to start a demo payment, then return to checkout.",
  order_not_found: "We couldn’t find this order. Return to checkout and try again.",
  order_not_payable: "This order can’t accept another payment attempt. Check its order status.",
  order_payment_window_expired: "The payment window expired. Return to checkout to start again.",
  payment_attempt_conflict_retry: "A payment attempt just started. Choose the same option again to reopen it.",
  demo_payment_secret_missing: "Demo payments are not configured on this site yet.",
  rate_limited: "Please wait a moment, then try again.",
};

async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || apiErrors[data.error] || "The demo payment service is unavailable. Please try again.");
  return data;
}

export default function DemoPaymentFlow({ order, onBack }) {
  const router = useRouter();
  const [busyProvider, setBusyProvider] = useState("");
  const [error, setError] = useState("");

  async function beginPayment(provider) {
    if (busyProvider) return;
    setBusyProvider(provider.label);
    setError("");
    try {
      const data = await readJson(await fetch("/api/v1/payments/demo/intents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          method: provider.app ? "UPI_APP" : "QR",
          ...(provider.app ? { app: provider.app } : {}),
          idempotencyKey: crypto.randomUUID(),
        }),
      }));
      if (!data.paymentIntent?.id) throw new Error("The demo payment could not be started. Please try again.");
      const resumed = data.resumed ? "?resumed=1" : "";
      router.push(`/demo-payment/${encodeURIComponent(data.paymentIntent.id)}${resumed}`);
    } catch (cause) {
      setError(cause.message || "The demo payment could not be started. Please try again.");
      setBusyProvider("");
    }
  }

  return <section className="form-panel demo-payment-panel" aria-labelledby="demo-payment-title">
    <div className="demo-payment-banner"><strong>DEMO ONLY · NO REAL PAYMENT</strong><span>No UPI app is opened, no money moves, and no payment credentials are collected.</span></div>
    <h2 id="demo-payment-title">Choose a demo payment option</h2>
    <p className="demo-payment-intro">Order {order.orderNumber || order.id} · {formatPrice(order.totalPaise ?? order.total ?? 0)}</p>
    {onBack && <button className="payment-method-back" type="button" onClick={onBack} disabled={Boolean(busyProvider)}><ArrowLeft size={14} /> Back to payment choices</button>}
    <div className="demo-provider-grid" aria-label="Demo payment providers">
      {providers.map((provider) => <button
        className={`demo-provider-option ${provider.app ? "" : "qr"}`}
        type="button"
        key={provider.label}
        disabled={Boolean(busyProvider)}
        onClick={() => beginPayment(provider)}
      >
        <span className="demo-provider-mark" aria-hidden="true">{provider.mark}</span>
        <span className="demo-provider-copy"><strong>{busyProvider === provider.label ? "Opening…" : provider.label}</strong><small>{provider.detail}</small></span>
        {provider.app ? <Smartphone size={17} aria-hidden="true" /> : <QrCode size={18} aria-hidden="true" />}
      </button>)}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {busyProvider && <p className="notice" role="status" aria-live="polite">Preparing {busyProvider}. The next page will show the payment status.</p>}
    <p className="demo-flow-note"><ArrowUpRight size={13} /> Choose an option to open its separate payment page. There you can simulate a successful or failed result.</p>
  </section>;
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Banknote, CreditCard } from "lucide-react";
import { useCart } from "@/components/CartProvider";
import DemoPaymentFlow from "@/components/DemoPaymentFlow";
import { formatPrice } from "@/lib/products";

async function readJson(response) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "payment_unavailable");
  return result;
}

const messages = {
  authentication_required: "Sign in to choose how you want to pay for this order.",
  order_not_found: "We couldn’t find this order. Return to checkout and try again.",
  database_not_configured: "The local database is unavailable. Please start it and try again.",
  order_payment_window_expired: "This order’s payment window expired. Return to checkout to place it again.",
  payment_attempt_already_started: "An online payment attempt has already started. Finish or retry that attempt first.",
  payment_choice_closed: "This order can no longer change its payment choice. Check the order status.",
};

export default function PaymentMethodClient({ orderId }) {
  const router = useRouter();
  const { clear } = useCart();
  const [order, setOrder] = useState(null);
  const [choice, setChoice] = useState("");
  const [onlineStarted, setOnlineStarted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/v1/orders/${encodeURIComponent(orderId)}`, { cache: "no-store", signal: controller.signal })
      .then(readJson)
      .then(({ order: nextOrder }) => {
        if (controller.signal.aborted) return;
        if (!nextOrder || nextOrder.paymentMethod !== "DEMO") throw new Error("payment_choice_closed");
        setOrder(nextOrder);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(messages[cause.message] || cause.message || "We couldn’t load this order.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [orderId]);

  async function chooseCashOnDelivery() {
    setBusy(true);
    setError("");
    try {
      const result = await readJson(await fetch(`/api/v1/orders/${encodeURIComponent(orderId)}/demo-cod`, { method: "POST" }));
      clear();
      router.push(`/orders/${encodeURIComponent(result.order.id)}`);
    } catch (cause) {
      setError(messages[cause.message] || "Cash on delivery could not be selected. Please try again.");
      setBusy(false);
    }
  }

  if (loading) return <main className="subpage payment-method-page"><p role="status">Loading your payment options…</p></main>;
  if (error && !order) return <main className="subpage payment-method-page"><div className="breadcrumbs"><Link href="/checkout"><ArrowLeft size={13} /> Back to checkout</Link></div><p className="form-error" role="alert">{error}</p></main>;
  if (!order) return null;

  const orderIsPayable = order.status === "AWAITING_PAYMENT" && order.paymentStatus === "PENDING";
  return <main className="subpage payment-method-page">
    <div className="breadcrumbs"><Link href="/checkout"><ArrowLeft size={13} /> Back to checkout</Link><span>/</span><span>Payment</span></div>
    <div className="eyebrow"><span className="eyebrow-line" /> ORDER {order.orderNumber}</div>
    <h1 className="page-title">Choose how<br /><em>you’d like to pay.</em></h1>
    <p className="page-lede">Order total <strong>{formatPrice(order.totalPaise)}</strong>. Choose cash on delivery or continue with a simulated online payment.</p>
    <section className="payment-method-card">
      <div className="payment-method-demo-banner"><strong>LOCAL DEMO</strong><span>Online payment is simulated. No payment is sent and no money is moved.</span></div>
      {!onlineStarted && <>
        <div className="payment-method-options" role="radiogroup" aria-label="Choose a payment method">
          <label className={`payment-method-option ${choice === "COD" ? "selected" : ""}`}>
            <input type="radio" name="paymentChoice" value="COD" checked={choice === "COD"} onChange={() => { setChoice("COD"); setError(""); }} />
            <Banknote size={20} aria-hidden="true" />
            <span><strong>Cash on delivery</strong><small>Pay when your order arrives.</small></span>
          </label>
          <label className={`payment-method-option ${choice === "ONLINE" ? "selected" : ""}`}>
            <input type="radio" name="paymentChoice" value="ONLINE" checked={choice === "ONLINE"} onChange={() => { setChoice("ONLINE"); setError(""); }} />
            <CreditCard size={20} aria-hidden="true" />
            <span><strong>Online payment · demo</strong><small>Choose a mock UPI app or scan a demo QR code.</small></span>
          </label>
        </div>
        {!orderIsPayable && <p className="notice warning">This order is no longer waiting for a payment choice. View its current status from your account.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-dark payment-method-continue" type="button" disabled={!choice || busy || !orderIsPayable} onClick={choice === "COD" ? chooseCashOnDelivery : () => setOnlineStarted(true)}>
          <span>{busy ? "Saving your choice…" : choice === "COD" ? "Place order · cash on delivery" : choice === "ONLINE" ? "Continue to online payment" : "Choose a payment method"}</span><ArrowRight size={16} />
        </button>
      </>}
      {onlineStarted && orderIsPayable && <>
        <div className="payment-method-online-heading"><h2>Choose an online demo option</h2><p>Select PhonePe, Google Pay, Paytm, or the QR option below. These controls are demonstrations only.</p></div>
        <DemoPaymentFlow order={order} onBack={() => setOnlineStarted(false)} onViewOrder={() => { clear(); router.push(`/orders/${encodeURIComponent(order.id)}`); }} />
      </>}
    </section>
  </main>;
}

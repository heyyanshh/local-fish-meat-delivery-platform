"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatPrice } from "@/lib/products";
import styles from "./payments.module.css";

const statusOptions = ["CREATED", "PENDING", "SUCCESS", "FAILED", "CANCELLED", "EXPIRED"];
const methodOptions = ["UPI_APP", "QR"];
const simulationActions = [
  { action: "success", label: "Simulate success" },
  { action: "fail", label: "Simulate failure" },
  { action: "cancel", label: "Simulate cancel" },
  { action: "expire", label: "Simulate expiry" },
];

function readable(value) {
  return String(value || "—").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function readableApp(value) {
  return ({ MOCK_UPI_APP_A: "Mock UPI App A", MOCK_UPI_APP_B: "Mock UPI App B", MOCK_UPI_APP_C: "Mock UPI App C" })[value] || readable(value);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function dateTimeValue(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "—";
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${(minutes / 60).toFixed(1)} hr`;
}

function shortHash(hash) {
  if (!hash || typeof hash !== "string") return "Unavailable";
  return hash.length > 20 ? `${hash.slice(0, 12)}…${hash.slice(-6)}` : hash;
}

function getStatusCounts(metrics) {
  return metrics?.byStatus || metrics?.countsByStatus || {};
}

function paymentMetrics(metrics) {
  const counts = getStatusCounts(metrics);
  const succeeded = Number(counts.SUCCESS ?? metrics?.successCount ?? 0);
  const failed = Number(counts.FAILED ?? metrics?.failureCount ?? 0);
  const unsuccessful = failed + Number(counts.CANCELLED ?? 0) + Number(counts.EXPIRED ?? 0);
  const terminal = Number(counts.SUCCESS ?? 0) + Number(counts.FAILED ?? 0) + Number(counts.CANCELLED ?? 0) + Number(counts.EXPIRED ?? 0);
  const pending = Number(metrics?.pendingCount ?? counts.PENDING ?? 0);
  const successRate = metrics?.successRatePct ?? metrics?.successRate;
  const failureRate = metrics?.failureRatePct ?? metrics?.failureRate;
  const duration = metrics?.averagePaymentTimeMs ?? metrics?.averageDurationMs;
  const durationCount = metrics?.averagePaymentTimeSampleCount ?? metrics?.durationSampleCount;
  return [
    { label: "Success rate", value: successRate == null ? (terminal ? `${((succeeded / terminal) * 100).toFixed(1)}%` : "—") : `${Number(successRate).toFixed(1)}%`, detail: `${succeeded} of ${terminal} terminal attempts` },
    { label: "Failure rate", value: failureRate == null ? (terminal ? `${((unsuccessful / terminal) * 100).toFixed(1)}%` : "—") : `${Number(failureRate).toFixed(1)}%`, detail: `${unsuccessful} of ${terminal} unsuccessful attempts` },
    { label: "Pending", value: metrics?.pendingCount == null && counts.PENDING == null ? "—" : String(pending), detail: "Current filtered attempts" },
    { label: "Average payment time", value: formatDuration(duration), detail: `${durationCount == null ? "Completed attempts only" : `${durationCount} completed samples`}` },
  ];
}

function maskMaybeKey(key) {
  if (!key) return "Not recorded";
  if (String(key).includes("•")) return key;
  const value = String(key);
  return value.length <= 8 ? `${value.slice(0, 2)}••••` : `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

export default function AdminPaymentsClient() {
  const [filters, setFilters] = useState({ status: "", method: "", from: "", to: "", orderId: "" });
  const [appliedFilters, setAppliedFilters] = useState(filters);
  const [payments, setPayments] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [selectedId, setSelectedId] = useState("");
  const selectedIdRef = useRef("");
  const [nextCursor, setNextCursor] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const query = useMemo(() => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(appliedFilters)) if (value) params.set(key, value.trim());
    return params.toString();
  }, [appliedFilters]);

  const loadPayments = useCallback(async ({ retainSelection = false, cursor = "", append = false } = {}) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams(query);
      if (cursor) params.set("cursor", cursor);
      const response = await fetch(`/api/v1/admin/payments${params.size ? `?${params}` : ""}`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "payments_unavailable");
      const nextRows = Array.isArray(result.payments) ? result.payments : [];
      setPayments((current) => append ? [...current, ...nextRows] : nextRows);
      setMetrics(result.metrics || null);
      setNextCursor(result.nextCursor || "");
      if (!append) {
        const currentId = selectedIdRef.current;
        const nextSelected = retainSelection && nextRows.some((row) => row.id === currentId) ? currentId : nextRows[0]?.id || "";
        setSelectedId(nextSelected);
        if (!nextSelected) setDetail(null);
      }
    } catch (loadError) {
      setError(loadError.message === "database_not_configured" ? "The payment database is not connected." : "Payments could not be loaded. Refresh and try again.");
      if (!append) setPayments([]);
      setMetrics(null);
    } finally {
      if (append) setLoadingMore(false);
      else setLoading(false);
    }
  }, [query]);

  const loadDetail = useCallback(async (id) => {
    if (!id) { setDetail(null); return; }
    setDetailLoading(true);
    try {
      const response = await fetch(`/api/v1/admin/payments/${encodeURIComponent(id)}`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "payment_unavailable");
      setDetail(result);
    } catch {
      setDetail(null);
      setError("Payment details could not be loaded. Select the record again to retry.");
    } finally { setDetailLoading(false); }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadPayments(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPayments]);
  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  useEffect(() => {
    if (!selectedId) return undefined;
    const timer = window.setTimeout(() => { void loadDetail(selectedId); }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedId, loadDetail]);

  function changeFilter(key, value) { setFilters((current) => ({ ...current, [key]: value })); }
  function applyFilters(event) { event.preventDefault(); setNotice(""); setAppliedFilters({ ...filters, orderId: filters.orderId.trim() }); }
  function clearFilters() {
    const empty = { status: "", method: "", from: "", to: "", orderId: "" };
    setFilters(empty); setAppliedFilters(empty); setNotice("");
  }

  async function simulate(action, label) {
    const payment = detail?.payment;
    if (!payment || !window.confirm(`${label} for payment ${payment.id}? This updates the demo payment and its linked order.`)) return;
    setBusyAction(action); setNotice(""); setError("");
    try {
      const response = await fetch(`/api/v1/admin/payments/${encodeURIComponent(payment.id)}/simulate`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = result.error === "transition_not_allowed" || result.error === "payment_not_pending" ? "This payment is no longer pending, so it cannot be simulated again." : result.error === "payment_not_found" ? "This payment no longer exists." : "The demo payment could not be updated. Refresh and try again.";
        throw new Error(message);
      }
      setNotice(result.duplicate ? "This simulation had already been applied." : `Demo payment marked ${readable(result.payment?.status)}.`);
      await loadPayments({ retainSelection: true });
      await loadDetail(payment.id);
    } catch (simulationError) { setError(simulationError.message || "The demo payment could not be updated."); }
    finally { setBusyAction(""); }
  }

  const metricCards = paymentMetrics(metrics);
  const selectedPayment = detail?.payment;
  const timeline = useMemo(() => {
    const audit = (detail?.auditEvents || []).map((event) => ({ ...event, kind: "audit", timestamp: event.createdAt }));
    const hooks = (detail?.webhookEvents || []).map((event) => ({ ...event, kind: "webhook", timestamp: event.processedAt || event.createdAt }));
    return [...audit, ...hooks].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }, [detail]);

  return <div className={styles.dashboard}>
    <div className={styles.headerRow}><div><h2>Payment activity</h2><p>Metrics reflect the matching payment records only. No sample values are added.</p></div><button type="button" className={styles.refreshButton} disabled={loading || loadingMore} onClick={() => loadPayments({ retainSelection: true })}>{loading ? "Refreshing…" : "Refresh"}</button></div>
    <div className={styles.metricGrid} aria-label="Payment metrics">
      {metricCards.map((metric) => <article className={styles.metric} key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.detail}</small></article>)}
    </div>

    <form className={styles.filters} onSubmit={applyFilters} aria-label="Filter demo payments">
      <label>Status<select value={filters.status} onChange={(event) => changeFilter("status", event.target.value)}><option value="">All statuses</option>{statusOptions.map((status) => <option value={status} key={status}>{readable(status)}</option>)}</select></label>
      <label>Method<select value={filters.method} onChange={(event) => changeFilter("method", event.target.value)}><option value="">All methods</option>{methodOptions.map((method) => <option value={method} key={method}>{readable(method)}</option>)}</select></label>
      <label>From<input type="date" value={filters.from} onChange={(event) => changeFilter("from", event.target.value)} /></label>
      <label>To<input type="date" value={filters.to} onChange={(event) => changeFilter("to", event.target.value)} /></label>
      <label className={styles.orderFilter}>Order ID<input type="search" value={filters.orderId} onChange={(event) => changeFilter("orderId", event.target.value)} placeholder="Find an order" maxLength={100} /></label>
      <div className={styles.filterActions}><button className={styles.applyButton} type="submit">Apply filters</button><button className={styles.clearButton} type="button" onClick={clearFilters}>Clear</button></div>
    </form>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {loading ? <p className={styles.state} role="status">Loading matching payments…</p> : payments.length === 0 ? <div className={styles.state}><strong>No matching payment records</strong><span>Try a different filter. Metrics remain blank when there are no records.</span></div> : <div className={styles.contentGrid}>
      <section className={styles.listPanel} aria-labelledby="payments-list-title">
        <div className={styles.panelHeading}><h3 id="payments-list-title">Payments</h3><span>{metrics?.total ?? payments.length} matching</span></div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Payment</th><th>Status</th><th>Method</th><th>Amount</th><th>Created</th></tr></thead>
            <tbody>{payments.map((payment) => <tr key={payment.id} className={payment.id === selectedId ? styles.selectedRow : ""}>
              <td><button type="button" className={styles.rowSelect} aria-pressed={payment.id === selectedId} onClick={() => setSelectedId(payment.id)}><b>{payment.order?.orderNumber || payment.orderId || payment.id}</b><small>{payment.id}</small></button></td>
              <td><span className={`${styles.status} ${styles[`status_${String(payment.status).toLowerCase()}`] || ""}`}>{readable(payment.status)}</span></td>
              <td>{readable(payment.method)}{payment.app ? <small className={styles.subline}>{readableApp(payment.app)}</small> : null}</td>
              <td>{formatPrice(payment.amountPaise)}</td>
              <td>{formatDate(payment.createdAt)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {nextCursor && <button type="button" className={styles.loadMore} disabled={loadingMore} onClick={() => loadPayments({ cursor: nextCursor, append: true })}>{loadingMore ? "Loading more…" : "Load more payments"}</button>}
      </section>

      <section className={styles.detailPanel} aria-labelledby="payment-detail-title" aria-live="polite">
        {detailLoading ? <p className={styles.state}>Loading payment detail…</p> : !selectedPayment ? <p className={styles.state}>Select a payment to inspect its history.</p> : <>
          <div className={styles.panelHeading}><div><h3 id="payment-detail-title">Payment detail</h3><span>{selectedPayment.id}</span></div><span className={`${styles.status} ${styles[`status_${String(selectedPayment.status).toLowerCase()}`] || ""}`}>{readable(selectedPayment.status)}</span></div>
          <dl className={styles.summary}>
            <div><dt>Order</dt><dd>{selectedPayment.order?.orderNumber || selectedPayment.orderId || "—"}</dd></div>
            <div><dt>Order status</dt><dd>{readable(selectedPayment.order?.status)}</dd></div>
            <div><dt>Payment amount</dt><dd>{formatPrice(selectedPayment.amountPaise)} {selectedPayment.currency}</dd></div>
            <div><dt>Method</dt><dd>{readable(selectedPayment.method)}{selectedPayment.app ? ` · ${readableApp(selectedPayment.app)}` : ""}</dd></div>
            <div><dt>Created</dt><dd>{formatDate(selectedPayment.createdAt)}</dd></div>
            <div><dt>Expires</dt><dd>{formatDate(selectedPayment.expiresAt)}</dd></div>
            <div><dt>Idempotency key</dt><dd>{maskMaybeKey(detail.idempotency?.keyMasked || detail.idempotency?.key)}</dd></div>
          </dl>

          {selectedPayment.status === "PENDING" && <div className={styles.simulation}>
            <h4>Simulate payment outcome</h4><p>These controls update this demo intent and its linked order through the same payment state machine.</p>
            <div className={styles.simulationActions}>{simulationActions.map(({ action, label }) => <button key={action} type="button" disabled={Boolean(busyAction)} onClick={() => simulate(action, label)}>{busyAction === action ? "Applying…" : label}</button>)}</div>
          </div>}

          <div className={styles.logSection}>
            <h4>Immutable activity timeline</h4>
            {timeline.length ? <ol className={styles.timeline}>{timeline.map((event) => <li key={`${event.kind}-${event.id}`}>
              <span className={styles.timelineMark} aria-hidden="true" />
              <div><b>{event.kind === "webhook" ? `Mock webhook · ${readable(event.eventType)}` : readable(event.eventType)}</b>
                {event.kind === "audit" ? <p>{event.note || `${readable(event.fromStatus)} → ${readable(event.toStatus)}`} <small>· {readable(event.actorType)}</small></p> : <p>Mock signature {event.signatureVerified ? "verified" : "not verified"}. Payload hash: <code>{shortHash(event.payloadHash)}</code></p>}
                {event.kind === "webhook" && <small>Event {event.eventId || event.id}{event.processedAt ? ` · processed ${formatDate(event.processedAt)}` : " · not processed"}</small>}
              </div><time dateTime={dateTimeValue(event.timestamp)}>{formatDate(event.timestamp)}</time>
            </li>)}</ol> : <p className={styles.muted}>No audit or webhook events have been recorded.</p>}
          </div>
          <div className={styles.logSection}><h4>Mock webhook events</h4>{detail.webhookEvents?.length ? <ul className={styles.webhookList}>{detail.webhookEvents.map((event) => <li key={event.id}><b>{readable(event.eventType)}</b><span>{event.signatureVerified ? "Signature verified" : "Signature not verified"}</span><code>{shortHash(event.payloadHash)}</code></li>)}</ul> : <p className={styles.muted}>No mock webhook events are recorded for this payment.</p>}</div>
        </>}
      </section>
    </div>}
  </div>;
}

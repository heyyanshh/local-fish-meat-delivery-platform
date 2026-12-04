import { NextResponse } from "next/server";
import { db, databaseConfigured } from "@/server/db";
import { requireRole } from "@/server/auth";
import { isDemoPaymentEnabled, listDemoPayments } from "@/server/demo-payments";

const statuses = new Set(["CREATED", "PENDING", "SUCCESS", "FAILED", "CANCELLED", "EXPIRED"]);
const methods = new Set(["UPI_APP", "QR"]);
function validDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function GET(request) {
  const actor = await requireRole(["ADMIN", "MANAGER"]);
  if (!actor) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) {
    return NextResponse.json({ error: "demo_payments_disabled" }, { status: 404 });
  }
  if (!databaseConfigured || !db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const params = new URL(request.url).searchParams;
  const status = params.get("status")?.trim().toUpperCase() || "";
  const method = params.get("method")?.trim().toUpperCase() || "";
  const orderId = params.get("orderId")?.trim().slice(0, 100) || "";
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const cursor = params.get("cursor")?.trim().slice(0, 120) || "";
  if ((status && !statuses.has(status)) || (method && !methods.has(method)) || !validDate(from) || !validDate(to) || (from && to && from > to) || (params.get("cursor") && !cursor)) {
    return NextResponse.json({ error: "invalid_payment_filter" }, { status: 400 });
  }

  try {
    const result = await listDemoPayments(db, {
      status: status || undefined,
      method: method || undefined,
      from: from || undefined,
      to: to || undefined,
      orderId: orderId || undefined,
      cursor: cursor || undefined,
    });
    const payments = (result?.payments || []).map((payment) => ({
      id: payment.id,
      orderId: payment.orderId,
      amountPaise: payment.amountPaise,
      currency: payment.currency,
      status: payment.status,
      method: payment.method,
      app: payment.app ?? null,
      expiresAt: payment.expiresAt,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
      order: payment.order ? {
        id: payment.order.id,
        orderNumber: payment.order.orderNumber,
        status: payment.order.status,
        paymentStatus: payment.order.paymentStatus,
      } : null,
    }));
    return NextResponse.json({ payments, metrics: result?.metrics ?? null, nextCursor: result?.nextCursor ?? null });
  } catch (error) {
    if (error instanceof Error && error.message === "invalid_payment_date_filter") return NextResponse.json({ error: "invalid_payment_date_filter" }, { status: 400 });
    return NextResponse.json({ error: "payments_unavailable" }, { status: 503 });
  }
}

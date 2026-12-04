import { NextResponse } from "next/server";
import { db, databaseConfigured } from "@/server/db";
import { requireRole } from "@/server/auth";
import { getDemoPaymentForAdmin, isDemoPaymentEnabled } from "@/server/demo-payments";

function safeIntent(intent, order) {
  if (!intent) return null;
  return {
    id: intent.id,
    orderId: intent.orderId,
    amountPaise: intent.amountPaise,
    currency: intent.currency,
    status: intent.status,
    method: intent.method,
    app: intent.app ?? null,
    expiresAt: intent.expiresAt,
    createdAt: intent.createdAt,
    updatedAt: intent.updatedAt,
    order: order ? { id: order.id, orderNumber: order.orderNumber, status: order.status, paymentStatus: order.paymentStatus, createdAt: order.createdAt, totalPaise: order.totalPaise } : null,
  };
}

function maskKey(key) {
  if (typeof key !== "string" || !key) return null;
  return key.length <= 8 ? `${key.slice(0, 2)}••••` : `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

export async function GET(request, { params }) {
  const actor = await requireRole(["ADMIN", "MANAGER"]);
  if (!actor) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payments_disabled" }, { status: 404 });
  if (!databaseConfigured || !db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const { id } = await params;
  if (!id || id.length > 120) return NextResponse.json({ error: "payment_not_found" }, { status: 404 });
  try {
    const result = await getDemoPaymentForAdmin(db, id);
    if (!result) return NextResponse.json({ error: "payment_not_found" }, { status: 404 });
    const intent = result.intent || result.payment || result;
    const auditEvents = result.auditEvents || intent.auditEvents || [];
    const webhookEvents = result.webhookEvents || intent.webhookEvents || [];
    const idempotency = result.idempotency || intent.idempotency || null;
    return NextResponse.json({
      payment: safeIntent(intent, result.order || intent.order),
      auditEvents: auditEvents.map((event) => ({ id: event.id, eventType: event.eventType, fromStatus: event.fromStatus ?? null, toStatus: event.toStatus ?? null, actorType: event.actorType, note: event.note || "", createdAt: event.createdAt })),
      webhookEvents: webhookEvents.map((event) => ({ id: event.id, eventId: event.eventId, eventType: event.eventType, payloadHash: event.payloadHash, signatureVerified: Boolean(event.signatureVerified), processedAt: event.processedAt ?? null, createdAt: event.createdAt })),
      idempotency: idempotency ? { keyMasked: maskKey(idempotency.key), createdAt: idempotency.createdAt } : null,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "payment_intent_not_found") return NextResponse.json({ error: "payment_not_found" }, { status: 404 });
    return NextResponse.json({ error: "payment_unavailable" }, { status: 503 });
  }
}

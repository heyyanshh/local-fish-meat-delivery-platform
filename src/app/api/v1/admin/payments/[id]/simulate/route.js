import { NextResponse } from "next/server";
import { z } from "zod";
import { db, databaseConfigured } from "@/server/db";
import { requireRole } from "@/server/auth";
import { isDemoPaymentEnabled, simulateDemoPayment } from "@/server/demo-payments";

const schema = z.object({ action: z.enum(["success", "fail", "cancel", "expire"]) });

export async function POST(request, { params }) {
  const actor = await requireRole(["ADMIN", "MANAGER"]);
  if (!actor) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payments_disabled" }, { status: 404 });
  if (!databaseConfigured || !db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_simulation_action" }, { status: 400 });
  const { id } = await params;
  if (!id || id.length > 120) return NextResponse.json({ error: "payment_not_found" }, { status: 404 });
  try {
    const result = await simulateDemoPayment({ db, intentId: id, action: parsed.data.action, actorType: "ADMIN", actorId: actor.id });
    return NextResponse.json({
      duplicate: Boolean(result?.duplicate),
      payment: result?.intent ? { id: result.intent.id, orderId: result.intent.orderId, amountPaise: result.intent.amountPaise, currency: result.intent.currency, status: result.intent.status, method: result.intent.method, app: result.intent.app ?? null, expiresAt: result.intent.expiresAt, createdAt: result.intent.createdAt, updatedAt: result.intent.updatedAt } : null,
      order: result?.order ? { id: result.order.id, orderNumber: result.order.orderNumber, status: result.order.status, paymentStatus: result.order.paymentStatus } : null,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "simulation_failed";
    const status = reason.includes("not_found") ? 404 : reason.includes("not_pending") || reason.includes("transition") ? 409 : 503;
    return NextResponse.json({ error: status === 503 ? "simulation_failed" : reason }, { status });
  }
}

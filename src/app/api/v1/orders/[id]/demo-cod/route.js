import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { db, databaseConfigured } from "@/server/db";
import { isDemoPaymentEnabled } from "@/server/demo-payments";

export async function POST(request, { params }) {
  if (!databaseConfigured || !db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payment_disabled" }, { status: 403 });

  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") return NextResponse.json({ error: "authentication_required" }, { status: 401 });
  const { id } = await params;
  if (!id || id.length > 120) return NextResponse.json({ error: "order_not_found" }, { status: 404 });

  try {
    const order = await db.$transaction(async (tx) => {
      const current = await tx.order.findFirst({
        where: { id, userId: session.user.id },
        include: { paymentIntents: { select: { id: true }, take: 1 } },
      });
      if (!current) throw new Error("order_not_found");
      if (current.paymentMethod !== "DEMO" || current.status !== "AWAITING_PAYMENT" || current.paymentStatus !== "PENDING") throw new Error("payment_choice_closed");
      if (current.expiresAt && current.expiresAt <= new Date()) throw new Error("order_payment_window_expired");
      if (current.paymentIntents.length) throw new Error("payment_attempt_already_started");

      const changed = await tx.order.updateMany({
        where: { id, userId: session.user.id, paymentMethod: "DEMO", status: "AWAITING_PAYMENT", paymentStatus: "PENDING", expiresAt: { gt: new Date() } },
        data: { paymentMethod: "COD", status: "CONFIRMED", expiresAt: null, paymentFailureCode: null },
      });
      if (changed.count !== 1) throw new Error("payment_choice_closed");
      await tx.orderStatusHistory.create({ data: {
        orderId: id,
        status: "CONFIRMED",
        actorId: session.user.id,
        note: "Customer selected cash on delivery on the demo payment page.",
      } });
      return tx.order.findUnique({ where: { id }, select: { id: true, orderNumber: true, status: true, paymentStatus: true, paymentMethod: true, totalPaise: true } });
    }, { isolationLevel: "Serializable", maxWait: 5000, timeout: 10000 });
    return NextResponse.json({ order });
  } catch (error) {
    const code = error instanceof Error ? error.message : "payment_choice_unavailable";
    const status = code === "order_not_found" ? 404
      : code === "demo_payment_secret_missing" || code === "database_not_configured" ? 503
        : code === "order_payment_window_expired" || code === "payment_choice_closed" || code === "payment_attempt_already_started" ? 409 : 503;
    return NextResponse.json({ error: code }, { status });
  }
}

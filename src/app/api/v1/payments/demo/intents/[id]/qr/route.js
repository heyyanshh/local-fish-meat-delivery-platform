import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { db, databaseConfigured } from "@/server/db";
import { getDemoPaymentQr, isDemoPaymentEnabled } from "@/server/demo-payments";

export async function GET(request, context) {
  if (!databaseConfigured) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payment_disabled" }, { status: 403 });
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") return NextResponse.json({ error: "authentication_required" }, { status: 401 });
  const { id } = await context.params;
  try {
    return NextResponse.json(await getDemoPaymentQr(db, id, { customerId: session.user.id }));
  } catch (error) {
    const code = error instanceof Error ? error.message : "demo_payment_unavailable";
    const status = code === "payment_intent_not_found" ? 404
      : ["payment_intent_not_payable", "qr_not_available"].includes(code) ? 409
        : code === "demo_payment_secret_missing" ? 503 : 400;
    return NextResponse.json({ error: code }, { status });
  }
}

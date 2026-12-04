import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/server/auth";
import { db, databaseConfigured } from "@/server/db";
import { createDemoPaymentIntent, isDemoPaymentEnabled } from "@/server/demo-payments";
import { limitResponse } from "@/server/rate-limit";

const schema = z.object({
  orderId: z.string().min(1).max(80),
  method: z.enum(["UPI_APP", "QR"]),
  app: z.enum(["MOCK_UPI_APP_A", "MOCK_UPI_APP_B", "MOCK_UPI_APP_C"]).optional(),
  idempotencyKey: z.string().min(16).max(128),
}).refine((value) => value.method === "QR" ? value.app === undefined : Boolean(value.app), { path: ["app"], message: "Choose a mock UPI app for app payments." });

function errorResponse(error) {
  const code = error instanceof Error ? error.message : "demo_payment_unavailable";
  const status = code === "payment_intent_not_found" || code === "order_not_found" ? 404
    : ["order_not_payable", "order_payment_window_expired", "payment_attempt_already_active", "idempotency_key_conflict", "payment_attempt_conflict_retry"].includes(code) ? 409
      : code === "demo_payment_secret_missing" ? 503 : 400;
  return NextResponse.json({ error: code }, { status });
}

export async function POST(request) {
  if (!databaseConfigured) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payment_disabled" }, { status: 403 });
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") return NextResponse.json({ error: "authentication_required" }, { status: 401 });
  const retryAfterSeconds = await limitResponse(db, request, { scope: "demo-payment-intent-create", subject: session.user.id, limit: 20, windowSeconds: 60 }).catch(() => null);
  if (retryAfterSeconds) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_demo_payment_request", issues: parsed.error.flatten().fieldErrors }, { status: 400 });
  try {
    const result = await createDemoPaymentIntent({ db, customerId: session.user.id, ...parsed.data });
    return NextResponse.json(result, { status: result.duplicate || result.resumed ? 200 : 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

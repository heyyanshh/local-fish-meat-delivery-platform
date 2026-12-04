import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/server/auth";
import { db, databaseConfigured } from "@/server/db";
import { isDemoPaymentEnabled, simulateDemoPayment } from "@/server/demo-payments";
import { limitResponse } from "@/server/rate-limit";

const schema = z.object({ action: z.enum(["success", "fail", "cancel"]), token: z.string().max(128).optional() });

export async function POST(request, context) {
  if (!databaseConfigured) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payment_disabled" }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_demo_payment_action" }, { status: 400 });
  const session = await auth();
  const customerId = session?.user?.role === "CUSTOMER" ? session.user.id : null;
  const token = parsed.data.token || new URL(request.url).searchParams.get("token") || undefined;
  const retryAfterSeconds = await limitResponse(db, request, { scope: "demo-payment-simulate", subject: customerId || undefined, limit: 30, windowSeconds: 60 }).catch(() => null);
  if (retryAfterSeconds) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } });
  const { id } = await context.params;
  try {
    const result = await simulateDemoPayment({ db, intentId: id, action: parsed.data.action, actorType: "CUSTOMER", actorId: customerId, token });
    return NextResponse.json(result);
  } catch (error) {
    const code = error instanceof Error ? error.message : "demo_payment_unavailable";
    const status = code === "payment_intent_not_found" ? 404
      : ["payment_intent_not_pending", "payment_intent_not_payable"].includes(code) ? 409
        : code === "demo_payment_secret_missing" ? 503 : 400;
    return NextResponse.json({ error: code }, { status });
  }
}

import { NextResponse } from "next/server";
import { db, databaseConfigured } from "@/server/db";
import { isDemoPaymentEnabled, processDemoWebhook } from "@/server/demo-payments";

export const runtime = "nodejs";

export async function POST(request) {
  if (!databaseConfigured) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payment_disabled" }, { status: 403 });
  const rawBody = await request.text();
  const signature = request.headers.get("x-demo-signature") || "";
  try {
    return NextResponse.json(await processDemoWebhook({ db, rawBody, signature }));
  } catch (error) {
    const code = error instanceof Error ? error.message : "demo_webhook_failed";
    const status = code === "invalid_demo_webhook_signature" ? 401
      : code === "payment_intent_not_found" ? 404
        : code === "demo_payment_secret_missing" ? 503 : 400;
    return NextResponse.json({ error: code }, { status });
  }
}

import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { db, databaseConfigured } from "@/server/db";
import { getDemoPaymentIntent, isDemoPaymentEnabled } from "@/server/demo-payments";

export async function GET(request, context) {
  if (!databaseConfigured) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  if (!isDemoPaymentEnabled({ host: request.headers.get("host") })) return NextResponse.json({ error: "demo_payment_disabled" }, { status: 403 });
  const session = await auth();
  const { id } = await context.params;
  const token = new URL(request.url).searchParams.get("token") || undefined;
  try {
    const result = await getDemoPaymentIntent(db, id, { customerId: session?.user?.id, token });
    return NextResponse.json(result);
  } catch (error) {
    const code = error instanceof Error ? error.message : "demo_payment_unavailable";
    const status = code === "payment_intent_not_found" ? 404 : 503;
    return NextResponse.json({ error: code }, { status });
  }
}

import { randomBytes, createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, databaseConfigured } from "@/server/db";
import { limitResponse } from "@/server/rate-limit";
import { getPasswordResetBaseUrl, isLocalPasswordResetRequest, passwordResetEmailConfigured, passwordResetMessage, sendPasswordResetEmail } from "@/server/password-reset";

const schema = z.object({ email: z.email().max(254) });
const expiresInMs = 30 * 60 * 1000;
const genericResponse = () => NextResponse.json({ message: passwordResetMessage }, { headers: { "Cache-Control": "no-store" } });

export async function POST(request) {
  if (!databaseConfigured) return NextResponse.json({ error: "password_reset_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_email" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const email = parsed.data.email.toLowerCase();
  const localDemo = isLocalPasswordResetRequest(request);
  if (!localDemo && !passwordResetEmailConfigured()) {
    return NextResponse.json({ error: "password_reset_email_not_configured" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const baseUrl = getPasswordResetBaseUrl(request, localDemo);
  if (!baseUrl) return NextResponse.json({ error: "password_reset_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });

  try {
    const retryAfter = await limitResponse(db, request, { scope: "password-reset-request", subject: email, limit: 5, windowSeconds: 900 });
    if (retryAfter) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } });

    const user = await db.user.findUnique({ where: { email }, select: { id: true, passwordHash: true } });
    if (!user?.passwordHash) return genericResponse();

    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const now = new Date();
    await db.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
      await tx.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt: new Date(now.getTime() + expiresInMs) } });
    });

    const resetUrl = new URL("/reset-password", baseUrl);
    resetUrl.searchParams.set("token", token);
    if (localDemo) return NextResponse.json({ message: passwordResetMessage, resetUrl: resetUrl.toString() }, { headers: { "Cache-Control": "no-store" } });

    try {
      const sent = await sendPasswordResetEmail(email, resetUrl.toString());
      if (!sent) {
        await db.passwordResetToken.updateMany({ where: { tokenHash, usedAt: null }, data: { usedAt: new Date() } });
        console.error("Password reset email delivery failed.");
      }
    } catch {
      await db.passwordResetToken.updateMany({ where: { tokenHash, usedAt: null }, data: { usedAt: new Date() } }).catch(() => {});
      console.error("Password reset email delivery failed.");
    }
    return genericResponse();
  } catch {
    return NextResponse.json({ error: "password_reset_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

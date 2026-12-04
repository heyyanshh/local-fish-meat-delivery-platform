import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { hash } from "bcryptjs";
import { z } from "zod";
import { db, databaseConfigured } from "@/server/db";
import { limitResponse } from "@/server/rate-limit";

const schema = z.object({
  token: z.string().min(40).max(80),
  newPassword: z.string().min(10).max(128),
});

export async function POST(request) {
  if (!databaseConfigured) return NextResponse.json({ error: "password_reset_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_reset_request", issues: parsed.error.flatten().fieldErrors }, { status: 400, headers: { "Cache-Control": "no-store" } });

  try {
    const retryAfter = await limitResponse(db, request, { scope: "password-reset-consume", limit: 10, windowSeconds: 900 });
    if (retryAfter) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } });

    const tokenHash = createHash("sha256").update(parsed.data.token).digest("hex");
    const now = new Date();
    const changed = await db.$transaction(async (tx) => {
      const claim = await tx.passwordResetToken.updateMany({
        where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claim.count !== 1) return false;

      const resetToken = await tx.passwordResetToken.findUnique({ where: { tokenHash }, select: { userId: true } });
      if (!resetToken) return false;
      await tx.user.update({
        where: { id: resetToken.userId },
        data: { passwordHash: await hash(parsed.data.newPassword, 12), authVersion: { increment: 1 } },
      });
      await tx.passwordResetToken.updateMany({ where: { userId: resetToken.userId, usedAt: null }, data: { usedAt: now } });
      return true;
    });

    if (!changed) return NextResponse.json({ error: "reset_link_invalid_or_expired" }, { status: 400, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ message: "Your password has been changed. You can sign in with it now." }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "password_reset_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

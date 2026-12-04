import { isLoopbackHost } from "@/lib/delivery-slots";

export const passwordResetMessage = "If an account matches that email, password reset instructions will be sent shortly.";

export function isLocalPasswordResetRequest(request) {
  if (process.env.CUT_CATCH_LOCAL_DEMO !== "true") return false;
  return isLoopbackHost(request.headers.get("host"));
}

export function passwordResetEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export function getPasswordResetBaseUrl(request, isLocalDemo) {
  if (isLocalDemo) return new URL(request.url).origin;
  const configuredUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXTAUTH_URL;
  if (!configuredUrl) return null;
  try {
    const url = new URL(configuredUrl);
    if (process.env.NODE_ENV === "production" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export async function sendPasswordResetEmail(email, resetUrl) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [email],
      subject: "Reset your Cut & Catch password",
      text: `Use this link to reset your Cut & Catch password. It expires in 30 minutes.\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
      html: `<p>Use this link to reset your Cut &amp; Catch password. It expires in 30 minutes.</p><p><a href="${resetUrl}">Reset your password</a></p><p>If you did not request this, you can ignore this email.</p>`,
    }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  return response.ok;
}

import { Suspense } from "react";
import ResetPasswordClient from "@/components/ResetPasswordClient";

export const metadata = { title: "Reset password" };

export default function Page() {
  return <Suspense fallback={<main className="subpage">Opening password reset…</main>}><ResetPasswordClient /></Suspense>;
}

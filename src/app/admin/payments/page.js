import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft, CreditCard } from "lucide-react";
import { db, databaseConfigured } from "@/server/db";
import { requireRole } from "@/server/auth";
import { isDemoPaymentEnabled } from "@/server/demo-payments";
import AdminPaymentsClient from "./AdminPaymentsClient";

export const metadata = { title: "Demo payments · Market desk" };

export default async function AdminPaymentsPage() {
  const actor = await requireRole(["ADMIN", "MANAGER"]);
  if (!actor) redirect("/sign-in?returnTo=/admin/payments");

  const requestHeaders = await headers();
  const enabled = isDemoPaymentEnabled({ host: requestHeaders.get("host") });
  const connected = databaseConfigured && Boolean(db);

  return <main className="subpage">
    <div className="eyebrow"><span className="eyebrow-line" /> CUT & CATCH OPERATIONS</div>
    <div className="shop-heading">
      <div><h1 className="page-title">Demo payments</h1><p className="page-lede">Monitor test checkout attempts, inspect their audit trail, and simulate a payment result.</p></div>
      <Link className="text-link" href="/admin"><ArrowLeft size={15} /> Back to operations</Link>
    </div>
    <div className="ops-shell">
      <aside className="ops-nav" aria-label="Operations navigation">
        <h2>WORKSPACE</h2>
        <Link href="/admin">Overview</Link>
        <Link href="/store">Prep bench</Link>
        <Link href="/rider">Delivery</Link>
        <Link className="active" href="/admin/payments" aria-current="page"><CreditCard size={14} style={{ verticalAlign: "-3px", marginRight: 9 }} />Demo payments</Link>
        <Link href="/account">Customer account</Link>
      </aside>
      <section className="ops-main">
        {!enabled ? <div className="demo-banner" role="status">Payment monitoring and simulation are disabled for this host or environment. Open the local development site with demo payment mode enabled.</div>
          : !connected ? <div className="demo-banner" role="status">Payments are not connected because the database is not configured. Configure the local database and apply its migrations to view real demo records.</div>
            : <AdminPaymentsClient />}
      </section>
    </div>
  </main>;
}

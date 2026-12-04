import DemoPaymentResultClient from "@/components/DemoPaymentResultClient";

export const metadata = { title: "Demo payment result · Cut & Catch", robots: { index: false, follow: false } };

export default async function DemoPaymentResultPage({ params, searchParams }) {
  const { id } = await params;
  const query = await searchParams;
  return <DemoPaymentResultClient intentId={id} resumed={query?.resumed === "1"} />;
}

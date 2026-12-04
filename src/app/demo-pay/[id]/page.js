import DemoPaymentPublicClient from "@/components/DemoPaymentPublicClient";

export const metadata = { title: "Demo payment · Cut & Catch", robots: { index: false, follow: false } };

export default async function DemoPayPage({ params, searchParams }) {
  const { id } = await params;
  const query = await searchParams;
  const token = typeof query?.token === "string" ? query.token : "";
  return <DemoPaymentPublicClient intentId={id} token={token} />;
}

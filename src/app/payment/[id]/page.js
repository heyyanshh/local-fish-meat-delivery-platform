import PaymentMethodClient from "@/components/PaymentMethodClient";

export const metadata = { title: "Choose payment · Cut & Catch" };

export default async function PaymentPage({ params }) {
  const { id } = await params;
  return <PaymentMethodClient orderId={id} />;
}

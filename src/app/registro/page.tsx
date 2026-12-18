import type { Metadata } from "next";
import AdminApp from "@/components/admin-app";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Crea tu salón · Prueba 3 días gratis" };

export default function SignupPage() {
  return <AdminApp signup />;
}

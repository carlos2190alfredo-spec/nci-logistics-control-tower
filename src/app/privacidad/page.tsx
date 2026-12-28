import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Política de privacidad", alternates: { canonical: "/privacidad" } };

export default function PrivacyPage() {
  return <LegalPage kind="PRIVACY" />;
}

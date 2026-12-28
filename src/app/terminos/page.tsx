import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Términos de uso", alternates: { canonical: "/terminos" } };

export default function TermsPage() {
  return <LegalPage kind="TERMS" />;
}

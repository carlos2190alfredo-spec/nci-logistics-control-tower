import type { PageNoticeMessages } from "@/components/ui/page-notice";

/** Avisos de «Tarifas y facturación» (`?aviso=`; solo códigos conocidos, ADR-042). */
export const billingNotices: PageNoticeMessages = {
  facturado: { tone: "success", message: "Viaje marcado como facturado. Su monto quedó congelado y ya no aparece en «Listos para facturar»." },
  "ya-facturado": { tone: "info", message: "Ese viaje ya estaba marcado como facturado." },
};

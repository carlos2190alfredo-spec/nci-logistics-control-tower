import type { PageNoticeMessages } from "@/components/ui/page-notice";

/** Avisos de «Tarifas y facturación» (`?aviso=`; solo códigos conocidos, ADR-042). */
export const billingNotices: PageNoticeMessages = {
  facturado: { tone: "success", message: "Viaje marcado como facturado. Su monto quedó congelado y ya no aparece en «Listos para facturar»." },
  "ya-facturado": { tone: "info", message: "Ese viaje ya estaba marcado como facturado." },
  "marca-anulada": { tone: "success", message: "Marca anulada. El viaje vuelve a «Listos para facturar». Si al marcarlo se creó la línea «Tarifa base», quedó anulada." },
};

/** Avisos de las líneas financieras (`?aviso=`, ADR-063). */
export const financeLineNotices: PageNoticeMessages = {
  anulada: { tone: "success", message: "Línea anulada. Ya no suma en los totales, el PDF ni el CSV." },
};

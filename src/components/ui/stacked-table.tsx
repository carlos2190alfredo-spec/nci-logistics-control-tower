"use client";

import { useEffect, useRef } from "react";

/**
 * Mejora progresiva de `DataTable` para teléfonos (ADR-056).
 *
 * Sin JavaScript, o antes de hidratar, la tabla se ve como siempre (scroll horizontal dentro de su
 * tarjeta). Al montar, copia el texto de cada encabezado a un `data-label` en las celdas de su
 * columna, fija roles ARIA explícitos (algunos lectores pierden la semántica de tabla cuando CSS
 * cambia su `display`) y marca la tabla con `data-stack="ready"`; solo entonces las reglas de
 * `globals.css` la apilan como tarjetas por debajo de 640 px. Un `MutationObserver` vuelve a
 * etiquetar cuando el servidor devuelve otras filas (búsqueda, paginación).
 *
 * No renderiza nada visible: es un ancla que localiza la tabla hermana.
 */
export function StackedTableEnhancer() {
  const anchor = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const table = anchor.current?.parentElement?.querySelector("table");
    if (!table) return;

    const label = () => {
      const headers = Array.from(table.querySelectorAll<HTMLTableCellElement>("thead th"));
      const labels = headers.map((th) => {
        const visible = th.cloneNode(true) as HTMLElement;
        visible.querySelectorAll(".sr-only").forEach((hidden) => hidden.remove());
        return (visible.textContent ?? "").trim();
      });
      table.querySelectorAll<HTMLTableRowElement>("tbody tr").forEach((row) => {
        row.setAttribute("role", "row");
        Array.from(row.cells).forEach((cell, index) => {
          cell.setAttribute("role", "cell");
          const spansRow = cell.colSpan > 1 || row.cells.length === 1;
          cell.setAttribute("data-label", spansRow ? "" : (labels[index] ?? ""));
        });
      });
    };

    table.setAttribute("role", "table");
    table.querySelectorAll("thead, tbody").forEach((group) => group.setAttribute("role", "rowgroup"));
    table.querySelectorAll("thead tr").forEach((row) => row.setAttribute("role", "row"));
    table.querySelectorAll("thead th").forEach((th) => th.setAttribute("role", "columnheader"));
    label();
    table.setAttribute("data-stack", "ready");

    const observer = new MutationObserver(label);
    const body = table.querySelector("tbody");
    if (body) observer.observe(body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      table.removeAttribute("data-stack");
    };
  }, []);

  return <span aria-hidden className="hidden" ref={anchor} />;
}

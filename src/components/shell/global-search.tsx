"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Container, CornerDownLeft, FileText, Lock, Route as RouteIcon, Search, Truck, UserRound, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ShellNavGroup } from "@/components/shell/shell-chrome";
import type { SearchHit, SearchHitKind } from "@/lib/server/global-search";

/**
 * Búsqueda global (ADR-056): Ctrl/Cmd+K o el botón «Buscar» de la barra superior. Combina dos fuentes:
 * pantallas del menú (se filtran en el navegador, instantáneo) y registros del tenant (viajes, clientes,
 * vehículos, equipos, conductores) que consulta `/api/t/<slug>/search`. El tenant sale de la ruta y la
 * sesión en el servidor; aquí solo se escribe el texto. Patrón WAI-ARIA combobox + listbox.
 */

type Row = { id: string; label: string; detail?: string; href: string; icon: ReactNode; section: "Ir a" | "Registros"; notInPlan?: boolean };

const hitIcon: Record<SearchHitKind, ReactNode> = {
  trip: <RouteIcon />,
  container: <Container />,
  customer: <Users />,
  vehicle: <Truck />,
  equipment: <FileText />,
  driver: <UserRound />,
};

/** Sin tildes ni mayúsculas, para que «flota» encuentre «Flota» y «conduccion» encuentre «Conducción». */
function fold(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

type RemoteState = { status: "idle" } | { status: "loading" } | { status: "error" } | { status: "ready"; hits: SearchHit[] };

export function GlobalSearch({ groups, endpoint }: { groups: ShellNavGroup[]; endpoint: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<RemoteState>({ status: "idle" });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listId = useId();
  const labelId = useId();

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setActive(0);
    setRemote({ status: "idle" });
  }, []);

  // Ctrl/Cmd+K abre y cierra desde cualquier parte de la página.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Foco al abrir y al cerrar (vuelve al botón que lo abrió); Tab no sale del diálogo.
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    inputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("input, button:not([disabled])"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      trigger?.focus();
    };
  }, [open]);

  // Registros del tenant: espera 220 ms sin teclear, cancela la petición anterior.
  useEffect(() => {
    if (!open || !endpoint) return;
    const text = query.replace(/\s+/g, " ").trim();
    if (text.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`${endpoint}?q=${encodeURIComponent(text)}`, {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        const isJson = response.headers.get("content-type")?.includes("application/json");
        if (!response.ok || !isJson) throw new Error("search failed");
        const body = (await response.json()) as { hits: SearchHit[] };
        setRemote({ status: "ready", hits: body.hits });
      } catch (error) {
        if ((error as Error).name !== "AbortError") setRemote({ status: "error" });
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, endpoint]);

  const rows = useMemo<Row[]>(() => {
    const needle = fold(query.trim());
    const screens: Row[] = groups
      .flatMap((group) => group.items.map((item) => ({ item, group })))
      .filter(({ item, group }) => !needle || fold(`${item.label} ${group.title ?? ""}`).includes(needle))
      .slice(0, needle ? 6 : 8)
      .map(({ item, group }) => ({
        id: `screen-${item.href}-${item.label}`,
        label: item.label,
        detail: group.title,
        href: item.href,
        icon: item.icon,
        section: "Ir a" as const,
        notInPlan: item.notInPlan,
      }));
    const records: Row[] =
      remote.status === "ready"
        ? remote.hits.map((hit) => ({ id: `hit-${hit.kind}-${hit.id}`, label: hit.title, detail: hit.subtitle, href: hit.href, icon: hitIcon[hit.kind], section: "Registros" as const }))
        : [];
    return [...records, ...screens];
  }, [groups, query, remote]);

  const go = useCallback(
    (row: Row) => {
      close();
      router.push(row.href);
    },
    [close, router],
  );

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (rows.length ? (index + 1) % rows.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (rows.length ? (index - 1 + rows.length) % rows.length : 0));
    } else if (event.key === "Enter" && rows[active]) {
      event.preventDefault();
      go(rows[active]);
    }
  };

  const safeActive = Math.min(active, Math.max(rows.length - 1, 0));
  const activeId = rows[safeActive] ? `${listId}-${safeActive}` : undefined;
  const trimmed = query.trim();
  const status =
    remote.status === "loading"
      ? "Buscando registros…"
      : remote.status === "error"
        ? "No se pudo buscar registros. Intente de nuevo."
        : endpoint && trimmed.length === 1
          ? "Escriba al menos 2 caracteres para buscar registros."
          : remote.status === "ready" && remote.hits.length === 0 && trimmed.length >= 2
            ? "Sin registros que coincidan."
            : "";

  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        aria-label="Buscar Ctrl K"
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground sm:min-h-9"
        onClick={() => setOpen(true)}
        ref={triggerRef}
        type="button"
      >
        <Search aria-hidden className="size-4" />
        <span className="hidden md:inline">Buscar</span>
        <kbd className="hidden rounded border border-border bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] font-semibold text-faint-foreground lg:inline">Ctrl K</kbd>
      </button>

      {open ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center px-3 pt-[8vh] sm:pt-[12vh]">
          <button aria-label="Cerrar búsqueda" className="absolute inset-0 bg-nav/60 backdrop-blur-sm" onClick={close} tabIndex={-1} type="button" />
          <div
            aria-labelledby={labelId}
            aria-modal="true"
            className="anim-scale-in relative flex max-h-[78vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-lg"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              close();
            }}
            ref={dialogRef}
            role="dialog"
          >
            <h2 className="sr-only" id={labelId}>
              Búsqueda global
            </h2>
            <div className="flex items-center gap-3 border-b border-border px-4">
              <Search aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
              <input
                aria-activedescendant={activeId}
                aria-autocomplete="list"
                aria-controls={listId}
                aria-expanded="true"
                aria-label="Buscar pantallas y registros"
                autoComplete="off"
                className="min-h-14 w-full min-w-0 border-0 bg-transparent text-base text-foreground placeholder:text-faint-foreground focus-visible:outline-offset-[-3px]"
                maxLength={60}
                onChange={(event) => {
                  const value = event.target.value;
                  setQuery(value);
                  setActive(0);
                  // El estado de la consulta se decide aquí (no en el efecto): con menos de 2 letras no hay petición.
                  setRemote(endpoint && value.replace(/\s+/g, " ").trim().length >= 2 ? { status: "loading" } : { status: "idle" });
                }}
                onKeyDown={onInputKeyDown}
                placeholder={endpoint ? "Viaje, contenedor, cliente, placa, conductor o pantalla…" : "Buscar una pantalla…"}
                ref={inputRef}
                role="combobox"
                spellCheck={false}
                type="text"
                value={query}
              />
              <button
                aria-label="Cerrar búsqueda"
                className="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={close}
                type="button"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>

            <ul aria-label="Resultados" className="min-h-0 flex-1 overflow-y-auto p-2" id={listId} role="listbox">
              {rows.length === 0 ? (
                <li className="px-3 py-6 text-center text-sm text-muted-foreground" role="presentation">
                  Ninguna pantalla coincide.
                </li>
              ) : null}
              {rows.map((row, index) => {
                const startsSection = index === 0 || rows[index - 1].section !== row.section;
                return (
                  <li key={row.id} role="presentation">
                    {startsSection ? (
                      <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint-foreground">{row.section}</p>
                    ) : null}
                    <div
                      aria-selected={index === safeActive}
                      className={cn(
                        "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm",
                        index === safeActive ? "bg-primary-soft text-foreground" : "text-foreground hover:bg-muted",
                      )}
                      id={`${listId}-${index}`}
                      onClick={() => go(row)}
                      onMouseMove={() => setActive(index)}
                      role="option"
                    >
                      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-sunken text-muted-foreground [&>svg]:size-4">
                        {row.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{row.label}</span>
                        {row.detail ? <span className="block truncate text-xs text-muted-foreground">{row.detail}</span> : null}
                        {row.notInPlan ? <span className="block text-xs text-muted-foreground">No incluido en su plan</span> : null}
                      </span>
                      {row.notInPlan ? <Lock aria-hidden className="size-3.5 shrink-0 text-faint-foreground" /> : null}
                      {index === safeActive ? <CornerDownLeft aria-hidden className="size-3.5 shrink-0 text-faint-foreground" /> : null}
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="flex items-center justify-between gap-3 border-t border-border bg-surface-sunken/60 px-4 py-2 text-xs text-muted-foreground">
              <span aria-live="polite" role="status">
                {status || (endpoint ? "↑↓ para moverse · Intro para abrir · Esc para cerrar" : "↑↓ para moverse · Intro para abrir")}
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

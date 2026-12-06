"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ellipsis, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Shield, X } from "lucide-react";
import { logoutAction } from "@/lib/server/actions";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/components/ui/brand";
import { GlobalSearch } from "@/components/shell/global-search";
import { OfflineQueueBadge } from "@/components/offline/offline-queue-badge";
import { useEnabledModules } from "@/components/shell/tenant-modules";
import type { OptionalModuleKey } from "@/lib/modules";

export type ShellNavItem = {
  label: string;
  href: string;
  icon?: ReactNode;
  exact?: boolean;
  /** Módulo opcional (ADR-039): el ítem se oculta si el tenant lo tiene apagado. */
  module?: OptionalModuleKey;
};

export type ShellNavGroup = {
  title?: string;
  items: ShellNavItem[];
  /**
   * Etiqueta corta para la barra inferior móvil (ADR-056). Solo los grupos que la declaran
   * aparecen como pestaña; el resto del menú queda en «Más». Sin ningún grupo con etiqueta
   * corta no se dibuja la barra y el acceso sigue siendo el botón de menú.
   */
  shortLabel?: string;
};

const SIDEBAR_STORAGE_KEY = "nci-lct-sidebar-collapsed";

/**
 * Estado del sidebar como store externo respaldado por localStorage:
 * persiste entre sesiones sin provocar renders en cascada ni errores de
 * hidratacion (el snapshot de servidor siempre es "expandido").
 */
const sidebarListeners = new Set<() => void>();
let sidebarCollapsed: boolean | null = null;

function readSidebarCollapsed() {
  if (sidebarCollapsed === null) {
    sidebarCollapsed = typeof window !== "undefined" && window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  }
  return sidebarCollapsed;
}

function subscribeSidebar(onChange: () => void) {
  sidebarListeners.add(onChange);
  return () => {
    sidebarListeners.delete(onChange);
  };
}

function toggleSidebarCollapsed() {
  sidebarCollapsed = !readSidebarCollapsed();
  window.localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarCollapsed ? "1" : "0");
  sidebarListeners.forEach((listener) => listener());
}

function isItemActive(pathname: string, item: ShellNavItem) {
  const [href, hash] = item.href.split("#");
  if (hash) return false;
  if (item.exact) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Grupos visibles: oculta los ítems de módulos opcionales apagados y los grupos que quedan vacíos. */
function useVisibleGroups(allGroups: ShellNavGroup[]) {
  const enabledModules = useEnabledModules();
  return enabledModules
    ? allGroups
        .map((group) => ({ ...group, items: group.items.filter((item) => !item.module || enabledModules.has(item.module)) }))
        .filter((group) => group.items.length > 0)
    : allGroups;
}

/**
 * Barra inferior móvil (ADR-056): cuatro pestañas fijas al alcance del pulgar y «Más», que abre el
 * menú completo. Cada pestaña lleva al primer ítem visible de su grupo y se marca activa si cualquier
 * ítem del grupo lo está. Se oculta desde `lg`, donde ya hay sidebar.
 */
function BottomNav({ groups, pathname, onMore }: { groups: ShellNavGroup[]; pathname: string; onMore: () => void }) {
  const tabs = groups
    .filter((group) => group.shortLabel)
    .slice(0, 4)
    .map((group) => ({
      label: group.shortLabel as string,
      href: group.items[0].href,
      icon: group.items[0].icon,
      active: group.items.some((item) => isItemActive(pathname, item)),
    }));
  if (tabs.length === 0) return null;
  const tabStyles = "relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold leading-none transition-colors";
  return (
    <nav
      aria-label="Navegación inferior"
      data-bottom-nav=""
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_12px_rgba(11,35,56,0.08)] backdrop-blur lg:hidden"
    >
      <ul className="mx-auto grid max-w-xl grid-cols-5">
        {tabs.map((tab) => (
          <li className="min-w-0" key={tab.href}>
            <Link
              aria-current={tab.active ? "page" : undefined}
              className={cn(tabStyles, tab.active ? "text-primary" : "text-muted-foreground hover:text-foreground")}
              href={tab.href}
            >
              {tab.active ? <span aria-hidden className="absolute inset-x-4 top-0 h-0.5 rounded-b-full bg-primary" /> : null}
              <span aria-hidden className="[&>svg]:size-5">{tab.icon}</span>
              <span className="max-w-full truncate">{tab.label}</span>
            </Link>
          </li>
        ))}
        <li className="min-w-0">
          <button aria-haspopup="dialog" className={cn(tabStyles, "w-full text-muted-foreground hover:text-foreground")} onClick={onMore} type="button">
            <span aria-hidden className="[&>svg]:size-5">
              <Ellipsis />
            </span>
            <span>Más</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

function NavLinks({
  groups: allGroups,
  pathname,
  collapsed,
  onNavigate,
}: {
  groups: ShellNavGroup[];
  pathname: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const groups = useVisibleGroups(allGroups);
  return (
    <nav aria-label="Navegación principal" className="grid gap-4">
      {groups.map((group, groupIndex) => (
        <div className="grid gap-1" key={group.title ?? groupIndex}>
          {group.title && !collapsed ? (
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-nav-muted">{group.title}</p>
          ) : null}
          {group.items.map((item) => {
            const active = isItemActive(pathname, item);
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150",
                  active ? "bg-nav-surface text-white" : "text-nav-muted hover:bg-nav-surface/60 hover:text-nav-foreground",
                  collapsed && "justify-center px-0",
                )}
                href={item.href}
                key={item.href + item.label}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
              >
                {active ? <span aria-hidden className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-nav-active" /> : null}
                {item.icon ? <span aria-hidden className="shrink-0 [&>svg]:size-4.5">{item.icon}</span> : null}
                {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/**
 * Chrome de aplicación: sidebar colapsable en escritorio (persistente),
 * drawer de navegación en móvil y topbar con usuario y salida.
 * El contenido llega server-rendered vía children.
 */
export function ShellChrome({
  brandName,
  brandContext,
  navGroups,
  user,
  topExtra,
  children,
}: {
  brandName: string;
  brandContext: string;
  navGroups: ShellNavGroup[];
  user: { name: string; role: string };
  topExtra?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const collapsed = useSyncExternalStore(subscribeSidebar, readSidebarCollapsed, () => false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const visibleGroups = useVisibleGroups(navGroups);
  const hasBottomNav = visibleGroups.some((group) => group.shortLabel);
  // La búsqueda de registros solo existe para el menú operativo del tenant (el mismo que tiene barra
  // inferior, es decir, roles con vista operativa); en las demás vistas solo se buscan pantallas.
  const tenantSlug = /^\/t\/([^/]+)/.exec(pathname)?.[1] ?? null;
  const searchEndpoint = hasBottomNav && tenantSlug ? `/api/t/${encodeURIComponent(tenantSlug)}/search` : null;
  const drawerRef = useRef<HTMLDivElement | null>(null);
  // Quien abrió el menú (botón de menú o «Más» de la barra inferior): ahí vuelve el foco al cerrarlo.
  const openerRef = useRef<HTMLElement | null>(null);

  const toggleCollapsed = useCallback(() => {
    toggleSidebarCollapsed();
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const opener = openerRef.current;
    drawerRef.current?.focus();
    // Diálogo modal (WAI-ARIA): Escape cierra, Tab queda dentro del drawer y, al cerrar,
    // el foco vuelve al botón que lo abrió (ADR-056).
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      ).filter((node) => node.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === drawerRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      opener?.focus();
    };
  }, [mobileOpen]);

  const closeMobile = useCallback(() => setMobileOpen(false), []);
  const openMobile = useCallback(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMobileOpen(true);
  }, []);

  return (
    <div className="flex min-h-screen">
      {/* Sidebar escritorio */}
      <aside
        className={cn(
          "sticky top-0 z-30 hidden h-screen shrink-0 flex-col bg-nav text-nav-foreground transition-[width] duration-200 ease-in-out lg:flex",
          collapsed ? "w-[76px]" : "w-[264px]",
        )}
      >
        <div className={cn("flex items-center gap-3 px-4 pb-4 pt-5", collapsed && "justify-center px-2")}>
          <BrandMark name={brandName} />
          {!collapsed ? (
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-white">{brandName}</p>
              <p className="truncate text-[11px] font-medium uppercase tracking-[0.12em] text-nav-muted">{brandContext}</p>
            </div>
          ) : null}
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <NavLinks collapsed={collapsed} groups={navGroups} pathname={pathname} />
        </div>
        <div className={cn("border-t border-nav-border px-3 py-3", collapsed && "px-2")}>
          <button
            aria-label={collapsed ? "Expandir menú lateral" : "Colapsar menú lateral"}
            className={cn(
              "flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-xs font-semibold text-nav-muted transition-colors hover:bg-nav-surface/60 hover:text-nav-foreground",
              collapsed && "justify-center px-0",
            )}
            onClick={toggleCollapsed}
            type="button"
          >
            {collapsed ? <PanelLeftOpen aria-hidden className="size-4" /> : <PanelLeftClose aria-hidden className="size-4" />}
            {!collapsed ? <span>Colapsar</span> : null}
          </button>
          {!collapsed ? <p className="mt-2 px-3 text-[10px] leading-4 text-nav-muted/80">Tecnología de NCI Automation</p> : null}
        </div>
      </aside>

      {/* Drawer móvil */}
      {mobileOpen ? (
        <div aria-modal="true" className="fixed inset-0 z-50 lg:hidden" role="dialog">
          <button aria-label="Cerrar menú" className="absolute inset-0 bg-nav/60 backdrop-blur-sm" onClick={closeMobile} type="button" />
          <div
            className="anim-slide-in-left absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col bg-nav text-nav-foreground shadow-lg outline-none"
            ref={drawerRef}
            tabIndex={-1}
          >
            <div className="flex items-center justify-between gap-3 px-4 pb-4 pt-5">
              <div className="flex items-center gap-3">
                <BrandMark name={brandName} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">{brandName}</p>
                  <p className="truncate text-[11px] font-medium uppercase tracking-[0.12em] text-nav-muted">{brandContext}</p>
                </div>
              </div>
              <button
                aria-label="Cerrar menú"
                className="grid size-9 place-items-center rounded-lg text-nav-muted transition-colors hover:bg-nav-surface hover:text-white"
                onClick={closeMobile}
                type="button"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 pb-6">
              <NavLinks collapsed={false} groups={navGroups} onNavigate={closeMobile} pathname={pathname} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Columna principal */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-border bg-surface/90 backdrop-blur">
          <div className="flex min-h-14 items-center gap-3 px-4 md:px-6">
            <button
              aria-label="Abrir menú de navegación"
              className="grid size-10 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-muted lg:hidden"
              onClick={openMobile}
              type="button"
            >
              <Menu aria-hidden className="size-4.5" />
            </button>
            <p className="min-w-0 truncate text-sm font-bold text-foreground sm:hidden">{brandName}</p>
            <p className="hidden text-xs font-semibold uppercase tracking-[0.16em] text-faint-foreground sm:block">{brandContext}</p>
            <div className="ml-auto flex items-center gap-2 sm:gap-3">
              <GlobalSearch endpoint={searchEndpoint} groups={visibleGroups} />
              <OfflineQueueBadge />
              {topExtra}
              <div className="hidden text-right sm:block">
                <p className="max-w-[180px] truncate text-sm font-semibold text-foreground">{user.name}</p>
                <p className="text-[11px] text-muted-foreground">{user.role}</p>
              </div>
              <Link
                className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
                aria-label="Seguridad de la cuenta"
                href="/account/security"
                title="Seguridad de la cuenta"
              >
                <Shield aria-hidden className="size-4" />
                <span className="hidden sm:inline">Seguridad</span>
              </Link>
              <form action={logoutAction}>
                <button
                  className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
                  type="submit"
                >
                  <LogOut aria-hidden className="size-4" />
                  Salir
                </button>
              </form>
            </div>
          </div>
        </header>
        <main
          className={cn("mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 md:px-6", hasBottomNav && "pb-24 lg:pb-6")}
          id="contenido-principal"
        >
          {children}
        </main>
      </div>
      <BottomNav groups={visibleGroups} onMore={openMobile} pathname={pathname} />
    </div>
  );
}

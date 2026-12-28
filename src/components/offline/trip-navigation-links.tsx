import { ExternalLink } from "lucide-react";
import { buttonStyles } from "@/components/ui/button-styles";
import { buildNavigationLinks, stopPlaces, type NavigationPlace } from "@/lib/domain/navigation-links";

/**
 * Botones para abrir la recogida o la entrega en Google Maps o Waze (ADR-057). Solo con el módulo
 * `navigation_links` encendido. `rel="noreferrer"`: la app externa no recibe la dirección de esta página.
 */
export function TripNavigationLinks({
  origin,
  destination,
  places,
}: {
  origin: string;
  destination: string;
  places: readonly NavigationPlace[];
}) {
  const legs = [
    { label: "Ir a la recogida", links: buildNavigationLinks(origin, places) },
    { label: "Ir a la entrega", links: buildNavigationLinks(destination, places) },
  ];

  return (
    <div className="mt-3 grid gap-3" data-testid="navigation-links">
      {legs.map(({ label, links }) =>
        links ? (
          <div className="grid gap-1.5" key={label} role="group" aria-label={label}>
            <p className="text-xs font-semibold uppercase tracking-wide text-faint-foreground">{label}</p>
            <div className="grid grid-cols-2 gap-2">
              {[
                { name: "Google Maps", href: links.googleMaps },
                { name: "Waze", href: links.waze },
              ].map((app) => (
                <a
                  className={buttonStyles({ variant: "secondary", size: "md", className: "min-h-11" })}
                  href={app.href}
                  key={app.name}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {app.name}
                  <ExternalLink aria-hidden className="size-3.5" />
                </a>
              ))}
            </div>
          </div>
        ) : null,
      )}
      <p className="text-xs text-muted-foreground">
        Estas rutas pueden no considerar las restricciones de su camión. Verifique alturas, pesos y vías permitidas.
      </p>
    </div>
  );
}

/** Enlaces de una parada, solo si tiene coordenadas. */
export function StopNavigationLinks({ stop }: { stop: { addressText: string; latitude: number | null; longitude: number | null } }) {
  const places = stopPlaces([stop]);
  const links = places.length ? buildNavigationLinks(stop.addressText, places) : null;
  if (!links) return null;
  return (
    <span className="flex gap-4">
      {[
        { name: "Google Maps", href: links.googleMaps },
        { name: "Waze", href: links.waze },
      ].map((app) => (
        <a
          aria-label={`${app.name}: ${stop.addressText}`}
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline"
          href={app.href}
          key={app.name}
          rel="noopener noreferrer"
          target="_blank"
        >
          {app.name}
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      ))}
    </span>
  );
}

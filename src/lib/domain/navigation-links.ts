/**
 * Enlaces para abrir un lugar en Google Maps o Waze (ADR-057). Reglas puras: sin base de datos, sin clave,
 * sin llamadas desde el servidor. Son enlaces web que el conductor toca; solo entonces el lugar sale hacia
 * Google o Waze. No calculan distancia ni ETA dentro de la aplicación.
 */

/** Lugar del catálogo del tenant que puede aportar coordenadas o una dirección más precisa. */
export type NavigationPlace = {
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
};

export type NavigationLinks = { googleMaps: string; waze: string };

/** Las paradas con coordenadas, como lugares que se reconocen por su dirección (ADR-086). */
export function stopPlaces(
  stops: readonly { addressText: string; latitude: number | null; longitude: number | null }[],
): NavigationPlace[] {
  return stops
    .filter((stop) => hasValidCoordinates(stop.latitude, stop.longitude))
    .map((stop) => ({ name: stop.addressText, address: stop.addressText, latitude: stop.latitude, longitude: stop.longitude }));
}

/** Google admite hasta 2 048 caracteres por URL; un destino de texto nunca necesita tantos. */
const MAX_QUERY_LENGTH = 200;

function hasValidCoordinates(latitude: number | null, longitude: number | null): boolean {
  return (
    latitude !== null &&
    longitude !== null &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

const normalizeName = (value: string) => value.trim().toLocaleLowerCase("es");

/**
 * Enlaces hacia `text` (el origen o destino escrito en el viaje). Si coincide con el nombre de un lugar del
 * catálogo se usan sus coordenadas y, si no las tiene, su dirección. Devuelve `null` si no hay nada que buscar.
 * Quien llama debe pasar solo lugares del tenant de la sesión.
 */
export function buildNavigationLinks(text: string, places: readonly NavigationPlace[] = []): NavigationLinks | null {
  // El nombre exacto gana al que solo difiere en mayúsculas (la unicidad de la base distingue mayúsculas).
  const place =
    places.find((candidate) => candidate.name.trim() === text.trim()) ??
    places.find((candidate) => normalizeName(candidate.name) === normalizeName(text));

  if (place && hasValidCoordinates(place.latitude, place.longitude)) {
    const point = `${place.latitude},${place.longitude}`;
    return {
      googleMaps: `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: point, travelmode: "driving" })}`,
      waze: `https://waze.com/ul?${new URLSearchParams({ ll: point, navigate: "yes" })}`,
    };
  }

  const query = (place?.address.trim() || text.trim()).slice(0, MAX_QUERY_LENGTH);
  if (!query) return null;
  return {
    googleMaps: `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: query, travelmode: "driving" })}`,
    waze: `https://waze.com/ul?${new URLSearchParams({ q: query, navigate: "yes" })}`,
  };
}

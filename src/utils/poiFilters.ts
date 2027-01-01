import type { GeocodingPlace, MapCoords } from '@/types/geo';
import type { NearbyPoi, PoiSearchFilters } from '@/types/poi';

const EARTH_RADIUS_METERS = 6_371_000;
const DUPLICATE_DISTANCE_METERS = 40;

const FUEL_TYPES = new Set(['fuel', 'gas']);
const GENERIC_POI_TYPES = new Set(['house', 'yes', 'amenity', 'shop', 'commercial', 'building', '']);

const FUEL_TEXT_PATTERN =
  /(station service|station essence|essence|carburant|fuel|gas|total access|totalenergies|esso|shell|avia|intermarche|leclerc|carrefour|super u|casino|netto|inferm|dg fuel|systeme u|petrol|energy|energie)/;

const QUERY_STOP_WORDS = new Set([
  'a',
  'au',
  'aux',
  'avec',
  'autour',
  'dans',
  'de',
  'des',
  'du',
  'en',
  'et',
  'l',
  'la',
  'le',
  'les',
  'mon',
  'ma',
  'mes',
  'par',
  'pour',
  'pres',
  'proche',
  'proches',
  'sans',
  'service',
  'services',
  'station',
  'stations',
  'sur',
  'un',
  'une',
  'vers',
]);

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Distance à vol d'oiseau entre deux coordonnées (formule de haversine). */
export function haversineMeters(a: MapCoords, b: MapCoords): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Normalise un texte pour une comparaison insensible à la casse et aux accents. */
export function normalizePoiText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function significantQueryTokens(query: string | undefined): string[] {
  if (!query) return [];
  return normalizePoiText(query)
    .split(/\s+/)
    .filter(token => token.length > 0 && !QUERY_STOP_WORDS.has(token));
}

/**
 * Détermine si un résultat du géocodage est une station-service.
 *
 * Nominatim renvoie directement `type: fuel` (ou `gas`), tandis que l'adaptateur
 * Photon du backend expose le type générique `house` : dans ce cas on s'appuie
 * sur le nom et l'adresse pour reconnaître une station-service.
 */
export function isFuelStationPlace(place: GeocodingPlace): boolean {
  const type = (place.type ?? '').trim().toLowerCase();
  if (FUEL_TYPES.has(type)) return true;
  if (!GENERIC_POI_TYPES.has(type)) return false;

  const haystack = normalizePoiText(`${place.label} ${place.subtitle ?? ''}`);
  return FUEL_TEXT_PATTERN.test(haystack);
}

/** Supprime les doublons d'identifiant ou situés à moins de 40 mètres l'un de l'autre. */
export function dedupeNearbyPlaces(places: readonly GeocodingPlace[]): GeocodingPlace[] {
  const unique: GeocodingPlace[] = [];
  const seenIds = new Set<string>();

  for (const place of places) {
    if (seenIds.has(place.id)) continue;

    const duplicate = unique.some(
      kept =>
        haversineMeters(
          { lat: kept.lat, lon: kept.lon },
          { lat: place.lat, lon: place.lon },
        ) <= DUPLICATE_DISTANCE_METERS,
    );
    if (duplicate) continue;

    seenIds.add(place.id);
    unique.push(place);
  }

  return unique;
}

/** Construit la requête envoyée au géocodage pour retrouver des stations-service. */
export function buildPoiSearchQuery(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) return 'station service';

  const normalized = normalizePoiText(trimmed);
  if (normalized.includes('station service') || normalized.includes('station essence')) {
    return trimmed;
  }

  return `station service ${trimmed}`;
}

/** Filtre, dédoublonne, calcule les distances et trie les stations-service. */
export function filterFuelStations(
  places: readonly GeocodingPlace[],
  filters: PoiSearchFilters,
): NearbyPoi[] {
  const { origin, radiusKm } = filters;
  const maxDistanceMeters = radiusKm * 1000;
  const tokens = significantQueryTokens(filters.query);

  const fuelPlaces = dedupeNearbyPlaces(places.filter(isFuelStationPlace));

  const results: NearbyPoi[] = [];
  for (const place of fuelPlaces) {
    const distanceMeters = haversineMeters(origin, { lat: place.lat, lon: place.lon });
    if (!Number.isFinite(distanceMeters) || distanceMeters > maxDistanceMeters) continue;

    if (tokens.length > 0) {
      const haystack = normalizePoiText(`${place.label} ${place.subtitle ?? ''}`);
      if (!tokens.every(token => haystack.includes(token))) continue;
    }

    results.push({
      id: place.id,
      name: place.label,
      subtitle: place.subtitle,
      lat: place.lat,
      lon: place.lon,
      type: place.type,
      category: 'fuel',
      distanceMeters,
      place,
    });
  }

  return results.sort((a, b) => {
    if (a.distanceMeters !== b.distanceMeters) {
      return a.distanceMeters - b.distanceMeters;
    }
    return a.name.localeCompare(b.name, 'fr');
  });
}

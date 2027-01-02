import type { MapCoords } from '@/types/geo';

export interface NavigationRouteSegments {
  traveled: readonly MapCoords[];
  remaining: readonly MapCoords[];
}

function isFiniteCoordinate(point: MapCoords): boolean {
  return Number.isFinite(point.lat) && Number.isFinite(point.lon);
}

function appendUnique(points: MapCoords[], point: MapCoords): void {
  const previous = points[points.length - 1];
  if (
    previous &&
    Math.abs(previous.lat - point.lat) < 1e-10 &&
    Math.abs(previous.lon - point.lon) < 1e-10
  ) {
    return;
  }
  points.push({ lat: point.lat, lon: point.lon });
}

/**
 * Découpe une géométrie à la projection courante sur le segment indiqué.
 * Sans projection fiable, toute la route reste affichée comme restante.
 */
export function splitNavigationRoute(
  geometry: readonly MapCoords[],
  segmentIndex: number | null | undefined,
  snappedPoint: MapCoords | null | undefined,
): NavigationRouteSegments {
  const empty = { traveled: [] as readonly MapCoords[], remaining: [] as readonly MapCoords[] };
  if (geometry.length < 2 || geometry.some(point => !isFiniteCoordinate(point))) return empty;

  const coordinates = geometry.map(point => ({ lat: point.lat, lon: point.lon }));
  const unsplit = { traveled: [] as readonly MapCoords[], remaining: coordinates };
  if (
    typeof segmentIndex !== 'number' ||
    !Number.isInteger(segmentIndex) ||
    segmentIndex < 0 ||
    segmentIndex >= coordinates.length - 1 ||
    !snappedPoint ||
    !isFiniteCoordinate(snappedPoint)
  ) {
    return unsplit;
  }

  const traveled: MapCoords[] = [];
  for (const point of coordinates.slice(0, segmentIndex + 1)) appendUnique(traveled, point);
  appendUnique(traveled, snappedPoint);

  const remaining: MapCoords[] = [];
  appendUnique(remaining, snappedPoint);
  for (const point of coordinates.slice(segmentIndex + 1)) appendUnique(remaining, point);

  return {
    traveled: traveled.length >= 2 ? traveled : [],
    remaining: remaining.length >= 2 ? remaining : [],
  };
}

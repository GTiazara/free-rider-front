import type { FeatureCollection, LineString } from 'geojson';
import type { RouteOption, RouteProfile } from '@/types/routing';

export interface RouteFeatureProperties {
  id: string;
  profile: RouteProfile;
  selected: boolean;
}

export type RouteFeatureCollection = FeatureCollection<LineString, RouteFeatureProperties>;

export function buildRouteFeatureCollection(
  routes: readonly RouteOption[],
  selectedRouteId: string | null,
): RouteFeatureCollection {
  const features: RouteFeatureCollection['features'] = [];

  for (const route of routes) {
    if (!Array.isArray(route.geometry) || route.geometry.length < 2) continue;

    const coordinates: Array<[number, number]> = [];
    for (const point of route.geometry) {
      if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) {
        coordinates.push([point.lon, point.lat]);
      }
    }
    if (coordinates.length < 2) continue;

    features.push({
      type: 'Feature',
      id: route.id,
      properties: {
        id: route.id,
        profile: route.profile,
        selected: route.id === selectedRouteId,
      },
      geometry: {
        type: 'LineString',
        coordinates,
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

export function collectRoutePoints(routes: readonly RouteOption[]): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  for (const route of routes) {
    for (const point of route.geometry) {
      if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) {
        points.push([point.lon, point.lat]);
      }
    }
  }
  return points;
}

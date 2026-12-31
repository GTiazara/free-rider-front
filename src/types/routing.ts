import type { MapCoords } from './geo';

export const ROUTE_PROFILES = ['car', 'motorcycle', 'bicycle', 'pedestrian'] as const;

export type RouteProfile = (typeof ROUTE_PROFILES)[number];

export type RouteOriginMode = 'user' | 'center';

export type RouteStatus = 'idle' | 'loading' | 'success' | 'empty' | 'error';

export interface RouteOption {
  id: string;
  profile: RouteProfile;
  distanceMeters: number;
  durationSeconds: number;
  geometry: readonly MapCoords[];
}

export interface RoutingResponse {
  routes: RouteOption[];
}

export const ROUTE_AVOID_KEYS = ['avoidHighways', 'avoidTolls', 'avoidFerries'] as const;

export type RouteAvoidKey = (typeof ROUTE_AVOID_KEYS)[number];

export type RouteAvoidOptions = Record<RouteAvoidKey, boolean>;

export const ROUTE_AVOID_KEYS_BY_PROFILE: Record<RouteProfile, readonly RouteAvoidKey[]> = {
  car: ['avoidHighways', 'avoidTolls', 'avoidFerries'],
  motorcycle: ['avoidHighways', 'avoidTolls', 'avoidFerries'],
  bicycle: ['avoidFerries'],
  pedestrian: ['avoidFerries'],
};

export function createDefaultRouteAvoidOptions(): RouteAvoidOptions {
  return {
    avoidHighways: false,
    avoidTolls: false,
    avoidFerries: false,
  };
}

export function isRouteAvoidApplicable(profile: RouteProfile, key: RouteAvoidKey): boolean {
  return ROUTE_AVOID_KEYS_BY_PROFILE[profile].includes(key);
}

export function applicableRouteAvoidOptions(
  profile: RouteProfile,
  options: RouteAvoidOptions,
): RouteAvoidOptions {
  const applicable: RouteAvoidOptions = createDefaultRouteAvoidOptions();
  for (const key of ROUTE_AVOID_KEYS_BY_PROFILE[profile]) {
    applicable[key] = options[key];
  }
  return applicable;
}

export interface RouteDestination {
  id: string;
  label: string;
  subtitle: string | null;
  coords: MapCoords;
}

import type { MapCoords } from './geo';

export const ROUTE_PROFILES = ['car', 'motorcycle', 'bicycle', 'pedestrian'] as const;

export type RouteProfile = (typeof ROUTE_PROFILES)[number];

export type RouteOriginMode = 'user' | 'center';

export type RouteStatus = 'idle' | 'loading' | 'success' | 'empty' | 'error';

export interface RouteLane {
  directions: readonly string[];
  valid: boolean;
  active: boolean;
}

export const MAX_SPEED_LIMIT_KMH = 300;

export function normalizeSpeedLimitKmh(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value <= 0 || value > MAX_SPEED_LIMIT_KMH) return null;
  const rounded = Math.round(value);
  return rounded > 0 && rounded <= MAX_SPEED_LIMIT_KMH ? rounded : null;
}

export interface RouteStep {
  index: number;
  instruction: string;
  verbalInstruction: string;
  distanceMeters: number;
  durationSeconds: number;
  geometryIndex: number;
  endGeometryIndex: number;
  streetNames: readonly string[];
  maneuverType: number;
  roundaboutExitCount: number | null;
  lanes: readonly RouteLane[];
  speedLimitKmh?: number | null;
}

/** Portion de géométrie homogène en limitation de vitesse (indices dans la géométrie). */
export interface RouteSpeedLimitRange {
  startGeometryIndex: number;
  endGeometryIndex: number;
  speedLimitKmh: number;
}

export interface RouteOption {
  id: string;
  profile: RouteProfile;
  distanceMeters: number;
  durationSeconds: number;
  geometry: readonly MapCoords[];
  steps?: readonly RouteStep[];
  speedLimits?: readonly RouteSpeedLimitRange[];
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

export const ROUTE_TRAFFIC_PROFILES: readonly RouteProfile[] = ['car', 'motorcycle'];

export function isRouteTrafficApplicable(profile: RouteProfile): boolean {
  return ROUTE_TRAFFIC_PROFILES.includes(profile);
}

export interface RouteDestination {
  id: string;
  label: string;
  subtitle: string | null;
  coords: MapCoords;
}

export interface NavigationRoutingContext {
  profile: RouteProfile;
  avoid: RouteAvoidOptions;
  traffic: boolean;
}

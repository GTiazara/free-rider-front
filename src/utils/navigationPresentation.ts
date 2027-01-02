export const NAVIGATION_PRESENTATION_STORAGE_KEY = 'logposemap.navigation.presentation.v1';

export const NAVIGATION_MARKER_STYLES = [
  'classic',
  'car',
  'motorcycle',
  'cyclist',
  'pedestrian',
] as const;

export type NavigationMarkerStyle = (typeof NAVIGATION_MARKER_STYLES)[number];
export type NavigationPerspectiveMode = '2d' | '3d';

export interface NavigationPresentationPreferences {
  markerStyle: NavigationMarkerStyle;
  perspectiveMode: NavigationPerspectiveMode;
}

export interface NavigationPresentationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEFAULT_NAVIGATION_PRESENTATION: NavigationPresentationPreferences = {
  markerStyle: 'classic',
  perspectiveMode: '3d',
};

export const MIN_PERSPECTIVE_PITCH = 38;
export const MAX_PERSPECTIVE_PITCH = 58;
export const MAX_PITCH_SPEED_METERS_PER_SECOND = 100 / 3.6;

const markerStyleSet = new Set<string>(NAVIGATION_MARKER_STYLES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseNavigationPresentationPreferences(
  raw: string | null,
): NavigationPresentationPreferences {
  if (!raw) return { ...DEFAULT_NAVIGATION_PRESENTATION };
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return { ...DEFAULT_NAVIGATION_PRESENTATION };
    return {
      markerStyle:
        typeof value.markerStyle === 'string' && markerStyleSet.has(value.markerStyle)
          ? (value.markerStyle as NavigationMarkerStyle)
          : DEFAULT_NAVIGATION_PRESENTATION.markerStyle,
      perspectiveMode: value.perspectiveMode === '2d' ? '2d' : '3d',
    };
  } catch {
    return { ...DEFAULT_NAVIGATION_PRESENTATION };
  }
}

export function serializeNavigationPresentationPreferences(
  preferences: NavigationPresentationPreferences,
): string {
  return JSON.stringify({
    markerStyle: markerStyleSet.has(preferences.markerStyle)
      ? preferences.markerStyle
      : DEFAULT_NAVIGATION_PRESENTATION.markerStyle,
    perspectiveMode: preferences.perspectiveMode === '2d' ? '2d' : '3d',
  });
}

export function resolveNavigationPitch(
  speedMetersPerSecond: number | null | undefined,
  perspectiveMode: NavigationPerspectiveMode,
): number {
  if (perspectiveMode === '2d') return 0;
  const speed =
    typeof speedMetersPerSecond === 'number' && Number.isFinite(speedMetersPerSecond)
      ? Math.max(0, speedMetersPerSecond)
      : 0;
  const ratio = Math.min(1, speed / MAX_PITCH_SPEED_METERS_PER_SECOND);
  return Math.round((MIN_PERSPECTIVE_PITCH + ratio * (MAX_PERSPECTIVE_PITCH - MIN_PERSPECTIVE_PITCH)) * 10) / 10;
}

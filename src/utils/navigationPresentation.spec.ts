import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_NAVIGATION_PRESENTATION,
  MAX_PERSPECTIVE_PITCH,
  MIN_PERSPECTIVE_PITCH,
  NAVIGATION_PRESENTATION_STORAGE_KEY,
  parseNavigationPresentationPreferences,
  resolveNavigationPitch,
  serializeNavigationPresentationPreferences,
} from './navigationPresentation';
import { createNavigationPresentation } from '@/composables/useNavigationPresentation';

describe('navigationPresentation', () => {
  it('defaults to the modern marker and existing perspective', () => {
    expect(parseNavigationPresentationPreferences(null)).toEqual(DEFAULT_NAVIGATION_PRESENTATION);
  });

  it('normalizes stored marker and perspective values independently', () => {
    expect(
      parseNavigationPresentationPreferences(
        JSON.stringify({ markerStyle: 'cyclist', perspectiveMode: '2d' }),
      ),
    ).toEqual({ markerStyle: 'cyclist', perspectiveMode: '2d' });
    expect(
      parseNavigationPresentationPreferences(
        JSON.stringify({ markerStyle: 'unknown', perspectiveMode: 'unknown' }),
      ),
    ).toEqual(DEFAULT_NAVIGATION_PRESENTATION);
  });

  it('uses defaults for malformed storage and serializes only known values', () => {
    expect(parseNavigationPresentationPreferences('{')).toEqual(DEFAULT_NAVIGATION_PRESENTATION);
    expect(
      serializeNavigationPresentationPreferences({
        markerStyle: 'classic',
        perspectiveMode: '2d',
      }),
    ).toBe('{"markerStyle":"classic","perspectiveMode":"2d"}');
  });

  it('keeps pitch at zero in 2D and bounded in perspective', () => {
    expect(resolveNavigationPitch(0, '2d')).toBe(0);
    expect(resolveNavigationPitch(null, '3d')).toBe(MIN_PERSPECTIVE_PITCH);
    expect(resolveNavigationPitch(1000, '3d')).toBe(MAX_PERSPECTIVE_PITCH);
  });

  it('persists selections and remains usable when storage throws', () => {
    let saved: string | null = null;
    const storage = {
      getItem: vi.fn((key: string) => (key === NAVIGATION_PRESENTATION_STORAGE_KEY ? saved : null)),
      setItem: vi.fn((_key: string, value: string) => {
        saved = value;
      }),
    };
    const preferences = createNavigationPresentation(storage);
    preferences.setMarkerStyle('motorcycle');
    preferences.setPerspectiveMode('2d');
    expect(JSON.parse(saved ?? '{}')).toEqual({ markerStyle: 'motorcycle', perspectiveMode: '2d' });

    const broken = createNavigationPresentation({
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => {
        throw new Error('storage blocked');
      },
    });
    expect(() => broken.setMarkerStyle('car')).not.toThrow();
    expect(broken.markerStyle.value).toBe('car');
  });
});

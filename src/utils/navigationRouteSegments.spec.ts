import { describe, expect, it } from 'vitest';
import { splitNavigationRoute } from './navigationRouteSegments';

const A = { lat: 45, lon: 4 };
const B = { lat: 45.01, lon: 4.01 };
const C = { lat: 45.02, lon: 4.02 };

describe('splitNavigationRoute', () => {
  it('returns no line for empty and one-point geometry', () => {
    expect(splitNavigationRoute([], 0, A)).toEqual({ traveled: [], remaining: [] });
    expect(splitNavigationRoute([A], 0, A)).toEqual({ traveled: [], remaining: [] });
  });

  it('shows the full route as remaining before a projection is available', () => {
    expect(splitNavigationRoute([A, B, C], null, null)).toEqual({
      traveled: [],
      remaining: [A, B, C],
    });
  });

  it('splits the current segment at the projected position', () => {
    const snap = { lat: 45.015, lon: 4.015 };
    expect(splitNavigationRoute([A, B, C], 1, snap)).toEqual({
      traveled: [A, B, snap],
      remaining: [snap, C],
    });
  });

  it('keeps the complete route passed when the projection reaches the end', () => {
    expect(splitNavigationRoute([A, B, C], 1, C)).toEqual({
      traveled: [A, B, C],
      remaining: [],
    });
  });

  it('falls back to the full remaining route for an invalid segment or projection', () => {
    expect(splitNavigationRoute([A, B, C], 4, B)).toEqual({
      traveled: [],
      remaining: [A, B, C],
    });
    expect(splitNavigationRoute([A, B, C], 0, { lat: Number.NaN, lon: 0 })).toEqual({
      traveled: [],
      remaining: [A, B, C],
    });
  });
});

import { describe, expect, it } from 'vitest';
import { formatCoordinates, formatPlaceType } from './formatters';

describe('formatters', () => {
  it('formate les coordonnées à 5 décimales', () => {
    expect(formatCoordinates({ lat: 45.7578137, lon: 4.8320114 })).toBe('45.75781, 4.83201');
    expect(formatCoordinates({ lat: -12.3, lon: 7.5 })).toBe('-12.30000, 7.50000');
  });

  it('traduit les types de lieux connus en français (insensible à la casse)', () => {
    expect(formatPlaceType('city')).toBe('Ville');
    expect(formatPlaceType('SQUARE')).toBe('Place');
    expect(formatPlaceType(' attraction ')).toBe('Point d’intérêt');
  });

  it('retourne null pour les types absents ou inconnus', () => {
    expect(formatPlaceType(null)).toBeNull();
    expect(formatPlaceType('')).toBeNull();
    expect(formatPlaceType('unknown_osm_value')).toBeNull();
  });
});

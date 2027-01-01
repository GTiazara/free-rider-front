import { describe, expect, it } from 'vitest';
import { fr } from '@/i18n/fr';
import {
  formatCoordinates,
  formatDistance,
  formatDuration,
  formatEta,
  formatPlaceType,
  formatSpeedKmh,
  formatTrackTime,
} from './formatters';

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

  it('formate les distances en mètres puis en kilomètres avec virgule', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(850)).toBe('850 m');
    expect(formatDistance(942.4)).toBe('942 m');
    expect(formatDistance(999.6)).toBe('1 km');
    expect(formatDistance(1000)).toBe('1 km');
    expect(formatDistance(6222)).toBe('6,2 km');
    expect(formatDistance(17407)).toBe('17,4 km');
    expect(formatDistance(123456)).toBe('123,5 km');
  });

  it('retourne un tiret pour une distance invalide', () => {
    expect(formatDistance(-1)).toBe(fr.routing.unavailableValue);
    expect(formatDistance(Number.NaN)).toBe(fr.routing.unavailableValue);
    expect(formatDistance(Number.POSITIVE_INFINITY)).toBe(fr.routing.unavailableValue);
  });

  it('formate les durées en minutes ou en heures et minutes', () => {
    expect(formatDuration(0)).toBe('1 min');
    expect(formatDuration(30)).toBe('1 min');
    expect(formatDuration(89)).toBe('1 min');
    expect(formatDuration(90)).toBe('2 min');
    expect(formatDuration(1565)).toBe('26 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(3900)).toBe('1 h 05 min');
    expect(formatDuration(5400)).toBe('1 h 30 min');
    expect(formatDuration(86400)).toBe('24 h');
  });

  it('retourne un tiret pour une durée invalide', () => {
    expect(formatDuration(-10)).toBe(fr.routing.unavailableValue);
    expect(formatDuration(Number.NaN)).toBe(fr.routing.unavailableValue);
  });

  it('calcule l’heure d’arrivée estimée au format HH:MM', () => {
    const departure = new Date(2026, 0, 1, 12, 0, 0);
    expect(formatEta(1565, departure)).toBe('12:26');
    expect(formatEta(3600, departure)).toBe('13:00');
    expect(formatEta(0, departure)).toBe('12:00');
    expect(formatEta(3600, new Date(2026, 0, 1, 23, 30, 0))).toBe('00:30');
  });

  it('formate la vitesse en km/h et retourne un tiret si absente ou invalide', () => {
    expect(formatSpeedKmh(0)).toBe('0 km/h');
    expect(formatSpeedKmh(10)).toBe('36 km/h');
    expect(formatSpeedKmh(12.5)).toBe('45 km/h');
    expect(formatSpeedKmh(null)).toBe(fr.routing.unavailableValue);
    expect(formatSpeedKmh(undefined)).toBe(fr.routing.unavailableValue);
    expect(formatSpeedKmh(-1)).toBe(fr.routing.unavailableValue);
    expect(formatSpeedKmh(Number.NaN)).toBe(fr.routing.unavailableValue);
  });

  it('formate les temps de piste au format m:ss', () => {
    expect(formatTrackTime(0)).toBe('0:00');
    expect(formatTrackTime(5.9)).toBe('0:05');
    expect(formatTrackTime(59)).toBe('0:59');
    expect(formatTrackTime(60)).toBe('1:00');
    expect(formatTrackTime(125)).toBe('2:05');
    expect(formatTrackTime(3605)).toBe('60:05');
    expect(formatTrackTime(-2)).toBe('0:00');
    expect(formatTrackTime(Number.NaN)).toBe('0:00');
    expect(formatTrackTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });

  it('retourne un tiret pour une ETA invalide', () => {
    const departure = new Date(2026, 0, 1, 12, 0, 0);
    expect(formatEta(-1, departure)).toBe(fr.routing.unavailableValue);
    expect(formatEta(120, new Date('invalid'))).toBe(fr.routing.unavailableValue);
    expect(formatEta(Number.NaN, departure)).toBe(fr.routing.unavailableValue);
  });
});

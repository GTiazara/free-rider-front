import { describe, expect, it } from 'vitest';
import type { GeocodingPlace } from '@/types/geo';
import {
  buildPoiSearchQuery,
  dedupeNearbyPlaces,
  filterFuelStations,
  haversineMeters,
  isFuelStationPlace,
  normalizePoiText,
} from './poiFilters';

const LYON = { lat: 45.764, lon: 4.8357 };

function place(overrides: Partial<GeocodingPlace> & Pick<GeocodingPlace, 'id' | 'label'>): GeocodingPlace {
  return {
    subtitle: null,
    lat: LYON.lat,
    lon: LYON.lon,
    type: 'house',
    ...overrides,
  };
}

describe('poiFilters', () => {
  it('calcule une distance haversine cohérente', () => {
    expect(haversineMeters(LYON, LYON)).toBe(0);
    const oneMillidegree = haversineMeters(LYON, { lat: LYON.lat + 0.001, lon: LYON.lon });
    expect(oneMillidegree).toBeGreaterThan(105);
    expect(oneMillidegree).toBeLessThan(118);
    const lyonParis = haversineMeters({ lat: 45.764, lon: 4.8357 }, { lat: 48.8566, lon: 2.3522 });
    expect(lyonParis).toBeGreaterThan(385_000);
    expect(lyonParis).toBeLessThan(400_000);
  });

  it('reconnaît une station-service par son type ou par son nom quand Photon renvoie un type générique', () => {
    expect(isFuelStationPlace(place({ id: 'a', label: 'Total', type: 'fuel' }))).toBe(true);
    expect(isFuelStationPlace(place({ id: 'b', label: 'Station', type: 'Gas' }))).toBe(true);
    expect(
      isFuelStationPlace(
        place({ id: 'c', label: 'Station service intermarché', type: 'house' }),
      ),
    ).toBe(true);
    expect(
      isFuelStationPlace(
        place({
          id: 'd',
          label: 'Relais de la Gare',
          subtitle: 'Station-service, Lyon, France',
          type: 'house',
        }),
      ),
    ).toBe(true);
    expect(isFuelStationPlace(place({ id: 'e', label: 'Boulangerie Martin', type: 'house' }))).toBe(
      false,
    );
    expect(
      isFuelStationPlace(place({ id: 'f', label: 'Station service', type: 'city' })),
    ).toBe(false);
  });

  it('dédoublonne par identifiant puis par proximité de moins de 40 mètres', () => {
    const unique = dedupeNearbyPlaces([
      place({ id: 'photon:N:1', label: 'Total Access', lat: 45.75, lon: 4.85, type: 'fuel' }),
      place({ id: 'photon:N:1', label: 'Total Access', lat: 45.75, lon: 4.85, type: 'gas' }),
      place({ id: 'photon:W:9', label: 'Total Access', lat: 45.7501, lon: 4.8501, type: 'gas' }),
      place({ id: 'photon:N:2', label: 'Intermarché', lat: 45.752, lon: 4.852, type: 'fuel' }),
    ]);

    expect(unique.map(item => item.id)).toEqual(['photon:N:1', 'photon:N:2']);
  });

  it('construit la requête de façon stable sans dupliquer « station service »', () => {
    expect(buildPoiSearchQuery('')).toBe('station service');
    expect(buildPoiSearchQuery('   ')).toBe('station service');
    expect(buildPoiSearchQuery('Total')).toBe('station service Total');
    expect(buildPoiSearchQuery('station-service Leclerc')).toBe('station-service Leclerc');
    expect(buildPoiSearchQuery('Station service Intermarché')).toBe('Station service Intermarché');
  });

  it('filtre la catégorie, le rayon, la recherche texte normalisée et trie par distance', () => {
    const places: GeocodingPlace[] = [
      place({
        id: 'total',
        label: 'Station service Total Access',
        subtitle: '10 Avenue Jean Jaurès, Lyon, France',
        lat: 45.7505,
        lon: 4.8505,
        type: 'house',
      }),
      place({
        id: 'total-doublon',
        label: 'Station service Total Access',
        subtitle: '10 Avenue Jean Jaurès, Lyon, France',
        lat: 45.7505,
        lon: 4.8505,
        type: 'gas',
      }),
      place({
        id: 'intermarche',
        label: 'Station-service Intermarché',
        subtitle: 'Route de Genas, Bron, France',
        lat: 45.75,
        lon: 4.909,
        type: 'fuel',
      }),
      place({
        id: 'boulangerie',
        label: 'Boulangerie Martin',
        subtitle: 'Lyon, France',
        lat: 45.7641,
        lon: 4.8358,
        type: 'house',
      }),
      place({
        id: 'loin',
        label: 'Station service E. Leclerc',
        subtitle: 'Villefranche-sur-Saône, France',
        lat: 45.99,
        lon: 4.72,
        type: 'house',
      }),
      place({
        id: 'nominatim',
        label: 'Station service du Parc',
        subtitle: 'Lyon, France',
        lat: 45.7642,
        lon: 4.8359,
        type: 'fuel',
      }),
    ];

    const defaultResults = filterFuelStations(places, { origin: LYON, radiusKm: 10 });
    expect(defaultResults.map(item => item.id)).toEqual(['nominatim', 'total', 'intermarche']);
    expect(defaultResults[0].distanceMeters).toBeLessThan(60);
    expect(defaultResults[1].distanceMeters).toBeGreaterThan(1000);
    expect(defaultResults[2].distanceMeters).toBeGreaterThan(defaultResults[1].distanceMeters);

    const wideResults = filterFuelStations(places, { origin: LYON, radiusKm: 50 });
    expect(wideResults.map(item => item.id)).toEqual([
      'nominatim',
      'total',
      'intermarche',
      'loin',
    ]);

    const totalOnly = filterFuelStations(places, {
      origin: LYON,
      radiusKm: 10,
      query: 'TOTAL lyon',
    });
    expect(totalOnly.map(item => item.id)).toEqual(['total']);

    const accentInsensitive = filterFuelStations(places, {
      origin: LYON,
      radiusKm: 10,
      query: 'intermarche',
    });
    expect(accentInsensitive.map(item => item.id)).toEqual(['intermarche']);

    const genericQuery = filterFuelStations(places, {
      origin: LYON,
      radiusKm: 10,
      query: 'station service',
    });
    expect(genericQuery).toHaveLength(3);

    const noMatch = filterFuelStations(places, {
      origin: LYON,
      radiusKm: 10,
      query: 'parking',
    });
    expect(noMatch).toEqual([]);
  });

  it('normalise les accents, la casse et la ponctuation', () => {
    expect(normalizePoiText('  Station-service E. Leclerc — Évry  ')).toBe(
      'station service e leclerc evry',
    );
  });
});

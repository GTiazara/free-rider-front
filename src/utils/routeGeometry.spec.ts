import { describe, expect, it } from 'vitest';
import type { RouteOption } from '@/types/routing';
import {
  buildRouteFeatureCollection,
  collectRoutePoints,
  createRouteFeatureCollectionMemo,
} from './routeGeometry';

const routes: RouteOption[] = [
  {
    id: 'primary',
    profile: 'car',
    distanceMeters: 17407,
    durationSeconds: 1565,
    geometry: [
      { lat: 45.7578, lon: 4.832 },
      { lat: 45.7719, lon: 4.8902 },
    ],
  },
  {
    id: 'alternate-1',
    profile: 'car',
    distanceMeters: 10566,
    durationSeconds: 1549,
    geometry: [
      { lat: 45.7578, lon: 4.832 },
      { lat: 45.765, lon: 4.86 },
    ],
  },
  {
    id: 'invalide',
    profile: 'car',
    distanceMeters: 100,
    durationSeconds: 10,
    geometry: [{ lat: 45.7578, lon: 4.832 }],
  },
];

describe('routeGeometry', () => {
  it('construit une FeatureCollection LineString en ordre [lon, lat] avec l’itinéraire sélectionné', () => {
    const collection = buildRouteFeatureCollection(routes, 'alternate-1');

    expect(collection.type).toBe('FeatureCollection');
    expect(collection.features).toHaveLength(2);
    expect(collection.features[0]).toMatchObject({
      type: 'Feature',
      id: 'primary',
      properties: { id: 'primary', profile: 'car', selected: false },
      geometry: {
        type: 'LineString',
        coordinates: [
          [4.832, 45.7578],
          [4.8902, 45.7719],
        ],
      },
    });
    expect(collection.features[1].properties).toEqual({
      id: 'alternate-1',
      profile: 'car',
      selected: true,
    });
  });

  it('ignore les géométries de moins de deux points ou non finies', () => {
    const collection = buildRouteFeatureCollection(
      [
        ...routes,
        {
          id: 'nan',
          profile: 'bicycle',
          distanceMeters: 1000,
          durationSeconds: 100,
          geometry: [
            { lat: 45.7, lon: 4.8 },
            { lat: Number.NaN, lon: 4.9 },
          ],
        },
      ],
      'primary',
    );
    expect(collection.features.map(feature => feature.properties.id)).toEqual([
      'primary',
      'alternate-1',
    ]);
  });

  it('retourne une collection vide sans itinéraire', () => {
    expect(buildRouteFeatureCollection([], null)).toEqual({
      type: 'FeatureCollection',
      features: [],
    });
  });

  it('collecte les points [lon, lat] valides pour le cadrage', () => {
    const points = collectRoutePoints([
      routes[0],
      {
        id: 'partiel',
        profile: 'car',
        distanceMeters: 0,
        durationSeconds: 0,
        geometry: [
          { lat: 45.7, lon: 4.8 },
          { lat: Number.POSITIVE_INFINITY, lon: 4.9 },
        ],
      },
    ]);
    expect(points).toEqual([
      [4.832, 45.7578],
      [4.8902, 45.7719],
      [4.8, 45.7],
    ]);
  });

  it('mémoïse la FeatureCollection par références (routes, sélection)', () => {
    const memo = createRouteFeatureCollectionMemo();
    const first = memo.build(routes, 'primary');
    // Mêmes références : la même collection est réutilisée sans reconstruction.
    expect(memo.build(routes, 'primary')).toBe(first);
    // Changement de sélection : reconstruction.
    const selected = memo.build(routes, 'alternate-1');
    expect(selected).not.toBe(first);
    expect(selected.features[0].properties.selected).toBe(false);
    expect(selected.features[1].properties.selected).toBe(true);
    // Même contenu mais nouvelles références : reconstruction.
    const clonedRoutes = routes.map(route => ({ ...route }));
    const cloned = memo.build(clonedRoutes, 'alternate-1');
    expect(cloned).not.toBe(selected);
    expect(cloned).toEqual(selected);
    // Retour aux références d'origine : nouvelle reconstruction (pas de cache multi-clés).
    expect(memo.build(routes, 'alternate-1')).not.toBe(selected);
  });
});

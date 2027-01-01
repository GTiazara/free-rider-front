import { describe, expect, it, vi } from 'vitest';
import type { MapCoords } from '@/types/geo';
import {
  bearingDegrees,
  haversineDistanceMeters,
  normalizeBearing,
  projectOnRoute,
} from '@/utils/navigation';
import {
  createGeoEngine,
  getGeoEngine,
  JsGeoEngine,
  RustGeoEngine,
  setGeoEngine,
  type GeoEngine,
} from './geoEngine';

const LYON: MapCoords = { lat: 45.764, lon: 4.8357 };
const BELLECOUR: MapCoords = { lat: 45.7575, lon: 4.8322 };
const PART_DIEU: MapCoords = { lat: 45.7606, lon: 4.8595 };

const COMPLEX_ROUTE: MapCoords[] = [
  { lat: 45.75, lon: 4.83 },
  { lat: 45.755, lon: 4.835 },
  { lat: 45.755, lon: 4.835 },
  { lat: 45.76, lon: 4.84 },
  { lat: 45.765, lon: 4.845 },
  { lat: 45.77, lon: 4.85 },
  { lat: 45.77, lon: 4.85 },
  { lat: 45.775, lon: 4.86 },
];

function engines(): GeoEngine[] {
  return [new RustGeoEngine(), new JsGeoEngine()];
}

describe('GeoEngine — parité Rust/WASM et JS', () => {
  it('instancie le moteur WASM par défaut et propose un fallback JS', () => {
    const rust = createGeoEngine();
    expect(rust.kind).toBe('rust-wasm');
    const fallback = createGeoEngine(new Uint8Array(new ArrayBuffer(4)));
    expect(fallback.kind).toBe('js');
    expect(getGeoEngine()).toBeDefined();
  });

  it('retombe sur le moteur JS si WebAssembly est indisponible', () => {
    const original = globalThis.WebAssembly;
    try {
      // @ts-expect-error simulation d'un environnement sans WebAssembly
      globalThis.WebAssembly = undefined;
      setGeoEngine(null);
      expect(getGeoEngine().kind).toBe('js');
    } finally {
      globalThis.WebAssembly = original;
      setGeoEngine(null);
    }
  });

  it('calcule distances, caps et normalisation à parité avec les utilitaires JS', () => {
    const pairs: Array<[MapCoords, MapCoords]> = [
      [LYON, BELLECOUR],
      [LYON, PART_DIEU],
      [BELLECOUR, PART_DIEU],
      [{ lat: 0, lon: 0 }, { lat: 1, lon: 0 }],
      [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }],
      [LYON, LYON],
      [{ lat: 48.8566, lon: 2.3522 }, { lat: 43.2965, lon: 5.3698 }],
    ];
    for (const engine of engines()) {
      for (const [a, b] of pairs) {
        expect(
          Math.abs(engine.haversineMeters(a, b) - haversineDistanceMeters(a, b)),
        ).toBeLessThan(1e-6);
        expect(
          Math.abs(engine.bearingDegrees(a, b) - bearingDegrees(a, b)),
        ).toBeLessThan(1e-6);
      }
      for (const degrees of [-730, -360, -10, 0, 10, 359.5, 720, Number.NaN]) {
        expect(engine.normalizeBearing(degrees)).toBeCloseTo(normalizeBearing(degrees), 9);
      }
      // Coordonnées invalides : 0 comme les utilitaires JS.
      expect(engine.haversineMeters({ lat: 95, lon: 0 }, LYON)).toBe(0);
      expect(engine.bearingDegrees(LYON, { lat: 0, lon: 200 })).toBe(0);
    }
  });

  it('projette et localise à l’identique sur des itinéraires variés', () => {
    const geometries: Array<{ name: string; geometry: MapCoords[] }> = [
      { name: 'multi-segments', geometry: COMPLEX_ROUTE },
      { name: 'deux-points', geometry: [LYON, BELLECOUR] },
      { name: 'point-unique', geometry: [LYON] },
      {
        name: 'segments-nuls',
        geometry: [LYON, LYON, LYON, BELLECOUR, BELLECOUR],
      },
    ];
    const probePoints: MapCoords[] = [
      LYON,
      BELLECOUR,
      PART_DIEU,
      { lat: 45.752, lon: 4.832 },
      { lat: 45.76, lon: 4.84 },
      { lat: 45.78, lon: 4.865 },
    ];
    const [rust, js] = engines();

    for (const { geometry } of geometries) {
      const rustIndex = rust.createRouteIndex(geometry);
      const jsIndex = js.createRouteIndex(geometry);
      expect(rustIndex).not.toBeNull();
      expect(jsIndex).not.toBeNull();
      expect(Math.abs(rustIndex!.lengthMeters - jsIndex!.lengthMeters)).toBeLessThan(1e-6);

      for (const point of probePoints) {
        const expected = projectOnRoute(point, geometry);
        const rustProjection = rustIndex!.project(point);
        const jsProjection = jsIndex!.project(point);
        expect(rustProjection).not.toBeNull();
        expect(jsProjection).not.toBeNull();
        expect(Math.abs(rustProjection!.distanceMeters - expected!.distanceMeters)).toBeLessThan(1e-6);
        expect(rustProjection!.segmentIndex).toBe(expected!.segmentIndex);
        expect(rustProjection!.geometryIndex).toBe(expected!.geometryIndex);
        expect(Math.abs(rustProjection!.progressMeters - expected!.progressMeters)).toBeLessThan(1e-5);
        expect(Math.abs(rustProjection!.point.lat - expected!.point.lat)).toBeLessThan(1e-9);
        expect(Math.abs(rustProjection!.point.lon - expected!.point.lon)).toBeLessThan(1e-9);
        expect(Math.abs(rustProjection!.distanceMeters - jsProjection!.distanceMeters)).toBeLessThan(1e-6);
      }

      const length = jsIndex!.lengthMeters;
      const distances = [-50, 0, length * 0.25, length * 0.5, length, length + 500];
      for (const distance of distances) {
        const rustLocated = rustIndex!.locate(distance);
        const jsLocated = jsIndex!.locate(distance);
        expect(rustLocated).not.toBeNull();
        expect(jsLocated).not.toBeNull();
        expect(Math.abs(rustLocated!.position.lat - jsLocated!.position.lat)).toBeLessThan(1e-9);
        expect(Math.abs(rustLocated!.position.lon - jsLocated!.position.lon)).toBeLessThan(1e-9);
        const headingDelta = Math.abs(
          ((((rustLocated!.heading - jsLocated!.heading) % 360) + 540) % 360) - 180,
        );
        expect(headingDelta).toBeLessThan(1e-6);
      }
      rustIndex!.dispose();
      jsIndex!.dispose();
    }
  });

  it('refuse une géométrie vide ou invalide', () => {
    for (const engine of engines()) {
      expect(engine.createRouteIndex([])).toBeNull();
      expect(
        engine.createRouteIndex([
          LYON,
          { lat: Number.NaN, lon: 4.83 },
        ]),
      ).toBeNull();
      expect(engine.createRouteIndex([{ lat: 91, lon: 0 }])).toBeNull();
    }
  });

  it('libère un index WASM et reste sans effet sur une double libération', () => {
    const rust = new RustGeoEngine();
    const index = rust.createRouteIndex(COMPLEX_ROUTE)!;
    expect(index.lengthMeters).toBeGreaterThan(0);
    expect(index.project(LYON)).not.toBeNull();

    index.dispose();
    expect(index.disposed).toBe(true);
    expect(index.project(LYON)).toBeNull();
    expect(index.locate(10)).toBeNull();
    index.dispose();

    // Un nouvel index reste utilisable après libération du précédent.
    const next = rust.createRouteIndex([LYON, BELLECOUR])!;
    expect(next.project(LYON)).not.toBeNull();
    next.dispose();

    rust.dispose();
    expect(() => rust.haversineMeters(LYON, BELLECOUR)).toThrow();
    rust.dispose();
  });

  it('sépare les index de deux itinéraires', () => {
    const rust = new RustGeoEngine();
    const a = rust.createRouteIndex([LYON, BELLECOUR])!;
    const b = rust.createRouteIndex([LYON, PART_DIEU])!;
    expect(a.lengthMeters).not.toBeCloseTo(b.lengthMeters, 1);
    expect(a.project(BELLECOUR)!.distanceMeters).toBeLessThan(1);
    expect(b.project(BELLECOUR)!.distanceMeters).toBeGreaterThan(500);
    a.dispose();
    expect(b.project(PART_DIEU)!.distanceMeters).toBeLessThan(1);
    b.dispose();
    rust.dispose();
  });

  it('exécute des milliers de projections en un temps généreux (garde-fou anti-régression)', () => {
    const longGeometry: MapCoords[] = [];
    for (let i = 0; i < 300; i += 1) {
      longGeometry.push({ lat: 45.75 + i * 0.0001, lon: 4.83 + i * 0.00012 });
    }
    const probe: MapCoords = { lat: 45.765, lon: 4.852 };
    const rust = new RustGeoEngine();
    const runs: Array<{ engine: GeoEngine; iterations: number }> = [
      { engine: rust, iterations: 50_000 },
      // Le repli JS est volontairement plus lent (O(n) par projection) : on
      // vérifie seulement qu'il reste fonctionnel, sans dominer la suite.
      { engine: new JsGeoEngine(), iterations: 2_000 },
    ];
    try {
      for (const { engine, iterations } of runs) {
        const index = engine.createRouteIndex(longGeometry)!;
        const startedAt = performance.now();
        let checksum = 0;
        for (let i = 0; i < iterations; i += 1) {
          const projection = index.project(probe);
          checksum += projection?.distanceMeters ?? 0;
        }
        const elapsed = performance.now() - startedAt;
        expect(checksum).toBeGreaterThan(0);
        // Seuil très généreux : détecte seulement une régression catastrophique
        // sans être sensible à la charge de la machine ou de la CI.
        expect(elapsed).toBeLessThan(30_000);
        index.dispose();
      }
    } finally {
      rust.dispose();
    }
  });

  it('remplace le moteur actif via setGeoEngine', () => {
    const js = new JsGeoEngine();
    setGeoEngine(js);
    expect(getGeoEngine()).toBe(js);
    setGeoEngine(null);
    expect(getGeoEngine()).not.toBe(js);
    // Ne laisse pas le moteur par défaut pollué pour les autres tests.
    setGeoEngine(null);
  });
});

describe('GeoEngine — fallback silencieux', () => {
  it('ne lève jamais si le module WASM est corrompu', () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const engine = createGeoEngine(new Uint8Array(new ArrayBuffer(12)));
    expect(engine.kind).toBe('js');
    expect(engine.createRouteIndex([LYON, BELLECOUR])?.lengthMeters).toBeGreaterThan(0);
    warn.mockRestore();
  });
});

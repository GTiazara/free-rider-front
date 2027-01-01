import type { MapCoords } from '@/types/geo';
import {
  bearingDegrees,
  computeCumulativeDistances,
  haversineDistanceMeters,
  isValidMapCoords,
  normalizeBearing,
  projectOnRoute,
  type RouteProjection,
} from '@/utils/navigation';
import { GEO_ENGINE_WASM_BASE64 } from '@/wasm/geoEngine.generated';

/** Résultat de localisation d'un point le long d'un itinéraire préparé. */
export interface RouteLocationResult {
  position: MapCoords;
  heading: number;
}

/**
 * Index d'itinéraire préparé (Strategy) : projection d'un point GPS et
 * localisation à une distance donnée, implémenté en WASM (Rust) ou en JS.
 */
export interface RouteIndexHandle {
  readonly lengthMeters: number;
  readonly disposed: boolean;
  project(point: MapCoords): RouteProjection | null;
  locate(distanceMeters: number): RouteLocationResult | null;
  dispose(): void;
}

/**
 * Contrat du moteur géométrique (Strategy) : primitives de calcul et fabrique
 * d'index d'itinéraire (Factory Method). L'implémentation Rust/WASM est
 * prioritaire, le fallback JS garantit la parité si WASM est indisponible.
 */
export interface GeoEngine {
  readonly kind: 'rust-wasm' | 'js';
  haversineMeters(a: MapCoords, b: MapCoords): number;
  bearingDegrees(a: MapCoords, b: MapCoords): number;
  normalizeBearing(degrees: number): number;
  createRouteIndex(geometry: readonly MapCoords[]): RouteIndexHandle | null;
}

const MAX_ROUTE_POINTS = 200_000;

function isCoordinatePair(value: MapCoords | null | undefined): value is MapCoords {
  return isValidMapCoords(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface JsRouteIndexData {
  geometry: readonly MapCoords[];
  cumulative: readonly number[];
  lengthMeters: number;
}

/**
 * Localisation pure TypeScript le long d'une polyligne déjà cumulée
 * (référence de parité avec `route_index_locate`).
 */
export function locateAlongGeometry(
  geometry: readonly MapCoords[],
  cumulative: readonly number[],
  lengthMeters: number,
  distanceMeters: number,
): RouteLocationResult | null {
  if (geometry.length === 0) return null;
  if (geometry.length === 1) {
    return { position: { ...geometry[0] }, heading: 0 };
  }
  const clamped = clamp(
    typeof distanceMeters === 'number' && !Number.isNaN(distanceMeters) ? distanceMeters : 0,
    0,
    lengthMeters,
  );
  let index = 0;
  while (index < cumulative.length - 2 && cumulative[index + 1] <= clamped) {
    index += 1;
  }
  const start = geometry[index];
  const end = geometry[index + 1];
  const segmentLength = cumulative[index + 1] - cumulative[index];
  const t = segmentLength > 0 ? clamp((clamped - cumulative[index]) / segmentLength, 0, 1) : 0;
  return {
    position: {
      lat: start.lat + (end.lat - start.lat) * t,
      lon: start.lon + (end.lon - start.lon) * t,
    },
    heading: bearingDegrees(start, end),
  };
}

class JsRouteIndex implements RouteIndexHandle {
  private readonly data: JsRouteIndexData;
  private isDisposed = false;

  constructor(geometry: readonly MapCoords[]) {
    const cumulative = computeCumulativeDistances(geometry);
    this.data = {
      geometry,
      cumulative,
      lengthMeters: cumulative[cumulative.length - 1] ?? 0,
    };
  }

  get lengthMeters(): number {
    return this.data.lengthMeters;
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  project(point: MapCoords): RouteProjection | null {
    if (this.isDisposed) return null;
    return projectOnRoute(point, this.data.geometry);
  }

  locate(distanceMeters: number): RouteLocationResult | null {
    if (this.isDisposed) return null;
    return locateAlongGeometry(
      this.data.geometry,
      this.data.cumulative,
      this.data.lengthMeters,
      distanceMeters,
    );
  }

  dispose(): void {
    this.isDisposed = true;
  }
}

/** Implémentation JS pure (fallback sans WebAssembly, parité avec Rust). */
export class JsGeoEngine implements GeoEngine {
  readonly kind = 'js' as const;

  haversineMeters(a: MapCoords, b: MapCoords): number {
    return haversineDistanceMeters(a, b);
  }

  bearingDegrees(a: MapCoords, b: MapCoords): number {
    return bearingDegrees(a, b);
  }

  normalizeBearing(degrees: number): number {
    return normalizeBearing(degrees);
  }

  createRouteIndex(geometry: readonly MapCoords[]): RouteIndexHandle | null {
    if (!Array.isArray(geometry) || geometry.length === 0) return null;
    if (geometry.length > MAX_ROUTE_POINTS) return null;
    if (!geometry.every(isCoordinatePair)) return null;
    return new JsRouteIndex(geometry);
  }
}

interface GeoEngineWasmExports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(pointer: number, len: number): void;
  haversine_meters(lat1: number, lon1: number, lat2: number, lon2: number): number;
  bearing_degrees(lat1: number, lon1: number, lat2: number, lon2: number): number;
  normalize_bearing(degrees: number): number;
  route_index_create(pointsPointer: number, count: number): number;
  route_index_free(id: number): void;
  route_index_length(id: number): number;
  route_index_project(
    id: number,
    lat: number,
    lon: number,
    outPointer: number,
  ): number;
  route_index_locate(id: number, distanceMeters: number, outPointer: number): number;
}

type WasmBytes = Uint8Array<ArrayBuffer>;

function decodeBase64(base64: string): WasmBytes {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const nodeBuffer = (
    globalThis as {
      Buffer?: { from(input: string, encoding: string): Uint8Array };
    }
  ).Buffer;
  if (nodeBuffer) {
    return new Uint8Array(nodeBuffer.from(base64, 'base64'));
  }
  throw new Error('Décodage base64 indisponible pour le moteur WASM.');
}

let cachedWasmBytes: WasmBytes | null = null;

function loadWasmBytes(): WasmBytes {
  if (!cachedWasmBytes) {
    cachedWasmBytes = decodeBase64(GEO_ENGINE_WASM_BASE64);
  }
  return cachedWasmBytes;
}

const PROJECT_OUT_VALUES = 6;
const LOCATE_OUT_VALUES = 3;
const BYTES_PER_POINT = 16;

const routeIndexFinalizer =
  typeof FinalizationRegistry !== 'undefined'
    ? new FinalizationRegistry<{ engine: RustGeoEngine; id: number }>(held => {
        held.engine.freeIndexFromFinalizer(held.id);
      })
    : null;

class RustRouteIndex implements RouteIndexHandle {
  private isDisposed = false;

  constructor(
    private readonly engine: RustGeoEngine,
    private readonly id: number,
    readonly lengthMeters: number,
  ) {
    routeIndexFinalizer?.register(this, { engine, id });
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  project(point: MapCoords): RouteProjection | null {
    if (this.isDisposed) return null;
    return this.engine.project(this.id, point);
  }

  locate(distanceMeters: number): RouteLocationResult | null {
    if (this.isDisposed) return null;
    return this.engine.locate(this.id, distanceMeters);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    routeIndexFinalizer?.unregister(this);
    this.engine.freeIndex(this.id);
  }
}

/**
 * Adaptateur WASM (Adapter) du contrat `GeoEngine` : instancie le module
 * Rust de façon synchrone (pas de top-level await) et gère la mémoire linéaire.
 */
export class RustGeoEngine implements GeoEngine {
  readonly kind = 'rust-wasm' as const;
  private readonly exports: GeoEngineWasmExports;
  private readonly liveIndexes = new Set<number>();
  private readonly projectOutPointer: number;
  private readonly locateOutPointer: number;
  private engineDisposed = false;

  constructor(wasmBytes: WasmBytes = loadWasmBytes()) {
    if (typeof WebAssembly === 'undefined') {
      throw new Error('WebAssembly indisponible.');
    }
    const module = new WebAssembly.Module(wasmBytes);
    const instance = new WebAssembly.Instance(module, {});
    const exports = instance.exports as unknown as GeoEngineWasmExports;
    if (
      !exports.memory ||
      typeof exports.alloc !== 'function' ||
      typeof exports.route_index_create !== 'function'
    ) {
      throw new Error('Exports WASM du moteur géométrique incomplets.');
    }
    this.exports = exports;
    this.projectOutPointer = this.allocate(PROJECT_OUT_VALUES * 8);
    this.locateOutPointer = this.allocate(LOCATE_OUT_VALUES * 8);
    if (this.projectOutPointer === 0 || this.locateOutPointer === 0) {
      throw new Error('Allocation mémoire WASM impossible.');
    }
  }

  private allocate(byteLength: number): number {
    return this.exports.alloc(byteLength);
  }

  private release(pointer: number, byteLength: number): void {
    if (pointer !== 0) this.exports.dealloc(pointer, byteLength);
  }

  private ensureReady(): void {
    if (this.engineDisposed) {
      throw new Error('Moteur WASM libéré.');
    }
  }

  haversineMeters(a: MapCoords, b: MapCoords): number {
    this.ensureReady();
    if (!isCoordinatePair(a) || !isCoordinatePair(b)) return 0;
    return this.exports.haversine_meters(a.lat, a.lon, b.lat, b.lon);
  }

  bearingDegrees(a: MapCoords, b: MapCoords): number {
    this.ensureReady();
    if (!isCoordinatePair(a) || !isCoordinatePair(b)) return 0;
    return this.exports.bearing_degrees(a.lat, a.lon, b.lat, b.lon);
  }

  normalizeBearing(degrees: number): number {
    this.ensureReady();
    return this.exports.normalize_bearing(degrees);
  }

  createRouteIndex(geometry: readonly MapCoords[]): RouteIndexHandle | null {
    this.ensureReady();
    if (!Array.isArray(geometry) || geometry.length === 0) return null;
    if (geometry.length > MAX_ROUTE_POINTS) return null;
    if (!geometry.every(isCoordinatePair)) return null;

    const count = geometry.length;
    const byteLength = count * BYTES_PER_POINT;
    const pointer = this.allocate(byteLength);
    if (pointer === 0) return null;
    let id = 0;
    try {
      const view = new Float64Array(this.exports.memory.buffer, pointer, count * 2);
      for (let i = 0; i < count; i += 1) {
        view[i * 2] = geometry[i].lat;
        view[i * 2 + 1] = geometry[i].lon;
      }
      id = this.exports.route_index_create(pointer, count);
    } finally {
      this.release(pointer, byteLength);
    }
    if (id === 0) return null;
    this.liveIndexes.add(id);
    const lengthMeters = this.exports.route_index_length(id);
    return new RustRouteIndex(this, id, lengthMeters);
  }

  /** @internal utilisé par `RustRouteIndex`. */
  project(id: number, point: MapCoords): RouteProjection | null {
    this.ensureReady();
    if (!isCoordinatePair(point)) return null;
    const ok = this.exports.route_index_project(
      id,
      point.lat,
      point.lon,
      this.projectOutPointer,
    );
    if (!ok) return null;
    const out = new Float64Array(
      this.exports.memory.buffer,
      this.projectOutPointer,
      PROJECT_OUT_VALUES,
    );
    return {
      distanceMeters: out[0],
      progressMeters: out[1],
      segmentIndex: Math.trunc(out[2]),
      geometryIndex: Math.trunc(out[3]),
      point: { lat: out[4], lon: out[5] },
    };
  }

  /** @internal utilisé par `RustRouteIndex`. */
  locate(id: number, distanceMeters: number): RouteLocationResult | null {
    this.ensureReady();
    if (!Number.isFinite(distanceMeters)) return null;
    const ok = this.exports.route_index_locate(id, distanceMeters, this.locateOutPointer);
    if (!ok) return null;
    const out = new Float64Array(
      this.exports.memory.buffer,
      this.locateOutPointer,
      LOCATE_OUT_VALUES,
    );
    return {
      position: { lat: out[0], lon: out[1] },
      heading: out[2],
    };
  }

  /** @internal */
  freeIndex(id: number): void {
    if (!this.liveIndexes.has(id)) return;
    this.liveIndexes.delete(id);
    if (this.engineDisposed) return;
    this.exports.route_index_free(id);
  }

  /** @internal appelé par le `FinalizationRegistry` (sans toucher au handle). */
  freeIndexFromFinalizer(id: number): void {
    if (!this.liveIndexes.has(id)) return;
    this.liveIndexes.delete(id);
    if (this.engineDisposed) return;
    this.exports.route_index_free(id);
  }

  dispose(): void {
    if (this.engineDisposed) return;
    for (const id of this.liveIndexes) {
      this.exports.route_index_free(id);
    }
    this.liveIndexes.clear();
    this.release(this.projectOutPointer, PROJECT_OUT_VALUES * 8);
    this.release(this.locateOutPointer, LOCATE_OUT_VALUES * 8);
    this.engineDisposed = true;
  }
}

/**
 * Factory : retourne le moteur Rust/WASM s'il s'instancie, sinon le moteur JS.
 * Une erreur WASM (absence de WebAssembly, module invalide) reste silencieuse
 * pour l'utilisateur : l'application continue avec le fallback JS.
 */
export function createGeoEngine(wasmBytes?: WasmBytes): GeoEngine {
  try {
    return new RustGeoEngine(wasmBytes);
  } catch {
    return new JsGeoEngine();
  }
}

let activeEngine: GeoEngine | null = null;

/** Moteur partagé (singleton paresseux), injectable via `setGeoEngine`. */
export function getGeoEngine(): GeoEngine {
  if (!activeEngine) {
    activeEngine = createGeoEngine();
  }
  return activeEngine;
}

/** Remplace le moteur actif (tests, benchmark) ; `null` réinitialise le défaut. */
export function setGeoEngine(engine: GeoEngine | null): void {
  activeEngine = engine;
}

import type {
  GnssQuality,
  MapCoords,
  SpeedConfidence,
  SpeedSource,
} from '@/types/geo';
import {
  haversineDistanceMeters,
  MAX_PLAUSIBLE_GPS_SPEED_METERS_PER_SECOND,
} from '@/utils/navigation';

/** Seuils de qualité horizontale du signal GNSS (en mètres). */
export const GNSS_EXCELLENT_MAX_METERS = 5;
export const GNSS_GOOD_MAX_METERS = 15;
export const GNSS_FAIR_MAX_METERS = 35;

/** Au-delà de ce délai entre deux relevés, les filtres se réinitialisent proprement. */
export const GNSS_FILTER_RESET_GAP_MS = 30_000;
/** Seuil de dégradation où un relevé est fortement pénalisé (rejet adaptatif de multitrajet). */
export const GNSS_COARSE_ACCURACY_METERS = 35;
/** Incertitude minimale utilisée par le filtre de Kalman (évite un sur-ajustement irréaliste). */
export const GNSS_MIN_SIGMA_METERS = 2;
/** Bruit de processus par défaut (accélération/virage routier soutenu ≈ 0,2 g, m/s²). */
export const GNSS_PROCESS_ACCEL_MPS2 = 2.0;
/** Seuil doux (NIS, ≈ 95 % du χ²₂) au-delà duquel la variance de mesure est amplifiée (Huber). */
export const GNSS_NIS_SOFT_THRESHOLD = 6.0;
/** Porte du khi² 2D (99,9 % de confiance) au-delà de laquelle un relevé est jugé incohérent. */
export const GNSS_CHI2_GATE_2D = 13.8155;
/** Seuil minimal de réalignement sur relevés précis cohérents éloignés de la prédiction (en mètres). */
export const GNSS_RELOCATION_MIN_METERS = 20;
/** Facteur multiplicatif de l'incertitude pour déclencher un réalignement précis. */
export const GNSS_RELOCATION_SIGMA_FACTOR = 2.5;
/**
 * Vitesse maximale retenue pour confirmer un réalignement (m/s), alignée sur le
 * garde-fou de plausibilité GPS de la navigation (500 m/s ≈ 1800 km/h) afin de
 * suivre les vitesses extrêmes testées (1000 km/h ≈ 278 m/s) sans réinitialisation.
 */
export const GNSS_MAX_RELOCATION_VELOCITY_MPS = MAX_PLAUSIBLE_GPS_SPEED_METERS_PER_SECOND;
/** Distance parcourue avant de ré-ancrer la projection locale (limite la dérive de projection). */
export const GNSS_ORIGIN_REANCHOR_METERS = 5_000;

/** Fenêtre glissante pour le calcul de vitesse dérivée. */
export const SPEED_WINDOW_MIN_MS = 800;
export const SPEED_WINDOW_MAX_MS = 4_000;
/** Zone morte anti-dérive à l'arrêt. */
export const SPEED_STATIONARY_DOPPLER_MAX_MPS = 0.5;
export const SPEED_STATIONARY_MIN_NOISE_METERS = 2;
export const SPEED_STATIONARY_MAX_NOISE_METERS = 8;
/** Accélération instantanée maximale réaliste (12 m/s² ≈ 43 km/h/s) avant rejet d'un pic. */
export const SPEED_MAX_REALISTIC_ACCEL_MPS2 = 12;
/** Incertitude par défaut d'une vitesse Doppler sans `speedAccuracy` (m/s). */
export const SPEED_DEFAULT_DOPPLER_SIGMA_MPS = 0.3;

export interface GnssFilterOptions {
  resetGapMs?: number;
  processAccelMps2?: number;
  coarseAccuracyMeters?: number;
  minSigmaMeters?: number;
  relocationMinMeters?: number;
  relocationSigmaFactor?: number;
  maxRelocationVelocityMps?: number;
  originReanchorMeters?: number;
}

export interface GnssPositionInput {
  coords: MapCoords;
  accuracyMeters: number | null;
  timestampMs: number;
}

export interface GnssFilteredPosition {
  coords: MapCoords;
  estimatedAccuracyMeters: number;
  residualMeters: number;
  velocityNorthMps: number;
  velocityEastMps: number;
  wasReset: boolean;
}

export interface GnssPositionFilter {
  update(input: GnssPositionInput): GnssFilteredPosition;
  reset(): void;
}

interface AxisState {
  pos: number;
  vel: number;
  p00: number;
  p01: number;
  p10: number;
  p11: number;
}

const WGS84_A = 6_378_137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

function meridianRadiusMeters(latDegrees: number): number {
  const sinLat = Math.sin(toRadians(latDegrees));
  const denom = 1 - WGS84_E2 * sinLat * sinLat;
  return (WGS84_A * (1 - WGS84_E2)) / Math.pow(denom, 1.5);
}

function primeVerticalRadiusMeters(latDegrees: number): number {
  const sinLat = Math.sin(toRadians(latDegrees));
  const denom = 1 - WGS84_E2 * sinLat * sinLat;
  return WGS84_A / Math.sqrt(denom);
}

function projectToLocalMeters(origin: MapCoords, point: MapCoords): { east: number; north: number } {
  const m = meridianRadiusMeters(origin.lat);
  const n = primeVerticalRadiusMeters(origin.lat);
  const scaleEast = n * (Math.cos(toRadians(origin.lat)) || 1);
  return {
    east: toRadians(point.lon - origin.lon) * scaleEast,
    north: toRadians(point.lat - origin.lat) * m,
  };
}

function unprojectFromLocalMeters(origin: MapCoords, east: number, north: number): MapCoords {
  const m = meridianRadiusMeters(origin.lat);
  const n = primeVerticalRadiusMeters(origin.lat);
  const scaleEast = n * (Math.cos(toRadians(origin.lat)) || 1);
  return {
    lat: origin.lat + toDegrees(north / m),
    lon: origin.lon + toDegrees(east / scaleEast),
  };
}

function predictAxis(axis: AxisState, dt: number, accelVar: number): void {
  const dt2 = dt * dt;
  const dt3 = dt2 * dt;
  const dt4 = dt2 * dt2;

  axis.pos += axis.vel * dt;

  const p00 = axis.p00;
  const p01 = axis.p01;
  const p10 = axis.p10;
  const p11 = axis.p11;

  axis.p00 = Math.max(1e-6, p00 + dt * (p10 + p01) + dt2 * p11 + 0.25 * dt4 * accelVar);
  axis.p01 = p01 + dt * p11 + 0.5 * dt3 * accelVar;
  axis.p10 = p10 + dt * p11 + 0.5 * dt3 * accelVar;
  axis.p11 = Math.max(1e-6, p11 + dt2 * accelVar);
}

function updateAxis(axis: AxisState, measurement: number, rVar: number): number {
  const innovation = measurement - axis.pos;
  const s = Math.max(axis.p00 + rVar, 1e-9);
  const k0 = axis.p00 / s;
  const k1 = axis.p10 / s;

  axis.pos += k0 * innovation;
  axis.vel += k1 * innovation;

  const p00 = axis.p00;
  const p01 = axis.p01;
  const p10 = axis.p10;
  const p11 = axis.p11;
  axis.p00 = Math.max(1e-6, (1 - k0) * p00);
  axis.p01 = (1 - k0) * p01;
  axis.p10 = p10 - k1 * p00;
  axis.p11 = Math.max(1e-6, p11 - k1 * p01);

  // Symétrie et positivité définie de la covariance 2×2.
  const p01Sym = 0.5 * (axis.p01 + axis.p10);
  const maxP01 = Math.sqrt(axis.p00 * axis.p11);
  axis.p01 = clamp(p01Sym, -maxP01, maxP01);
  axis.p10 = axis.p01;

  return innovation;
}

/**
 * Classifie la qualité horizontale du signal GNSS à partir de l'incertitude en mètres.
 */
export function classifyGnssQuality(accuracyMeters: number | null | undefined): GnssQuality {
  if (typeof accuracyMeters !== 'number' || !Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return 'none';
  }
  if (accuracyMeters <= GNSS_EXCELLENT_MAX_METERS) return 'excellent';
  if (accuracyMeters <= GNSS_GOOD_MAX_METERS) return 'good';
  if (accuracyMeters <= GNSS_FAIR_MAX_METERS) return 'fair';
  return 'poor';
}

/**
 * Filtre de Kalman 2D (axes est/nord découplés) à vitesse constante dans un plan tangent
 * local WGS84. Chaque mesure est pondérée par son `accuracy` ; les innovations élevées
 * sont amorties par une perte de Huber (amplification adaptative de la variance de mesure)
 * et un relevé précis très éloigné réaligne le filtre avec une vitesse initialisée à partir
 * des deux derniers relevés bruts (évite toute réinitialisation en boucle à vitesse élevée).
 */
export function createGnssPositionFilter(options: GnssFilterOptions = {}): GnssPositionFilter {
  const resetGapMs = Math.max(1_000, options.resetGapMs ?? GNSS_FILTER_RESET_GAP_MS);
  const accelVar = (options.processAccelMps2 ?? GNSS_PROCESS_ACCEL_MPS2) ** 2;
  const coarseAccuracy = options.coarseAccuracyMeters ?? GNSS_COARSE_ACCURACY_METERS;
  const minSigma = Math.max(0.5, options.minSigmaMeters ?? GNSS_MIN_SIGMA_METERS);
  const relocationMinMeters =
    options.relocationMinMeters ?? Math.max(GNSS_RELOCATION_MIN_METERS, 0);
  const relocationSigmaFactor =
    options.relocationSigmaFactor ?? GNSS_RELOCATION_SIGMA_FACTOR;
  const maxRelocationVelocity = Math.max(
    1,
    options.maxRelocationVelocityMps ?? GNSS_MAX_RELOCATION_VELOCITY_MPS,
  );
  const originReanchorMeters = Math.max(
    10,
    options.originReanchorMeters ?? GNSS_ORIGIN_REANCHOR_METERS,
  );

  let origin: MapCoords | null = null;
  let lastTimestampMs: number | null = null;
  let east: AxisState | null = null;
  let north: AxisState | null = null;
  let relocationCandidate: { coords: MapCoords; timestampMs: number; sigma: number } | null = null;

  function sanitizeSigma(rawAccuracy: number | null | undefined): number {
    const raw =
      typeof rawAccuracy === 'number' && Number.isFinite(rawAccuracy) && rawAccuracy >= 0
        ? rawAccuracy
        : 25;
    return clamp(raw, minSigma, 150);
  }

  function normalizeTimestamp(timestampMs: number): number {
    return Number.isFinite(timestampMs) ? timestampMs : 0;
  }

  function resetInternal(): void {
    origin = null;
    lastTimestampMs = null;
    east = null;
    north = null;
    relocationCandidate = null;
  }

  function initFrom(
    input: GnssPositionInput,
    sigma: number,
    velocityEast: number,
    velocityNorth: number,
    velocityVariance: number,
    residualMeters: number,
  ): GnssFilteredPosition {
    const timestampMs = normalizeTimestamp(input.timestampMs);
    origin = { lat: input.coords.lat, lon: input.coords.lon };
    lastTimestampMs = timestampMs;
    const initVar = Math.max(1e-6, sigma * sigma);
    const p11 = Math.max(1e-6, velocityVariance);
    east = { pos: 0, vel: velocityEast, p00: initVar, p01: 0, p10: 0, p11 };
    north = { pos: 0, vel: velocityNorth, p00: initVar, p01: 0, p10: 0, p11 };
    relocationCandidate = null;
    return {
      coords: { lat: input.coords.lat, lon: input.coords.lon },
      estimatedAccuracyMeters: sigma,
      residualMeters,
      velocityNorthMps: velocityNorth,
      velocityEastMps: velocityEast,
      wasReset: true,
    };
  }

  return {
    update(input: GnssPositionInput): GnssFilteredPosition {
      const rawAcc =
        typeof input.accuracyMeters === 'number' &&
        Number.isFinite(input.accuracyMeters) &&
        input.accuracyMeters >= 0
          ? input.accuracyMeters
          : 25;
      const sigma = sanitizeSigma(rawAcc);
      const timestampMs = normalizeTimestamp(input.timestampMs);

      if (
        !origin ||
        !east ||
        !north ||
        lastTimestampMs === null ||
        !Number.isFinite(lastTimestampMs) ||
        timestampMs - lastTimestampMs > resetGapMs ||
        timestampMs <= lastTimestampMs
      ) {
        return initFrom(input, sigma, 0, 0, 25, 0);
      }

      const dt = Math.max(0.001, (timestampMs - lastTimestampMs) / 1000);
      lastTimestampMs = timestampMs;

      predictAxis(east, dt, accelVar);
      predictAxis(north, dt, accelVar);

      const projected = projectToLocalMeters(origin, input.coords);
      const residualEast = projected.east - east.pos;
      const residualNorth = projected.north - north.pos;
      const predictedResidual = Math.hypot(residualEast, residualNorth);

      const baseR = sigma * sigma;
      const sEast = Math.max(east.p00 + baseR, 1e-9);
      const sNorth = Math.max(north.p00 + baseR, 1e-9);
      const nis =
        (residualEast * residualEast) / sEast + (residualNorth * residualNorth) / sNorth;
      const preciseReading = rawAcc <= GNSS_GOOD_MAX_METERS;
      const farThreshold = Math.max(relocationMinMeters, sigma * relocationSigmaFactor);
      const incoherent =
        preciseReading &&
        Number.isFinite(nis) &&
        nis > GNSS_CHI2_GATE_2D &&
        predictedResidual > farThreshold;

      // Un relevé précis très éloigné de la prédiction n'est jamais appliqué
      // immédiatement : un outlier isolé (multitrajet) ne doit pas téléporter
      // le filtre. On le mémorise comme candidat et on ne réaligne que si le
      // relevé suivant le confirme ET reste incohérent avec la prédiction
      // courante (un simple retour sur la trajectoire écarte le candidat).
      if (incoherent && relocationCandidate && preciseReading) {
        const candidate = relocationCandidate;
        const candidateDt = (timestampMs - candidate.timestampMs) / 1000;
        if (candidateDt > 0.05 && Number.isFinite(candidateDt)) {
          const delta = projectToLocalMeters(candidate.coords, input.coords);
          const impliedSpeed = Math.hypot(delta.east, delta.north) / candidateDt;
          if (Number.isFinite(impliedSpeed) && impliedSpeed <= maxRelocationVelocity) {
            const velocityVariance = Math.max(
              4,
              (candidate.sigma * candidate.sigma + sigma * sigma) /
                (candidateDt * candidateDt),
            );
            return initFrom(
              input,
              sigma,
              delta.east / candidateDt,
              delta.north / candidateDt,
              velocityVariance,
              predictedResidual,
            );
          }
        }
      }
      relocationCandidate = incoherent
        ? { coords: { lat: input.coords.lat, lon: input.coords.lon }, timestampMs, sigma }
        : null;

      // Fenêtre d'innovation robuste : au-delà de la porte du khi² 2D, le relevé
      // est rejeté (la prédiction est conservée) sans jamais déplacer le filtre.
      // Entre le seuil doux et la porte, la variance de mesure est amplifiée
      // proportionnellement au NIS (perte de Huber bornée).
      let rejected = false;
      let effectiveR = baseR;
      if (Number.isFinite(nis) && nis > GNSS_CHI2_GATE_2D) {
        rejected = true;
      } else if (Number.isFinite(nis) && nis > GNSS_NIS_SOFT_THRESHOLD) {
        const huberFactor = Math.min(1e6, nis / GNSS_NIS_SOFT_THRESHOLD);
        effectiveR = baseR * huberFactor;
      } else if (rawAcc >= coarseAccuracy && predictedResidual > Math.sqrt(sEast + sNorth) * 1.5) {
        // Relevé explicitement imprécis et incohérent : double pénalisation.
        const penalty = Math.max(2, predictedResidual / Math.max(Math.sqrt(east.p00), 5));
        effectiveR = Math.max(effectiveR, baseR * penalty * penalty);
      }

      let residualMeters = predictedResidual;
      if (!rejected) {
        const innoE = updateAxis(east, projected.east, effectiveR);
        const innoN = updateAxis(north, projected.north, effectiveR);
        residualMeters = Math.hypot(innoE, innoN);
      }
      const estimatedAccuracyMeters = Math.max(
        minSigma,
        Math.sqrt(0.5 * (Math.max(east.p00, 0) + Math.max(north.p00, 0))),
      );

      const coords = unprojectFromLocalMeters(origin, east.pos, north.pos);

      // Ré-ancrage régulier pour contenir la dérive de la projection tangentielle
      // locale sur les longs trajets, sans discontinuité de position ni de vitesse.
      if (Math.hypot(east.pos, north.pos) > originReanchorMeters) {
        origin = { lat: coords.lat, lon: coords.lon };
        east.pos = 0;
        north.pos = 0;
      }

      return {
        coords,
        estimatedAccuracyMeters,
        residualMeters,
        velocityEastMps: east.vel,
        velocityNorthMps: north.vel,
        wasReset: false,
      };
    },

    reset() {
      resetInternal();
    },
  };
}

export interface SpeedSampleInput {
  coords: MapCoords;
  accuracyMeters: number | null;
  /** Précision horizontale estimée de la position filtrée (optionnelle). */
  filteredAccuracyMeters?: number | null;
  dopplerSpeedMps: number | null;
  speedAccuracyMps?: number | null;
  timestampMs: number;
}

export interface SpeedEstimate {
  speedMetersPerSecond: number | null;
  source: SpeedSource;
  confidence: SpeedConfidence;
  isStationary: boolean;
}

export interface SpeedEstimatorOptions {
  windowMinMs?: number;
  windowMaxMs?: number;
  maxRealisticAccelMps2?: number;
  stationaryDopplerMaxMps?: number;
  resetGapMs?: number;
}

export interface SpeedEstimator {
  update(input: SpeedSampleInput): SpeedEstimate;
  reset(): void;
}

interface HistoryEntry {
  coords: MapCoords;
  timestampMs: number;
  sigmaMeters: number;
}

function sanitizeSpeed(raw: number | null | undefined): number | null {
  if (
    typeof raw !== 'number' ||
    !Number.isFinite(raw) ||
    raw < 0 ||
    raw > MAX_PLAUSIBLE_GPS_SPEED_METERS_PER_SECOND
  ) {
    return null;
  }
  return raw;
}

function sanitizeSpeedAccuracy(raw: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return clamp(raw, 0.2, 20);
}

function stationaryNoiseFloor(accuracyMeters: number | null): number {
  if (typeof accuracyMeters !== 'number' || !Number.isFinite(accuracyMeters)) {
    return 4;
  }
  return clamp(
    accuracyMeters * 0.45,
    SPEED_STATIONARY_MIN_NOISE_METERS,
    SPEED_STATIONARY_MAX_NOISE_METERS,
  );
}

function classifySpeedConfidence(
  sigmaMps: number,
  accuracyMeters: number | null,
): SpeedConfidence {
  const acc = typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters)
    ? accuracyMeters
    : 25;
  if (sigmaMps <= 1.25 && acc <= GNSS_GOOD_MAX_METERS) return 'high';
  if (sigmaMps <= 4 && acc <= GNSS_FAIR_MAX_METERS) return 'medium';
  return 'low';
}

interface WindowSpeedResult {
  speed: number | null;
  variance: number;
  displacement: number;
  elapsedMs: number;
  anchorSigma: number;
  hasEnoughWindow: boolean;
}

/**
 * Estimateur de vitesse haute fidélité :
 * - fusionne la vitesse Doppler GNSS et la dérivée sur fenêtre glissante par pondération
 *   en variance inverse (les deux mesures sont indépendantes) ;
 * - applique une zone morte anti-dérive à l'arrêt (`0 km/h` stable) ;
 * - rejette les pics d'accélération physiquement aberrants sur un relevé isolé, tout en
 *   acceptant une variation confirmée sur plusieurs relevés ;
 * - qualifie la source (`gnss | fused | derived | none`) et la confiance.
 */
export function createSpeedEstimator(options: SpeedEstimatorOptions = {}): SpeedEstimator {
  const windowMinMs = Math.max(200, options.windowMinMs ?? SPEED_WINDOW_MIN_MS);
  const windowMaxMs = Math.max(windowMinMs, options.windowMaxMs ?? SPEED_WINDOW_MAX_MS);
  const maxAccel = Math.max(2, options.maxRealisticAccelMps2 ?? SPEED_MAX_REALISTIC_ACCEL_MPS2);
  const stationaryDoppler = Math.max(
    0.1,
    options.stationaryDopplerMaxMps ?? SPEED_STATIONARY_DOPPLER_MAX_MPS,
  );
  const resetGapMs = Math.max(1_000, options.resetGapMs ?? GNSS_FILTER_RESET_GAP_MS);

  const history: HistoryEntry[] = [];
  let lastEstimateMps: number | null = null;
  let lastTimestampMs: number | null = null;
  let pendingJump: { speedMps: number; timestampMs: number } | null = null;

  function currentSigma(input: SpeedSampleInput): number {
    const filtered = input.filteredAccuracyMeters;
    if (typeof filtered === 'number' && Number.isFinite(filtered) && filtered >= 0) {
      return clamp(filtered, 1, 150);
    }
    const raw = input.accuracyMeters;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      return clamp(raw, 1, 150);
    }
    return 15;
  }

  function computeWindowSpeed(nowMs: number, current: MapCoords, sigmaMeters: number): WindowSpeedResult {
    // Cherche le point le plus ancien encore dans la fenêtre [windowMinMs, windowMaxMs].
    let anchorIndex = -1;
    for (let i = 0; i < history.length; i += 1) {
      const entry = history[i];
      const dt = nowMs - entry.timestampMs;
      if (dt >= windowMinMs && dt <= windowMaxMs) {
        anchorIndex = i;
        break;
      }
    }
    const anchor =
      anchorIndex >= 0
        ? history[anchorIndex]
        : history.length > 0
          ? history[history.length - 1]
          : null;
    if (!anchor) {
      return {
        speed: null,
        variance: Number.POSITIVE_INFINITY,
        displacement: 0,
        elapsedMs: 0,
        anchorSigma: sigmaMeters,
        hasEnoughWindow: false,
      };
    }
    const elapsedMs = nowMs - anchor.timestampMs;
    // Repli sur le point immédiatement précédent seulement si l'écart est exploitable.
    if (anchorIndex < 0 && elapsedMs < 150) {
      return {
        speed: null,
        variance: Number.POSITIVE_INFINITY,
        displacement: 0,
        elapsedMs: 0,
        anchorSigma: anchor.sigmaMeters,
        hasEnoughWindow: false,
      };
    }
    if (elapsedMs <= 0) {
      return {
        speed: null,
        variance: Number.POSITIVE_INFINITY,
        displacement: 0,
        elapsedMs: 0,
        anchorSigma: anchor.sigmaMeters,
        hasEnoughWindow: false,
      };
    }
    const displacement = haversineDistanceMeters(anchor.coords, current);
    const elapsedSeconds = elapsedMs / 1000;
    const speed = sanitizeSpeed(displacement / elapsedSeconds);
    const variance =
      (anchor.sigmaMeters * anchor.sigmaMeters + sigmaMeters * sigmaMeters) /
        (elapsedSeconds * elapsedSeconds) +
      0.04;
    return {
      speed,
      variance,
      displacement,
      elapsedMs,
      anchorSigma: anchor.sigmaMeters,
      hasEnoughWindow: elapsedMs >= windowMinMs,
    };
  }

  function pruneHistory(nowMs: number) {
    while (history.length > 0 && nowMs - history[0].timestampMs > windowMaxMs) {
      history.shift();
    }
  }

  function normalizeTimestamp(timestampMs: number): number {
    return Number.isFinite(timestampMs) ? timestampMs : 0;
  }

  return {
    update(input: SpeedSampleInput): SpeedEstimate {
      const timestampMs = normalizeTimestamp(input.timestampMs);
      if (
        lastTimestampMs !== null &&
        (!Number.isFinite(lastTimestampMs) ||
          timestampMs - lastTimestampMs > resetGapMs ||
          timestampMs < lastTimestampMs)
      ) {
        history.length = 0;
        lastEstimateMps = null;
        lastTimestampMs = null;
        pendingJump = null;
      }

      const previousTimestampMs = lastTimestampMs;
      const dtSeconds =
        previousTimestampMs !== null && timestampMs > previousTimestampMs
          ? (timestampMs - previousTimestampMs) / 1000
          : null;

      const sigma = currentSigma(input);
      const windowResult = computeWindowSpeed(timestampMs, input.coords, sigma);
      const doppler = sanitizeSpeed(input.dopplerSpeedMps);
      const speedAcc = sanitizeSpeedAccuracy(input.speedAccuracyMps);
      const rawAccuracy =
        typeof input.accuracyMeters === 'number' && Number.isFinite(input.accuracyMeters)
          ? input.accuracyMeters
          : null;
      const noiseFloor = stationaryNoiseFloor(rawAccuracy);

      history.push({
        coords: input.coords,
        timestampMs: timestampMs,
        sigmaMeters: sigma,
      });
      pruneHistory(timestampMs);
      lastTimestampMs = timestampMs;

      // Zone morte anti-dérive à l'arrêt
      const dopplerSaysStopped = doppler !== null && doppler < stationaryDoppler;
      const hasEnoughWindow = windowResult.hasEnoughWindow;
      const moveBelowNoise = hasEnoughWindow && windowResult.displacement <= noiseFloor;
      if (
        (doppler !== null &&
          doppler < stationaryDoppler &&
          (!hasEnoughWindow || moveBelowNoise)) ||
        (doppler === null && moveBelowNoise)
      ) {
        lastEstimateMps = 0;
        pendingJump = null;
        let confidence: SpeedConfidence;
        if (doppler !== null) {
          confidence =
            (speedAcc === null || speedAcc <= 1.5) && (rawAccuracy ?? 25) <= GNSS_GOOD_MAX_METERS
              ? 'high'
              : (rawAccuracy ?? 99) <= GNSS_FAIR_MAX_METERS
                ? 'medium'
                : 'low';
        } else {
          confidence = (rawAccuracy ?? 99) <= GNSS_GOOD_MAX_METERS ? 'medium' : 'low';
        }
        return {
          speedMetersPerSecond: 0,
          source: doppler !== null ? 'gnss' : 'derived',
          confidence,
          isStationary: true,
        };
      }

      // Variances des deux sources de vitesse
      const dopplerSigma =
        speedAcc !== null
          ? speedAcc
          : clamp(
              SPEED_DEFAULT_DOPPLER_SIGMA_MPS + (rawAccuracy ?? 25) * 0.04,
              SPEED_DEFAULT_DOPPLER_SIGMA_MPS,
              4,
            );
      const dopplerVariance = dopplerSigma * dopplerSigma;
      const derivedSpeed = hasEnoughWindow ? windowResult.speed : null;
      const derivedVariance = Math.max(0.04, windowResult.variance);

      let rawSpeed: number | null = null;
      let source: SpeedSource = 'none';
      let confidence: SpeedConfidence = 'none';

      if (doppler !== null && derivedSpeed !== null) {
        const difference = doppler - derivedSpeed;
        const z = Math.abs(difference) / Math.sqrt(dopplerVariance + derivedVariance + 0.25);
        if (z <= 3) {
          // Sources cohérentes : pondération optimale par variance inverse.
          const weightDoppler = derivedVariance / (dopplerVariance + derivedVariance);
          rawSpeed = weightDoppler * doppler + (1 - weightDoppler) * derivedSpeed;
          const fusedVariance = 1 / (1 / dopplerVariance + 1 / derivedVariance);
          source = 'fused';
          confidence = classifySpeedConfidence(Math.sqrt(fusedVariance), rawAccuracy);
        } else if (dopplerVariance <= derivedVariance || dopplerSigma <= 1.5) {
          // Doppler direct nettement plus fiable que la dérivée bruitée/retardée.
          rawSpeed = doppler;
          source = 'gnss';
          confidence = classifySpeedConfidence(dopplerSigma, rawAccuracy);
        } else {
          rawSpeed = derivedSpeed;
          source = 'derived';
          confidence = classifySpeedConfidence(Math.sqrt(derivedVariance), rawAccuracy);
        }
      } else if (doppler !== null) {
        rawSpeed = doppler;
        source = 'gnss';
        confidence = classifySpeedConfidence(dopplerSigma, rawAccuracy);
      } else if (derivedSpeed !== null) {
        rawSpeed = derivedSpeed;
        source = 'derived';
        confidence = hasEnoughWindow
          ? classifySpeedConfidence(Math.sqrt(derivedVariance), rawAccuracy)
          : 'low';
      }

      if (rawSpeed === null) {
        pendingJump = null;
        return {
          speedMetersPerSecond: null,
          source: 'none',
          confidence: 'none',
          isStationary: false,
        };
      }

      // Garde-fou d'accélération : un pic isolé au-delà de l'accélération physique
      // maximale est rejeté (vitesse maintenue, confiance faible) tant qu'il n'est
      // pas confirmé par le relevé suivant.
      let finalSpeed = rawSpeed;
      if (lastEstimateMps !== null && dtSeconds !== null && dtSeconds > 0) {
        // Garde-fou physique pour tout dt : variation maximale = accélération
        // réaliste × dt, avec une faible tolérance de bruit capteur (0,5 m/s).
        const maxAllowedDelta = maxAccel * dtSeconds + 0.5;
        const diff = rawSpeed - lastEstimateMps;
        if (Math.abs(diff) > maxAllowedDelta) {
          const confirmed =
            pendingJump !== null &&
            Math.sign(rawSpeed - lastEstimateMps) === Math.sign(pendingJump.speedMps - lastEstimateMps) &&
            Math.abs(rawSpeed - pendingJump.speedMps) <= maxAllowedDelta;
          if (confirmed) {
            finalSpeed = rawSpeed;
            pendingJump = null;
            confidence = confidence === 'high' ? 'medium' : confidence;
          } else {
            finalSpeed = lastEstimateMps;
            confidence = 'low';
            pendingJump = { speedMps: rawSpeed, timestampMs: timestampMs };
          }
        } else {
          pendingJump = null;
          // Doppler fiable : réactivité immédiate (alertes de survitesse).
          // Sans Doppler : lissage adaptatif sur la dérivée de position.
          const dopplerPrecise =
            doppler !== null &&
            (rawAccuracy ?? 99) <= GNSS_GOOD_MAX_METERS &&
            (speedAcc === null || speedAcc <= 1.5);
          const alpha = dopplerPrecise ? 1 : doppler !== null ? 0.85 : 0.65;
          finalSpeed = lastEstimateMps + alpha * diff;
        }
      } else {
        pendingJump = null;
      }

      finalSpeed = Math.max(0, finalSpeed);
      lastEstimateMps = finalSpeed;

      return {
        speedMetersPerSecond: finalSpeed,
        source,
        confidence,
        isStationary: dopplerSaysStopped && finalSpeed < stationaryDoppler,
      };
    },

    reset() {
      history.length = 0;
      lastEstimateMps = null;
      lastTimestampMs = null;
      pendingJump = null;
    },
  };
}

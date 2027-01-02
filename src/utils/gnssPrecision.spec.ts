import { describe, expect, it } from 'vitest';
import { haversineDistanceMeters } from './navigation';
import {
  GNSS_CHI2_GATE_2D,
  classifyGnssQuality,
  createGnssPositionFilter,
  createSpeedEstimator,
} from './gnssPrecision';

const BASE_LAT = 45.764;
const BASE_LON = 4.8357;
const ONE_METER_LAT = 1 / 111_320;

describe('classifyGnssQuality', () => {
  it('classe les niveaux de précision horizontale selon les seuils', () => {
    expect(classifyGnssQuality(null)).toBe('none');
    expect(classifyGnssQuality(undefined)).toBe('none');
    expect(classifyGnssQuality(-1)).toBe('none');
    expect(classifyGnssQuality(NaN)).toBe('none');
    expect(classifyGnssQuality(3)).toBe('excellent');
    expect(classifyGnssQuality(5)).toBe('excellent');
    expect(classifyGnssQuality(12)).toBe('good');
    expect(classifyGnssQuality(15)).toBe('good');
    expect(classifyGnssQuality(28)).toBe('fair');
    expect(classifyGnssQuality(35)).toBe('fair');
    expect(classifyGnssQuality(36)).toBe('poor');
    expect(classifyGnssQuality(120)).toBe('poor');
  });
});

describe('createGnssPositionFilter', () => {
  it('réduit le bruit moyen autour d’une trajectoire rectiligne', () => {
    const filter = createGnssPositionFilter();
    const noisePattern = [6, -5, 7, -6, 5, -7, 6, -4, 5, -6];
    let rawErrorSum = 0;
    let filteredErrorSum = 0;

    for (let i = 0; i < noisePattern.length; i += 1) {
      const trueLat = BASE_LAT + i * 10 * ONE_METER_LAT;
      const noisyLat = trueLat + noisePattern[i] * ONE_METER_LAT;
      const res = filter.update({
        coords: { lat: noisyLat, lon: BASE_LON },
        accuracyMeters: 10,
        timestampMs: 1_000_000 + i * 1000,
      });

      if (i >= 2) {
        rawErrorSum += Math.abs(noisePattern[i]);
        filteredErrorSum += haversineDistanceMeters(
          { lat: trueLat, lon: BASE_LON },
          res.coords,
        );
      }
    }

    expect(filteredErrorSum).toBeLessThan(rawErrorSum);
  });

  it('limite fortement l’impact d’un relevé imprécis de multitrajet', () => {
    const filter = createGnssPositionFilter();
    for (let i = 0; i < 4; i += 1) {
      filter.update({
        coords: { lat: BASE_LAT + i * 5 * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        timestampMs: 1_000_000 + i * 1000,
      });
    }

    const lastGoodLat = BASE_LAT + 15 * ONE_METER_LAT;
    const spikeLat = lastGoodLat + 120 * ONE_METER_LAT;
    const res = filter.update({
      coords: { lat: spikeLat, lon: BASE_LON },
      accuracyMeters: 85,
      timestampMs: 1_004_000,
    });

    const shiftFromGood = haversineDistanceMeters(
      { lat: lastGoodLat, lon: BASE_LON },
      res.coords,
    );
    expect(shiftFromGood).toBeLessThan(20);
    expect(res.residualMeters).toBeGreaterThan(80);
  });

  it('se réinitialise proprement après une coupure supérieure à 30 s', () => {
    const filter = createGnssPositionFilter();
    filter.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 1_000_000,
    });

    const newCoords = { lat: BASE_LAT + 0.05, lon: BASE_LON + 0.05 };
    const res = filter.update({
      coords: newCoords,
      accuracyMeters: 6,
      timestampMs: 1_045_000,
    });

    expect(res.wasReset).toBe(true);
    expect(res.coords.lat).toBeCloseTo(newCoords.lat, 6);
    expect(res.coords.lon).toBeCloseTo(newCoords.lon, 6);
  });

  it('ne réinitialise pas en boucle à 130 km/h à 1 Hz et estime correctement la vitesse', () => {
    const filter = createGnssPositionFilter();
    const speedMps = 130 / 3.6;
    let resets = 0;
    let resetsAfterFirst = 0;
    let last;
    for (let i = 0; i < 10; i += 1) {
      last = filter.update({
        coords: { lat: BASE_LAT + i * speedMps * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        timestampMs: 2_000_000 + i * 1000,
      });
      if (last.wasReset) {
        resets += 1;
        if (i > 0) resetsAfterFirst += 1;
      }
    }
    expect(resets).toBeLessThanOrEqual(2);
    expect(resetsAfterFirst).toBeLessThanOrEqual(1);
    expect(last).toBeDefined();
    expect(last!.velocityNorthMps * 3.6).toBeGreaterThan(125);
    expect(last!.velocityNorthMps * 3.6).toBeLessThan(135);
    expect(last!.velocityEastMps).toBeCloseTo(0, 3);
    const trueEnd = { lat: BASE_LAT + 9 * speedMps * ONE_METER_LAT, lon: BASE_LON };
    expect(haversineDistanceMeters(trueEnd, last!.coords)).toBeLessThan(8);
    expect(last!.estimatedAccuracyMeters).toBeGreaterThan(0);
    expect(last!.estimatedAccuracyMeters).toBeLessThan(15);
  });

  it('ne téléporte pas le filtre sur un outlier précis isolé puis suit la trajectoire au relevé suivant', () => {
    const filter = createGnssPositionFilter();
    const speedMps = 10;
    let last;
    for (let i = 0; i < 5; i += 1) {
      last = filter.update({
        coords: { lat: BASE_LAT + i * speedMps * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        timestampMs: 3_000_000 + i * 1000,
      });
    }
    const trueAt4 = { lat: BASE_LAT + 4 * speedMps * ONE_METER_LAT, lon: BASE_LON };
    const outlier = filter.update({
      coords: { lat: trueAt4.lat + 120 * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 3_005_000,
    });
    expect(outlier.wasReset).toBe(false);
    expect(haversineDistanceMeters(trueAt4, outlier.coords)).toBeLessThan(15);

    last = filter.update({
      coords: { lat: trueAt4.lat + speedMps * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 3_006_000,
    });
    expect(last.wasReset).toBe(false);
    const trueAt5 = { lat: BASE_LAT + 5 * speedMps * ONE_METER_LAT, lon: BASE_LON };
    expect(haversineDistanceMeters(trueAt5, last.coords)).toBeLessThan(10);
  });

  it('réaligne après deux relevés cohérents en cas de vrai saut de position', () => {
    const filter = createGnssPositionFilter();
    for (let i = 0; i < 4; i += 1) {
      filter.update({
        coords: { lat: BASE_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        timestampMs: 4_000_000 + i * 1000,
      });
    }
    const newLat = BASE_LAT + 0.002;
    const first = filter.update({
      coords: { lat: newLat, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 4_004_000,
    });
    expect(first.wasReset).toBe(false);
    expect(haversineDistanceMeters({ lat: BASE_LAT, lon: BASE_LON }, first.coords)).toBeLessThan(20);
    const second = filter.update({
      coords: { lat: newLat + 5 * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 4_005_000,
    });
    expect(second.wasReset).toBe(true);
    expect(haversineDistanceMeters({ lat: newLat + 5 * ONE_METER_LAT, lon: BASE_LON }, second.coords)).toBeLessThan(1);
    expect(second.velocityNorthMps).toBeGreaterThan(3);
    expect(second.velocityNorthMps).toBeLessThan(7);
    expect(GNSS_CHI2_GATE_2D).toBeGreaterThan(10);
  });

  it('réaligne après confirmation à vitesse extrême plausible (1000 km/h)', () => {
    const filter = createGnssPositionFilter();
    for (let i = 0; i < 4; i += 1) {
      filter.update({
        coords: { lat: BASE_LAT, lon: BASE_LON },
        accuracyMeters: 6,
        timestampMs: 4_100_000 + i * 1000,
      });
    }
    const stepMeters = 1000 / 3.6; // 1 s à 1000 km/h ≈ 278 m
    const first = filter.update({
      coords: { lat: BASE_LAT + stepMeters * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 6,
      timestampMs: 4_104_000,
    });
    expect(first.wasReset).toBe(false);
    const second = filter.update({
      coords: { lat: BASE_LAT + 2 * stepMeters * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 6,
      timestampMs: 4_105_000,
    });
    expect(second.wasReset).toBe(true);
    const target = { lat: BASE_LAT + 2 * stepMeters * ONE_METER_LAT, lon: BASE_LON };
    expect(haversineDistanceMeters(target, second.coords)).toBeLessThan(1);
    expect(second.velocityNorthMps).toBeGreaterThan(250);
    expect(second.velocityNorthMps).toBeLessThan(300);
  });

  it('refuse le réalignement si la vitesse implicite dépasse le garde-fou de plausibilité', () => {
    const filter = createGnssPositionFilter();
    for (let i = 0; i < 4; i += 1) {
      filter.update({
        coords: { lat: BASE_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        timestampMs: 4_200_000 + i * 1000,
      });
    }
    // Deux candidats espacés de 1 s mais distants de ~670 m (≈ 670 m/s > 500 m/s).
    const firstLat = BASE_LAT + 0.003;
    const secondLat = BASE_LAT + 0.009;
    const first = filter.update({
      coords: { lat: firstLat, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 4_204_000,
    });
    expect(first.wasReset).toBe(false);
    const second = filter.update({
      coords: { lat: secondLat, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 4_205_000,
    });
    expect(second.wasReset).toBe(false);
    const base = { lat: BASE_LAT, lon: BASE_LON };
    expect(haversineDistanceMeters(base, second.coords)).toBeLessThan(20);
  });

  it('réduit la RMSE de position sur une trajectoire bruitée (Monte-Carlo déterministe)', () => {
    const filter = createGnssPositionFilter();
    const speedMps = 15;
    const accuracy = 8;
    let seed = 123456789;
    const nextNoise = () => {
      seed = (1103515245 * seed + 12345) & 0x7fffffff;
      return ((seed / 0x7fffffff) * 2 - 1) * 10;
    };
    let rawSquared = 0;
    let filteredSquared = 0;
    let count = 0;
    let resets = 0;
    for (let i = 0; i < 240; i += 1) {
      const trueLat = BASE_LAT + i * speedMps * ONE_METER_LAT;
      const noiseNorth = nextNoise();
      const noiseEast = nextNoise();
      const trueCoords = { lat: trueLat, lon: BASE_LON };
      const res = filter.update({
        coords: {
          lat: trueLat + noiseNorth * ONE_METER_LAT,
          lon: BASE_LON + (noiseEast * ONE_METER_LAT) / Math.cos((BASE_LAT * Math.PI) / 180),
        },
        accuracyMeters: accuracy,
        timestampMs: 5_000_000 + i * 1000,
      });
      if (res.wasReset) resets += 1;
      if (i >= 30) {
        rawSquared += noiseNorth * noiseNorth + noiseEast * noiseEast;
        const err = haversineDistanceMeters(trueCoords, res.coords);
        filteredSquared += err * err;
        count += 1;
        expect(Number.isFinite(res.estimatedAccuracyMeters)).toBe(true);
        expect(res.estimatedAccuracyMeters).toBeGreaterThanOrEqual(2);
        expect(Number.isFinite(res.velocityNorthMps)).toBe(true);
      }
    }
    const rawRmse = Math.sqrt(rawSquared / count);
    const filteredRmse = Math.sqrt(filteredSquared / count);
    expect(resets).toBe(1);
    // Réduction d'au moins 30 % de la RMSE 2D par rapport aux relevés bruts.
    expect(filteredRmse).toBeLessThan(rawRmse * 0.7);
  });

  it('reste stable avec des options personnalisées, des timestamps invalides et un ré-ancrage', () => {
    const filter = createGnssPositionFilter({
      processAccelMps2: 2,
      resetGapMs: 5_000,
      originReanchorMeters: 100,
      minSigmaMeters: 2,
    });
    const first = filter.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: Number.NaN,
      timestampMs: Number.NaN,
    });
    expect(Number.isFinite(first.coords.lat)).toBe(true);
    expect(first.wasReset).toBe(true);
    expect(first.estimatedAccuracyMeters).toBe(25);

    const speedMps = 12;
    let previous = first.coords;
    let last = first;
    for (let i = 1; i <= 100; i += 1) {
      const res = filter.update({
        coords: { lat: BASE_LAT + i * speedMps * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 6,
        timestampMs: i * 1000,
      });
      last = res;
      expect(last.wasReset).toBe(false);
      expect(Number.isFinite(last.coords.lat)).toBe(true);
      expect(Number.isFinite(last.coords.lon)).toBe(true);
      expect(last.estimatedAccuracyMeters).toBeGreaterThanOrEqual(2);
      expect(haversineDistanceMeters(previous, last.coords)).toBeLessThan(speedMps + 5);
      previous = last.coords;
    }
    const trueEnd = { lat: BASE_LAT + 100 * speedMps * ONE_METER_LAT, lon: BASE_LON };
    expect(haversineDistanceMeters(trueEnd, last.coords)).toBeLessThan(6);

    const backwards = filter.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 500,
    });
    expect(backwards.wasReset).toBe(true);
    expect(backwards.coords.lat).toBeCloseTo(BASE_LAT, 6);
  });

  it('se réinitialise si les timestamps se répètent ou reculent', () => {
    const filter = createGnssPositionFilter();
    filter.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 7_000_000,
    });
    const same = filter.update({
      coords: { lat: BASE_LAT + 10 * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 7_000_000,
    });
    expect(same.wasReset).toBe(true);
    expect(same.coords.lat).toBeCloseTo(BASE_LAT + 10 * ONE_METER_LAT, 6);
    const backward = filter.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      timestampMs: 6_999_000,
    });
    expect(backward.wasReset).toBe(true);
  });
});

describe('createSpeedEstimator', () => {
  it('privilégie ou fusionne la vitesse Doppler fiable avec une confiance élevée', () => {
    const estimator = createSpeedEstimator();
    const speedMps = 50 / 3.6;
    let last = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: speedMps,
      speedAccuracyMps: 0.5,
      timestampMs: 1_000_000,
    });

    expect(last.source).toBe('gnss');
    expect(last.confidence).toBe('high');

    for (let i = 1; i <= 3; i += 1) {
      last = estimator.update({
        coords: { lat: BASE_LAT + i * speedMps * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        dopplerSpeedMps: speedMps,
        speedAccuracyMps: 0.5,
        timestampMs: 1_000_000 + i * 1000,
      });
    }

    expect(last.source).toBe('fused');
    expect(last.confidence).toBe('high');
    expect((last.speedMetersPerSecond ?? 0) * 3.6).toBeCloseTo(50, 0);
    expect(last.isStationary).toBe(false);
  });

  it('calcule la vitesse sur fenêtre glissante quand Doppler est absent', () => {
    const estimator = createSpeedEstimator();
    const targetMps = 10; // 36 km/h
    let last = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 6,
      dopplerSpeedMps: null,
      timestampMs: 1_000_000,
    });

    for (let i = 1; i <= 4; i += 1) {
      last = estimator.update({
        coords: { lat: BASE_LAT + i * targetMps * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 6,
        dopplerSpeedMps: null,
        timestampMs: 1_000_000 + i * 1000,
      });
    }

    expect(last.source).toBe('derived');
    expect(last.confidence).toBe('medium');
    expect((last.speedMetersPerSecond ?? 0) * 3.6).toBeCloseTo(36, 0);
  });

  it('maintient 0 km/h (zone morte) quand le véhicule est immobile avec léger bruit GPS', () => {
    const estimator = createSpeedEstimator();
    const jitter = [0, 0.8, -0.7, 0.5, -0.6];
    let last = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 8,
      dopplerSpeedMps: 0.3,
      timestampMs: 1_000_000,
    });

    for (let i = 1; i < jitter.length; i += 1) {
      last = estimator.update({
        coords: { lat: BASE_LAT + jitter[i] * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 8,
        dopplerSpeedMps: null,
        timestampMs: 1_000_000 + i * 1000,
      });
    }

    expect(last.speedMetersPerSecond).toBe(0);
    expect(last.isStationary).toBe(true);
  });

  it('amortit un pic de vitesse aberrant isolé', () => {
    const estimator = createSpeedEstimator();
    const cruise = 50 / 3.6;
    for (let i = 0; i < 4; i += 1) {
      estimator.update({
        coords: { lat: BASE_LAT + i * cruise * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        dopplerSpeedMps: cruise,
        timestampMs: 1_000_000 + i * 1000,
      });
    }

    const spiked = estimator.update({
      coords: { lat: BASE_LAT + (3 * cruise + 14) * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: 180 / 3.6,
      timestampMs: 1_004_000,
    });

    expect((spiked.speedMetersPerSecond ?? 0) * 3.6).toBeLessThan(100);
    expect(spiked.confidence).toBe('low');
  });

  it('converge rapidement lors d’une accélération réelle de 30 à 90 km/h', () => {
    const estimator = createSpeedEstimator();
    const speedsKmh = [30, 42, 54, 66, 78, 90, 90, 90];
    let distance = 0;
    let last = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: speedsKmh[0] / 3.6,
      timestampMs: 1_000_000,
    });

    for (let i = 1; i < speedsKmh.length; i += 1) {
      const mps = speedsKmh[i] / 3.6;
      distance += mps;
      last = estimator.update({
        coords: { lat: BASE_LAT + distance * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        dopplerSpeedMps: mps,
        timestampMs: 1_000_000 + i * 1000,
      });
    }

    expect((last.speedMetersPerSecond ?? 0) * 3.6).toBeGreaterThan(85);
    expect((last.speedMetersPerSecond ?? 0) * 3.6).toBeLessThan(93);
  });

  it('rejette strictement un pic de vitesse isolé, même sur un pas court, puis maintient la vitesse', () => {
    const estimator = createSpeedEstimator();
    const cruise = 50 / 3.6;
    for (let i = 0; i < 4; i += 1) {
      estimator.update({
        coords: { lat: BASE_LAT + i * cruise * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        dopplerSpeedMps: cruise,
        timestampMs: 8_000_000 + i * 1000,
      });
    }
    const spiked = estimator.update({
      coords: { lat: BASE_LAT + 4 * cruise * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: 180 / 3.6,
      timestampMs: 8_004_000,
    });
    expect((spiked.speedMetersPerSecond ?? 0) * 3.6).toBeGreaterThan(48);
    expect((spiked.speedMetersPerSecond ?? 0) * 3.6).toBeLessThan(52);
    expect(spiked.confidence).toBe('low');

    const normal = estimator.update({
      coords: { lat: BASE_LAT + 5 * cruise * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: cruise,
      timestampMs: 8_005_000,
    });
    expect((normal.speedMetersPerSecond ?? 0) * 3.6).toBeCloseTo(50, 0);

    const short = estimator.update({
      coords: { lat: BASE_LAT + 5 * cruise * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: 90 / 3.6,
      timestampMs: 8_005_100,
    });
    expect((short.speedMetersPerSecond ?? 0) * 3.6).toBeLessThan(55);
    expect(short.confidence).toBe('low');
  });

  it('accepte un changement de vitesse persistant après confirmation sur deux relevés', () => {
    const estimator = createSpeedEstimator();
    const low = 50 / 3.6;
    const high = 130 / 3.6;
    let last;
    for (let i = 0; i < 4; i += 1) {
      last = estimator.update({
        coords: { lat: BASE_LAT + i * low * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 5,
        dopplerSpeedMps: low,
        timestampMs: 9_000_000 + i * 1000,
      });
    }
    const firstHigh = estimator.update({
      coords: { lat: BASE_LAT + (3 * low + high) * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: high,
      timestampMs: 9_004_000,
    });
    expect((firstHigh.speedMetersPerSecond ?? 0) * 3.6).toBeLessThan(60);
    expect(firstHigh.confidence).toBe('low');

    const secondHigh = estimator.update({
      coords: { lat: BASE_LAT + (3 * low + 2 * high) * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: high,
      timestampMs: 9_005_000,
    });
    expect((secondHigh.speedMetersPerSecond ?? 0) * 3.6).toBeGreaterThan(125);
    expect(secondHigh.confidence).not.toBe('high');
    expect(last).toBeDefined();
  });

  it('reste à 0 km/h avec une confiance faible quand le signal est médiocre', () => {
    const estimator = createSpeedEstimator();
    let last = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 58,
      filteredAccuracyMeters: 12,
      dopplerSpeedMps: null,
      timestampMs: 10_000_000,
    });
    last = estimator.update({
      coords: { lat: BASE_LAT + 0.5 * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 58,
      filteredAccuracyMeters: 12,
      dopplerSpeedMps: null,
      timestampMs: 10_001_000,
    });
    expect(last.speedMetersPerSecond).toBe(0);
    expect(last.isStationary).toBe(true);
    expect(last.confidence).toBe('low');

    const dopplerPoor = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 58,
      filteredAccuracyMeters: 12,
      dopplerSpeedMps: 0.2,
      speedAccuracyMps: 5,
      timestampMs: 10_002_000,
    });
    expect(dopplerPoor.speedMetersPerSecond).toBe(0);
    expect(dopplerPoor.confidence).toBe('low');
  });

  it('utilise la dérivée quand Doppler et dérivée sont incohérents et que la dérivée est plus fiable', () => {
    const estimator = createSpeedEstimator({ windowMaxMs: 4000 });
    const speed = 10;
    let last;
    for (let i = 0; i < 5; i += 1) {
      last = estimator.update({
        coords: { lat: BASE_LAT + i * speed * ONE_METER_LAT, lon: BASE_LON },
        accuracyMeters: 4,
        filteredAccuracyMeters: 3,
        dopplerSpeedMps: 40,
        speedAccuracyMps: 8,
        timestampMs: 11_000_000 + i * 1000,
      });
    }
    expect(last!.source).toBe('derived');
    expect((last!.speedMetersPerSecond ?? 0) * 3.6).toBeCloseTo(36, 0);
  });

  it('gère les timestamps invalides et les remises à zéro sans NaN', () => {
    const estimator = createSpeedEstimator();
    const first = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: 10,
      timestampMs: Number.NaN,
    });
    expect(first.speedMetersPerSecond).toBeCloseTo(10, 3);
    const second = estimator.update({
      coords: { lat: BASE_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: Number.NaN,
      timestampMs: Number.NaN,
    });
    expect(second.speedMetersPerSecond).toBeNull();
    expect(second.source).toBe('none');
    estimator.reset();
    const afterReset = estimator.update({
      coords: { lat: BASE_LAT + 10 * ONE_METER_LAT, lon: BASE_LON },
      accuracyMeters: 5,
      dopplerSpeedMps: 10,
      timestampMs: 12_000_000,
    });
    expect(afterReset.speedMetersPerSecond).toBeCloseTo(10, 3);
    expect(afterReset.source).toBe('gnss');
  });
});

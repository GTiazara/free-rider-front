import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMapConfig } from './mapConfig';

describe('getMapConfig', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('retourne les valeurs par défaut cohérentes sans variables d’env', () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.stubEnv('VITE_MAP_STYLE_URL', '');
    vi.stubEnv('VITE_DEFAULT_CENTER_LAT', '');
    vi.stubEnv('VITE_DEFAULT_CENTER_LON', '');
    vi.stubEnv('VITE_DEFAULT_ZOOM', '');

    const config = getMapConfig();
    expect(config.apiBaseUrl).toBe('/api');
    expect(config.mapStyleUrl).toContain('openfreemap.org');
    expect(config.defaultCenter).toEqual({ lat: 45.764, lon: 4.8357 });
    expect(config.defaultZoom).toBe(12);
  });

  it('applique les variables valides et retire le slash final de l’API', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.logposemap.test/');
    vi.stubEnv('VITE_MAP_STYLE_URL', 'https://tiles.logposemap.test/style.json');
    vi.stubEnv('VITE_DEFAULT_CENTER_LAT', '48.8566');
    vi.stubEnv('VITE_DEFAULT_CENTER_LON', '2.3522');
    vi.stubEnv('VITE_DEFAULT_ZOOM', '14');

    const config = getMapConfig();
    expect(config.apiBaseUrl).toBe('https://api.logposemap.test');
    expect(config.mapStyleUrl).toBe('https://tiles.logposemap.test/style.json');
    expect(config.defaultCenter).toEqual({ lat: 48.8566, lon: 2.3522 });
    expect(config.defaultZoom).toBe(14);
  });

  it('retombe sur les valeurs par défaut si les nombres d’env sont invalides', () => {
    vi.stubEnv('VITE_DEFAULT_CENTER_LAT', 'abc');
    vi.stubEnv('VITE_DEFAULT_CENTER_LON', 'NaN');
    vi.stubEnv('VITE_DEFAULT_ZOOM', 'Infinity');

    const config = getMapConfig();
    expect(config.defaultCenter).toEqual({ lat: 45.764, lon: 4.8357 });
    expect(config.defaultZoom).toBe(12);
  });
});

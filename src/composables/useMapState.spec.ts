import { describe, expect, it } from 'vitest';
import { useMapState } from './useMapState';

describe('useMapState', () => {
  it('suit séparément les états carte, GPS et réseau', () => {
    const state = useMapState();
    state.setMapStatus('ready');
    state.setGpsState('denied', 'Refusé');
    state.setNetworkOnline(false);

    expect(state.mapStatus.value).toBe('ready');
    expect(state.gpsStatus.value).toBe('denied');
    expect(state.gpsMessage.value).toBe('Refusé');
    expect(state.networkOnline.value).toBe(false);

    state.setGpsState('granted');
    expect(state.gpsStatus.value).toBe('granted');
    expect(state.gpsMessage.value).toBe('');
    expect(state.networkOnline.value).toBe(false);

    state.setNetworkOnline(true);
    state.setMapStatus('error');
    expect(state.networkOnline.value).toBe(true);
    expect(state.mapStatus.value).toBe('error');
  });

  it('conserve le viewport, la position utilisateur et le lieu sélectionné', () => {
    const state = useMapState();
    state.setViewport({ center: { lat: 43.3, lon: 5.37 }, zoom: 13, bearing: 25 });
    state.setUserLocation({ lat: 43.301, lon: 5.371 });
    state.setSelectedPlace({
      id: 'p1',
      label: 'Vieux-Port',
      subtitle: 'Marseille',
      lat: 43.2951,
      lon: 5.3744,
      type: 'square',
    });

    expect(state.viewport.value.bearing).toBe(25);
    expect(state.userLocation.value).toEqual({ lat: 43.301, lon: 5.371 });
    expect(state.selectedPlace.value?.label).toBe('Vieux-Port');

    state.setSelectedPlace(null);
    expect(state.selectedPlace.value).toBeNull();
    expect(state.userLocation.value).toEqual({ lat: 43.301, lon: 5.371 });
  });
});

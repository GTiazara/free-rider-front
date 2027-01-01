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

  it('publie et efface les résultats de stations-service destinés à la carte', () => {
    const state = useMapState();
    state.setPoiResults(
      [
        {
          id: 'poi-1',
          name: 'Station service du Parc',
          subtitle: 'Lyon, France',
          lat: 45.7642,
          lon: 4.8359,
          type: 'fuel',
          category: 'fuel',
          distanceMeters: 27,
          place: {
            id: 'poi-1',
            label: 'Station service du Parc',
            subtitle: 'Lyon, France',
            lat: 45.7642,
            lon: 4.8359,
            type: 'fuel',
          },
        },
      ],
      { lat: 45.764, lon: 4.8357 },
    );

    expect(state.poiResults.value?.pois).toHaveLength(1);
    expect(state.poiResults.value?.pois[0].name).toBe('Station service du Parc');
    expect(state.poiResults.value?.origin).toEqual({ lat: 45.764, lon: 4.8357 });

    state.setPoiResults([], { lat: 45.764, lon: 4.8357 });
    expect(state.poiResults.value).toBeNull();

    state.setPoiResults(
      [
        {
          id: 'poi-2',
          name: 'Station service Total Access',
          subtitle: null,
          lat: 45.7505,
          lon: 4.8505,
          type: 'house',
          category: 'fuel',
          distanceMeters: 1900,
          place: {
            id: 'poi-2',
            label: 'Station service Total Access',
            subtitle: null,
            lat: 45.7505,
            lon: 4.8505,
            type: 'house',
          },
        },
      ],
      null,
    );
    state.clearPoiResults();
    expect(state.poiResults.value).toBeNull();
  });
});

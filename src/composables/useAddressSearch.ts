import { readonly, ref } from 'vue';
import { fr } from '@/i18n/fr';
import { GeocodingApiError, type GeocodingClient } from '@/services/geocoding';
import type { GeocodingPlace, MapCoords, SearchStatus } from '@/types/geo';

export interface UseAddressSearchOptions {
  client: GeocodingClient;
  debounceMs?: number;
  minChars?: number;
  limit?: number;
  getBiasLocation?: () => MapCoords | null;
}

export function useAddressSearch(options: UseAddressSearchOptions) {
  const debounceMs = options.debounceMs ?? 300;
  const minChars = options.minChars ?? 3;
  const limit = options.limit ?? 8;

  const query = ref('');
  const status = ref<SearchStatus>('idle');
  const results = ref<GeocodingPlace[]>([]);
  const errorMessage = ref('');
  const isOpen = ref(false);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeController: AbortController | null = null;
  let requestSeq = 0;

  function cancelPending() {
    // Invalide immédiatement toute réponse en vol, y compris pendant le debounce
    // d'une nouvelle saisie : seules les suggestions de la dernière requête comptent.
    requestSeq += 1;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  }

  async function executeSearch(rawQuery: string) {
    const trimmed = rawQuery.trim();
    if (trimmed.length < minChars) {
      status.value = 'idle';
      results.value = [];
      errorMessage.value = '';
      isOpen.value = false;
      return;
    }

    if (activeController) {
      activeController.abort();
    }

    const controller = new AbortController();
    activeController = controller;
    const seq = ++requestSeq;

    status.value = 'loading';
    errorMessage.value = '';
    isOpen.value = true;

    try {
      const places = await options.client.search({
        q: trimmed,
        limit,
        near: options.getBiasLocation?.() ?? null,
        signal: controller.signal,
      });

      if (seq !== requestSeq) return;
      results.value = places;
      status.value = places.length > 0 ? 'results' : 'empty';
    } catch (error) {
      if (seq !== requestSeq) return;
      if (error instanceof GeocodingApiError && error.kind === 'aborted') {
        return;
      }
      results.value = [];
      status.value = 'error';
      errorMessage.value =
        error instanceof GeocodingApiError ? error.message : fr.search.errorNetwork;
    } finally {
      if (seq === requestSeq) {
        activeController = null;
      }
    }
  }

  function setQuery(nextQuery: string) {
    query.value = nextQuery;
    cancelPending();

    const trimmed = nextQuery.trim();
    if (trimmed.length < minChars) {
      status.value = 'idle';
      results.value = [];
      errorMessage.value = '';
      isOpen.value = false;
      return;
    }

    timer = setTimeout(() => {
      timer = null;
      void executeSearch(nextQuery);
    }, debounceMs);
  }

  function retry() {
    cancelPending();
    void executeSearch(query.value);
  }

  function selectPlace(place: GeocodingPlace) {
    cancelPending();
    query.value = place.label;
    isOpen.value = false;
    status.value = 'idle';
    results.value = [];
    errorMessage.value = '';
  }

  function closeDropdown() {
    isOpen.value = false;
  }

  function clear() {
    cancelPending();
    query.value = '';
    status.value = 'idle';
    results.value = [];
    errorMessage.value = '';
    isOpen.value = false;
  }

  return {
    query: readonly(query),
    status: readonly(status),
    results: readonly(results),
    errorMessage: readonly(errorMessage),
    isOpen: readonly(isOpen),
    setQuery,
    retry,
    selectPlace,
    closeDropdown,
    clear,
    dispose: cancelPending,
  };
}

import { computed, ref } from 'vue';
import {
  DEFAULT_NAVIGATION_PRESENTATION,
  NAVIGATION_PRESENTATION_STORAGE_KEY,
  parseNavigationPresentationPreferences,
  serializeNavigationPresentationPreferences,
  type NavigationMarkerStyle,
  type NavigationPerspectiveMode,
  type NavigationPresentationPreferences,
  type NavigationPresentationStorage,
} from '@/utils/navigationPresentation';

function browserStorage(): NavigationPresentationStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function createNavigationPresentation(storage: NavigationPresentationStorage | null = browserStorage()) {
  const preferences = ref<NavigationPresentationPreferences>({ ...DEFAULT_NAVIGATION_PRESENTATION });

  try {
    preferences.value = parseNavigationPresentationPreferences(
      storage?.getItem(NAVIGATION_PRESENTATION_STORAGE_KEY) ?? null,
    );
  } catch {
    preferences.value = { ...DEFAULT_NAVIGATION_PRESENTATION };
  }

  function update(patch: Partial<NavigationPresentationPreferences>) {
    const next = { ...preferences.value, ...patch };
    preferences.value = next;
    try {
      storage?.setItem(
        NAVIGATION_PRESENTATION_STORAGE_KEY,
        serializeNavigationPresentationPreferences(next),
      );
    } catch {
      // Le guidage continue en mémoire quand le stockage est refusé.
    }
  }

  return {
    markerStyle: computed(() => preferences.value.markerStyle),
    perspectiveMode: computed(() => preferences.value.perspectiveMode),
    setMarkerStyle(style: NavigationMarkerStyle) {
      update({ markerStyle: style });
    },
    setPerspectiveMode(mode: NavigationPerspectiveMode) {
      update({ perspectiveMode: mode });
    },
  };
}

export function useNavigationPresentation() {
  return createNavigationPresentation();
}

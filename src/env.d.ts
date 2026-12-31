/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_MAP_STYLE_URL?: string;
  readonly VITE_DEFAULT_CENTER_LAT?: string;
  readonly VITE_DEFAULT_CENTER_LON?: string;
  readonly VITE_DEFAULT_ZOOM?: string;
  readonly VITE_ROUTER_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __APP_VERSION__: string;

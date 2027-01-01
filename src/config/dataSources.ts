export interface DataSourceLink {
  readonly label: string;
  readonly url: string;
}

/**
 * Origine de toutes les données externes affichées ou utilisées par l'app.
 * Source unique pour l'attribution visible (UI) et la documentation : toute
 * nouvelle donnée externe doit être ajoutée ici avec son lien.
 */
export const DATA_SOURCES = {
  openStreetMap: {
    label: 'OpenStreetMap',
    url: 'https://www.openstreetmap.org',
  },
  openStreetMapCopyright: {
    label: 'contributeurs OpenStreetMap',
    url: 'https://www.openstreetmap.org/copyright',
  },
  openFreeMap: {
    label: 'OpenFreeMap',
    url: 'https://openfreemap.org',
  },
  openMapTiles: {
    label: 'OpenMapTiles',
    url: 'https://www.openmaptiles.org',
  },
  photon: {
    label: 'Photon',
    url: 'https://photon.komoot.io',
  },
  nominatim: {
    label: 'Nominatim',
    url: 'https://nominatim.openstreetmap.org',
  },
  valhalla: {
    label: 'Valhalla',
    url: 'https://valhalla1.openstreetmap.de',
  },
} as const satisfies Record<string, DataSourceLink>;

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page, Route } from '@playwright/test';

// Les tuiles et le style OpenFreeMap sont des ressources externes lentes et
// volatiles. Les mettre en cache (mémoire + disque local sous node_modules)
// accélère fortement les relances tout en rendant les E2E déterministes.
const CACHE_DIR = resolve(process.cwd(), 'node_modules', '.cache', 'logposemap-map-assets');

interface CachedAsset {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

const memoryCache = new Map<string, CachedAsset>();
const inflight = new Map<string, Promise<CachedAsset | null>>();

function cacheKey(url: string): string {
  return createHash('sha1').update(url).digest('hex');
}

function sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    // Le corps est déjà décompressé par Playwright : ne pas réannoncer un encodage.
    if (
      lower === 'content-encoding' ||
      lower === 'content-length' ||
      lower === 'transfer-encoding' ||
      lower === 'connection' ||
      lower === 'keep-alive'
    ) {
      continue;
    }
    next[key] = value;
  }
  return next;
}

function readDiskAsset(url: string): CachedAsset | null {
  const key = cacheKey(url);
  const metaPath = join(CACHE_DIR, `${key}.json`);
  const bodyPath = join(CACHE_DIR, `${key}.bin`);
  if (!existsSync(metaPath) || !existsSync(bodyPath)) return null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      status?: number;
      headers?: Record<string, string>;
    };
    if (typeof meta.status !== 'number' || !meta.headers) return null;
    return {
      status: meta.status,
      headers: meta.headers,
      body: readFileSync(bodyPath),
    };
  } catch {
    return null;
  }
}

function writeDiskAsset(url: string, asset: CachedAsset) {
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
    const key = cacheKey(url);
    // Écriture atomique : plusieurs workers Playwright peuvent récupérer et
    // enregistrer la même tuile en parallèle sans corrompre le cache partagé.
    const suffix = `${process.pid}-${randomUUID()}`;
    const bodyTmp = join(CACHE_DIR, `${key}.${suffix}.bin.tmp`);
    const metaTmp = join(CACHE_DIR, `${key}.${suffix}.json.tmp`);
    writeFileSync(bodyTmp, asset.body);
    writeFileSync(
      metaTmp,
      JSON.stringify({ status: asset.status, headers: asset.headers }),
    );
    renameSync(bodyTmp, join(CACHE_DIR, `${key}.bin`));
    renameSync(metaTmp, join(CACHE_DIR, `${key}.json`));
  } catch {
    // Le cache disque est un bonus : ne jamais faire échouer un test pour ça.
  }
}

async function fetchAsset(route: Route): Promise<CachedAsset | null> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await route.fetch({ timeout: 15_000 });
      const body = await response.body();
      if (!response.ok()) return null;
      return {
        status: response.status(),
        headers: sanitizeHeaders(response.headers()),
        body,
      };
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise(resolveDelay => setTimeout(resolveDelay, 250 * attempt));
      }
    }
  }
  if (lastError) {
    // La requête sera traitée comme une indisponibilité réseau classique.
  }
  return null;
}

async function resolveAsset(route: Route): Promise<CachedAsset | null> {
  const url = route.request().url();
  const cached = memoryCache.get(url);
  if (cached) return cached;

  const disk = readDiskAsset(url);
  if (disk) {
    memoryCache.set(url, disk);
    return disk;
  }

  let pending = inflight.get(url);
  if (!pending) {
    pending = fetchAsset(route).then(asset => {
      if (asset) {
        memoryCache.set(url, asset);
        writeDiskAsset(url, asset);
      }
      return asset;
    });
    inflight.set(url, pending);
    void pending.finally(() => {
      if (inflight.get(url) === pending) inflight.delete(url);
    });
  }

  return pending;
}

// À installer avant les routes spécifiques d'un test : Playwright exécute les
// routes dans l'ordre inverse d'enregistrement, un test qui simule une panne
// de tuiles garde donc la priorité.
export async function installMapAssetsCache(page: Page) {
  await page.route('https://tiles.openfreemap.org/**', async route => {
    const asset = await resolveAsset(route);
    if (!asset) {
      await route.abort('failed');
      return;
    }
    try {
      await route.fulfill({
        status: asset.status,
        headers: asset.headers,
        body: asset.body,
      });
    } catch {
      // Page fermée ou requête annulée pendant la réponse : rien à faire.
    }
  });
}

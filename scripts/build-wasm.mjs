import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const frontRoot = resolve(scriptDirectory, '..');
const crateDirectory = join(frontRoot, 'wasm', 'geo-engine');
const wasmPath = join(
  crateDirectory,
  'target',
  'wasm32-unknown-unknown',
  'release',
  'geo_engine.wasm',
);
const outputPath = join(frontRoot, 'src', 'wasm', 'geoEngine.generated.ts');

function cargoCandidates() {
  const executable = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
  return [
    process.env.CARGO,
    join(homedir(), '.cargo', 'bin', executable),
    executable,
  ].filter(Boolean);
}

function resolveCargo() {
  for (const candidate of cargoCandidates()) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  return null;
}

const cargo = resolveCargo();
if (!cargo) {
  console.error(
    'cargo introuvable : installez Rust (rustup) ou définissez la variable d’environnement CARGO.',
  );
  process.exit(1);
}

const build = spawnSync(
  cargo,
  ['build', '--release', '--target', 'wasm32-unknown-unknown'],
  {
    cwd: crateDirectory,
    stdio: 'inherit',
  },
);
if (build.status !== 0) {
  console.error(
    'Échec de la compilation WASM. Vérifiez que la cible wasm32-unknown-unknown est installée (rustup target add wasm32-unknown-unknown).',
  );
  process.exit(build.status ?? 1);
}

if (!existsSync(wasmPath)) {
  console.error(`Module WASM introuvable après compilation : ${wasmPath}`);
  process.exit(1);
}

const wasmBytes = readFileSync(wasmPath);
const base64 = wasmBytes.toString('base64');
mkdirSync(dirname(outputPath), { recursive: true });
const content = `// Fichier généré par scripts/build-wasm.mjs — ne pas modifier à la main.
// Source : wasm/geo-engine (crate Rust sans dépendance, cible wasm32-unknown-unknown).
// Relancer \`npm run wasm:build\` après toute modification du crate.

export const GEO_ENGINE_WASM_BASE64 = '${base64}';
export const GEO_ENGINE_WASM_SIZE = ${wasmBytes.length};
`;
writeFileSync(outputPath, content, 'utf8');
console.log(
  `WASM compilé (${wasmBytes.length} octets) et encodé dans src/wasm/geoEngine.generated.ts`,
);

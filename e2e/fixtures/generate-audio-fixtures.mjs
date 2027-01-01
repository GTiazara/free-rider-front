// Génère les fixtures audio WAV locale de la suite E2E 0.4.0.
// Usage : node e2e/fixtures/generate-audio-fixtures.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));

function chunk(id, payload) {
  const padding = payload.length % 2 === 0 ? Buffer.alloc(0) : Buffer.from([0]);
  const header = Buffer.alloc(8);
  header.write(id, 0, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload, padding]);
}

function infoChunk({ title, artist, album }) {
  const entries = [
    ['INAM', title],
    ['IART', artist],
    ['IPRD', album],
  ].filter(([, value]) => Boolean(value));
  const payloads = entries.map(([id, value]) => chunk(id, Buffer.from(value, 'utf8')));
  return chunk('LIST', Buffer.concat([Buffer.from('INFO', 'ascii'), ...payloads]));
}

function createWav({ durationSeconds, metadata }) {
  const sampleRate = 8000;
  const channels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = (bitsPerSample / 8) * channels;
  const dataSize = sampleRate * bytesPerSample * durationSeconds;
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // PCM
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * bytesPerSample, 8);
  fmt.writeUInt16LE(bytesPerSample, 12);
  fmt.writeUInt16LE(bitsPerSample, 14);
  const data = Buffer.alloc(dataSize);
  const chunks = [chunk('fmt ', fmt), infoChunk(metadata), chunk('data', data)];
  const riff = Buffer.concat([Buffer.from('WAVE', 'ascii'), ...chunks]);
  const header = Buffer.alloc(8);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(riff.length, 4);
  return Buffer.concat([header, riff]);
}

writeFileSync(
  join(directory, 'balade.wav'),
  createWav({
    durationSeconds: 6,
    metadata: {
      title: 'Balade nocturne',
      artist: 'Artiste test',
      album: 'Album local',
    },
  }),
);

writeFileSync(
  join(directory, 'traversee.wav'),
  createWav({
    durationSeconds: 4,
    metadata: {
      title: 'Traversée',
      artist: 'Artiste test',
      album: 'Album local',
    },
  }),
);

writeFileSync(
  join(directory, 'long.wav'),
  createWav({
    durationSeconds: 4,
    metadata: {
      title:
        'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious',
      artist:
        'Artiste au nom tout aussi interminable avec plusieurs mots pour tester la largeur du téléphone',
      album: 'Album référence avec un libellé très long qui ne doit jamais déborder de l’écran',
    },
  }),
);

writeFileSync(
  join(directory, 'corrompu.wav'),
  Buffer.from('ceci-n-est-pas-un-fichier-audio', 'utf8'),
);

writeFileSync(
  join(directory, 'notes.txt'),
  Buffer.from('fichier non audio pour la suite E2E', 'utf8'),
);

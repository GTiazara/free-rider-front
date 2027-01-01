/** Fixtures audio générées en mémoire pour les tests unitaires (WAV RIFF + ID3v2). */

export function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x7f) out.push(code);
    else if (code <= 0x7ff) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return out;
}

function asciiBytes(text: string): number[] {
  return [...text].map(character => character.charCodeAt(0) & 0xff);
}

function uint32LE(value: number): number[] {
  return [
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ];
}

function uint32BE(value: number): number[] {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ];
}

function synchsafeBytes(value: number): number[] {
  return [
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ];
}

export interface Id3FrameSpec {
  id: string;
  data: number[];
}

export function id3TextFrame(id: string, text: string, encoding: 0 | 3 = 3): Id3FrameSpec {
  if (encoding === 0) {
    return {
      id,
      data: [0, ...[...text].map(character => character.charCodeAt(0) & 0xff)],
    };
  }
  return { id, data: [3, ...utf8Bytes(text)] };
}

export function id3Utf16Frame(id: string, text: string, bigEndian = false): Id3FrameSpec {
  const bytes: number[] = bigEndian ? [0xfe, 0xff] : [0xff, 0xfe];
  for (const character of text) {
    const code = character.charCodeAt(0);
    if (bigEndian) bytes.push(code >> 8, code & 0xff);
    else bytes.push(code & 0xff, code >> 8);
  }
  return { id, data: [1, ...bytes] };
}

export function id3ApicFrame(
  mime: string,
  imageBytes: number[],
  options: { encoding?: 0 | 3; description?: string } = {},
): Id3FrameSpec {
  const encoding = options.encoding ?? 3;
  const description = options.description ?? '';
  const descBytes =
    encoding === 3
      ? utf8Bytes(description)
      : [...description].map(character => character.charCodeAt(0) & 0xff);
  return {
    id: 'APIC',
    data: [
      encoding,
      ...asciiBytes(mime),
      0,
      3,
      ...descBytes,
      0,
      ...imageBytes,
    ],
  };
}

export function buildId3v2Tag(frames: Id3FrameSpec[], version: 3 | 4 = 4): Uint8Array {
  const body: number[] = [];
  for (const frame of frames) {
    body.push(...asciiBytes(frame.id));
    if (version === 4) body.push(...synchsafeBytes(frame.data.length));
    else body.push(...uint32BE(frame.data.length));
    body.push(0, 0);
    body.push(...frame.data);
  }
  const header = [
    ...asciiBytes('ID3'),
    version,
    0,
    0,
    ...synchsafeBytes(body.length),
  ];
  return Uint8Array.from([...header, ...body]);
}

export interface WavFixtureOptions {
  durationSeconds?: number;
  sampleRate?: number;
  title?: string;
  artist?: string;
  album?: string;
  id3Tag?: Uint8Array | null;
  omitInfo?: boolean;
}

function infoSubchunk(id: string, value: string): number[] {
  const bytes = utf8Bytes(value);
  const pad = bytes.length % 2 === 0 ? [] : [0];
  return [...asciiBytes(id), ...uint32LE(bytes.length), ...bytes, ...pad];
}

export function buildWavBytes(options: WavFixtureOptions = {}): Uint8Array {
  const sampleRate = options.sampleRate ?? 8_000;
  const durationSeconds = options.durationSeconds ?? 4;
  const dataSize = Math.max(1, Math.round(sampleRate * durationSeconds));
  const chunks: number[] = [];

  // fmt : PCM 8 bits mono, byteRate = sampleRate.
  const fmt = [
    1,
    0,
    1,
    0,
    ...uint32LE(sampleRate),
    ...uint32LE(sampleRate),
    1,
    0,
    8,
    0,
  ];
  chunks.push(...asciiBytes('fmt '), ...uint32LE(fmt.length), ...fmt);

  if (!options.omitInfo) {
    const infoParts: number[] = [...asciiBytes('INFO')];
    if (options.title) infoParts.push(...infoSubchunk('INAM', options.title));
    if (options.artist) infoParts.push(...infoSubchunk('IART', options.artist));
    if (options.album) infoParts.push(...infoSubchunk('IPRD', options.album));
    chunks.push(...asciiBytes('LIST'), ...uint32LE(infoParts.length), ...infoParts);
  }

  if (options.id3Tag && options.id3Tag.length > 0) {
    chunks.push(...asciiBytes('id3 '), ...uint32LE(options.id3Tag.length), ...options.id3Tag);
    if (options.id3Tag.length % 2 === 1) chunks.push(0);
  }

  chunks.push(...asciiBytes('data'), ...uint32LE(dataSize));
  for (let index = 0; index < dataSize; index += 1) chunks.push(128);

  const riff = [...asciiBytes('RIFF'), ...uint32LE(4 + chunks.length), ...asciiBytes('WAVE'), ...chunks];
  return Uint8Array.from(riff);
}

export function createTestFile(
  name: string,
  bytes: Uint8Array | number[],
  type = 'audio/wav',
  lastModified = 1_700_000_000_000,
): File {
  const content = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  return new File([content.buffer as ArrayBuffer], name, { type, lastModified });
}

export function createSilentWavFile(
  name = 'morceau.wav',
  options: WavFixtureOptions = {},
): File {
  return createTestFile(name, buildWavBytes(options), 'audio/wav');
}

/** Petite image JPEG factice (octets d'en-tête JPEG + contenu) pour APIC. */
export const TINY_JPEG_BYTES = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9];

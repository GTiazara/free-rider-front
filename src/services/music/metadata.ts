import { fr } from '@/i18n/fr';
import type { MusicMetadata } from '@/types/music';
import { blobToArrayBuffer, bytesToBase64 } from '@/utils/base64';

export const SUPPORTED_AUDIO_EXTENSIONS = [
  'mp3',
  'm4a',
  'aac',
  'ogg',
  'oga',
  'opus',
  'wav',
  'flac',
] as const;

export const SUPPORTED_AUDIO_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/aacp',
  'audio/ogg',
  'audio/opus',
  'audio/vorbis',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/flac',
  'audio/x-flac',
] as const;

const MAX_ARTWORK_BYTES = 1024 * 1024;

export interface AudioFileLike {
  name: string;
  type?: string;
  size?: number;
}

export function getFileExtension(fileName: string): string {
  const base = fileName.trim().split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function isSupportedAudioFile(file: AudioFileLike): boolean {
  const extension = getFileExtension(file.name);
  if ((SUPPORTED_AUDIO_EXTENSIONS as readonly string[]).includes(extension)) return true;
  const mime = (file.type ?? '').trim().toLowerCase();
  if (!mime) return false;
  const withoutParams = mime.split(';')[0].trim();
  return (SUPPORTED_AUDIO_MIME_TYPES as readonly string[]).includes(withoutParams);
}

export function isAudioMimeSupported(mime: string | undefined): boolean {
  const normalized = (mime ?? '').trim().toLowerCase().split(';')[0].trim();
  return (SUPPORTED_AUDIO_MIME_TYPES as readonly string[]).includes(normalized);
}

export function buildFallbackTitle(fileName: string): string {
  const base = (fileName.trim().split(/[\\/]/).pop() ?? '').trim();
  const dot = base.lastIndexOf('.');
  const withoutExtension = dot > 0 ? base.slice(0, dot) : base;
  const cleaned = withoutExtension.replace(/[_]+/g, ' ').trim();
  return cleaned || fr.music.untitled;
}

function normalizeMetadata(partial: Partial<MusicMetadata>, fileName: string): MusicMetadata {
  const title = (partial.title ?? '').trim();
  const artist = (partial.artist ?? '').trim();
  const album = (partial.album ?? '').trim();
  const duration =
    typeof partial.durationSeconds === 'number' &&
    Number.isFinite(partial.durationSeconds) &&
    partial.durationSeconds > 0
      ? Math.round(partial.durationSeconds * 100) / 100
      : 0;
  const artwork =
    typeof partial.artworkDataUrl === 'string' && partial.artworkDataUrl.startsWith('data:image/')
      ? partial.artworkDataUrl
      : null;
  return {
    title: title || buildFallbackTitle(fileName),
    artist,
    album,
    durationSeconds: duration,
    artworkDataUrl: artwork,
  };
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  const end = Math.min(bytes.length, offset + length);
  for (let index = offset; index < end; index += 1) {
    out += String.fromCharCode(bytes[index]);
  }
  return out;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readSynchsafe(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 1) {
    out += String.fromCharCode(bytes[index]);
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8').decode(bytes);
    } catch {
      // Repli manuel ci-dessous.
    }
  }
  let out = '';
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    if (byte < 0x80) {
      out += String.fromCharCode(byte);
    } else {
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

function decodeUtf16(bytes: Uint8Array, bigEndian: boolean): string {
  let out = '';
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    const code = bigEndian
      ? (bytes[index] << 8) | bytes[index + 1]
      : bytes[index] | (bytes[index + 1] << 8);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeEncodedText(bytes: Uint8Array, encoding: number): string {
  if (bytes.length === 0) return '';
  let text: string;
  switch (encoding) {
    case 0:
      text = decodeLatin1(bytes);
      break;
    case 1: {
      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        text = decodeUtf16(bytes.subarray(2), false);
      } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        text = decodeUtf16(bytes.subarray(2), true);
      } else {
        text = decodeUtf16(bytes, false);
      }
      break;
    }
    case 2:
      text = decodeUtf16(bytes, true);
      break;
    case 3:
      text = decodeUtf8(bytes);
      break;
    default:
      text = decodeLatin1(bytes);
  }
  return text.replace(/\u0000+$/g, '').trim();
}

function normalizeArtworkMime(rawMime: string): string | null {
  const value = rawMime.trim().toLowerCase();
  if (value === 'image/jpeg' || value === 'image/jpg' || value === 'jpg' || value === 'jpeg') {
    return 'image/jpeg';
  }
  if (value === 'image/png' || value === 'png') return 'image/png';
  return null;
}

function findEncodedTerminator(
  bytes: Uint8Array,
  start: number,
  end: number,
  encoding: number,
): number {
  if (encoding === 1 || encoding === 2) {
    for (let index = start; index + 1 < end; index += 2) {
      if (bytes[index] === 0 && bytes[index + 1] === 0) return index + 2;
    }
    return end;
  }
  for (let index = start; index < end; index += 1) {
    if (bytes[index] === 0) return index + 1;
  }
  return end;
}

function parseApicFrame(data: Uint8Array, isV22: boolean): string | null {
  if (data.length < 4) return null;
  const encoding = data[0];
  let offset = 1;
  let mime = '';
  if (isV22) {
    // ID3v2.2 : format image sur 3 octets (JPG/PNG) au lieu de MIME terminé par zéro.
    const candidate = readAscii(data, offset, 3);
    mime = normalizeArtworkMime(candidate) ?? '';
    offset += 3;
  } else {
    let mimeEnd = offset;
    while (mimeEnd < data.length && data[mimeEnd] !== 0) mimeEnd += 1;
    if (mimeEnd <= offset) return null;
    mime = normalizeArtworkMime(readAscii(data, offset, mimeEnd - offset)) ?? '';
    offset = mimeEnd + 1;
  }
  if (!mime) return null;
  if (!mime) return null;
  // Type d'image (1 octet) puis description terminée selon l'encodage.
  if (offset >= data.length) return null;
  offset += 1;
  const imageStart = findEncodedTerminator(data, offset, data.length, encoding);
  if (imageStart >= data.length) return null;
  const imageBytes = data.subarray(imageStart);
  if (imageBytes.length === 0 || imageBytes.length > MAX_ARTWORK_BYTES) return null;
  return `data:${mime};base64,${bytesToBase64(imageBytes)}`;
}

interface Id3ParseResult extends Partial<MusicMetadata> {
  parsed: boolean;
}

export function parseId3v2Tags(bytes: Uint8Array): Id3ParseResult {
  const result: Id3ParseResult = { parsed: false };
  if (bytes.length < 10) return result;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return result;
  const major = bytes[3];
  if (major < 2 || major > 4) return result;
  const flags = bytes[5];
  const tagSize = readSynchsafe(bytes, 6);
  if (tagSize <= 0) return result;
  const contentStart = 10;
  const tagEnd = Math.min(bytes.length, contentStart + tagSize);
  if (tagEnd <= contentStart) return result;

  let content = bytes.subarray(contentStart, tagEnd);
  if ((flags & 0x80) !== 0) {
    // Désynchronisation ID3v2.3 : chaque 0xFF 0x00 redevient 0xFF.
    const cleaned: number[] = [];
    for (let index = 0; index < content.length; index += 1) {
      cleaned.push(content[index]);
      if (content[index] === 0xff && content[index + 1] === 0x00) index += 1;
    }
    content = Uint8Array.from(cleaned);
  }

  let offset = 0;
  if ((flags & 0x40) !== 0) {
    if (major === 4) {
      const extSize = readSynchsafe(content, 0);
      offset = Math.min(content.length, Math.max(0, extSize));
    } else {
      const extSize = readUint32BE(content, 0);
      offset = Math.min(content.length, 4 + extSize);
    }
  }

  const idLength = major === 2 ? 3 : 4;
  const headerLength = major === 2 ? 6 : 10;

  while (offset + headerLength <= content.length) {
    const id = readAscii(content, offset, idLength);
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    let size: number;
    if (major === 2) {
      size =
        (content[offset + 3] << 16) | (content[offset + 4] << 8) | content[offset + 5];
    } else if (major === 4) {
      size = readSynchsafe(content, offset + 4);
    } else {
      size = readUint32BE(content, offset + 4);
    }
    const dataStart = offset + headerLength;
    const dataEnd = Math.min(content.length, dataStart + size);
    if (dataEnd <= dataStart) break;
    const frame = content.subarray(dataStart, dataEnd);
    try {
      if (id === 'TIT2' || id === 'TT2') {
        result.title = decodeEncodedText(frame.subarray(1), frame[0]);
      } else if (id === 'TPE1' || id === 'TP1') {
        result.artist = decodeEncodedText(frame.subarray(1), frame[0]);
      } else if (id === 'TALB' || id === 'TAL') {
        result.album = decodeEncodedText(frame.subarray(1), frame[0]);
      } else if (id === 'TLEN' || id === 'TLE') {
        const raw = decodeEncodedText(frame.subarray(1), frame[0]);
        const ms = Number.parseFloat(raw);
        if (Number.isFinite(ms) && ms > 0) {
          result.durationSeconds = ms / 1000;
        }
      } else if (id === 'APIC' || id === 'PIC') {
        const artwork = parseApicFrame(frame, id === 'PIC');
        if (artwork) result.artworkDataUrl = artwork;
      }
    } catch {
      // Une trame malformée ne doit pas empêcher la lecture des autres.
    }
    result.parsed = true;
    offset = dataStart + size;
    if (size <= 0) break;
  }
  return result;
}

function parseId3v1Tail(bytes: Uint8Array): Partial<MusicMetadata> | null {
  if (bytes.length < 128) return null;
  const start = bytes.length - 128;
  if (bytes[start] !== 0x54 || bytes[start + 1] !== 0x41 || bytes[start + 2] !== 0x47) {
    return null;
  }
  const readField = (offset: number, length: number) => {
    let end = offset + length;
    while (end > offset && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) end -= 1;
    return decodeLatin1(bytes.subarray(offset, end)).trim();
  };
  const title = readField(start + 3, 30);
  const artist = readField(start + 33, 30);
  const album = readField(start + 63, 30);
  return {
    title: title || undefined,
    artist: artist || undefined,
    album: album || undefined,
  };
}

interface WavParseResult extends Partial<MusicMetadata> {
  parsed: boolean;
}

export function parseWavMetadata(bytes: Uint8Array): WavParseResult {
  const result: WavParseResult = { parsed: false };
  if (bytes.length < 12) return result;
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') return result;
  result.parsed = true;
  let byteRate = 0;
  let dataSize = 0;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = readUint32LE(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(bytes.length, dataStart + chunkSize);
    if (chunkId === 'fmt ' && chunkSize >= 16 && dataStart + 16 <= bytes.length) {
      byteRate = readUint32LE(bytes, dataStart + 8);
    } else if (chunkId === 'data') {
      dataSize = Math.max(dataSize, Math.min(chunkSize, dataEnd - dataStart));
    } else if (chunkId === 'LIST' && chunkSize >= 4 && dataStart + 4 <= bytes.length) {
      if (readAscii(bytes, dataStart, 4) === 'INFO') {
        let infoOffset = dataStart + 4;
        while (infoOffset + 8 <= dataEnd) {
          const infoId = readAscii(bytes, infoOffset, 4);
          const infoSize = readUint32LE(bytes, infoOffset + 4);
          const infoStart = infoOffset + 8;
          const infoEnd = Math.min(dataEnd, infoStart + infoSize);
          const valueBytes = bytes.subarray(infoStart, infoEnd);
          const value = decodeEncodedText(valueBytes, 3);
          if (infoId === 'INAM' && value) result.title = value;
          else if (infoId === 'IART' && value) result.artist = value;
          else if (infoId === 'IPRD' && value) result.album = value;
          infoOffset = infoStart + infoSize + (infoSize % 2);
        }
      }
    } else if ((chunkId === 'id3 ' || chunkId === 'ID3 ') && dataEnd > dataStart) {
      const id3 = parseId3v2Tags(bytes.subarray(dataStart, dataEnd));
      if (id3.parsed) {
        if (id3.title) result.title = id3.title;
        if (id3.artist) result.artist = id3.artist;
        if (id3.album) result.album = id3.album;
        if (id3.artworkDataUrl) result.artworkDataUrl = id3.artworkDataUrl;
        if (id3.durationSeconds) result.durationSeconds = id3.durationSeconds;
      }
    }
    if (dataStart + chunkSize <= offset) break;
    offset = dataStart + chunkSize + (chunkSize % 2);
    if (offset % 2 !== 0) offset += 1;
  }
  if (byteRate > 0 && dataSize > 0) {
    result.durationSeconds = dataSize / byteRate;
  }
  return result;
}

export function parseMusicMetadata(buffer: ArrayBuffer, fileName: string): MusicMetadata {
  const bytes = new Uint8Array(buffer);
  const partial: Partial<MusicMetadata> = {};
  try {
    const riff = readAscii(bytes, 0, 4);
    if (riff === 'RIFF') {
      const wav = parseWavMetadata(bytes);
      if (wav.parsed) {
        Object.assign(partial, {
          title: wav.title,
          artist: wav.artist,
          album: wav.album,
          durationSeconds: wav.durationSeconds,
          artworkDataUrl: wav.artworkDataUrl,
        });
      }
    }
    if (!partial.title || !partial.artist || !partial.album || !partial.durationSeconds) {
      const id3 = parseId3v2Tags(bytes);
      if (id3.parsed) {
        if (!partial.title && id3.title) partial.title = id3.title;
        if (!partial.artist && id3.artist) partial.artist = id3.artist;
        if (!partial.album && id3.album) partial.album = id3.album;
        if (!partial.durationSeconds && id3.durationSeconds) {
          partial.durationSeconds = id3.durationSeconds;
        }
        if (!partial.artworkDataUrl && id3.artworkDataUrl) {
          partial.artworkDataUrl = id3.artworkDataUrl;
        }
      }
    }
    if (!partial.title || !partial.artist || !partial.album) {
      const v1 = parseId3v1Tail(bytes);
      if (v1) {
        if (!partial.title && v1.title) partial.title = v1.title;
        if (!partial.artist && v1.artist) partial.artist = v1.artist;
        if (!partial.album && v1.album) partial.album = v1.album;
      }
    }
  } catch {
    // Fichier illisible : repli sur le nom de fichier.
  }
  return normalizeMetadata(partial, fileName);
}

export async function extractMusicMetadata(file: File): Promise<MusicMetadata> {
  try {
    const buffer = await blobToArrayBuffer(file);
    return parseMusicMetadata(buffer, file.name);
  } catch {
    return normalizeMetadata({}, file.name);
  }
}

export function createTrackFingerprint(file: AudioFileLike & { lastModified?: number }): string {
  return `${file.name}::${file.size ?? 0}::${file.lastModified ?? 0}`;
}

/**
 * Contrôle rapide des octets d'en-tête pour rejeter un fichier texte renommé
 * ou un contenu manifestement étranger avant l'import.
 */
export function looksLikeSupportedAudio(bytes: Uint8Array, fileName: string): boolean {
  if (bytes.length < 4) return false;
  const header = readAscii(bytes, 0, 4);
  if (header === 'RIFF' && bytes.length >= 12 && readAscii(bytes, 8, 4) === 'WAVE') {
    return true;
  }
  if (header === 'OggS' || header === 'fLaC') return true;
  if (header.startsWith('ID3')) return true;
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return true;
  if (bytes.length >= 12 && readAscii(bytes, 4, 4) === 'ftyp') return true;
  const extension = getFileExtension(fileName);
  if ((extension === 'aac' || extension === 'm4a') && bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0) {
    return true;
  }
  return false;
}

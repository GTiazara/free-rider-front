import { describe, expect, it } from 'vitest';
import {
  buildFallbackTitle,
  createTrackFingerprint,
  extractMusicMetadata,
  getFileExtension,
  isAudioMimeSupported,
  isSupportedAudioFile,
  looksLikeSupportedAudio,
  parseId3v2Tags,
  parseMusicMetadata,
  parseWavMetadata,
} from './metadata';
import {
  TINY_JPEG_BYTES,
  buildId3v2Tag,
  buildWavBytes,
  createTestFile,
  id3ApicFrame,
  id3TextFrame,
  id3Utf16Frame,
  utf8Bytes,
} from './testingFixtures';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('détection des formats audio', () => {
  it('reconnaît les extensions et types MIME audio pris en charge', () => {
    expect(isSupportedAudioFile({ name: 'piste.mp3', type: '' })).toBe(true);
    expect(isSupportedAudioFile({ name: 'PISTE.WAV', type: '' })).toBe(true);
    expect(isSupportedAudioFile({ name: 'piste.opus' })).toBe(true);
    expect(isSupportedAudioFile({ name: 'piste.flac' })).toBe(true);
    expect(isSupportedAudioFile({ name: 'inconnu', type: 'audio/ogg; codecs=opus' })).toBe(true);
    expect(isSupportedAudioFile({ name: 'piste.txt', type: 'text/plain' })).toBe(false);
    expect(isSupportedAudioFile({ name: 'sans-extension' })).toBe(false);
    expect(isAudioMimeSupported('audio/mpeg')).toBe(true);
    expect(isAudioMimeSupported('video/mp4')).toBe(false);
    expect(getFileExtension('dossier/piste.M4A')).toBe('m4a');
    expect(getFileExtension('sans-point')).toBe('');
  });

  it('replie le titre sur le nom du fichier sans extension', () => {
    expect(buildFallbackTitle('Ma_piste.wav')).toBe('Ma piste');
    expect(buildFallbackTitle('morceau.mp3')).toBe('morceau');
    expect(buildFallbackTitle('.cache')).toBe('.cache');
    expect(buildFallbackTitle('')).toBe('Morceau sans titre');
  });

  it('contrôle les octets d’en-tête des formats supportés', () => {
    expect(looksLikeSupportedAudio(buildWavBytes({ durationSeconds: 1 }), 'a.wav')).toBe(true);
    expect(
      looksLikeSupportedAudio(buildId3v2Tag([id3TextFrame('TIT2', 'T')]), 'a.mp3'),
    ).toBe(true);
    expect(looksLikeSupportedAudio(Uint8Array.from([0xff, 0xfb, 0x90, 0x00]), 'a.mp3')).toBe(true);
    expect(
      looksLikeSupportedAudio(Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0]), 'a.ogg'),
    ).toBe(true);
    expect(
      looksLikeSupportedAudio(Uint8Array.from([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0]), 'a.flac'),
    ).toBe(true);
    expect(
      looksLikeSupportedAudio(
        Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]),
        'a.m4a',
      ),
    ).toBe(true);
    expect(looksLikeSupportedAudio(Uint8Array.from(utf8Bytes('bonjour le monde')), 'a.mp3')).toBe(
      false,
    );
    expect(looksLikeSupportedAudio(Uint8Array.from([1, 2]), 'a.wav')).toBe(false);
  });
});

describe('parseId3v2Tags', () => {
  it('lit les trames texte, la durée et la pochette JPEG en UTF-8 (ID3v2.4)', () => {
    const tag = buildId3v2Tag([
      id3TextFrame('TIT2', 'Étoile filante'),
      id3TextFrame('TPE1', 'Artiste Test'),
      id3TextFrame('TALB', 'Album Test'),
      id3TextFrame('TLEN', '185000'),
      id3ApicFrame('image/jpeg', TINY_JPEG_BYTES),
    ]);
    const parsed = parseId3v2Tags(tag);
    expect(parsed.parsed).toBe(true);
    expect(parsed.title).toBe('Étoile filante');
    expect(parsed.artist).toBe('Artiste Test');
    expect(parsed.album).toBe('Album Test');
    expect(parsed.durationSeconds).toBeCloseTo(185, 5);
    expect(parsed.artworkDataUrl).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRv/Z');
  });

  it('lit ID3v2.3 (tailles non synchrones) et les encodages UTF-16 et ISO-8859-1', () => {
    const tag = buildId3v2Tag(
      [
        id3TextFrame('TIT2', 'Titre v23'),
        id3Utf16Frame('TPE1', 'Voix Ünicode'),
        id3Utf16Frame('TALB', 'Album BE', true),
      ],
      3,
    );
    const parsed = parseId3v2Tags(tag);
    expect(parsed.parsed).toBe(true);
    expect(parsed.title).toBe('Titre v23');
    expect(parsed.artist).toBe('Voix Ünicode');
    expect(parsed.album).toBe('Album BE');
  });

  it('décode un texte ISO-8859-1 et une description APIC encodée', () => {
    const tag = buildId3v2Tag([
      { id: 'TIT2', data: [0, 0x43, 0x61, 0x66, 0xe9] },
      id3ApicFrame('image/png', [0x89, 0x50, 0x4e, 0x47], { description: 'Cover' }),
    ]);
    const parsed = parseId3v2Tags(tag);
    expect(parsed.title).toBe('Café');
    expect(parsed.artworkDataUrl).toBe('data:image/png;base64,iVBORw==');
  });

  it('ignore une pochette au type non pris en charge et les données malformées', () => {
    const tag = buildId3v2Tag([
      id3ApicFrame('image/gif', [1, 2, 3]),
      id3TextFrame('TIT2', 'Titre conservé'),
    ]);
    const parsed = parseId3v2Tags(tag);
    expect(parsed.artworkDataUrl).toBeUndefined();
    expect(parsed.title).toBe('Titre conservé');

    expect(parseId3v2Tags(new Uint8Array()).parsed).toBe(false);
    expect(parseId3v2Tags(new Uint8Array(10)).parsed).toBe(false);
    const truncated = buildId3v2Tag([id3TextFrame('TIT2', 'Tronqué')]).slice(0, 14);
    expect(() => parseId3v2Tags(truncated)).not.toThrow();
  });
});

describe('parseWavMetadata et parseMusicMetadata', () => {
  it('lit le titre, l’artiste, l’album, la durée et la pochette ID3 d’un WAV', () => {
    const id3Tag = buildId3v2Tag([id3ApicFrame('image/jpeg', TINY_JPEG_BYTES)]);
    const wav = buildWavBytes({
      durationSeconds: 2.5,
      sampleRate: 8_000,
      title: 'Nuit Étoilée',
      artist: 'Artiste WAV',
      album: 'Album WAV',
      id3Tag,
    });
    const parsed = parseWavMetadata(wav);
    expect(parsed.parsed).toBe(true);
    expect(parsed.title).toBe('Nuit Étoilée');
    expect(parsed.artist).toBe('Artiste WAV');
    expect(parsed.album).toBe('Album WAV');
    expect(parsed.durationSeconds).toBeCloseTo(2.5, 3);
    expect(parsed.artworkDataUrl).toContain('data:image/jpeg;base64,');

    const metadata = parseMusicMetadata(toArrayBuffer(wav), 'fichier.wav');
    expect(metadata.title).toBe('Nuit Étoilée');
    expect(metadata.artist).toBe('Artiste WAV');
    expect(metadata.album).toBe('Album WAV');
    expect(metadata.durationSeconds).toBeCloseTo(2.5, 3);
    expect(metadata.artworkDataUrl).toContain('data:image/jpeg;base64,');
  });

  it('replie sur le nom du fichier sans tags et tolère un WAV tronqué', () => {
    const wav = buildWavBytes({ durationSeconds: 1, omitInfo: true });
    const metadata = parseMusicMetadata(toArrayBuffer(wav), 'Ma_piste.wav');
    expect(metadata.title).toBe('Ma piste');
    expect(metadata.artist).toBe('');
    expect(metadata.album).toBe('');
    expect(metadata.durationSeconds).toBeGreaterThan(0.9);
    expect(metadata.artworkDataUrl).toBeNull();

    const truncated = wav.slice(0, 20);
    expect(() => parseMusicMetadata(toArrayBuffer(truncated), 'tronque.wav')).not.toThrow();
    expect(parseMusicMetadata(toArrayBuffer(truncated), 'tronque.wav').title).toBe('tronque');
  });

  it('lit les tags ID3v2 en tête de MP3 et replie sur ID3v1 en fin de fichier', () => {
    const tag = buildId3v2Tag([
      id3TextFrame('TIT2', 'Titre MP3'),
      id3TextFrame('TPE1', 'Artiste MP3'),
      id3TextFrame('TALB', 'Album MP3'),
    ]);
    const mp3 = new Uint8Array(tag.length + 4);
    mp3.set(tag, 0);
    mp3.set([0xff, 0xfb, 0x90, 0x00], tag.length);
    const parsed = parseMusicMetadata(toArrayBuffer(mp3), 'inconnu.mp3');
    expect(parsed.title).toBe('Titre MP3');
    expect(parsed.artist).toBe('Artiste MP3');
    expect(parsed.album).toBe('Album MP3');
    expect(parsed.durationSeconds).toBe(0);

    const v1 = new Uint8Array(300);
    const tail = new Uint8Array(128);
    tail.set(utf8Bytes('TAG'), 0);
    tail.set(utf8Bytes('Titre ID3v1'), 3);
    tail.set(utf8Bytes('Artiste V1'), 33);
    tail.set(utf8Bytes('Album V1'), 63);
    v1.set(tail, v1.length - 128);
    const v1Parsed = parseMusicMetadata(toArrayBuffer(v1), 'morceau.mp3');
    expect(v1Parsed.title).toBe('Titre ID3v1');
    expect(v1Parsed.artist).toBe('Artiste V1');
    expect(v1Parsed.album).toBe('Album V1');
  });

  it('extrait les métadonnées d’un fichier et calcule une empreinte stable', async () => {
    const file = createTestFile(
      'test.wav',
      buildWavBytes({ title: 'Depuis fichier', durationSeconds: 1 }),
      'audio/wav',
      42,
    );
    const metadata = await extractMusicMetadata(file);
    expect(metadata.title).toBe('Depuis fichier');
    expect(metadata.durationSeconds).toBeCloseTo(1, 2);
    expect(createTrackFingerprint({ name: 'test.wav', size: 123, lastModified: 42 })).toBe(
      'test.wav::123::42',
    );
  });
});

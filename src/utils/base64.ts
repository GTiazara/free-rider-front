const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index];
    const hasB1 = index + 1 < bytes.length;
    const hasB2 = index + 2 < bytes.length;
    const b1 = hasB1 ? bytes[index + 1] : 0;
    const b2 = hasB2 ? bytes[index + 2] : 0;
    out += ALPHABET[b0 >> 2];
    out += ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += hasB1 ? ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    out += hasB2 ? ALPHABET[b2 & 0x3f] : '=';
  }
  return out;
}

export function base64ToBytes(input: string): Uint8Array {
  const cleaned = input.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const lookup = new Int16Array(128).fill(-1);
  for (let index = 0; index < ALPHABET.length; index += 1) {
    lookup[ALPHABET.charCodeAt(index)] = index;
  }
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let index = 0; index < cleaned.length; index += 1) {
    const code = cleaned.charCodeAt(index);
    if (code === 61) break; // '='
    const value = code < 128 ? lookup[code] : -1;
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const bytes = base64ToBytes(base64);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mimeType || 'application/octet-stream' });
}

export async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('Lecture binaire indisponible'));
      return;
    }
    try {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(reader.result);
        else reject(new Error('Lecture binaire impossible'));
      };
      reader.onerror = () => reject(reader.error ?? new Error('Lecture binaire impossible'));
      reader.readAsArrayBuffer(blob);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('Lecture binaire impossible'));
    }
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blobToArrayBuffer(blob);
  return bytesToBase64(new Uint8Array(buffer));
}

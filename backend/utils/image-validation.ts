import type { ImageFormat, MediaFormat } from '../models/types.js';

/** Check that the first bytes of a file match its type. Images and MP4 videos. */
export function hasValidImageSignature(format: MediaFormat, buffer: Buffer): boolean {
  if (format === 'mp4') {
    return buffer.length >= 12 &&
      buffer.subarray(4, 8).toString('ascii') === 'ftyp' &&
      ['isom','iso2','mp41','mp42','avc1','dash','M4V ','M4V','mp4v'].includes(buffer.subarray(8, 12).toString('ascii').trimEnd());
  }
  if (format === 'jpg' || format === 'jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (format === 'png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (format === 'webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function u16be(b: Buffer, o: number): number {
  return (b[o] << 8) | b[o + 1];
}
function u32be(b: Buffer, o: number): number {
  return (b[o] * 0x1000000 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3])) >>> 0;
}
function u24le(b: Buffer, o: number): number {
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
}
function u32le(b: Buffer, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/**
 * Read the true width and height from the image header bytes.
 * Returns null when the buffer is too short or the size cannot be found.
 * This works for files that PinFetch downloaded itself, so it can correct
 * a missing or wrong size from the browser.
 */
export function readImageDimensions(format: MediaFormat, buffer: Buffer): { width: number; height: number } | null {
  try {
    if (format === 'mp4') return readMp4Dimensions(buffer);
    if (format === 'png') {
      if (buffer.length < 24 || buffer.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
      const width = u32be(buffer, 16);
      const height = u32be(buffer, 20);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (format === 'webp') {
      if (buffer.length < 30 || buffer.subarray(0, 4).toString('ascii') !== 'RIFF') return null;
      const kind = buffer.subarray(12, 16).toString('ascii');
      if (kind === 'VP8X') {
        if (buffer.length < 30) return null;
        const width = u24le(buffer, 24) + 1;
        const height = u24le(buffer, 27) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (kind === 'VP8 ') {
        if (buffer.length < 30) return null;
        const width = u16le(buffer, 26) & 0x3fff;
        const height = u16le(buffer, 28) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (kind === 'VP8L') {
        if (buffer.length < 25) return null;
        const bits = u32le(buffer, 21);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >> 14) & 0x3fff) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      return null;
    }
    if (format === 'jpg' || format === 'jpeg') {
      if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
      let offset = 2;
      while (offset + 9 <= buffer.length) {
        if (buffer[offset] !== 0xff) return null;
        const marker = buffer[offset + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
          offset += 2;
          continue;
        }
        const segmentLength = u16be(buffer, offset + 2);
        if (segmentLength < 2) return null;
        if (JPEG_SOF_MARKERS.has(marker)) {
          if (offset + 9 > buffer.length) return null;
          const height = u16be(buffer, offset + 5);
          const width = u16be(buffer, offset + 7);
          return width > 0 && height > 0 ? { width, height } : null;
        }
        if (marker === 0xda) return null; // SOS: start of scan, no SOF found
        offset += 2 + segmentLength;
      }
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

function u16le(b: Buffer, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

/** Read MP4 width and height from the tkhd box. Returns null if not found. */
function readMp4Dimensions(buffer: Buffer): { width: number; height: number } | null {
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const size = u32be(buffer, offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (size < 8 || offset + size > buffer.length + 8) return null;
    if (type === 'moov') {
      let moovOffset = offset + 8;
      const moovEnd = Math.min(offset + size, buffer.length);
      while (moovOffset + 8 <= moovEnd) {
        const childSize = u32be(buffer, moovOffset);
        const childType = buffer.subarray(moovOffset + 4, moovOffset + 8).toString('ascii');
        if (childSize < 8) break;
        if (childType === 'trak') {
          const trakEnd = Math.min(moovOffset + childSize, buffer.length);
          let trakOffset = moovOffset + 8;
          while (trakOffset + 8 <= trakEnd) {
            const boxSize = u32be(buffer, trakOffset);
            const boxType = buffer.subarray(trakOffset + 4, trakOffset + 8).toString('ascii');
            if (boxSize < 8) break;
            if (boxType === 'tkhd') {
              const version = buffer[trakOffset + 8];
              const tkhdEnd = Math.min(trakOffset + boxSize, buffer.length);
              // Version 0: 4+4+4+4+4 = 20 bytes header after box header, then width/height at end-8.
              // Version 1: 4+8+8+4+4 = 28 bytes header after box header, then width/height at end-8.
              const dataStart = version === 1 ? trakOffset + 8 + 28 : trakOffset + 8 + 20;
              if (tkhdEnd - 8 >= dataStart && tkhdEnd - 8 + 8 <= buffer.length) {
                const wFixed = u32be(buffer, tkhdEnd - 8);
                const hFixed = u32be(buffer, tkhdEnd - 4);
                const width = Math.round(wFixed / 65536);
                const height = Math.round(hFixed / 65536);
                if (width > 0 && height > 0) return { width, height };
              }
              return null;
            }
            trakOffset += boxSize;
          }
        }
        moovOffset += childSize;
      }
      return null;
    }
    offset += size;
  }
  return null;
}

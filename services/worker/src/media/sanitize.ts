/**
 * Metadata stripping for accepted uploads.
 *
 * A phone photo carries far more than pixels: GPS coordinates, device serials,
 * capture timestamps, XMP history and comments. The plan is to keep only what a
 * browser needs to draw the image, so the sanitizer walks each container and
 * rebuilds it with an explicit allow-list:
 *
 *   JPEG  keep APP0 (JFIF), APP2 (ICC) and all structural segments; drop APP1
 *         (EXIF/XMP), APP3-APP15 (IPTC/Photoshop), COM, and anything after EOI
 *   PNG   keep IHDR, PLTE, IDAT, IEND, tRNS, gAMA, cHRM, sRGB, iCCP
 *   WebP  keep every chunk except EXIF and XMP, and clear those two VP8X flags
 *
 * The output is still validated by {@link probeImage} after sanitizing, so a
 * bug here surfaces as a rejected upload instead of a corrupt media object.
 */
import { ImageError, type ImageProbe, type ImageFormat } from './probe.js';

function invalid(message: string): ImageError {
  return new ImageError('UPLOAD_INVALID', message);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number);
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] as number) * 0x1000000 +
    (bytes[offset + 1] as number) * 0x10000 +
    (bytes[offset + 2] as number) * 0x100 +
    (bytes[offset + 3] as number)
  );
}

function u32le(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] as number) +
    (bytes[offset + 1] as number) * 0x100 +
    (bytes[offset + 2] as number) * 0x10000 +
    (bytes[offset + 3] as number) * 0x1000000
  );
}

function writeU32le(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

/** Index of the last `0xff 0xd9` pair, or -1. */
function lastEndOfImage(bytes: Uint8Array): number {
  for (let index = bytes.length - 2; index >= 0; index -= 1) {
    if (bytes[index] === 0xff && bytes[index + 1] === 0xd9) return index;
  }
  return -1;
}

/**
 * Rebuild a JPEG without metadata segments.
 *
 * Entropy-coded data after the first SOS is copied verbatim: it cannot contain
 * an unstuffed 0xff 0xd9, so the last EOI is unambiguous and everything after it
 * (trailers, appended payloads) is dropped.
 */
export function sanitizeJpeg(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw invalid('JPEG does not start with SOI');
  }

  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let scanStart = -1;

  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) throw invalid('JPEG marker structure is not valid');

    let markerOffset = offset + 1;
    let marker = bytes[markerOffset] as number;
    while (marker === 0xff) {
      markerOffset += 1;
      if (markerOffset >= bytes.length) throw invalid('JPEG ends inside a marker');
      marker = bytes[markerOffset] as number;
    }

    if (marker === 0xd9) {
      // EOI before any scan data: the file has no image.
      throw invalid('JPEG has no scan data');
    }
    if (marker === 0xda) {
      scanStart = markerOffset - 1;
      break;
    }
    // Standalone markers: SOI (never here), TEM and restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(bytes.subarray(markerOffset - 1, markerOffset + 1));
      offset = markerOffset + 1;
      continue;
    }

    if (markerOffset + 2 >= bytes.length) throw invalid('JPEG ends inside a segment header');
    const length = u16be(bytes, markerOffset + 1);
    if (length < 2 || markerOffset + 1 + length > bytes.length) {
      throw invalid('JPEG segment length is not valid');
    }
    const segmentStart = markerOffset - 1;
    const segmentEnd = markerOffset + 1 + length;
    const dropSegment =
      marker === 0xe1 || // APP1: EXIF / XMP
      marker === 0xfe || // COM
      (marker >= 0xe3 && marker <= 0xef); // APP3-APP15: IPTC, Photoshop, vendor data
    if (!dropSegment) kept.push(bytes.subarray(segmentStart, segmentEnd));
    offset = segmentEnd;
  }

  if (scanStart < 0) throw invalid('JPEG has no scan data');
  const eoi = lastEndOfImage(bytes);
  if (eoi < scanStart) throw invalid('JPEG has no end-of-image marker');
  kept.push(bytes.subarray(scanStart, eoi + 2));

  return concat(kept);
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** PNG chunks that only affect pixels, transparency, colour or ICC rendering. */
const PNG_KEEP_CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP']);

/** Rebuild a PNG from the allow-listed chunks, dropping text/EXIF/time chunks. */
export function sanitizePng(bytes: Uint8Array): Uint8Array {
  if (bytes.length < PNG_SIGNATURE.length) throw invalid('PNG is too short');
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) throw invalid('PNG signature is not valid');
  }

  const kept: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let offset = PNG_SIGNATURE.length;
  let sawIhdr = false;
  let sawIend = false;

  while (offset + 12 <= bytes.length) {
    const length = u32be(bytes, offset);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length) throw invalid('PNG chunk length runs past the end of the file');
    const type = String.fromCharCode(
      bytes[offset + 4] as number,
      bytes[offset + 5] as number,
      bytes[offset + 6] as number,
      bytes[offset + 7] as number,
    );
    if (type === 'IHDR') sawIhdr = true;
    if (PNG_KEEP_CHUNKS.has(type)) kept.push(bytes.subarray(offset, chunkEnd));
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
    offset = chunkEnd;
  }

  if (!sawIhdr) throw invalid('PNG has no IHDR chunk');
  if (!sawIend) throw invalid('PNG has no IEND chunk');
  return concat(kept);
}

/** WebP chunk payloads that carry metadata, not pixels. */
const WEBP_DROP_CHUNKS = new Set(['EXIF', 'XMP ']);

/** VP8X flag bits for EXIF (0x08) and XMP (0x04) metadata. */
const WEBP_METADATA_FLAGS = 0x0c;

/** Rebuild a WebP without EXIF/XMP chunks and with the matching VP8X flags cleared. */
export function sanitizeWebp(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12) throw invalid('WebP is too short');
  if (
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x45 ||
    bytes[10] !== 0x42 ||
    bytes[11] !== 0x50
  ) {
    throw invalid('WebP container header is not valid');
  }

  const riffEnd = Math.min(8 + u32le(bytes, 4), bytes.length);
  const chunks: Uint8Array[] = [];
  let offset = 12;

  while (offset + 8 <= riffEnd) {
    const type = String.fromCharCode(
      bytes[offset] as number,
      bytes[offset + 1] as number,
      bytes[offset + 2] as number,
      bytes[offset + 3] as number,
    );
    const size = u32le(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffEnd) throw invalid('WebP chunk length runs past the end of the file');
    const chunkEnd = dataEnd + (size % 2);

    if (!WEBP_DROP_CHUNKS.has(type)) {
      const chunk = bytes.slice(offset, Math.min(chunkEnd, bytes.length));
      if (type === 'VP8X' && size >= 1) {
        // The flags byte is the first payload byte; clear EXIF and XMP.
        chunk[8] = (chunk[8] as number) & ~WEBP_METADATA_FLAGS;
      }
      chunks.push(chunk);
    }
    offset = chunkEnd;
  }

  const body = concat(chunks);
  const output = new Uint8Array(12 + body.length);
  output.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  writeU32le(output, 4, 4 + body.length); // file size minus the RIFF header
  output.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
  output.set(body, 12);
  return output;
}

/** Strip metadata from an already-probed image, dispatching on its format. */
export function sanitizeImage(bytes: Uint8Array, probe: ImageProbe): Uint8Array {
  const format: ImageFormat = probe.format;
  switch (format) {
    case 'jpeg':
      return sanitizeJpeg(bytes);
    case 'png':
      return sanitizePng(bytes);
    case 'webp':
      return sanitizeWebp(bytes);
  }
}

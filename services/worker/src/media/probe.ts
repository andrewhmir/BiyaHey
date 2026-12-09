/**
 * Magic-byte sniffing and header-only dimension parsing for photo evidence.
 *
 * The upload rule is "never trust the filename or the declared content type":
 * the format is decided from the bytes, the dimensions are read from the
 * container headers, and anything that is not a supported image is rejected
 * before a byte reaches storage. This module deliberately does not decode pixels
 * (no image library exists in a Worker), but it does enforce the plan's limits:
 * at least 64 px on each side and at most 40 megapixels, which keeps a
 * decompression-bomb-shaped upload out of R2.
 */
export type ImageFormat = 'jpeg' | 'png' | 'webp';

/** The fixed content type served for each accepted format. */
export const IMAGE_MIME: Record<ImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** What the container headers say about an upload. */
export interface ImageProbe {
  format: ImageFormat;
  mime: string;
  width: number;
  height: number;
}

/** Minimum photo side, in pixels. */
export const MIN_IMAGE_SIDE = 64;
/** Maximum photo area, in pixels (40 MP). */
export const MAX_IMAGE_PIXELS = 40_000_000;

/** Machine code for a rejected photo; the route maps it to the API envelope. */
export type ImageErrorCode = 'UPLOAD_INVALID' | 'UNSUPPORTED_MEDIA';

/** A photo failed magic-byte, dimension or container validation. */
export class ImageError extends Error {
  readonly code: ImageErrorCode;

  constructor(code: ImageErrorCode, message: string) {
    super(message);
    this.name = 'ImageError';
    this.code = code;
  }
}

function invalid(message: string): ImageError {
  return new ImageError('UPLOAD_INVALID', message);
}

function unsupported(message: string): ImageError {
  return new ImageError('UNSUPPORTED_MEDIA', message);
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((value, index) => bytes[index] === value);
}

function isWebpContainer(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && // "RIFF"
    bytes[8] === 0x57 && // "WEBP"
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number);
}

function u16le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8);
}

function u24le(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] as number) |
    ((bytes[offset + 1] as number) << 8) |
    ((bytes[offset + 2] as number) << 16)
  );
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

/** `true` when this JPEG marker starts a Start-Of-Frame segment. */
function isStartOfFrame(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

/** Read width/height from the first SOF segment of a baseline or progressive JPEG. */
function jpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) throw invalid('JPEG marker structure is not valid');

    let markerOffset = offset + 1;
    let marker = bytes[markerOffset] as number;
    // A marker may be preceded by any number of 0xff fill bytes.
    while (marker === 0xff) {
      markerOffset += 1;
      if (markerOffset >= bytes.length) throw invalid('JPEG ends inside a marker');
      marker = bytes[markerOffset] as number;
    }

    // Standalone markers carry no length field.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset = markerOffset + 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      throw invalid('JPEG has no frame header before the scan data');
    }

    if (markerOffset + 2 >= bytes.length) throw invalid('JPEG ends inside a segment header');
    const length = u16be(bytes, markerOffset + 1);
    if (length < 2 || markerOffset + 1 + length > bytes.length) {
      throw invalid('JPEG segment length is not valid');
    }
    if (isStartOfFrame(marker)) {
      if (length < 7) throw invalid('JPEG frame header is too short');
      const height = u16be(bytes, markerOffset + 4);
      const width = u16be(bytes, markerOffset + 6);
      return { width, height };
    }
    offset = markerOffset + 1 + length;
  }
  throw invalid('JPEG has no frame header');
}

/** Read width/height from the IHDR chunk of a PNG. */
function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!startsWith(bytes, signature)) throw invalid('PNG signature is not valid');
  if (bytes.length < 24) throw invalid('PNG is too short to contain an IHDR chunk');
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
    throw invalid('PNG does not start with an IHDR chunk');
  }
  const ihdrLength = u32be(bytes, 8);
  if (ihdrLength !== 13) throw invalid('PNG IHDR chunk has an unexpected length');
  return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
}

/**
 * Read width/height from a WebP container.
 *
 * Extended WebP files carry the canvas size in VP8X; simple lossy files in the
 * VP8 frame header and lossless files in the VP8L bitstream header.
 */
function webpDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (!isWebpContainer(bytes)) throw invalid('WebP container header is not valid');
  const riffEnd = Math.min(8 + u32le(bytes, 4), bytes.length);
  let offset = 12;
  let found: { width: number; height: number } | undefined;
  let sawVp8x = false;

  while (offset + 8 <= riffEnd) {
    const fourCc = String.fromCharCode(
      bytes[offset] as number,
      bytes[offset + 1] as number,
      bytes[offset + 2] as number,
      bytes[offset + 3] as number,
    );
    const size = u32le(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffEnd) throw invalid('WebP chunk length runs past the end of the file');

    if (fourCc === 'VP8X') {
      if (size < 10) throw invalid('WebP VP8X chunk is too short');
      sawVp8x = true;
      found = {
        width: u24le(bytes, dataStart + 4) + 1,
        height: u24le(bytes, dataStart + 7) + 1,
      };
    } else if (fourCc === 'VP8 ' && found === undefined && !sawVp8x) {
      if (size < 10) throw invalid('WebP VP8 chunk is too short');
      // Frame start code 0x9d 0x01 0x2a marks a key frame; dimensions follow.
      if (bytes[dataStart + 3] !== 0x9d || bytes[dataStart + 4] !== 0x01 || bytes[dataStart + 5] !== 0x2a) {
        throw invalid('WebP VP8 frame is not a key frame');
      }
      found = {
        width: u16le(bytes, dataStart + 6) & 0x3fff,
        height: u16le(bytes, dataStart + 8) & 0x3fff,
      };
    } else if (fourCc === 'VP8L' && found === undefined && !sawVp8x) {
      if (size < 5) throw invalid('WebP VP8L chunk is too short');
      if (bytes[dataStart] !== 0x2f) throw invalid('WebP VP8L signature is not valid');
      const bits = u32le(bytes, dataStart + 1);
      found = {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }

    // Chunks are padded to an even number of bytes.
    offset = dataStart + size + (size % 2);
  }

  if (found === undefined) throw invalid('WebP has no image header');
  return found;
}

/** Enforce the plan's per-image limits on a parsed dimension pair. */
export function assertImageDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw invalid('Image dimensions are not valid');
  }
  if (width < MIN_IMAGE_SIDE || height < MIN_IMAGE_SIDE) {
    throw invalid(`Image must be at least ${MIN_IMAGE_SIDE} pixels on each side`);
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw invalid('Image exceeds the 40 megapixel limit');
  }
}

/**
 * Identify an image from its bytes and read its dimensions.
 *
 * @throws {ImageError} `UNSUPPORTED_MEDIA` when the bytes are not JPEG/PNG/WebP,
 *   `UPLOAD_INVALID` when the container is malformed or fails the size limits.
 */
export function probeImage(bytes: Uint8Array): ImageProbe {
  let format: ImageFormat;
  let dimensions: { width: number; height: number };

  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    format = 'jpeg';
    dimensions = jpegDimensions(bytes);
  } else if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) {
    format = 'png';
    dimensions = pngDimensions(bytes);
  } else if (isWebpContainer(bytes)) {
    format = 'webp';
    dimensions = webpDimensions(bytes);
  } else {
    throw unsupported('Only JPEG, PNG and WebP photos are accepted');
  }

  assertImageDimensions(dimensions.width, dimensions.height);
  return {
    format,
    mime: IMAGE_MIME[format],
    width: dimensions.width,
    height: dimensions.height,
  };
}

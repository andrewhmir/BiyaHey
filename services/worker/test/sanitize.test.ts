/**
 * Unit tests for photo validation and metadata stripping.
 *
 * The fixtures are real decodable images with metadata injected at the
 * container level (JPEG APP1/COM, PNG tEXt, WebP EXIF/XMP chunks), so these
 * tests assert the sanitizer's allow-list behaviour directly: metadata markers
 * are gone, structural chunks survive, and the output still passes
 * {@link probeImage}.
 */
import { describe, expect, it } from 'vitest';
import {
  ImageError,
  MAX_IMAGE_PIXELS,
  MIN_IMAGE_SIDE,
  probeImage,
} from '../src/media/probe.js';
import {
  sanitizeImage,
  sanitizeJpeg,
  sanitizePng,
  sanitizeWebp,
} from '../src/media/sanitize.js';
import {
  FIXTURE_HEIGHT,
  FIXTURE_WIDTH,
  headerOnlyPng,
  jpegImage,
  jpegWithCommentAndTrailing,
  jpegWithExif,
  notAnImage,
  parsePngChunks,
  parseWebpChunks,
  pngImage,
  pngWithTextChunk,
  webpImage,
  webpWithExifChunks,
} from './helpers/imageFixtures.js';

const decoder = new TextDecoder();

function text(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** Index of a byte sequence, for binary container checks. */
function indexOfBytes(haystack: Uint8Array, needle: readonly number[]): number {
  for (let index = 0; index + needle.length <= haystack.length; index += 1) {
    if (needle.every((value, offset) => haystack[index + offset] === value)) return index;
  }
  return -1;
}

/** Run a callback expected to throw an {@link ImageError}. */
function captureImageError(run: () => unknown): ImageError {
  try {
    run();
  } catch (error) {
    if (error instanceof ImageError) return error;
    throw error;
  }
  throw new Error('expected an ImageError');
}

describe('probeImage', () => {
  it('detects JPEG, PNG and WebP and reads non-square dimensions', () => {
    expect(probeImage(jpegImage())).toEqual({
      format: 'jpeg',
      mime: 'image/jpeg',
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
    });
    expect(probeImage(pngImage())).toEqual({
      format: 'png',
      mime: 'image/png',
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
    });
    expect(probeImage(webpImage())).toEqual({
      format: 'webp',
      mime: 'image/webp',
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
    });
  });

  it('reads WebP dimensions from an extended (VP8X) container', () => {
    expect(probeImage(webpWithExifChunks())).toMatchObject({
      format: 'webp',
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
    });
  });

  it('rejects a non-image with UNSUPPORTED_MEDIA', () => {
    const error = captureImageError(() => probeImage(notAnImage()));
    expect(error.code).toBe('UNSUPPORTED_MEDIA');
  });

  it('rejects a truncated or malformed JPEG with UPLOAD_INVALID', () => {
    const truncated = jpegImage().slice(0, 30);
    expect(captureImageError(() => probeImage(truncated)).code).toBe('UPLOAD_INVALID');
  });

  it('rejects an image smaller than the minimum side', () => {
    const error = captureImageError(() => probeImage(headerOnlyPng(MIN_IMAGE_SIDE - 1, 100)));
    expect(error.code).toBe('UPLOAD_INVALID');
    expect(error.message).toContain('64');

    // The boundary itself is accepted.
    expect(probeImage(headerOnlyPng(MIN_IMAGE_SIDE, MIN_IMAGE_SIDE))).toMatchObject({
      width: MIN_IMAGE_SIDE,
      height: MIN_IMAGE_SIDE,
    });
  });

  it('rejects an image over the 40 megapixel limit before any decode', () => {
    // 8000 x 5001 = 40,008,000 pixels: just over the cap, tiny fixture bytes.
    expect(8000 * 5001).toBeGreaterThan(MAX_IMAGE_PIXELS);
    const error = captureImageError(() => probeImage(headerOnlyPng(8000, 5001)));
    expect(error.code).toBe('UPLOAD_INVALID');
    expect(error.message).toContain('megapixel');

    expect(probeImage(headerOnlyPng(8000, 5000))).toMatchObject({ width: 8000, height: 5000 });
  });
});

describe('sanitizeJpeg', () => {
  it('drops the EXIF/GPS APP1 segment while keeping the image decodable', () => {
    const input = jpegWithExif();
    expect(text(input)).toContain('GPSLatitude');

    const output = sanitizeJpeg(input);
    const decoded = text(output);

    expect(decoded).not.toContain('GPSLatitude');
    expect(decoded).not.toContain('GPSLongitude');
    expect(decoded).not.toContain('Exif');
    expect(output[0]).toBe(0xff);
    expect(output[1]).toBe(0xd8);
    expect(output[output.length - 2]).toBe(0xff);
    expect(output[output.length - 1]).toBe(0xd9);
    // JFIF APP0 is structural and must survive.
    expect(indexOfBytes(output, [0xff, 0xe0])).toBeGreaterThan(-1);
    expect(probeImage(output)).toMatchObject({
      format: 'jpeg',
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
    });
  });

  it('drops COM segments and trailing bytes after EOI', () => {
    const output = sanitizeJpeg(jpegWithCommentAndTrailing());
    const decoded = text(output);
    expect(decoded).not.toContain('hidden comment');
    expect(decoded).not.toContain('TRAILING-PAYLOAD');
    expect(output.subarray(-2)).toEqual(new Uint8Array([0xff, 0xd9]));
    expect(probeImage(output)).toMatchObject({ format: 'jpeg' });
  });

  it('is idempotent', () => {
    const once = sanitizeJpeg(jpegWithExif());
    const twice = sanitizeJpeg(once);
    expect(twice).toEqual(once);
  });
});

describe('sanitizePng', () => {
  it('drops tEXt metadata chunks while keeping IHDR/IDAT/IEND decodable', () => {
    const input = pngWithTextChunk();
    expect(parsePngChunks(input).map((chunk) => chunk.type)).toEqual([
      'IHDR',
      'tEXt',
      'IDAT',
      'IEND',
    ]);

    const output = sanitizePng(input);
    expect(parsePngChunks(output).map((chunk) => chunk.type)).toEqual([
      'IHDR',
      'IDAT',
      'IEND',
    ]);
    expect(text(output)).not.toContain('GPSLatitude');
    expect(probeImage(output)).toMatchObject({
      format: 'png',
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
    });
  });

  it('is idempotent', () => {
    const once = sanitizePng(pngWithTextChunk());
    expect(sanitizePng(once)).toEqual(once);
  });
});

describe('sanitizeWebp', () => {
  it('drops EXIF/XMP chunks and clears their VP8X flags', () => {
    const input = webpWithExifChunks();
    const inputChunks = parseWebpChunks(input);
    expect(inputChunks.map((chunk) => chunk.type)).toContain('EXIF');
    expect(inputChunks.map((chunk) => chunk.type)).toContain('XMP ');

    const output = sanitizeWebp(input);
    const decoded = text(output);
    expect(decoded).not.toContain('GPSLatitude');
    expect(decoded).not.toContain('x:xmpmeta');

    const outputChunks = parseWebpChunks(output);
    const types = outputChunks.map((chunk) => chunk.type);
    expect(types).toEqual(['VP8X', 'VP8 ']);
    const vp8x = outputChunks.find((chunk) => chunk.type === 'VP8X');
    if (vp8x === undefined) throw new Error('VP8X missing after sanitize');
    expect((vp8x.data[0] as number) & 0x0c).toBe(0);

    // The RIFF size field must match the rebuilt file exactly.
    const riffSize =
      (output[4] as number) +
      (output[5] as number) * 0x100 +
      (output[6] as number) * 0x10000 +
      (output[7] as number) * 0x1000000;
    expect(riffSize).toBe(output.length - 8);
    expect(probeImage(output)).toMatchObject({
      format: 'webp',
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
    });
  });

  it('leaves a simple WebP without metadata unchanged', () => {
    const input = webpImage();
    expect(sanitizeWebp(input)).toEqual(input);
  });

  it('is idempotent', () => {
    const once = sanitizeWebp(webpWithExifChunks());
    expect(sanitizeWebp(once)).toEqual(once);
  });
});

describe('sanitizeImage', () => {
  it('dispatches on the probed format', () => {
    const jpeg = jpegWithExif();
    expect(sanitizeImage(jpeg, probeImage(jpeg))).toEqual(sanitizeJpeg(jpeg));

    const png = pngWithTextChunk();
    expect(sanitizeImage(png, probeImage(png))).toEqual(sanitizePng(png));

    const webp = webpWithExifChunks();
    expect(sanitizeImage(webp, probeImage(webp))).toEqual(sanitizeWebp(webp));
  });
});

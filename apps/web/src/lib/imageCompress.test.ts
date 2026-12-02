/** Unit tests for the pure half of the evidence-photo pipeline. */
import { describe, expect, it } from 'vitest';
import {
  ACCEPTED_PHOTO_TYPES,
  IMAGE_ERROR_KEYS,
  JPEG_QUALITY,
  MAX_EDGE,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  MIN_PHOTO_SIDE,
  compressionPlan,
  fitDimensions,
  formatMegabytes,
  isAcceptedPhotoType,
  photoAcceptAttribute,
  photoFileName,
  validateCandidate,
} from './imageCompress';

describe('fitDimensions', () => {
  it('downscales the long edge of a landscape phone photo', () => {
    expect(fitDimensions(4000, 3000)).toEqual({ width: 1600, height: 1200, scale: 0.4 });
  });

  it('downscales a portrait photo by its height', () => {
    expect(fitDimensions(3000, 4000)).toEqual({ width: 1200, height: 1600, scale: 0.4 });
  });

  it('never upscales a small image', () => {
    expect(fitDimensions(300, 200)).toEqual({ width: 300, height: 200, scale: 1 });
  });

  it('honours a custom edge and never returns a zero side', () => {
    expect(fitDimensions(1000, 4000, 800)).toEqual({ width: 200, height: 800, scale: 0.2 });
    expect(fitDimensions(1, 5000, 1000)).toEqual({ width: 1, height: 1000, scale: 0.2 });
  });

  it('treats invalid dimensions as empty', () => {
    expect(fitDimensions(0, 100)).toEqual({ width: 0, height: 0, scale: 0 });
    expect(fitDimensions(Number.NaN, 100)).toEqual({ width: 0, height: 0, scale: 0 });
  });
});

describe('compressionPlan', () => {
  it('always targets JPEG at the documented quality', () => {
    const plan = compressionPlan(4000, 3000);
    expect(plan).toMatchObject({ width: 1600, height: 1200, quality: JPEG_QUALITY, mime: 'image/jpeg' });
  });

  it('is configurable for tests and future tuning', () => {
    expect(compressionPlan(4000, 3000, { maxEdge: 800, quality: 0.5 })).toMatchObject({
      width: 800,
      height: 600,
      quality: 0.5,
    });
  });
});

describe('validateCandidate', () => {
  const valid = { type: 'image/jpeg', size: 1_000_000 };

  it('accepts the three image types the Worker accepts', () => {
    for (const type of ACCEPTED_PHOTO_TYPES) {
      expect(validateCandidate({ ...valid, type })).toBeNull();
    }
    expect(isAcceptedPhotoType('IMAGE/PNG')).toBe(true);
  });

  it('rejects spoofed types and empty files', () => {
    expect(validateCandidate({ ...valid, type: 'image/heic' })).toBe('type');
    expect(validateCandidate({ ...valid, type: 'application/pdf' })).toBe('type');
    expect(validateCandidate({ type: 'image/jpeg', size: 0 })).toBe('empty');
  });

  it('rejects a file over the per-file cap', () => {
    expect(validateCandidate({ type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 })).toBe('size');
    expect(validateCandidate({ type: 'image/jpeg', size: MAX_PHOTO_BYTES })).toBeNull();
  });

  it('exposes the accept attribute and every error copy key', () => {
    expect(photoAcceptAttribute()).toBe('image/jpeg,image/png,image/webp');
    for (const key of Object.values(IMAGE_ERROR_KEYS)) expect(key.startsWith('photo.error.')).toBe(true);
  });
});

describe('upload constants and names', () => {
  it('keeps the documented evidence limits', () => {
    expect(MAX_PHOTOS).toBe(5);
    expect(MAX_EDGE).toBe(1600);
    expect(MIN_PHOTO_SIDE).toBe(64);
    expect(MAX_PHOTO_BYTES).toBe(8 * 1024 * 1024);
  });

  it('builds a safe upload filename', () => {
    expect(photoFileName('Route photo 1.HEIC', 0)).toBe('Route-photo-1-1.jpg');
    expect(photoFileName('../../etc/passwd', 1)).toBe('etc-passwd-2.jpg');
    expect(photoFileName('', 2)).toBe('evidence-3.jpg');
  });

  it('formats megabytes for the size hint', () => {
    expect(formatMegabytes(3.4 * 1024 * 1024)).toBe('3.4');
    expect(formatMegabytes(0)).toBe('0.0');
  });
});

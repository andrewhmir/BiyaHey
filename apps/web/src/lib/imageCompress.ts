/**
 * The evidence-photo pipeline: validate a picked file, downscale it to at most
 * 1600 px on the long edge, and re-encode it as JPEG at ~0.82 quality.
 *
 * Re-encoding through a canvas is what strips EXIF/GPS and other metadata
 * client-side: the pixels are copied, the original bytes are never uploaded
 * (the Worker still validates and sanitizes, because the client can lie).
 *
 * The planning and validation helpers are pure and unit-tested in Node; only
 * `compressImage` touches the browser canvas API.
 */

/** Long edge of the client-compressed photo. */
export const MAX_EDGE = 1600;
/** JPEG quality for the re-encode; evidence text stays readable. */
export const JPEG_QUALITY = 0.82;
/** The Worker accepts 1–5 photos per submission. */
export const MAX_PHOTOS = 5;
/** Per-file cap enforced by the Worker (and checked here first). */
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
/** 40 MP sanity cap, mirroring the Worker's decompression-bomb guard. */
export const MAX_PHOTO_PIXELS = 40_000_000;
/** Smallest useful side length; smaller is a thumbnail, not evidence. */
export const MIN_PHOTO_SIDE = 64;

/** The image types a browser may hand us; anything else is not evidence. */
export const ACCEPTED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** A validation failure kind the uploader localises. */
export type ImageErrorCode =
  | 'type'
  | 'size'
  | 'empty'
  | 'tooSmall'
  | 'tooLarge'
  | 'decode'
  | 'encode';

/** Copy key per failure kind; the component never hardcodes a message. */
export const IMAGE_ERROR_KEYS: Record<ImageErrorCode, string> = {
  type: 'photo.error.type',
  size: 'photo.error.size',
  empty: 'photo.error.empty',
  tooSmall: 'photo.error.tooSmall',
  tooLarge: 'photo.error.tooLarge',
  decode: 'photo.error.decode',
  encode: 'photo.error.encode',
};

/** A rejected or undecodable image, carrying the code the UI localises. */
export class ImagePipelineError extends Error {
  readonly code: ImageErrorCode;

  constructor(code: ImageErrorCode, message = code) {
    super(message);
    this.name = 'ImagePipelineError';
    this.code = code;
  }
}

/** The parts of a picked `File` validation needs. */
export interface ImageCandidate {
  type: string;
  size: number;
  name?: string;
}

/** Pixel dimensions. */
export interface Dimensions {
  width: number;
  height: number;
}

/** True when the declared mime type is one of the accepted image types. */
export function isAcceptedPhotoType(type: string): boolean {
  return (ACCEPTED_PHOTO_TYPES as readonly string[]).includes(type.toLowerCase());
}

/** The `accept` attribute for the file input. */
export function photoAcceptAttribute(): string {
  return ACCEPTED_PHOTO_TYPES.join(',');
}

/**
 * Validate a picked file before decoding it.
 *
 * Size/type checks run in the browser before any expensive decode; a HEIC photo
 * (common on iPhones) fails `type` rather than uploading bytes the Worker would
 * reject with `UNSUPPORTED_MEDIA`.
 */
export function validateCandidate(candidate: ImageCandidate): ImageErrorCode | null {
  if (!isAcceptedPhotoType(candidate.type)) return 'type';
  if (candidate.size === 0) return 'empty';
  if (candidate.size > MAX_PHOTO_BYTES) return 'size';
  return null;
}

/**
 * Fit an image inside `maxEdge` without upscaling.
 *
 * `scale` is the multiplier applied to both sides; a 4000×3000 phone photo
 * becomes 1600×1200, a 300×200 image stays 300×200. Rounds to whole pixels and
 * never returns a zero side.
 */
export function fitDimensions(
  width: number,
  height: number,
  maxEdge: number = MAX_EDGE,
): Dimensions & { scale: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0, scale: 0 };
  }
  const longest = Math.max(width, height);
  const scale = Math.min(1, maxEdge / longest);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

/** The full compression contract for one decoded image. */
export interface CompressionPlan extends Dimensions {
  quality: number;
  mime: 'image/jpeg';
  scale: number;
}

/** Plan the resize/encode for one decoded image; pure and unit-tested. */
export function compressionPlan(
  width: number,
  height: number,
  options: { maxEdge?: number; quality?: number } = {},
): CompressionPlan {
  const fitted = fitDimensions(width, height, options.maxEdge ?? MAX_EDGE);
  return {
    width: fitted.width,
    height: fitted.height,
    scale: fitted.scale,
    quality: options.quality ?? JPEG_QUALITY,
    mime: 'image/jpeg',
  };
}

/** A conservative, filesystem-safe filename for the upload part. */
export function photoFileName(originalName: string, index: number): string {
  const base = originalName
    .replace(/\.[^./\\]*$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const prefix = base.length > 0 ? base : 'evidence';
  return `${prefix}-${index + 1}.jpg`;
}

/** Whole megabytes, one decimal, for a "3.4 MB" hint. */
export function formatMegabytes(bytes: number): string {
  return (Math.max(0, bytes) / (1024 * 1024)).toFixed(1);
}

/** The result handed to the uploader. */
export interface CompressedPhoto {
  blob: Blob;
  /** Compressed dimensions, i.e. what the evidence actually shows. */
  width: number;
  height: number;
  /** Dimensions before compression, for the "resized" hint. */
  original: Dimensions;
  originalBytes: number;
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).then((bitmap) => ({
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    }));
  }
  const url = URL.createObjectURL(file);
  return new Promise<DecodedImage>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve({
        source: image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        close: () => URL.revokeObjectURL(url),
      });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new ImagePipelineError('decode'));
    };
    image.src = url;
  });
}

async function encodeJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number,
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (context === null) throw new ImagePipelineError('encode');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
    return canvas.convertToBlob({ type: 'image/jpeg', quality });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new ImagePipelineError('encode');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  );
  if (blob === null) throw new ImagePipelineError('encode');
  return blob;
}

/**
 * Run the full pipeline on one picked file.
 *
 * @throws {ImagePipelineError} for a type/size/decode failure, so the uploader
 *   can localise the reason instead of showing a generic error.
 */
export async function compressImage(
  file: File,
  options: { maxEdge?: number; quality?: number } = {},
): Promise<CompressedPhoto> {
  const invalid = validateCandidate(file);
  if (invalid !== null) throw new ImagePipelineError(invalid);

  let decoded: DecodedImage;
  try {
    decoded = await decodeImage(file);
  } catch (error) {
    if (error instanceof ImagePipelineError) throw error;
    throw new ImagePipelineError('decode');
  }

  try {
    const pixels = decoded.width * decoded.height;
    if (decoded.width < MIN_PHOTO_SIDE || decoded.height < MIN_PHOTO_SIDE) {
      throw new ImagePipelineError('tooSmall');
    }
    if (pixels > MAX_PHOTO_PIXELS) throw new ImagePipelineError('tooLarge');

    const plan = compressionPlan(decoded.width, decoded.height, options);
    const blob = await encodeJpeg(decoded.source, plan.width, plan.height, plan.quality);
    if (blob.size > MAX_PHOTO_BYTES) throw new ImagePipelineError('size');
    return {
      blob,
      width: plan.width,
      height: plan.height,
      original: { width: decoded.width, height: decoded.height },
      originalBytes: file.size,
    };
  } finally {
    decoded.close();
  }
}

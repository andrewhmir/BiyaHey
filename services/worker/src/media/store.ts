/**
 * Photo storage: sanitize → hash → R2 → D1.
 *
 * The bytes live in the `MEDIA` R2 bucket under
 * `media/<submissionId>/<photoId>.<ext>`; D1's `submission_photos` table is the
 * index moderators query. A photo is private until its submission is approved:
 * nothing exposes the R2 key except {@link readPhotoBytes}, which the public
 * media route (approved only) and the admin stream (task 6) share.
 *
 * Duplicate handling: an identical sanitized image already attached to the same
 * submission is a duplicate and is rejected. The same bytes attached to a
 * different submission are stored normally; `photos_sha_idx` lets moderators see
 * the cross-submission match when reviewing abuse.
 */
import type { Env } from '../env.js';
import { ApiError } from '../errors.js';
import { findPhotoBySha, insertPhoto, type PhotoRow } from '../db/photos.js';
import type { ImageFormat, ImageProbe } from './probe.js';

/** Maximum photos on one submission. */
export const MAX_PHOTOS_PER_SUBMISSION = 5;
/** Maximum bytes for one photo (8 MiB). */
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
/** Maximum bytes across all photos of one submission (40 MiB). */
export const MAX_SUBMISSION_PHOTO_BYTES = 40 * 1024 * 1024;

const FORMAT_EXTENSION: Record<ImageFormat, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
};

/** The `MEDIA` bucket, or the documented 503 when the binding is absent. */
export function requireMedia(env: Env): R2Bucket {
  if (!env.MEDIA) {
    throw new ApiError(
      503,
      'SERVICE_NOT_READY',
      'Photo storage is not configured on this deployment',
    );
  }
  return env.MEDIA;
}

/** R2 key for one photo. `media/<submissionId>/<photoId>.<ext>`. */
export function mediaKey(
  submissionId: string,
  photoId: string,
  format: ImageFormat,
): string {
  return `media/${submissionId}/${photoId}.${FORMAT_EXTENSION[format]}`;
}

/** A fresh opaque photo id (`ph-<16 hex>`). */
export function newPhotoId(): string {
  return `ph-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

/** Lowercase hex SHA-256 of arbitrary bytes. */
export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const copy = bytes.slice();
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer as ArrayBuffer);
  let hex = '';
  for (const byte of new Uint8Array(digest)) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/** A validated, sanitized upload ready to store. */
export interface PreparedPhoto {
  probe: ImageProbe;
  sanitized: Uint8Array;
  sha256: string;
}

/** A stored photo, as the upload route reports it. */
export interface StoredPhoto {
  id: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  position: number;
}

/** Hash one sanitized image and package it with its probed metadata. */
export async function preparePhoto(
  sanitized: Uint8Array,
  probe: ImageProbe,
): Promise<PreparedPhoto> {
  return { probe, sanitized, sha256: await sha256HexBytes(sanitized) };
}

/**
 * Write one prepared photo to R2 and index it in D1.
 *
 * The R2 object is written first; if the D1 insert fails the object is deleted
 * again so a storage failure cannot leave an unreferenced photo behind.
 */
export async function storePreparedPhoto(
  env: Env,
  db: D1Database,
  input: {
    submissionId: string;
    position: number;
    prepared: PreparedPhoto;
    createdAt: string;
  },
): Promise<StoredPhoto> {
  const media = requireMedia(env);

  const duplicate = await findPhotoBySha(db, input.submissionId, input.prepared.sha256);
  if (duplicate !== null) {
    throw new ApiError(
      400,
      'UPLOAD_INVALID',
      'That photo is already attached to this submission',
    );
  }

  const photoId = newPhotoId();
  const key = mediaKey(input.submissionId, photoId, input.prepared.probe.format);

  await media.put(key, input.prepared.sanitized, {
    httpMetadata: { contentType: input.prepared.probe.mime },
  });

  try {
    await insertPhoto(db, {
      id: photoId,
      submissionId: input.submissionId,
      r2Key: key,
      sha256: input.prepared.sha256,
      mime: input.prepared.probe.mime,
      bytes: input.prepared.sanitized.length,
      width: input.prepared.probe.width,
      height: input.prepared.probe.height,
      position: input.position,
      createdAt: input.createdAt,
    });
  } catch (error) {
    await media.delete(key).catch(() => undefined);
    throw error;
  }

  return {
    id: photoId,
    width: input.prepared.probe.width,
    height: input.prepared.probe.height,
    bytes: input.prepared.sanitized.length,
    mime: input.prepared.probe.mime,
    position: input.position,
  };
}

/**
 * Read photo bytes from R2.
 *
 * Shared with the admin photo stream (task 6). The caller decides who may read;
 * this helper only resolves the stored object and supports an optional R2 range.
 */
export async function readPhotoBytes(
  env: Env,
  photo: PhotoRow,
  options?: R2GetOptions,
): Promise<R2ObjectBody | null> {
  const media = requireMedia(env);
  return media.get(photo.r2_key, options);
}

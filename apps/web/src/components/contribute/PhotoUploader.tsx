/**
 * Evidence photo picker: 1–5 files, client-compressed before upload.
 *
 * The component owns everything that happens before the network — file
 * validation, canvas compression (which strips EXIF/GPS), previews and removal —
 * and hands `PreparedPhoto`s to the send step, which owns the API call and its
 * progress. Keeping the upload out of this component lets the send step report
 * per-photo progress and still keep the submission when one photo fails.
 */
import { Camera, ImageOff, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useCopy } from '../../i18n';
import {
  IMAGE_ERROR_KEYS,
  MAX_EDGE,
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  MIN_PHOTO_SIDE,
  ImagePipelineError,
  compressImage,
  formatMegabytes,
  photoAcceptAttribute,
  validateCandidate,
  type Dimensions,
} from '../../lib/imageCompress';

/** A browser-side photo that is compressed and ready to upload. */
export interface PreparedPhoto {
  id: string;
  name: string;
  blob: Blob;
  /** Object URL for the preview; owned and revoked by this component. */
  previewUrl: string;
  width: number;
  height: number;
  original: Dimensions;
  originalBytes: number;
}

export interface PhotoUploaderProps {
  photos: readonly PreparedPhoto[];
  onAdd: (photo: PreparedPhoto) => void;
  onRemove: (id: string) => void;
  disabled?: boolean;
}

interface LocalError {
  key: string;
  vars: Record<string, string | number>;
}

let fallbackId = 0;
function photoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackId += 1;
  return `photo-${Date.now()}-${fallbackId}`;
}

/** A labelled, mobile-first evidence picker with previews and a live status. */
export function PhotoUploader({ photos, onAdd, onRemove, disabled = false }: PhotoUploaderProps) {
  const { t } = useCopy();
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<LocalError | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');
  const photosRef = useRef<readonly PreparedPhoto[]>(photos);
  photosRef.current = photos;

  // Preview object URLs are owned here; leaving the step must not leak them.
  useEffect(
    () => () => {
      for (const photo of photosRef.current) URL.revokeObjectURL(photo.previewUrl);
    },
    [],
  );

  const full = photos.length >= MAX_PHOTOS;
  const remaining = MAX_PHOTOS - photos.length;

  function fail(err: unknown): void {
    const code = err instanceof ImagePipelineError ? err.code : 'decode';
    setError({ key: IMAGE_ERROR_KEYS[code], vars: { size: formatMegabytes(MAX_PHOTO_BYTES), side: MIN_PHOTO_SIDE } });
  }

  async function process(fileList: FileList | null): Promise<void> {
    if (fileList === null || disabled) return;
    const files = Array.from(fileList);
    setError(null);
    if (files.length > remaining) {
      setError({ key: 'photo.full', vars: { max: MAX_PHOTOS } });
    }

    for (const file of files.slice(0, remaining)) {
      const invalid = validateCandidate(file);
      if (invalid !== null) {
        fail(new ImagePipelineError(invalid));
        continue;
      }
      setBusy(file.name);
      setAnnouncement(t('photo.compressing', { name: file.name }));
      try {
        const compressed = await compressImage(file);
        onAdd({
          id: photoId(),
          name: file.name,
          blob: compressed.blob,
          previewUrl: URL.createObjectURL(compressed.blob),
          width: compressed.width,
          height: compressed.height,
          original: compressed.original,
          originalBytes: compressed.originalBytes,
        });
        setAnnouncement(
          t('photo.count', { count: photos.length + 1, max: MAX_PHOTOS }),
        );
      } catch (err) {
        fail(err);
      } finally {
        setBusy(null);
      }
    }

    if (input.current !== null) input.current.value = '';
  }

  function remove(photo: PreparedPhoto): void {
    URL.revokeObjectURL(photo.previewUrl);
    onRemove(photo.id);
    setAnnouncement(t('photo.count', { count: photos.length - 1, max: MAX_PHOTOS }));
    if (error?.key === 'photo.full') setError(null);
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <label htmlFor="contribute-photos" className="text-sm font-medium text-ink">
          {t('photo.add')}
        </label>
        <p id="contribute-photos-hint" className="mt-0.5 text-xs leading-relaxed text-ink-faint">
          {t('photo.hint', { count: MAX_PHOTOS, edge: MAX_EDGE })}
        </p>
        <input
          ref={input}
          id="contribute-photos"
          type="file"
          accept={photoAcceptAttribute()}
          multiple
          disabled={disabled || full}
          aria-describedby="contribute-photos-hint"
          onChange={(event) => void process(event.currentTarget.files)}
          className="mt-2 block min-h-12 w-full cursor-pointer rounded-md border border-line-strong bg-white px-3 py-2 text-sm text-ink-soft file:mr-3 file:min-h-9 file:rounded-md file:border-0 file:bg-brand file:px-3 file:text-sm file:font-semibold file:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-60"
        />
        <p className="mt-1 text-xs leading-relaxed text-ink-faint">
          {t('photo.sizeLimit', { size: formatMegabytes(MAX_PHOTO_BYTES) })}
        </p>
      </div>

      <p className="text-xs font-medium text-ink-soft">
        {t('photo.count', { count: photos.length, max: MAX_PHOTOS })}
      </p>

      <p role="status" aria-live="polite" className="min-h-5 text-xs text-ink-soft">
        {busy !== null ? t('photo.compressing', { name: busy }) : announcement}
      </p>

      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2">
          {photos.map((photo, index) => (
            <li key={photo.id} className="relative">
              <img
                src={photo.previewUrl}
                alt={t('photo.previewAlt', { index: index + 1 })}
                width={photo.width}
                height={photo.height}
                className="aspect-square w-full rounded-md border border-line object-cover"
              />
              <button
                type="button"
                onClick={() => remove(photo)}
                aria-label={t('photo.remove', { name: photo.name })}
                className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-md bg-ink/70 text-white hover:bg-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
              <p className="mt-1 truncate text-[11px] leading-tight text-ink-faint">
                {t('photo.resizeNote', {
                  width: photo.width,
                  height: photo.height,
                  originalWidth: photo.original.width,
                  originalHeight: photo.original.height,
                })}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 rounded-md border border-dashed border-line-strong px-3 py-4 text-xs text-ink-faint">
          <ImageOff aria-hidden="true" className="size-4 shrink-0" />
          {t('photo.emptyHint')}
        </p>
      )}

      {error !== null ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {t(error.key, error.vars)}
        </p>
      ) : null}

      {full ? <p className="text-xs text-ink-faint">{t('photo.full', { max: MAX_PHOTOS })}</p> : null}

      <p className="flex items-center gap-1.5 text-xs text-ink-faint">
        <Camera aria-hidden="true" className="size-3.5" />
        {t('submit.reviewNote')}
      </p>
    </div>
  );
}

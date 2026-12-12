import { ZoomIn } from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  calculateTransformGeometry,
  resolveEffectivePreset,
  shouldPassthrough,
} from '../../core/aspectMath';
import type {
  AspectPreset,
  BatchExportConfig,
  ItemGroup,
  PhotoAsset,
} from '../../core/types';
import { createPreviewObjectUrl, thumbnailPool } from '../../services/thumbnailPool';
import { useBatchStore } from '../../store/useBatchStore';

interface AspectPreviewProps {
  group: ItemGroup;
  photo: PhotoAsset | null;
  exportConfig: BatchExportConfig;
  onZoom: (photoId: string) => void;
}

const pillClass =
  'inline-flex items-center rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700';

/** Human-readable badge for the effective export transform. */
function describePreset(preset: AspectPreset, passthrough: boolean): string {
  if (preset === 'original') {
    return passthrough ? 'Original · Passthrough' : 'Original · Rotated';
  }
  if (preset === '1:1') return '1:1 Square · Zero-Crop Pad';
  return '3:4 Portrait · Zero-Crop Pad';
}

/**
 * Live zero-crop preview for the selected photo (spec 02 §2 Step 3.4).
 *
 * The white frame is sized to the exact `canvasW / canvasH` ratio from the pure
 * geometry engine. At 90°/270° the untransformed image's width/height are
 * swapped inside a centered flex box so the rotated bounding box still fits the
 * white frame without clipping.
 */
export function AspectPreview({ group, photo, exportConfig, onZoom }: AspectPreviewProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!photo) {
      setImageUrl(null);
      return;
    }

    const cached = thumbnailPool.getCached(photo.id);
    if (cached) {
      setImageUrl(cached.url);
      return;
    }

    let cancelled = false;
    let preview: { url: string; revoke: () => void } | null = null;
    setImageUrl(null);

    // A queued thumbnail request is shared by every consumer of the photo, so
    // another component unmounting (the item grid) can cancel it and reject
    // this promise even though the preview still needs the image. Treat that
    // cancellation as transient and retry; only a real generation failure
    // should fall back to a full-resolution ObjectURL. Retrying is bounded so
    // a permanently failing thumbnail cannot loop forever.
    const MAX_CANCEL_RETRIES = 3;
    const load = (attempt: number): void => {
      void thumbnailPool.requestThumbnail(photo.id, 'high').then(
        (entry) => {
          if (cancelled) return;
          setImageUrl(entry.url);
          const store = useBatchStore.getState();
          const current = store.photosById[photo.id];
          if (current && current.naturalWidth === null) {
            store.updatePhotoDimensions(photo.id, entry.naturalWidth, entry.naturalHeight);
          }
        },
        (caught: unknown) => {
          if (cancelled) return;
          const message = caught instanceof Error ? caught.message : String(caught);
          if (attempt < MAX_CANCEL_RETRIES && /cancel/i.test(message)) {
            load(attempt + 1);
            return;
          }
          // Thumbnail generation failed: fall back to a temporary HD ObjectURL.
          preview = createPreviewObjectUrl(photo.id);
          if (preview) setImageUrl(preview.url);
        },
      );
    };
    load(0);

    return () => {
      cancelled = true;
      preview?.revoke();
    };
  }, [photo?.id]);

  const preset: AspectPreset = photo
    ? resolveEffectivePreset(group, photo.id, exportConfig)
    : exportConfig.defaultAspect;
  const rotation = photo?.rotation ?? 0;
  const passthrough = photo ? shouldPassthrough(preset, rotation) : true;

  const rawW = photo?.naturalWidth ?? 1200;
  const rawH = photo?.naturalHeight ?? 900;
  const geometry = calculateTransformGeometry({
    rawW,
    rawH,
    rotation,
    effectivePreset: preset,
    maxEdge: exportConfig.maxEdgePx,
  });

  const isSideways = rotation === 90 || rotation === 270;
  const boxW = isSideways ? geometry.drawH : geometry.drawW;
  const boxH = isSideways ? geometry.drawW : geometry.drawH;
  const imageWidthPct = (boxW / geometry.canvasW) * 100;
  const imageHeightPct = (boxH / geometry.canvasH) * 100;
  const canvasRatio = geometry.canvasW / geometry.canvasH;

  const targetLabel =
    photo && photo.id === group.coverPhotoId ? 'Cover #01' : 'Selected Photo';
  const showOutputSize = photo !== null && photo.naturalWidth !== null;

  return (
    <section className="flex h-full min-h-0 w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={pillClass}>{targetLabel}</span>
        <span className={`${pillClass} border-blue-200 bg-blue-50 text-blue-800`}>
          {describePreset(preset, passthrough)}
        </span>
        {showOutputSize && (
          <span className={`${pillClass} font-mono tabular-nums`}>
            {geometry.canvasW} × {geometry.canvasH}px
          </span>
        )}
        {photo && (
          <button
            type="button"
            onClick={() => onZoom(photo.id)}
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            Zoom (Z)
          </button>
        )}
      </div>

      {photo === null ? (
        <div className="flex min-h-[240px] flex-1 items-center justify-center rounded-lg border border-dashed border-neutral-300 bg-neutral-50">
          <p className="text-sm font-medium text-neutral-500">No photo selected</p>
        </div>
      ) : (
        <div
          className="relative flex h-full min-h-[240px] w-full flex-1 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100 p-3"
          style={{ containerType: 'size' }}
        >
          <div
            className="relative flex items-center justify-center overflow-hidden rounded-md border border-neutral-300 shadow-sm"
            style={{
              width: `min(100cqw, calc(100cqh * ${canvasRatio}))`,
              aspectRatio: `${geometry.canvasW} / ${geometry.canvasH}`,
              backgroundColor: '#FFFFFF',
            }}
          >
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={photo.originalName}
                draggable={false}
                className="block max-w-none max-h-none shrink-0 select-none"
                style={{
                  width: `${imageWidthPct}%`,
                  height: `${imageHeightPct}%`,
                  objectFit: 'fill',
                  transform: `rotate(${rotation}deg)`,
                }}
              />
            ) : (
              <span className="text-xs font-medium text-neutral-400">Loading preview…</span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

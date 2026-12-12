import { Maximize2, RotateCcw, RotateCw, ZoomIn } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type {
  AspectPreset,
  AspectScope,
  BatchExportConfig,
  ItemGroup,
  PhotoAsset,
} from '../../core/types';
import { createPreviewObjectUrl } from '../../services/thumbnailPool';
import { useBatchStore } from '../../store/useBatchStore';

interface MarkerInspectorProps {
  group: ItemGroup;
  markerPhoto: PhotoAsset | null;
  exportConfig: BatchExportConfig;
  onZoomMarker: (photoId: string) => void;
}

const ASPECT_OPTIONS: ReadonlyArray<{ value: AspectPreset; label: string }> = [
  { value: 'original', label: 'Original' },
  { value: '1:1', label: '1:1 Square' },
  { value: '3:4', label: '3:4 Portrait' },
];

const ASPECT_SCOPE_OPTIONS: ReadonlyArray<{ value: AspectScope; label: string }> = [
  { value: 'all', label: 'All Item Photos' },
  { value: 'cover-only', label: 'Cover Photo Only' },
];

const aspectLabel = (preset: AspectPreset): string =>
  preset === 'original' ? 'Original' : preset === '1:1' ? '1:1 Square' : '3:4 Portrait';

const scopeLabel = (scope: AspectScope): string =>
  scope === 'all' ? 'All Item Photos' : 'Cover Photo Only';

/** Wraps any rotation delta into `0..270` for the view-only rotate buttons. */
function normalizeViewRotation(value: number): number {
  return ((value % 360) + 360) % 360;
}

/**
 * Step 3 right column (spec 02 §2 Step 3): a pinned HD marker reference with
 * temporary view rotation/zoom plus per-item aspect padding overrides.
 *
 * The temporary rotation/zoom never touch batch state; the HD ObjectURL is
 * revoked immediately when the marker changes or the panel unmounts.
 */
export function MarkerInspector({
  group,
  markerPhoto,
  exportConfig,
  onZoomMarker,
}: MarkerInspectorProps) {
  const setGroupAspectOverride = useBatchStore((state) => state.setGroupAspectOverride);

  const [viewRotation, setViewRotation] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [previewState, setPreviewState] = useState<{
    photoId: string;
    url: string;
  } | null>(null);

  // Never render a previous marker's URL during the transition frame: the URL is
  // only used when it belongs to the marker currently on screen.
  const previewUrl =
    markerPhoto && previewState?.photoId === markerPhoto.id ? previewState.url : null;

  const zoomAreaRef = useRef<HTMLDivElement | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);

  // Reset the local reading view whenever a different marker is shown.
  useEffect(() => {
    setViewRotation(0);
    setZoom(1);
  }, [markerPhoto?.id]);

  // On-demand HD preview. The URL is revoked 250ms after the marker changes or
  // the panel unmounts: revoking synchronously can race Chromium's async <img>
  // decoder still opening the blob during rapid Enter navigation, which surfaces
  // as `net::ERR_FILE_NOT_FOUND`. Deferring guarantees every URL is released
  // within 250ms without ever revoking a blob that is still being decoded.
  useEffect(() => {
    if (!markerPhoto) {
      setPreviewState(null);
      return;
    }
    const preview = createPreviewObjectUrl(markerPhoto.id);
    setPreviewState(
      preview ? { photoId: markerPhoto.id, url: preview.url } : null,
    );
    return () => {
      // React reuses the same <img> node across marker changes, so detach its
      // source before revoking the blob.
      const image = previewImgRef.current;
      if (image) image.removeAttribute('src');
      window.setTimeout(() => preview?.revoke(), 250);
    };
  }, [markerPhoto?.id]);

  // Mouse-wheel zoom needs a non-passive listener so it can prevent page scroll.
  useEffect(() => {
    const node = zoomAreaRef.current;
    if (!node) return;
    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault();
      setZoom((current) => Math.min(3, Math.max(1, current - event.deltaY * 0.002)));
    };
    node.addEventListener('wheel', handleWheel, { passive: false });
    return () => node.removeEventListener('wheel', handleWheel);
  }, [markerPhoto?.id]);

  const selectedAspect = group.aspectOverride ?? exportConfig.defaultAspect;
  const selectedScope = group.aspectScopeOverride ?? exportConfig.defaultAspectScope;

  const inheritedParts: string[] = [];
  if (group.aspectOverride === null) inheritedParts.push(aspectLabel(exportConfig.defaultAspect));
  if (group.aspectScopeOverride === null) {
    inheritedParts.push(scopeLabel(exportConfig.defaultAspectScope));
  }

  const hasOverride =
    group.aspectOverride !== null || group.aspectScopeOverride !== null;

  const zoomLabel = Number.isInteger(zoom) ? `${zoom}x` : `${zoom.toFixed(1)}x`;

  const toggleZoom = (): void => {
    setZoom((current) => (current === 1 ? 2 : 1));
  };

  return (
    <aside className="flex min-h-0 w-[320px] shrink-0 flex-col overflow-y-auto border-l border-neutral-200 bg-white">
      <section className="shrink-0 space-y-2 border-b border-neutral-200 p-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Marker Reference
        </h2>

        {markerPhoto ? (
          <>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                title="Rotate View -90°"
                aria-label="Rotate View -90°"
                onClick={() => setViewRotation((current) => normalizeViewRotation(current - 90))}
                className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                -90°
              </button>
              <button
                type="button"
                title="Rotate View +90°"
                aria-label="Rotate View +90°"
                onClick={() => setViewRotation((current) => normalizeViewRotation(current + 90))}
                className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                +90°
              </button>
              <button
                type="button"
                aria-pressed={zoom !== 1}
                title="Toggle 1x / 2x zoom"
                onClick={toggleZoom}
                className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                {zoomLabel}
              </button>
              <button
                type="button"
                onClick={() => onZoomMarker(markerPhoto.id)}
                className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                Zoom (V)
              </button>
            </div>

            <div
              ref={zoomAreaRef}
              className="flex h-56 items-center justify-center overflow-hidden rounded-md border border-neutral-200 bg-neutral-100"
            >
              {previewUrl ? (
                <img
                  ref={previewImgRef}
                  src={previewUrl}
                  alt={`Marker reference: ${markerPhoto.originalName}`}
                  draggable={false}
                  onClick={toggleZoom}
                  className="max-h-full max-w-full cursor-zoom-in select-none object-contain"
                  style={{
                    transform: `rotate(${viewRotation}deg) scale(${zoom})`,
                    transition: 'transform 120ms ease-out',
                  }}
                />
              ) : (
                <span className="text-xs font-medium text-neutral-500">
                  Preview unavailable
                </span>
              )}
            </div>

            <p className="text-[11px] text-neutral-500">
              Click the image to toggle 1x / 2x. Scroll to zoom smoothly between 1x and
              3x.
            </p>
          </>
        ) : (
          <div className="rounded-md border border-dashed border-neutral-300 bg-neutral-50 px-3 py-4">
            <p className="text-sm font-medium text-neutral-700">
              No marker photo attached to this item.
            </p>
            <p className="mt-1 text-[11px] text-neutral-500">
              Mark a separator photo in Step 2 to pin a reference here.
            </p>
          </div>
        )}
      </section>

      <section className="shrink-0 space-y-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Item Aspect Padding
          </h2>
          {hasOverride && (
            <button
              type="button"
              onClick={() => setGroupAspectOverride(group.id, null, null)}
              className="rounded-md border border-neutral-300 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
            >
              Reset to Default
            </button>
          )}
        </div>

        {inheritedParts.length > 0 && (
          <p className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-[11px] font-medium text-neutral-600">
            Inheriting batch default: {inheritedParts.join(' · ')}
          </p>
        )}

        <fieldset>
          <legend className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            Aspect
          </legend>
          <div className="mt-1 space-y-0.5">
            {ASPECT_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm text-neutral-700 hover:bg-neutral-50"
              >
                <input
                  type="radio"
                  name={`item-aspect-${group.id}`}
                  value={option.value}
                  checked={selectedAspect === option.value}
                  onChange={() =>
                    setGroupAspectOverride(group.id, option.value, group.aspectScopeOverride)
                  }
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            Apply To
          </legend>
          <div className="mt-1 space-y-0.5">
            {ASPECT_SCOPE_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm text-neutral-700 hover:bg-neutral-50"
              >
                <input
                  type="radio"
                  name={`item-aspect-scope-${group.id}`}
                  value={option.value}
                  checked={selectedScope === option.value}
                  onChange={() =>
                    setGroupAspectOverride(group.id, group.aspectOverride, option.value)
                  }
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>
      </section>
    </aside>
  );
}

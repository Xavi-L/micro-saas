/**
 * Integration tests for the sequential ZIP export pipeline.
 *
 * The real `fflate` stream/unzip implementation is exercised end-to-end: a
 * deterministic mock source registry and a lightweight `transformPhoto` stub feed
 * `exportBatchToZip`, then the produced archive is unpacked with `unzipSync` and the
 * photo files are reconciled 1:1 against the generated CSV payloads.
 */
import { describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';

import { shouldPassthrough } from '../../src/core/aspectMath';
import type {
  AspectPreset,
  BatchExportConfig,
  ItemGroup,
  PhotoAsset,
  RotationDeg,
} from '../../src/core/types';
import type {
  TransformPhotoInput,
  TransformPhotoOutput,
} from '../../src/services/imageTransform';
import {
  ExportAbortError,
  exportBatchToZip,
  type ExportProgressInfo,
} from '../../src/services/zipExporter';

const ROOT = 'packsku_20261212_2045';
const NOW = new Date(2026, 11, 12, 20, 45);

const EXPORT_CONFIG: BatchExportConfig = {
  defaultAspect: 'original',
  defaultAspectScope: 'all',
  maxEdgePx: 2048,
  jpegQuality: 0.92,
  padBackgroundHex: '#FFFFFF',
};

const MANIFEST_HEADER =
  'item_index,sku,sku_folder,photo_count,cover_file,ordered_files,excluded_marker_file,discarded_files,aspect_preset,aspect_scope';
const PHOTO_MAPPING_HEADER =
  'sku,sku_folder,position,is_cover,output_path,original_filename,rotation_deg,aspect_applied,passthrough';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function makePhoto(id: string, overrides: Partial<Omit<PhotoAsset, 'id'>> = {}): PhotoAsset {
  return {
    id,
    originalName: `${id}.jpg`,
    relativePath: `${id}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: 1024,
    lastModifiedMs: 0,
    exifCapturedAtMs: null,
    exifOrientation: 1,
    naturalWidth: 4000,
    naturalHeight: 3000,
    role: 'active',
    rotation: 0,
    ...overrides,
  };
}

function makeGroup(
  id: string,
  sku: string,
  photoIds: string[],
  overrides: Partial<Omit<ItemGroup, 'id' | 'sku' | 'photoIds'>> = {},
): ItemGroup {
  return {
    id,
    sku,
    photoIds,
    markerPhotoId: null,
    coverPhotoId: photoIds[0] ?? null,
    aspectOverride: null,
    aspectScopeOverride: null,
    ...overrides,
  };
}

function sourceText(photoId: string): string {
  return `SOURCE:${photoId}`;
}

function sourceBytes(photoId: string): Uint8Array {
  return encoder.encode(sourceText(photoId));
}

function encodeTransformed(
  photoId: string,
  rotation: RotationDeg,
  preset: AspectPreset,
): Uint8Array {
  return encoder.encode(`ENCODED:${sourceText(photoId)}:${rotation}:${preset}`);
}

/** Builds a registry of distinct, deterministic source blobs keyed by photo id. */
function buildBlobRegistry(photos: PhotoAsset[]): Record<string, Blob> {
  const registry: Record<string, Blob> = {};
  for (const photo of photos) {
    const bytes = sourceBytes(photo.id);
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    registry[photo.id] = new Blob([buffer], { type: photo.mimeType });
  }
  return registry;
}

/**
 * Deterministic transform stub: passthrough reproduces the raw source bytes, while
 * any transform returns tagged JPEG bytes derived from the source text.
 */
function createTransformStub(): ReturnType<typeof vi.fn> {
  return vi.fn(async (input: TransformPhotoInput): Promise<TransformPhotoOutput> => {
    if (shouldPassthrough(input.effectivePreset, input.rotation)) {
      return {
        bytes: new Uint8Array(await input.blob.arrayBuffer()),
        passthrough: true,
        width: null,
        height: null,
      };
    }
    const source = decoder.decode(new Uint8Array(await input.blob.arrayBuffer()));
    const photoId = source.replace(/^SOURCE:/, '');
    return {
      bytes: encodeTransformed(photoId, input.rotation, input.effectivePreset),
      passthrough: false,
      width: 1536,
      height: 2048,
    };
  });
}

function toPhotoMap(photos: PhotoAsset[]): Record<string, PhotoAsset> {
  const map: Record<string, PhotoAsset> = {};
  for (const photo of photos) map[photo.id] = photo;
  return map;
}

/** Multi-SKU batch covering passthrough, rotation, aspect padding and exclusions. */
function buildMainBatch(): {
  photosById: Record<string, PhotoAsset>;
  groups: ItemGroup[];
  blobs: Record<string, Blob>;
} {
  const photos: PhotoAsset[] = [
    // Item 1: unrotated JPEG passthrough + unrotated PNG passthrough, marker, discard.
    makePhoto('i1-a1', { originalName: 'i1-a1.jpg', mimeType: 'image/jpeg' }),
    makePhoto('i1-a2', { originalName: 'i1-a2.png', mimeType: 'image/png' }),
    makePhoto('i1-m', { originalName: 'i1-marker.jpg', role: 'marker' }),
    makePhoto('i1-d', { originalName: 'i1-discard.jpg', role: 'discarded' }),

    // Item 2: sanitized SKU, 3:4 cover-only; cover PNG re-encoded, second JPEG passes.
    makePhoto('i2-cover', { originalName: 'i2-cover.png', mimeType: 'image/png' }),
    makePhoto('i2-second', { originalName: 'i2-second.jpg', mimeType: 'image/jpeg' }),
    makePhoto('i2-m', { originalName: 'i2-marker.jpg', role: 'marker' }),

    // Item 3: cover is photo #2; photo #1 is rotated 90 and re-encoded.
    makePhoto('i3-p1', { originalName: 'i3-p1.jpg', mimeType: 'image/jpeg', rotation: 90 }),
    makePhoto('i3-p2', { originalName: 'i3-p2.jpg', mimeType: 'image/jpeg' }),
    makePhoto('i3-m', { originalName: 'i3-marker.jpg', role: 'marker' }),
  ];

  const groups: ItemGroup[] = [
    makeGroup('g1', 'UK-101', ['i1-a1', 'i1-a2', 'i1-d'], {
      markerPhotoId: 'i1-m',
      coverPhotoId: 'i1-a1',
    }),
    makeGroup('g2', 'UK / 102', ['i2-cover', 'i2-second'], {
      markerPhotoId: 'i2-m',
      coverPhotoId: 'i2-cover',
      aspectOverride: '3:4',
      aspectScopeOverride: 'cover-only',
    }),
    makeGroup('g3', 'UK-103', ['i3-p1', 'i3-p2'], {
      markerPhotoId: 'i3-m',
      coverPhotoId: 'i3-p2',
    }),
  ];

  return { photosById: toPhotoMap(photos), groups, blobs: buildBlobRegistry(photos) };
}

describe('exportBatchToZip', () => {
  it('builds an archive whose photo entries reconcile 1:1 with both CSV payloads', async () => {
    const { photosById, groups, blobs } = buildMainBatch();
    const transformPhoto = createTransformStub();
    const progress: ExportProgressInfo[] = [];

    const result = await exportBatchToZip({
      state: { photosById, groups, exportConfig: EXPORT_CONFIG },
      getBlob: (photoId) => blobs[photoId],
      transformPhoto,
      now: NOW,
      onProgress: (info) => progress.push({ ...info }),
    });

    expect(result.rootFolder).toBe(ROOT);
    expect(result.fileName).toBe(`${ROOT}.zip`);
    expect(result.itemCount).toBe(3);
    expect(result.exportedPhotoCount).toBe(6);

    const zipBytes = new Uint8Array(await result.blob.arrayBuffer());
    const entries = unzipSync(zipBytes);
    const entryPaths = Object.keys(entries).sort();

    const expectedPaths = [
      `${ROOT}/manifest.csv`,
      `${ROOT}/photo_mapping.csv`,
      `${ROOT}/UK-101/UK-101_01.jpg`,
      `${ROOT}/UK-101/UK-101_02.png`,
      `${ROOT}/UK_-_102/UK_-_102_01.jpg`,
      `${ROOT}/UK_-_102/UK_-_102_02.jpg`,
      `${ROOT}/UK-103/UK-103_01.jpg`,
      `${ROOT}/UK-103/UK-103_02.jpg`,
    ].sort();
    expect(entryPaths).toEqual(expectedPaths);

    // Passthrough entries are byte-identical to their source blobs.
    expect(Array.from(entries[`${ROOT}/UK-101/UK-101_01.jpg`])).toEqual(
      Array.from(sourceBytes('i1-a1')),
    );
    expect(Array.from(entries[`${ROOT}/UK-101/UK-101_02.png`])).toEqual(
      Array.from(sourceBytes('i1-a2')),
    );
    expect(Array.from(entries[`${ROOT}/UK_-_102/UK_-_102_02.jpg`])).toEqual(
      Array.from(sourceBytes('i2-second')),
    );
    // Item 3 cover (photo #2) is exported at position 01 and passes through.
    expect(Array.from(entries[`${ROOT}/UK-103/UK-103_01.jpg`])).toEqual(
      Array.from(sourceBytes('i3-p2')),
    );

    // Transformed entries carry the deterministic re-encoded bytes.
    expect(Array.from(entries[`${ROOT}/UK_-_102/UK_-_102_01.jpg`])).toEqual(
      Array.from(encodeTransformed('i2-cover', 0, '3:4')),
    );
    expect(Array.from(entries[`${ROOT}/UK-103/UK-103_02.jpg`])).toEqual(
      Array.from(encodeTransformed('i3-p1', 90, 'original')),
    );

    // Exactly six images; markers and discarded photos never enter the archive.
    const imagePaths = entryPaths.filter(
      (path) => path.endsWith('.jpg') || path.endsWith('.png'),
    );
    expect(imagePaths).toHaveLength(6);
    for (const excluded of ['i1-marker.jpg', 'i2-marker.jpg', 'i3-marker.jpg', 'i1-discard.jpg']) {
      expect(imagePaths.some((path) => path.includes(excluded))).toBe(false);
    }

    // Frozen CSV headers, row counts, and raw payload identity into the archive.
    const manifestCsv = strFromU8(entries[`${ROOT}/manifest.csv`]);
    const mappingCsv = strFromU8(entries[`${ROOT}/photo_mapping.csv`]);
    expect(manifestCsv).toBe(result.manifestCsv);
    expect(mappingCsv).toBe(result.photoMappingCsv);

    const manifestLines = manifestCsv.split('\r\n');
    const mappingLines = mappingCsv.split('\r\n');
    expect(manifestLines[0]).toBe(MANIFEST_HEADER);
    expect(manifestLines.slice(1)).toHaveLength(3);
    expect(mappingLines[0]).toBe(PHOTO_MAPPING_HEADER);
    expect(mappingLines.slice(1)).toHaveLength(6);

    const manifestRows = manifestLines.slice(1).map((line) => line.split(','));
    for (const row of manifestRows) {
      const coverFile = row[4];
      expect(entries[`${ROOT}/${coverFile}`]).toBeDefined();
      const orderedFiles = row[5].split(' | ').filter((path) => path !== '');
      for (const orderedPath of orderedFiles) {
        expect(entries[`${ROOT}/${orderedPath}`]).toBeDefined();
      }
    }

    const mappingRows = mappingLines.slice(1).map((line) => line.split(','));
    for (const row of mappingRows) {
      expect(entries[`${ROOT}/${row[4]}`]).toBeDefined();
    }

    // 1:1 reconciliation: archived images equal the photo_mapping output_path set.
    const mappedOutputPaths = mappingRows.map((row) => row[4]).sort();
    const archivedImagePaths = imagePaths.map((path) => path.slice(ROOT.length + 1)).sort();
    expect(archivedImagePaths).toEqual(mappedOutputPaths);

    // Spot-check the mapping flags for the key export paths.
    const mappingByPath = new Map(mappingRows.map((row) => [row[4], row]));
    expect(mappingByPath.get('UK-103/UK-103_01.jpg')).toEqual([
      'UK-103',
      'UK-103',
      '1',
      'true',
      'UK-103/UK-103_01.jpg',
      'i3-p2.jpg',
      '0',
      'original',
      'true',
    ]);
    expect(mappingByPath.get('UK-103/UK-103_02.jpg')).toEqual([
      'UK-103',
      'UK-103',
      '2',
      'false',
      'UK-103/UK-103_02.jpg',
      'i3-p1.jpg',
      '90',
      'original',
      'false',
    ]);
    expect(mappingByPath.get('UK_-_102/UK_-_102_01.jpg')).toEqual([
      'UK / 102',
      'UK_-_102',
      '1',
      'true',
      'UK_-_102/UK_-_102_01.jpg',
      'i2-cover.png',
      '0',
      '3:4',
      'false',
    ]);
    expect(mappingByPath.get('UK_-_102/UK_-_102_02.jpg')).toEqual([
      'UK / 102',
      'UK_-_102',
      '2',
      'false',
      'UK_-_102/UK_-_102_02.jpg',
      'i2-second.jpg',
      '0',
      'original',
      'true',
    ]);

    // Progress is monotonic across photos, then csv, then finalizing.
    const photoProgress = progress.filter((info) => info.phase === 'photos');
    expect(photoProgress.map((info) => info.processedPhotos)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(photoProgress.every((info) => info.totalPhotos === 6)).toBe(true);
    expect(progress.map((info) => info.phase)).toEqual([
      'photos',
      'photos',
      'photos',
      'photos',
      'photos',
      'photos',
      'csv',
      'finalizing',
    ]);
  });
});

describe('exportBatchToZip integrity gate', () => {
  function run(state: {
    photosById: Record<string, PhotoAsset>;
    groups: ItemGroup[];
  }): Promise<unknown> {
    return exportBatchToZip({
      state: { ...state, exportConfig: EXPORT_CONFIG },
      now: NOW,
    });
  }

  it('rejects an empty SKU before touching any photo data', async () => {
    const photos = [makePhoto('p1')];
    await expect(
      run({
        photosById: toPhotoMap(photos),
        groups: [makeGroup('g', '', ['p1'], { coverPhotoId: 'p1' })],
      }),
    ).rejects.toThrow(/Export blocked by integrity issues: .*EMPTY_SKU/);
  });

  it('rejects duplicate SKUs', async () => {
    const photos = [makePhoto('p1'), makePhoto('p2')];
    await expect(
      run({
        photosById: toPhotoMap(photos),
        groups: [
          makeGroup('g1', 'DUP', ['p1'], { coverPhotoId: 'p1' }),
          makeGroup('g2', 'DUP', ['p2'], { coverPhotoId: 'p2' }),
        ],
      }),
    ).rejects.toThrow(/Export blocked by integrity issues: .*DUPLICATE_SKU/);
  });

  it('rejects an empty group', async () => {
    const photos = [makePhoto('p1')];
    await expect(
      run({
        photosById: toPhotoMap(photos),
        groups: [
          makeGroup('g1', 'OK', ['p1'], { coverPhotoId: 'p1' }),
          makeGroup('g2', 'EMPTY', [], { coverPhotoId: null }),
        ],
      }),
    ).rejects.toThrow(/Export blocked by integrity issues: .*EMPTY_GROUP/);
  });
});

describe('exportBatchToZip cancellation', () => {
  it('rejects immediately when the signal is already aborted', async () => {
    const photos = [makePhoto('p1')];
    const controller = new AbortController();
    controller.abort();

    await expect(
      exportBatchToZip({
        state: {
          photosById: toPhotoMap(photos),
          groups: [makeGroup('g', 'ABORT', ['p1'], { coverPhotoId: 'p1' })],
          exportConfig: EXPORT_CONFIG,
        },
        getBlob: (photoId) => buildBlobRegistry(photos)[photoId],
        now: NOW,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(ExportAbortError);
  });

  it('stops after photo 2 and never transforms the remaining photos', async () => {
    const photos = [makePhoto('a'), makePhoto('b'), makePhoto('c')];
    const blobs = buildBlobRegistry(photos);
    const transformPhoto = createTransformStub();
    const controller = new AbortController();

    await expect(
      exportBatchToZip({
        state: {
          photosById: toPhotoMap(photos),
          groups: [makeGroup('g', 'ABORT3', ['a', 'b', 'c'], { coverPhotoId: 'a' })],
          exportConfig: EXPORT_CONFIG,
        },
        getBlob: (photoId) => blobs[photoId],
        transformPhoto,
        now: NOW,
        signal: controller.signal,
        onProgress: (info) => {
          if (info.phase === 'photos' && info.processedPhotos === 2) {
            controller.abort();
          }
        },
      }),
    ).rejects.toBeInstanceOf(ExportAbortError);

    expect(transformPhoto).toHaveBeenCalledTimes(2);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildExportPlan,
  escapeCsvCell,
  formatExportRootFolder,
  generateManifestCsv,
  generatePhotoMappingCsv,
} from '../../src/core/csv';
import type {
  BatchExportConfig,
  ExportPlan,
  ItemGroup,
  PhotoAsset,
} from '../../src/core/types';

const DEFAULT_CONFIG: BatchExportConfig = {
  defaultAspect: 'original',
  defaultAspectScope: 'all',
  maxEdgePx: 2048,
  jpegQuality: 0.9,
  padBackgroundHex: '#FFFFFF',
};

const MANIFEST_HEADER =
  'item_index,sku,sku_folder,photo_count,cover_file,ordered_files,excluded_marker_file,discarded_files,aspect_preset,aspect_scope';
const PHOTO_MAPPING_HEADER =
  'sku,sku_folder,position,is_cover,output_path,original_filename,rotation_deg,aspect_applied,passthrough';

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
    naturalWidth: 1000,
    naturalHeight: 1000,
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

function buildPlan(
  photos: PhotoAsset[],
  groups: ItemGroup[],
  now: Date = new Date(2026, 11, 12, 20, 45),
  config: Partial<BatchExportConfig> = {},
): ExportPlan {
  const photosById: Record<string, PhotoAsset> = {};
  for (const photo of photos) photosById[photo.id] = photo;
  return buildExportPlan(
    { photosById, groups, exportConfig: { ...DEFAULT_CONFIG, ...config } },
    now,
  );
}

describe('formatExportRootFolder', () => {
  it('formats local time as packsku_YYYYMMDD_HHmm', () => {
    expect(formatExportRootFolder(new Date(2026, 11, 12, 20, 45))).toBe(
      'packsku_20261212_2045',
    );
  });

  it('zero-pads single-digit month, day, hour and minute', () => {
    expect(formatExportRootFolder(new Date(2026, 0, 4, 5, 6))).toBe(
      'packsku_20260104_0506',
    );
  });
});

describe('escapeCsvCell', () => {
  it('leaves plain values untouched', () => {
    expect(escapeCsvCell('plain text')).toBe('plain text');
    expect(escapeCsvCell(42)).toBe('42');
    expect(escapeCsvCell(true)).toBe('true');
  });

  it('quotes cells containing commas, quotes, CR or LF and doubles embedded quotes', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(escapeCsvCell('line\rbreak')).toBe('"line\rbreak"');
  });
});

describe('buildExportPlan', () => {
  it('exports only active photos and records marker/discarded originals', () => {
    const photos = [
      makePhoto('a1'),
      makePhoto('d1', { role: 'discarded' }),
      makePhoto('m1', { role: 'marker' }),
    ];
    const groups = [
      makeGroup('g1', 'UK-101', ['a1', 'd1'], {
        markerPhotoId: 'm1',
        coverPhotoId: 'a1',
      }),
    ];

    const item = buildPlan(photos, groups).items[0];

    expect(item.photos).toHaveLength(1);
    expect(item.photos[0].photoId).toBe('a1');
    expect(item.photos[0].outputFileName).toBe('UK-101_01.jpg');
    expect(item.photos[0].outputPath).toBe('UK-101/UK-101_01.jpg');
    expect(item.photos[0].position).toBe(1);
    expect(item.photos[0].isCover).toBe(true);
    expect(item.markerOriginalName).toBe('m1.jpg');
    expect(item.discardedOriginalNames).toEqual(['d1.jpg']);
  });

  it('orders the cover photo first and marks only position 1 as cover', () => {
    const photos = [makePhoto('a1'), makePhoto('a2'), makePhoto('a3')];
    const groups = [
      makeGroup('g1', 'UK-101', ['a1', 'a2', 'a3'], { coverPhotoId: 'a2' }),
    ];

    const item = buildPlan(photos, groups).items[0];

    expect(item.photos.map((photo) => photo.photoId)).toEqual(['a2', 'a1', 'a3']);
    expect(item.photos.map((photo) => photo.position)).toEqual([1, 2, 3]);
    expect(item.photos.map((photo) => photo.isCover)).toEqual([true, false, false]);
    expect(item.photos.map((photo) => photo.outputFileName)).toEqual([
      'UK-101_01.jpg',
      'UK-101_02.jpg',
      'UK-101_03.jpg',
    ]);
    expect(item.coverPath).toBe('UK-101/UK-101_01.jpg');
  });

  it('uses 2-digit positions below 100 photos and 3-digit positions at 100+', () => {
    const smallPhotos = [makePhoto('s1'), makePhoto('s2')];
    const smallItem = buildPlan(smallPhotos, [
      makeGroup('g1', 'SMALL', ['s1', 's2'], { coverPhotoId: 's1' }),
    ]).items[0];
    expect(smallItem.photos.map((photo) => photo.outputFileName)).toEqual([
      'SMALL_01.jpg',
      'SMALL_02.jpg',
    ]);

    const bulkIds = Array.from({ length: 105 }, (_, index) => `p${index}`);
    const bulkPhotos = bulkIds.map((id) => makePhoto(id));
    const bulkItem = buildPlan(bulkPhotos, [
      makeGroup('g2', 'BULK', bulkIds, { coverPhotoId: bulkIds[0] }),
    ]).items[0];
    expect(bulkItem.photos).toHaveLength(105);
    expect(bulkItem.photos[0].outputFileName).toBe('BULK_001.jpg');
    expect(bulkItem.photos[0].position).toBe(1);
    expect(bulkItem.photos[104].outputFileName).toBe('BULK_105.jpg');
    expect(bulkItem.photos[104].position).toBe(105);
  });

  it('passes through unrotated PNG/JPEG and re-encodes rotated or padded PNG', () => {
    const photos = [
      makePhoto('pngPass', { mimeType: 'image/png' }),
      makePhoto('jpgPass', { mimeType: 'image/jpeg' }),
      makePhoto('pngRot', { mimeType: 'image/png', rotation: 90 }),
      makePhoto('pngPad', { mimeType: 'image/png' }),
    ];
    const groups = [
      makeGroup('g1', 'PNG', ['pngPass'], { coverPhotoId: 'pngPass' }),
      makeGroup('g2', 'JPG', ['jpgPass'], { coverPhotoId: 'jpgPass' }),
      makeGroup('g3', 'ROT', ['pngRot'], { coverPhotoId: 'pngRot' }),
      makeGroup('g4', 'PAD', ['pngPad'], {
        coverPhotoId: 'pngPad',
        aspectOverride: '1:1',
        aspectScopeOverride: 'all',
      }),
    ];

    const items = buildPlan(photos, groups).items;

    expect(items[0].photos[0]).toMatchObject({
      passthrough: true,
      extension: 'png',
      outputFileName: 'PNG_01.png',
    });
    expect(items[1].photos[0]).toMatchObject({
      passthrough: true,
      extension: 'jpg',
      outputFileName: 'JPG_01.jpg',
    });
    expect(items[2].photos[0]).toMatchObject({
      passthrough: false,
      extension: 'jpg',
      outputFileName: 'ROT_01.jpg',
    });
    expect(items[3].photos[0]).toMatchObject({
      passthrough: false,
      extension: 'jpg',
      aspectApplied: '1:1',
      outputFileName: 'PAD_01.jpg',
    });
  });

  it('respects aspect overrides and cover-only scope', () => {
    const photos = [makePhoto('a1'), makePhoto('a2'), makePhoto('a3'), makePhoto('a4')];
    const groups = [
      makeGroup('g1', 'COVER', ['a1', 'a2'], {
        coverPhotoId: 'a2',
        aspectOverride: '1:1',
        aspectScopeOverride: 'cover-only',
      }),
      makeGroup('g2', 'ALL', ['a3', 'a4'], {
        coverPhotoId: 'a3',
        aspectOverride: '3:4',
        aspectScopeOverride: 'all',
      }),
    ];

    const items = buildPlan(photos, groups).items;

    expect(items[0].aspectPreset).toBe('1:1');
    expect(items[0].aspectScope).toBe('cover-only');
    expect(items[0].photos.map((photo) => [photo.photoId, photo.aspectApplied])).toEqual([
      ['a2', '1:1'],
      ['a1', 'original'],
    ]);

    expect(items[1].aspectPreset).toBe('3:4');
    expect(items[1].aspectScope).toBe('all');
    expect(items[1].photos.map((photo) => [photo.photoId, photo.aspectApplied])).toEqual([
      ['a3', '3:4'],
      ['a4', '3:4'],
    ]);
  });
});

describe('generateManifestCsv', () => {
  it('writes the frozen header, one row per item and RFC 4180 escaped cells with CRLF', () => {
    const photos = [
      makePhoto('a1'),
      makePhoto('a2'),
      makePhoto('d1', { originalName: 'd1, "front".jpg', role: 'discarded' }),
      makePhoto('d3', { originalName: 'd3.jpg', role: 'discarded' }),
      makePhoto('m1', { role: 'marker' }),
      makePhoto('a3'),
      makePhoto('d2', { role: 'discarded' }),
    ];
    const groups = [
      makeGroup('g1', 'UK-101', ['a1', 'a2', 'd1', 'd3'], {
        markerPhotoId: 'm1',
        coverPhotoId: 'a1',
      }),
      makeGroup('g2', 'ACME, "Ltd"', ['a3', 'd2'], { coverPhotoId: 'a3' }),
    ];

    const csv = generateManifestCsv(buildPlan(photos, groups));
    const lines = csv.split('\r\n');

    expect(lines[0]).toBe(MANIFEST_HEADER);
    expect(lines).toHaveLength(3);
    expect(csv).toContain('\r\n');
    expect(csv.replace(/\r\n/g, '')).not.toContain('\n');

    expect(lines[1]).toBe(
      '1,UK-101,UK-101,2,UK-101/UK-101_01.jpg,' +
        'UK-101/UK-101_01.jpg | UK-101/UK-101_02.jpg,m1.jpg,' +
        '"d1, ""front"".jpg | d3.jpg",original,all',
    );
    expect(lines[2]).toMatch(/^2,"ACME, ""Ltd""",/);
    expect(lines[2]).toContain('d2.jpg');
  });
});

describe('generatePhotoMappingCsv', () => {
  it('writes the frozen header and one row per exported photo with correct flags', () => {
    const photos = [
      makePhoto('a1'),
      makePhoto('a2'),
      makePhoto('a3', { rotation: 90 }),
      makePhoto('d1', { role: 'discarded' }),
      makePhoto('m1', { role: 'marker' }),
    ];
    const groups = [
      makeGroup('g1', 'UK-101', ['a1', 'a2', 'a3', 'd1'], {
        markerPhotoId: 'm1',
        coverPhotoId: 'a1',
      }),
    ];

    const csv = generatePhotoMappingCsv(buildPlan(photos, groups));
    const lines = csv.split('\r\n');

    expect(lines[0]).toBe(PHOTO_MAPPING_HEADER);
    expect(lines).toHaveLength(4);
    expect(csv).toContain('\r\n');
    expect(csv.replace(/\r\n/g, '')).not.toContain('\n');

    expect(lines[1]).toBe(
      'UK-101,UK-101,1,true,UK-101/UK-101_01.jpg,a1.jpg,0,original,true',
    );
    expect(lines[2]).toBe(
      'UK-101,UK-101,2,false,UK-101/UK-101_02.jpg,a2.jpg,0,original,true',
    );
    expect(lines[3]).toBe(
      'UK-101,UK-101,3,false,UK-101/UK-101_03.jpg,a3.jpg,90,original,false',
    );
  });

  it('RFC 4180 escapes SKUs and original filenames containing commas and quotes', () => {
    const photos = [makePhoto('a1', { originalName: 'photo, "one".jpg' })];
    const groups = [
      makeGroup('g1', 'ACME, "Ltd"', ['a1'], { coverPhotoId: 'a1' }),
    ];

    const csv = generatePhotoMappingCsv(buildPlan(photos, groups));

    expect(csv).toContain('"ACME, ""Ltd"""');
    expect(csv).toContain('"photo, ""one"".jpg"');
  });
});

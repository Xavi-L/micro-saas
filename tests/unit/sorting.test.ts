import { describe, expect, it } from 'vitest';
import {
  classifyImportFile,
  determineDefaultSortMode,
  filterSupportedFiles,
  sortPhotos,
} from '../../src/core/sorting';
import type { ImportFileDescriptor, PhotoAsset } from '../../src/core/types';

function photo(overrides: Partial<PhotoAsset> & Pick<PhotoAsset, 'id'>): PhotoAsset {
  return {
    originalName: 'IMG_0001.JPG',
    relativePath: '',
    mimeType: 'image/jpeg',
    sizeBytes: 1000,
    lastModifiedMs: 0,
    exifCapturedAtMs: null,
    exifOrientation: 1,
    naturalWidth: null,
    naturalHeight: null,
    role: 'active',
    rotation: 0,
    ...overrides,
  };
}

function descriptor(
  name: string,
  overrides: Partial<ImportFileDescriptor> = {},
): ImportFileDescriptor {
  return { name, size: 1000, type: '', ...overrides };
}

describe('classifyImportFile', () => {
  it.each([
    ['photo.JPG', 'image/jpeg'],
    ['photo.JpEg', 'image/jpeg'],
    ['photo.jpeg', 'image/jpeg'],
    ['photo.PNG', 'image/png'],
    ['photo.png', 'image/png'],
  ])('accepts %s case-insensitively', (name, expectedMime) => {
    const result = classifyImportFile(descriptor(name));
    expect(result.accepted).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.mimeType).toBe(expectedMime);
  });

  it('backfills mimeType from the extension when file.type is empty', () => {
    const jpeg = classifyImportFile(descriptor('a.jpg', { type: '' }));
    const png = classifyImportFile(descriptor('a.png', { type: '' }));
    expect(jpeg.mimeType).toBe('image/jpeg');
    expect(png.mimeType).toBe('image/png');
  });

  it.each(['.heic', '.mov', '.webp', '.DS_Store', '._IMG_001.jpg', 'Thumbs.db'])(
    'skips %s as unsupported-format',
    (name) => {
      const result = classifyImportFile(descriptor(name));
      expect(result.accepted).toBe(false);
      expect(result.reason).toBe('unsupported-format');
    },
  );

  it('skips zero-byte supported images as empty-file', () => {
    for (const name of ['empty.jpg', 'empty.PNG']) {
      const result = classifyImportFile(descriptor(name, { size: 0 }));
      expect(result.accepted).toBe(false);
      expect(result.reason).toBe('empty-file');
    }
  });

  it('filters a mixed descriptor list down to accepted files', () => {
    const accepted = filterSupportedFiles([
      descriptor('keep1.jpg'),
      descriptor('skip.heic'),
      descriptor('keep2.png'),
      descriptor('empty.jpg', { size: 0 }),
      descriptor('.DS_Store'),
    ]);
    expect(accepted.map((file) => file.name)).toEqual(['keep1.jpg', 'keep2.png']);
  });
});

describe('natural ordering', () => {
  it('orders IMG_2 < IMG_10 < IMG_100', () => {
    const input = ['IMG_100.jpg', 'IMG_2.jpg', 'IMG_10.jpg'].map((originalName, index) =>
      photo({ id: `p${index}`, originalName }),
    );
    const sorted = sortPhotos(input, 'name-natural-asc');
    expect(sorted.map((p) => p.originalName)).toEqual([
      'IMG_2.jpg',
      'IMG_10.jpg',
      'IMG_100.jpg',
    ]);
  });

  it('uses relativePath (folder imports) for natural ordering', () => {
    const input = [
      photo({ id: 'a', originalName: 'same.jpg', relativePath: 'batch/IMG_10.jpg' }),
      photo({ id: 'b', originalName: 'same.jpg', relativePath: 'batch/IMG_2.jpg' }),
      photo({ id: 'c', originalName: 'same.jpg', relativePath: 'batch/IMG_100.jpg' }),
    ];
    const sorted = sortPhotos(input, 'name-natural-asc');
    expect(sorted.map((p) => p.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('exif ascending ordering', () => {
  it('sorts by exifCapturedAtMs ascending', () => {
    const input = [
      photo({ id: 'late', exifCapturedAtMs: 3000 }),
      photo({ id: 'early', exifCapturedAtMs: 1000 }),
      photo({ id: 'mid', exifCapturedAtMs: 2000 }),
    ];
    const sorted = sortPhotos(input, 'exif-asc');
    expect(sorted.map((p) => p.id)).toEqual(['early', 'mid', 'late']);
  });

  it('tie-breaks same-millisecond bursts by natural filename', () => {
    const input = [
      photo({ id: 'ten', originalName: 'IMG_10.jpg', exifCapturedAtMs: 5000 }),
      photo({ id: 'two', originalName: 'IMG_2.jpg', exifCapturedAtMs: 5000 }),
    ];
    const sorted = sortPhotos(input, 'exif-asc');
    expect(sorted.map((p) => p.id)).toEqual(['two', 'ten']);
  });

  it('uses exifCapturedAtMs ?? lastModifiedMs transitively for mixed batches', () => {
    const input = [
      photo({ id: 'a', exifCapturedAtMs: null, lastModifiedMs: 5000 }),
      photo({ id: 'b', exifCapturedAtMs: 3000, lastModifiedMs: 9000 }),
      photo({ id: 'c', exifCapturedAtMs: null, lastModifiedMs: 1000 }),
    ];
    const sorted = sortPhotos(input, 'exif-asc');
    expect(sorted.map((p) => p.id)).toEqual(['c', 'b', 'a']);
  });

  it('does not mutate the input array', () => {
    const input = [
      photo({ id: 'b', exifCapturedAtMs: 2000 }),
      photo({ id: 'a', exifCapturedAtMs: 1000 }),
    ];
    const originalOrder = input.map((p) => p.id);
    sortPhotos(input, 'exif-asc');
    expect(input.map((p) => p.id)).toEqual(originalOrder);
  });
});

function exifPhotos(total: number, withExif: number): Array<Pick<PhotoAsset, 'exifCapturedAtMs'>> {
  return Array.from({ length: total }, (_, index) => ({
    exifCapturedAtMs: index < withExif ? index * 1000 : null,
  }));
}

describe('determineDefaultSortMode', () => {
  it.each([
    [10, 8],
    [5, 4],
    [10, 10],
    [100, 80],
  ])('selects exif-asc at >= 80%% EXIF (%i total, %i with EXIF)', (total, withExif) => {
    expect(determineDefaultSortMode(exifPhotos(total, withExif)).sortMode).toBe('exif-asc');
  });

  it.each([
    [10, 7],
    [100, 79],
    [5, 0],
  ])('selects name-natural-asc below 80%% EXIF (%i total, %i with EXIF)', (total, withExif) => {
    expect(determineDefaultSortMode(exifPhotos(total, withExif)).sortMode).toBe(
      'name-natural-asc',
    );
  });

  it('selects name-natural-asc for an empty batch', () => {
    const decision = determineDefaultSortMode([]);
    expect(decision.sortMode).toBe('name-natural-asc');
    expect(decision.exifRatio).toBe(0);
    expect(decision.totalCount).toBe(0);
  });
});

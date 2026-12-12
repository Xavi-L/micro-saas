import { describe, expect, it } from 'vitest';
import { auditBatchIntegrity } from '../../src/core/integrity';
import type {
  BatchExportConfig,
  IntegrityReport,
  ItemGroup,
  PhotoAsset,
} from '../../src/core/types';

const EXPORT_CONFIG: BatchExportConfig = {
  defaultAspect: 'original',
  defaultAspectScope: 'all',
  maxEdgePx: 2048,
  jpegQuality: 0.9,
  padBackgroundHex: '#FFFFFF',
};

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

function audit(photos: PhotoAsset[], groups: ItemGroup[]): IntegrityReport {
  const photosById: Record<string, PhotoAsset> = {};
  for (const photo of photos) photosById[photo.id] = photo;
  return auditBatchIntegrity({ photosById, groups, exportConfig: EXPORT_CONFIG });
}

function blockingCodes(report: IntegrityReport): string[] {
  return report.blockingIssues.map((issue) => issue.code);
}

function warningCodes(report: IntegrityReport): string[] {
  return report.warningIssues.map((issue) => issue.code);
}

function blockingIssue(report: IntegrityReport, code: string) {
  return report.blockingIssues.find((issue) => issue.code === code);
}

function warningIssue(report: IntegrityReport, code: string) {
  return report.warningIssues.find((issue) => issue.code === code);
}

describe('auditBatchIntegrity — clean batch', () => {
  it('accepts a fully conserved, exportable multi-item batch', () => {
    const photos = [
      makePhoto('a1'),
      makePhoto('a2'),
      makePhoto('d1', { role: 'discarded' }),
      makePhoto('m1', { role: 'marker' }),
      makePhoto('a3'),
      makePhoto('a4'),
      makePhoto('m2', { role: 'marker' }),
    ];
    const groups = [
      makeGroup('g1', 'UK-101', ['a1', 'a2', 'd1'], { markerPhotoId: 'm1', coverPhotoId: 'a1' }),
      makeGroup('g2', 'UK-102', ['a3', 'a4'], { markerPhotoId: 'm2', coverPhotoId: 'a3' }),
    ];

    const report = audit(photos, groups);

    expect(report.canExport).toBe(true);
    expect(report.isConserved).toBe(true);
    expect(report.blockingIssues).toEqual([]);
    expect(report.warningIssues).toEqual([]);
    expect(report.totalImported).toBe(7);
    expect(report.exportedActiveCount).toBe(4);
    expect(report.excludedMarkerCount).toBe(2);
    expect(report.discardedCount).toBe(1);
    expect(report.totalImported).toBe(
      report.exportedActiveCount + report.excludedMarkerCount + report.discardedCount,
    );
    expect(report.unassignedCount).toBe(0);
    expect(report.duplicateRefCount).toBe(0);
    expect(report.unknownRefCount).toBe(0);
  });
});

describe('auditBatchIntegrity — CONSERVATION_MISMATCH', () => {
  it('flags an unassigned photo that no group references', () => {
    const photos = [makePhoto('a1'), makePhoto('u1')];
    const groups = [makeGroup('g1', 'UK-101', ['a1'], { coverPhotoId: 'a1' })];

    const report = audit(photos, groups);

    expect(blockingCodes(report)).toContain('CONSERVATION_MISMATCH');
    expect(report.isConserved).toBe(false);
    expect(report.unassignedCount).toBe(1);
    expect(report.canExport).toBe(false);
  });

  it('flags a photo referenced by more than one group', () => {
    const photos = [makePhoto('a1')];
    const groups = [
      makeGroup('g1', 'UK-101', ['a1'], { coverPhotoId: 'a1' }),
      makeGroup('g2', 'UK-102', ['a1'], { coverPhotoId: 'a1' }),
    ];

    const report = audit(photos, groups);

    expect(blockingCodes(report)).toContain('CONSERVATION_MISMATCH');
    expect(report.isConserved).toBe(false);
    expect(report.duplicateRefCount).toBe(1);
  });

  it('flags an unknown photo id referenced by a group', () => {
    const photos: PhotoAsset[] = [];
    const groups = [makeGroup('g1', 'UK-101', ['ghost'], { coverPhotoId: null })];

    const report = audit(photos, groups);

    expect(blockingCodes(report)).toContain('CONSERVATION_MISMATCH');
    expect(report.isConserved).toBe(false);
    expect(report.unknownRefCount).toBe(1);
    expect(report.canExport).toBe(false);
  });
});

describe('auditBatchIntegrity — NO_EXPORTABLE_ITEMS', () => {
  it('flags an empty groups array', () => {
    const report = audit([], []);

    expect(blockingCodes(report)).toEqual(['NO_EXPORTABLE_ITEMS']);
    expect(report.isConserved).toBe(true);
    expect(report.canExport).toBe(false);
  });

  it('flags a batch where every group has zero active photos', () => {
    const photos = [makePhoto('d1', { role: 'discarded' })];
    const groups = [makeGroup('g1', 'UK-101', ['d1'], { coverPhotoId: null })];

    const report = audit(photos, groups);

    expect(blockingCodes(report)).toContain('NO_EXPORTABLE_ITEMS');
    expect(blockingCodes(report)).toContain('EMPTY_GROUP');
    expect(report.canExport).toBe(false);
  });
});

describe('auditBatchIntegrity — EMPTY_SKU', () => {
  it('flags blank, whitespace-only and punctuation-only SKUs without bogus sanitized warnings', () => {
    const photos = [makePhoto('a1'), makePhoto('a2'), makePhoto('a3'), makePhoto('a4')];
    const groups = [
      makeGroup('g1', '', ['a1'], { coverPhotoId: 'a1' }),
      makeGroup('g2', '   ', ['a2'], { coverPhotoId: 'a2' }),
      makeGroup('g3', '///', ['a3'], { coverPhotoId: 'a3' }),
      makeGroup('g4', '...', ['a4'], { coverPhotoId: 'a4' }),
    ];

    const report = audit(photos, groups);

    const emptySkuIssues = report.blockingIssues.filter((issue) => issue.code === 'EMPTY_SKU');
    expect(emptySkuIssues.map((issue) => issue.groupId)).toEqual(['g1', 'g2', 'g3', 'g4']);
    expect(warningCodes(report)).not.toContain('SKU_SANITIZED');
    expect(report.canExport).toBe(false);
  });
});

describe('auditBatchIntegrity — DUPLICATE_SKU', () => {
  it('flags case-insensitive raw duplicates and lists every conflicting group', () => {
    const photos = [makePhoto('a1'), makePhoto('a2')];
    const groups = [
      makeGroup('g1', 'UK-101', ['a1'], { coverPhotoId: 'a1' }),
      makeGroup('g2', 'uk-101', ['a2'], { coverPhotoId: 'a2' }),
    ];

    const report = audit(photos, groups);

    const issue = blockingIssue(report, 'DUPLICATE_SKU');
    expect(issue).toBeDefined();
    expect(issue?.groupIds).toEqual(expect.arrayContaining(['g1', 'g2']));
    expect(issue?.groupIds).toHaveLength(2);
    expect(report.canExport).toBe(false);
  });

  it('flags sanitized folder-name collisions and lists every conflicting group', () => {
    const photos = [makePhoto('a1'), makePhoto('a2')];
    const groups = [
      makeGroup('g1', 'A/1', ['a1'], { coverPhotoId: 'a1' }),
      makeGroup('g2', 'A-1', ['a2'], { coverPhotoId: 'a2' }),
    ];

    const report = audit(photos, groups);

    const issue = blockingIssue(report, 'DUPLICATE_SKU');
    expect(issue).toBeDefined();
    expect(issue?.groupIds).toEqual(expect.arrayContaining(['g1', 'g2']));
    expect(issue?.groupIds).toHaveLength(2);
    expect(report.canExport).toBe(false);
  });
});

describe('auditBatchIntegrity — EMPTY_GROUP', () => {
  it('flags groups with all-discarded or empty photo lists', () => {
    const photos = [
      makePhoto('d1', { role: 'discarded' }),
      makePhoto('a1'),
    ];
    const groups = [
      makeGroup('g1', 'UK-1', ['d1'], { coverPhotoId: null }),
      makeGroup('g2', 'UK-2', [], { coverPhotoId: null }),
      makeGroup('g3', 'UK-3', ['a1'], { coverPhotoId: 'a1' }),
    ];

    const report = audit(photos, groups);

    const emptyGroupIssues = report.blockingIssues.filter((issue) => issue.code === 'EMPTY_GROUP');
    expect(emptyGroupIssues.map((issue) => issue.groupId)).toEqual(['g1', 'g2']);
    expect(report.exportedActiveCount).toBe(1);
    expect(report.discardedCount).toBe(1);
  });
});

describe('auditBatchIntegrity — INVALID_COVER', () => {
  it('flags null covers, covers pointing at discarded/unknown photos, and covers on empty groups', () => {
    const photos = [
      makePhoto('a1'),
      makePhoto('a2'),
      makePhoto('d1', { role: 'discarded' }),
      makePhoto('a3'),
      makePhoto('d2', { role: 'discarded' }),
    ];
    const groups = [
      makeGroup('g1', 'UK-1', ['a1'], { coverPhotoId: null }),
      makeGroup('g2', 'UK-2', ['a2', 'd1'], { coverPhotoId: 'd1' }),
      makeGroup('g3', 'UK-3', ['a3'], { coverPhotoId: 'ghost' }),
      makeGroup('g4', 'UK-4', ['d2'], { coverPhotoId: 'd2' }),
    ];

    const report = audit(photos, groups);

    const coverIssues = report.blockingIssues.filter((issue) => issue.code === 'INVALID_COVER');
    expect(coverIssues.map((issue) => issue.groupId)).toEqual(['g1', 'g2', 'g3', 'g4']);
    expect(report.canExport).toBe(false);
  });
});

describe('auditBatchIntegrity — MARKER_LEAK_DETECTED', () => {
  it('flags a marker role leaked into group.photoIds without inflating active counts', () => {
    const photos = [
      makePhoto('a1'),
      makePhoto('m1', { role: 'marker' }),
    ];
    const groups = [
      makeGroup('g1', 'UK-1', ['a1', 'm1'], { coverPhotoId: 'a1', markerPhotoId: null }),
    ];

    const report = audit(photos, groups);

    expect(blockingCodes(report)).toContain('MARKER_LEAK_DETECTED');
    expect(report.exportedActiveCount).toBe(1);
    expect(report.excludedMarkerCount).toBe(0);
    expect(report.canExport).toBe(false);
  });

  it('flags markerPhotoId pointing at an active photo without inflating marker counts', () => {
    const photos = [makePhoto('a1'), makePhoto('a2')];
    const groups = [
      makeGroup('g1', 'UK-1', ['a1'], { coverPhotoId: 'a1', markerPhotoId: 'a2' }),
    ];

    const report = audit(photos, groups);

    expect(blockingCodes(report)).toContain('MARKER_LEAK_DETECTED');
    expect(report.exportedActiveCount).toBe(1);
    expect(report.excludedMarkerCount).toBe(0);
    expect(report.canExport).toBe(false);
  });
});

describe('auditBatchIntegrity — warnings never block export', () => {
  it('warns for an item with exactly one active photo', () => {
    const photos = [makePhoto('a1')];
    const groups = [makeGroup('g1', 'UK-1', ['a1'], { coverPhotoId: 'a1' })];

    const report = audit(photos, groups);

    const warning = warningIssue(report, 'SINGLE_PHOTO_ITEM');
    expect(warning?.groupId).toBe('g1');
    expect(report.blockingIssues).toEqual([]);
    expect(report.canExport).toBe(true);
  });

  it('warns for an active group missing a marker when other groups have one', () => {
    const photos = [
      makePhoto('a1'),
      makePhoto('m1', { role: 'marker' }),
      makePhoto('a2'),
    ];
    const groups = [
      makeGroup('g1', 'UK-1', ['a1'], { coverPhotoId: 'a1', markerPhotoId: 'm1' }),
      makeGroup('g2', 'UK-2', ['a2'], { coverPhotoId: 'a2', markerPhotoId: null }),
    ];

    const report = audit(photos, groups);

    const missingMarkerWarnings = report.warningIssues.filter(
      (issue) => issue.code === 'MISSING_MARKER',
    );
    expect(missingMarkerWarnings.map((issue) => issue.groupId)).toEqual(['g2']);
    expect(report.canExport).toBe(true);
  });

  it('does not warn about missing markers when no group has any marker', () => {
    const photos = [makePhoto('a1'), makePhoto('a2')];
    const groups = [
      makeGroup('g1', 'UK-1', ['a1'], { coverPhotoId: 'a1', markerPhotoId: null }),
      makeGroup('g2', 'UK-2', ['a2'], { coverPhotoId: 'a2', markerPhotoId: null }),
    ];

    const report = audit(photos, groups);

    expect(warningCodes(report)).not.toContain('MISSING_MARKER');
    expect(report.canExport).toBe(true);
  });

  it('warns when a SKU is rewritten by path sanitization', () => {
    const photos = [makePhoto('a1')];
    const groups = [makeGroup('g1', 'UK / 101', ['a1'], { coverPhotoId: 'a1' })];

    const report = audit(photos, groups);

    const warning = warningIssue(report, 'SKU_SANITIZED');
    expect(warning).toBeDefined();
    expect(warning?.groupId).toBe('g1');
    expect(warning?.skuSafe).toBeTruthy();
    expect(warning?.skuSafe).not.toBe('UK / 101');
    expect(report.blockingIssues).toEqual([]);
    expect(report.canExport).toBe(true);
  });
});

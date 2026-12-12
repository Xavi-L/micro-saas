import { describe, expect, it } from 'vitest';
import {
  applySkuListToGroups,
  detectSkuConflicts,
  generateSkuPattern,
  parseSkuListText,
  sanitizeSkuForPath,
} from '../../src/core/sku';
import type { ItemGroup } from '../../src/core/types';

function group(id: string, sku: string): ItemGroup {
  return {
    id,
    sku,
    photoIds: [],
    markerPhotoId: null,
    coverPhotoId: null,
    aspectOverride: null,
    aspectScopeOverride: null,
  };
}

describe('parseSkuListText', () => {
  it('parses multiline text, trims spaces and skips blank lines', () => {
    expect(parseSkuListText('UK-1\nUK-2\n\n   UK-3   \n')).toEqual(['UK-1', 'UK-2', 'UK-3']);
  });

  it('handles CRLF line endings', () => {
    expect(parseSkuListText('UK-1\r\nUK-2\r\n\r\nUK-3')).toEqual(['UK-1', 'UK-2', 'UK-3']);
  });

  it('extracts only the first CSV column', () => {
    expect(parseSkuListText('UK-1,name,desc\nUK-2,name,desc')).toEqual(['UK-1', 'UK-2']);
  });

  it('extracts quoted first-column fields containing commas', () => {
    expect(parseSkuListText('"SKU, WITH, COMMAS",extra\n"UK, 2"')).toEqual([
      'SKU, WITH, COMMAS',
      'UK, 2',
    ]);
  });

  it('unescapes doubled quotes inside quoted fields', () => {
    expect(parseSkuListText('"He said ""hi""",x')).toEqual(['He said "hi"']);
  });

  it.each(['SKU', 'sku', 'Sku', 'sku_id', 'item_sku', 'ITEM_SKU'])(
    'skips the %s header row',
    (header) => {
      expect(parseSkuListText(`${header}\nUK-1`)).toEqual(['UK-1']);
    },
  );

  it('skips a header row expressed as CSV with a trailing column', () => {
    expect(parseSkuListText('SKU,title\nUK-1,x')).toEqual(['UK-1']);
  });

  it('keeps a non-header first row', () => {
    expect(parseSkuListText('UK-1\nUK-2')).toEqual(['UK-1', 'UK-2']);
  });
});

describe('generateSkuPattern', () => {
  it('generates prefix + padded start + count', () => {
    expect(
      generateSkuPattern({ prefix: 'SKU-', startNumber: 1, padDigits: 3, count: 3 }),
    ).toEqual(['SKU-001', 'SKU-002', 'SKU-003']);
  });

  it('returns an empty array when count is 0', () => {
    expect(generateSkuPattern({ prefix: 'SKU-', startNumber: 1, padDigits: 3, count: 0 })).toEqual(
      [],
    );
  });

  it('allows the sequence to roll over 99 -> 100 past the pad width', () => {
    expect(generateSkuPattern({ prefix: '', startNumber: 99, padDigits: 2, count: 2 })).toEqual([
      '99',
      '100',
    ]);
  });

  it('clamps a negative startNumber to 0', () => {
    expect(generateSkuPattern({ prefix: 'X', startNumber: -10, padDigits: 2, count: 2 })).toEqual([
      'X00',
      'X01',
    ]);
  });
});

describe('sanitizeSkuForPath', () => {
  it('trims surrounding whitespace', () => {
    expect(sanitizeSkuForPath('  UK-101  ')).toBe('UK-101');
  });

  it('replaces illegal path characters with hyphens', () => {
    expect(sanitizeSkuForPath('A/B\\C:D*E?F"G<H>I|J')).toBe('A-B-C-D-E-F-G-H-I-J');
  });

  it('replaces ASCII control characters with hyphens', () => {
    expect(sanitizeSkuForPath('A\u0000B\u001fC')).toBe('A-B-C');
  });

  it('collapses whitespace runs to underscores', () => {
    expect(sanitizeSkuForPath('UK   101')).toBe('UK_101');
  });

  it('collapses repeated hyphens', () => {
    expect(sanitizeSkuForPath('UK--101')).toBe('UK-101');
  });

  it('strips leading and trailing dots and hyphens', () => {
    expect(sanitizeSkuForPath('-UK-101-')).toBe('UK-101');
    expect(sanitizeSkuForPath('...UK...')).toBe('UK');
  });

  it.each(['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT9'])(
    'appends _SKU to Windows reserved name %s',
    (name) => {
      expect(sanitizeSkuForPath(name)).toBe(`${name}_SKU`);
    },
  );

  it('re-checks reserved names after adversarial truncation', () => {
    const adversarial = `CON${'.'.repeat(62)}a`;
    expect(sanitizeSkuForPath(adversarial)).toBe('CON_SKU');
  });

  it('truncates to 64 chars without leaving a trailing dot or hyphen', () => {
    const exposedTrailingDot = `${'a'.repeat(63)}.b`;
    const truncated = sanitizeSkuForPath(exposedTrailingDot);
    expect(truncated).toBe('a'.repeat(63));
    expect(truncated.length).toBeLessThanOrEqual(64);
    expect(truncated.endsWith('.')).toBe(false);
    expect(truncated.endsWith('-')).toBe(false);
  });

  it('hard-truncates oversized input to 64 chars', () => {
    expect(sanitizeSkuForPath('B'.repeat(70))).toBe('B'.repeat(64));
  });

  it.each(['', '   ', '...', '///'])('returns empty string for %j', (input) => {
    expect(sanitizeSkuForPath(input)).toBe('');
  });
});

describe('detectSkuConflicts', () => {
  it('detects case-insensitive raw duplicates', () => {
    const conflicts = detectSkuConflicts([group('g1', 'UK-101'), group('g2', 'uk-101')]);
    const raw = conflicts.find((conflict) => conflict.type === 'duplicate-raw');
    expect(raw).toBeDefined();
    expect(raw?.key).toBe('uk-101');
    expect(raw?.groupIds).toEqual(['g1', 'g2']);
  });

  it('detects sanitized folder collisions for A/1 vs A-1', () => {
    const conflicts = detectSkuConflicts([group('g1', 'A/1'), group('g2', 'A-1')]);
    expect(conflicts).toEqual([
      { type: 'duplicate-sanitized', key: 'a-1', groupIds: ['g1', 'g2'] },
    ]);
  });

  it('detects sanitized folder collisions for A 1 vs A_1', () => {
    const conflicts = detectSkuConflicts([group('g1', 'A 1'), group('g2', 'A_1')]);
    expect(conflicts).toEqual([
      { type: 'duplicate-sanitized', key: 'a_1', groupIds: ['g1', 'g2'] },
    ]);
  });

  it('ignores blank SKUs', () => {
    expect(
      detectSkuConflicts([group('g1', '   '), group('g2', ''), group('g3', '  ')]),
    ).toEqual([]);
  });
});

describe('applySkuListToGroups', () => {
  it('fill-empty only fills blank groups and leaves filled ones untouched', () => {
    const groups = [group('g1', ''), group('g2', '  '), group('g3', 'EXISTING')];
    const result = applySkuListToGroups(groups, ['S1', 'S2', 'S3'], 'fill-empty');
    expect(result.map((g) => g.sku)).toEqual(['S1', 'S2', 'EXISTING']);
    // Inputs are not mutated.
    expect(groups.map((g) => g.sku)).toEqual(['', '  ', 'EXISTING']);
  });

  it('fill-empty stops when the SKU list runs out', () => {
    const groups = [group('g1', ''), group('g2', ''), group('g3', '')];
    const result = applySkuListToGroups(groups, ['S1'], 'fill-empty');
    expect(result.map((g) => g.sku)).toEqual(['S1', '', '']);
  });

  it('overwrite-all replaces every group in order', () => {
    const groups = [group('g1', 'OLD-1'), group('g2', 'OLD-2'), group('g3', 'OLD-3')];
    const result = applySkuListToGroups(groups, ['N1', 'N2', 'N3'], 'overwrite-all');
    expect(result.map((g) => g.sku)).toEqual(['N1', 'N2', 'N3']);
  });

  it('overwrite-all leaves trailing groups untouched when the list is short', () => {
    const groups = [group('g1', 'OLD-1'), group('g2', 'OLD-2'), group('g3', 'OLD-3')];
    const result = applySkuListToGroups(groups, ['N1', 'N2'], 'overwrite-all');
    expect(result.map((g) => g.sku)).toEqual(['N1', 'N2', 'OLD-3']);
  });
});

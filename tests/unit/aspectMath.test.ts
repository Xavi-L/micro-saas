import { describe, expect, it } from 'vitest';
import {
  calculateTransformGeometry,
  getOutputExtension,
  getRotatedDimensions,
  resolveEffectivePreset,
  shouldPassthrough,
} from '../../src/core/aspectMath';
import type {
  AspectPreset,
  BatchExportConfig,
  ItemGroup,
  RotationDeg,
  TransformGeometry,
} from '../../src/core/types';

const SAFARI_SAFE_MAX_PIXELS = 16_000_000;

function expectZeroCrop(geometry: TransformGeometry): void {
  expect(geometry.drawW).toBeLessThanOrEqual(geometry.canvasW);
  expect(geometry.drawH).toBeLessThanOrEqual(geometry.canvasH);
  expect(geometry.offsetX).toBeGreaterThanOrEqual(0);
  expect(geometry.offsetY).toBeGreaterThanOrEqual(0);
}

function group(overrides: Partial<ItemGroup> = {}): ItemGroup {
  return {
    id: 'g1',
    sku: '',
    photoIds: ['p1', 'p2'],
    markerPhotoId: null,
    coverPhotoId: 'p1',
    aspectOverride: null,
    aspectScopeOverride: null,
    ...overrides,
  };
}

const baseConfig: Pick<BatchExportConfig, 'defaultAspect' | 'defaultAspectScope'> = {
  defaultAspect: 'original',
  defaultAspectScope: 'all',
};

describe('getRotatedDimensions', () => {
  it.each<[RotationDeg, number, number]>([
    [0, 4000, 3000],
    [90, 3000, 4000],
    [180, 4000, 3000],
    [270, 3000, 4000],
  ])('rotates %i degrees to %ix%i', (rotation, width, height) => {
    expect(getRotatedDimensions(4000, 3000, rotation)).toEqual({ width, height });
  });
});

describe('calculateTransformGeometry with the original preset', () => {
  it('keeps rotated dimensions with no padding, only scaling to maxEdge', () => {
    const geometry = calculateTransformGeometry({
      rawW: 4000,
      rawH: 3000,
      rotation: 0,
      effectivePreset: 'original',
    });
    expect(geometry.canvasW).toBe(geometry.drawW);
    expect(geometry.canvasH).toBe(geometry.drawH);
    expect(geometry.offsetX).toBe(0);
    expect(geometry.offsetY).toBe(0);
    expectZeroCrop(geometry);
  });
});

describe('calculateTransformGeometry with a wide landscape photo (4000x3000)', () => {
  it('pads top/bottom in 1:1 with zero cropping', () => {
    const geometry = calculateTransformGeometry({
      rawW: 4000,
      rawH: 3000,
      rotation: 0,
      effectivePreset: '1:1',
    });
    expect(geometry.canvasW).toBe(geometry.canvasH);
    expectZeroCrop(geometry);
    expect(geometry.offsetX).toBe(0);
    expect(geometry.offsetY).toBeGreaterThan(0);
  });

  it('pads top/bottom in 3:4 with zero cropping', () => {
    const geometry = calculateTransformGeometry({
      rawW: 4000,
      rawH: 3000,
      rotation: 0,
      effectivePreset: '3:4',
    });
    expectZeroCrop(geometry);
    expect(geometry.offsetX).toBe(0);
    expect(geometry.offsetY).toBeGreaterThan(0);
    expect(Math.abs(geometry.canvasW / geometry.canvasH - 0.75)).toBeLessThan(0.01);
  });
});

describe('calculateTransformGeometry with a tall narrow photo (1080x1920)', () => {
  it('pads left/right in 1:1 with zero cropping', () => {
    const geometry = calculateTransformGeometry({
      rawW: 1080,
      rawH: 1920,
      rotation: 0,
      effectivePreset: '1:1',
    });
    expect(geometry.canvasW).toBe(geometry.canvasH);
    expectZeroCrop(geometry);
    expect(geometry.offsetX).toBeGreaterThan(0);
    expect(geometry.offsetY).toBe(0);
  });

  it('pads left/right in 3:4 with zero cropping', () => {
    const geometry = calculateTransformGeometry({
      rawW: 1080,
      rawH: 1920,
      rotation: 0,
      effectivePreset: '3:4',
    });
    expectZeroCrop(geometry);
    expect(geometry.offsetX).toBeGreaterThan(0);
    expect(geometry.offsetY).toBe(0);
    expect(Math.abs(geometry.canvasW / geometry.canvasH - 0.75)).toBeLessThan(0.01);
  });
});

describe('calculateTransformGeometry rotation', () => {
  it.each<RotationDeg>([90, 270])('swaps axes before padding at %i degrees', (rotation) => {
    const rotated = calculateTransformGeometry({
      rawW: 4000,
      rawH: 3000,
      rotation,
      effectivePreset: '1:1',
    });
    expect(rotated.rotW).toBe(3000);
    expect(rotated.rotH).toBe(4000);

    const equivalent = calculateTransformGeometry({
      rawW: 3000,
      rawH: 4000,
      rotation: 0,
      effectivePreset: '1:1',
    });
    expect(rotated.canvasW).toBe(equivalent.canvasW);
    expect(rotated.canvasH).toBe(equivalent.canvasH);
    expect(rotated.drawW).toBe(equivalent.drawW);
    expect(rotated.drawH).toBe(equivalent.drawH);
    expectZeroCrop(rotated);
  });
});

describe('calculateTransformGeometry clamping', () => {
  it.each<[number, RotationDeg]>([
    [2048, 0],
    [3000, 0],
    [2048, 90],
    [3000, 270],
  ])('keeps max(canvasW, canvasH) <= maxEdge=%i at rotation %i', (maxEdge, rotation) => {
    const geometry = calculateTransformGeometry({
      rawW: 12000,
      rawH: 9000,
      rotation,
      effectivePreset: '1:1',
      maxEdge,
    });
    expect(Math.max(geometry.canvasW, geometry.canvasH)).toBeLessThanOrEqual(maxEdge);
    expectZeroCrop(geometry);
  });

  it('strictly respects the Safari pixel ceiling for a rounding-boundary size', () => {
    const geometry = calculateTransformGeometry({
      rawW: 3900,
      rawH: 4103,
      rotation: 0,
      effectivePreset: 'original',
      maxEdge: 100_000,
    });
    expect(geometry.canvasW * geometry.canvasH).toBeLessThanOrEqual(SAFARI_SAFE_MAX_PIXELS);
    // A naive Math.round of the scaled box would have overshot the ceiling.
    const naiveArea =
      Math.round(geometry.boxW * geometry.scale) * Math.round(geometry.boxH * geometry.scale);
    expect(naiveArea).toBeGreaterThan(SAFARI_SAFE_MAX_PIXELS);
  });

  it.each<[number, number, AspectPreset, RotationDeg]>([
    [100_000, 3, 'original', 0],
    [3, 100_000, 'original', 0],
    [99_999, 99_999, '1:1', 0],
    [99_999, 99_999, '3:4', 90],
    [12_345, 6_789, '3:4', 270],
    [6001, 5999, 'original', 180],
  ])(
    'keeps %ix%i (%s, %i deg) within 16MP',
    (rawW, rawH, effectivePreset, rotation) => {
      const geometry = calculateTransformGeometry({
        rawW,
        rawH,
        rotation,
        effectivePreset,
        maxEdge: 100_000,
      });
      expect(geometry.canvasW * geometry.canvasH).toBeLessThanOrEqual(
        SAFARI_SAFE_MAX_PIXELS,
      );
      expectZeroCrop(geometry);
    },
  );
});

describe('resolveEffectivePreset', () => {
  it('uses the batch default when no group override exists', () => {
    const config = { ...baseConfig, defaultAspect: '1:1' as const };
    expect(resolveEffectivePreset(group(), 'p2', config)).toBe('1:1');
  });

  it('honors a group aspect override over the batch default', () => {
    const config = { ...baseConfig, defaultAspect: '1:1' as const };
    const withOverride = group({ aspectOverride: '3:4' });
    expect(resolveEffectivePreset(withOverride, 'p2', config)).toBe('3:4');
  });

  it('applies cover-only scope from the batch default', () => {
    const config = {
      defaultAspect: '3:4' as const,
      defaultAspectScope: 'cover-only' as const,
    };
    const g = group();
    expect(resolveEffectivePreset(g, 'p1', config)).toBe('3:4');
    expect(resolveEffectivePreset(g, 'p2', config)).toBe('original');
  });

  it('honors a group scope override', () => {
    const coverOnlyGroup = group({ aspectScopeOverride: 'cover-only' });
    expect(resolveEffectivePreset(coverOnlyGroup, 'p2', baseConfig)).toBe('original');
    expect(
      resolveEffectivePreset(coverOnlyGroup, 'p1', { ...baseConfig, defaultAspect: '1:1' }),
    ).toBe('1:1');

    const allGroup = group({ aspectScopeOverride: 'all' });
    expect(
      resolveEffectivePreset(allGroup, 'p2', {
        defaultAspect: '1:1',
        defaultAspectScope: 'cover-only',
      }),
    ).toBe('1:1');
  });
});

describe('shouldPassthrough', () => {
  it('is true only for original preset with zero rotation', () => {
    expect(shouldPassthrough('original', 0)).toBe(true);
    expect(shouldPassthrough('original', 90)).toBe(false);
    expect(shouldPassthrough('original', 180)).toBe(false);
    expect(shouldPassthrough('1:1', 0)).toBe(false);
    expect(shouldPassthrough('3:4', 0)).toBe(false);
  });
});

describe('getOutputExtension', () => {
  it('keeps PNG/JPEG extensions on passthrough', () => {
    expect(getOutputExtension('image/png', true)).toBe('png');
    expect(getOutputExtension('image/jpeg', true)).toBe('jpg');
  });

  it('re-encodes everything to jpg when not passthrough', () => {
    expect(getOutputExtension('image/png', false)).toBe('jpg');
    expect(getOutputExtension('image/jpeg', false)).toBe('jpg');
  });
});

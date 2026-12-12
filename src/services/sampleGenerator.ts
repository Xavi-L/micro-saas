/**
 * Built-in synthetic demo batch generator (see docs/goal1-demo/01 FR-09,
 * docs/goal1-demo/03 section 2 and docs/goal1-demo/05 M4).
 *
 * Produces 20 items (`UK-101`..`UK-120`) with 12 JPEG photos each (240 total)
 * entirely on the client. Every item has a distinct apparel style and palette, and
 * the shot sequence deliberately covers the hard demo cases:
 * - FRONT COVER / BACK VIEW portraits, FLAT LAY landscape and a square care tag;
 * - a bright yellow tape spanning `0"` to `24"` so zero-crop padding is verifiable;
 * - deliberately rotated detail shots on items 1, 5, 9, 13 and 17;
 * - a large handwritten-style poly-mailer SKU card that must be excluded by a marker.
 *
 * All 240 photos carry deterministic EXIF capture times (10 s apart), so the default
 * sort is `exif-asc` with 100% coverage.
 */
import type { DefaultSortDecision, PhotoAsset } from '../core/types';
import type { IngestResult } from './fileIngest';

export const SAMPLE_ITEM_COUNT = 20;
export const SAMPLE_PHOTOS_PER_ITEM = 12;
export const SAMPLE_TOTAL_PHOTOS = SAMPLE_ITEM_COUNT * SAMPLE_PHOTOS_PER_ITEM;
export const SAMPLE_SKU_PREFIX = 'UK-';
export const SAMPLE_SKU_START = 101;

const SAMPLE_JPEG_QUALITY = 0.78;
const SAMPLE_IMAGE_MIME = 'image/jpeg' as const;
/** Fixed UTC base so generated timestamps are reproducible in every timezone. */
const SAMPLE_EXIF_START_MS = Date.UTC(2026, 0, 1, 9, 0, 0);
const SAMPLE_EXIF_STEP_MS = 10_000;

/** 0-based item indices whose detail shot is rendered rotated 90 degrees. */
const ROTATED_DETAIL_ITEM_INDICES = new Set([0, 4, 8, 12, 16]);

const FEATURE_LABELS = ['COLLAR', 'CUFF', 'POCKET', 'STITCHING', 'HEM'] as const;

type Silhouette = 'jacket' | 'sweater' | 'shirt' | 'dress' | 'coat' | 'vest' | 'skirt';

interface SampleStyle {
  name: string;
  silhouette: Silhouette;
  primary: string;
  secondary: string;
  accent: string;
  fabric: string;
}

const SAMPLE_STYLES: readonly SampleStyle[] = [
  {
    name: 'Vintage Denim Jacket',
    silhouette: 'jacket',
    primary: '#3B5A80',
    secondary: '#6F8DAE',
    accent: '#1E2E44',
    fabric: '100% COTTON',
  },
  {
    name: 'Merino Wool Sweater',
    silhouette: 'sweater',
    primary: '#D8C6A5',
    secondary: '#EFE3CC',
    accent: '#8A6F4D',
    fabric: '100% MERINO WOOL',
  },
  {
    name: 'Corduroy Overshirt',
    silhouette: 'shirt',
    primary: '#B0602F',
    secondary: '#D89A6A',
    accent: '#5C2E13',
    fabric: '100% COTTON CORDUROY',
  },
  {
    name: 'Linen Midi Dress',
    silhouette: 'dress',
    primary: '#94A98C',
    secondary: '#C3D2BD',
    accent: '#556B4E',
    fabric: '100% LINEN',
  },
  {
    name: 'Canvas Chore Coat',
    silhouette: 'coat',
    primary: '#B7A27A',
    secondary: '#D8C9A8',
    accent: '#6B5A38',
    fabric: '100% COTTON CANVAS',
  },
  {
    name: 'Cashmere Crewneck',
    silhouette: 'sweater',
    primary: '#C49A6C',
    secondary: '#E3C9A8',
    accent: '#7A5432',
    fabric: '100% CASHMERE',
  },
  {
    name: 'Flannel Work Shirt',
    silhouette: 'shirt',
    primary: '#A6403B',
    secondary: '#D98A85',
    accent: '#4E1715',
    fabric: '100% COTTON FLANNEL',
  },
  {
    name: 'Puffer Vest',
    silhouette: 'vest',
    primary: '#2F4058',
    secondary: '#5B708C',
    accent: '#17202E',
    fabric: 'NYLON SHELL',
  },
  {
    name: 'Silk Slip Dress',
    silhouette: 'dress',
    primary: '#D9BFA3',
    secondary: '#F1E2D0',
    accent: '#8C6A4A',
    fabric: '100% SILK',
  },
  {
    name: 'Tweed Blazer',
    silhouette: 'jacket',
    primary: '#4A4A4D',
    secondary: '#7B7B80',
    accent: '#232325',
    fabric: 'WOOL TWEED',
  },
  {
    name: 'Cotton Oxford Shirt',
    silhouette: 'shirt',
    primary: '#8FB3D2',
    secondary: '#C3D8E8',
    accent: '#456780',
    fabric: '100% COTTON OXFORD',
  },
  {
    name: 'Alpaca Cardigan',
    silhouette: 'sweater',
    primary: '#E7DDCB',
    secondary: '#F7F1E6',
    accent: '#9C8665',
    fabric: '70% ALPACA / 30% WOOL',
  },
  {
    name: 'Utility Field Jacket',
    silhouette: 'jacket',
    primary: '#6D7446',
    secondary: '#9BA36F',
    accent: '#3A4022',
    fabric: 'COTTON TWILL',
  },
  {
    name: 'Pleated Midi Skirt',
    silhouette: 'skirt',
    primary: '#6D6470',
    secondary: '#A49AA9',
    accent: '#3B343F',
    fabric: '100% POLYESTER',
  },
  {
    name: 'Terry Polo Shirt',
    silhouette: 'shirt',
    primary: '#2F8C82',
    secondary: '#6BB8B0',
    accent: '#145149',
    fabric: 'COTTON TERRY',
  },
  {
    name: 'Quilted Barn Coat',
    silhouette: 'coat',
    primary: '#C2A23B',
    secondary: '#DCCD8A',
    accent: '#77601B',
    fabric: 'QUILTED COTTON',
  },
  {
    name: 'Ribbed Turtleneck',
    silhouette: 'sweater',
    primary: '#7B2F3A',
    secondary: '#B26A74',
    accent: '#3F1219',
    fabric: 'WOOL RIB KNIT',
  },
  {
    name: 'Poplin Wrap Top',
    silhouette: 'shirt',
    primary: '#E0A9A1',
    secondary: '#F3D2CD',
    accent: '#8E5A52',
    fabric: 'COTTON POPLIN',
  },
  {
    name: 'Fleece Zip Hoodie',
    silhouette: 'jacket',
    primary: '#8E9298',
    secondary: '#C0C4C9',
    accent: '#4C5056',
    fabric: 'POLYESTER FLEECE',
  },
  {
    name: 'Satin Maxi Dress',
    silhouette: 'dress',
    primary: '#5E3A66',
    secondary: '#936A9B',
    accent: '#2E1834',
    fabric: 'SATIN POLYESTER',
  },
];

type ShotKind =
  | 'front'
  | 'back'
  | 'flat'
  | 'ruler'
  | 'care'
  | 'detail'
  | 'feature'
  | 'marker';

interface ShotSpec {
  width: number;
  height: number;
  label: string;
  kind: ShotKind;
  featureIndex?: number;
}

interface PillStyle {
  fill: string;
  color: string;
  fontSize: number;
}

function yieldToUi(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Fixed shot table in the exact order mandated for the demo batch. */
function getShotSpec(shotIndex: number): ShotSpec {
  switch (shotIndex) {
    case 0:
      return { width: 600, height: 750, label: 'FRONT COVER', kind: 'front' };
    case 1:
      return { width: 600, height: 750, label: 'BACK VIEW', kind: 'back' };
    case 2:
      return { width: 800, height: 600, label: 'FLAT LAY', kind: 'flat' };
    case 3:
      return { width: 900, height: 600, label: 'RULER / MEASUREMENT', kind: 'ruler' };
    case 4:
      return { width: 600, height: 600, label: 'CARE / SIZE TAG', kind: 'care' };
    case 5:
      return { width: 800, height: 600, label: 'DETAIL / ROTATED', kind: 'detail' };
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
      return {
        width: 600,
        height: 750,
        label: FEATURE_LABELS[shotIndex - 6],
        kind: 'feature',
        featureIndex: shotIndex - 6,
      };
    default:
      return { width: 700, height: 520, label: 'MARKER CARD', kind: 'marker' };
  }
}

function roundedRectPath(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.arcTo(x + width, y, x + width, y + r, r);
  context.lineTo(x + width, y + height - r);
  context.arcTo(x + width, y + height, x + width - r, y + height, r);
  context.lineTo(x + r, y + height);
  context.arcTo(x, y + height, x, y + height - r, r);
  context.lineTo(x, y + r);
  context.arcTo(x, y, x + r, y, r);
  context.closePath();
}

function fillBackdrop(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const gradient = context.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#F8F6F1');
  gradient.addColorStop(1, '#EAE6DC');
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
}

function drawPill(
  context: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  centerY: number,
  style: PillStyle,
): void {
  context.save();
  context.font = `bold ${style.fontSize}px "Helvetica Neue", Arial, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const textWidth = context.measureText(text).width;
  const boxWidth = textWidth + style.fontSize * 1.4;
  const boxHeight = style.fontSize * 1.7;
  const x = centerX - boxWidth / 2;
  const y = centerY - boxHeight / 2;
  roundedRectPath(context, x, y, boxWidth, boxHeight, boxHeight / 2);
  context.fillStyle = style.fill;
  context.fill();
  context.fillStyle = style.color;
  context.fillText(text, centerX, centerY + 1);
  context.restore();
}

function drawShotLabel(
  context: CanvasRenderingContext2D,
  label: string,
  width: number,
  height: number,
): void {
  const fontSize = Math.max(18, Math.round(width * 0.038));
  drawPill(context, label, width / 2, height - Math.round(fontSize * 1.7), {
    fill: 'rgba(255,255,255,0.92)',
    color: '#111827',
    fontSize,
  });
}

function drawSampleMark(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  context.save();
  context.fillStyle = 'rgba(17,24,39,0.42)';
  context.font = `${Math.max(11, Math.round(width * 0.018))}px "Helvetica Neue", Arial, sans-serif`;
  context.textAlign = 'left';
  context.textBaseline = 'top';
  context.fillText(
    'SAMPLE DEMO DATA · SYNTHETIC PHOTO',
    Math.round(width * 0.03),
    Math.round(height * 0.028),
  );
  context.restore();
}

function drawBadge(
  context: CanvasRenderingContext2D,
  sku: string,
  styleName: string,
  width: number,
): void {
  const x = Math.round(width * 0.06);
  const y = Math.round(width * 0.09);
  const badgeWidth = Math.min(width * 0.64, 420);
  const badgeHeight = 88;

  context.save();
  roundedRectPath(context, x, y, badgeWidth, badgeHeight, 14);
  context.fillStyle = 'rgba(255,255,255,0.92)';
  context.fill();
  context.strokeStyle = 'rgba(17,24,39,0.18)';
  context.lineWidth = 2;
  context.stroke();

  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillStyle = '#111827';
  context.font = `bold ${Math.round(badgeHeight * 0.4)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText(sku, x + 20, y + badgeHeight * 0.37, badgeWidth - 40);

  context.fillStyle = '#4B5563';
  context.font = `${Math.round(badgeHeight * 0.19)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText(
    styleName.toUpperCase(),
    x + 20,
    y + badgeHeight * 0.73,
    badgeWidth - 40,
  );
  context.restore();
}

function drawGarment(
  context: CanvasRenderingContext2D,
  style: SampleStyle,
  centerX: number,
  centerY: number,
  bodyWidth: number,
  bodyHeight: number,
  back: boolean,
): void {
  const half = bodyWidth / 2;
  const top = centerY - bodyHeight / 2;
  const bottom = centerY + bodyHeight / 2;
  const shoulderY = top + bodyHeight * 0.08;
  const sleeveWidth = bodyWidth * 0.3;
  const sleeveLength = bodyHeight * 0.4;
  const sleeveless = style.silhouette === 'vest';
  const skirted = style.silhouette === 'dress' || style.silhouette === 'skirt';

  context.save();
  context.lineJoin = 'round';
  context.lineWidth = Math.max(2, bodyWidth * 0.012);
  context.fillStyle = style.primary;
  context.strokeStyle = style.accent;

  // Sleeves first so the torso overlaps their inner edge.
  if (!sleeveless) {
    for (const side of [-1, 1] as const) {
      context.beginPath();
      context.moveTo(centerX + side * half * 0.82, shoulderY);
      context.lineTo(
        centerX + side * (half * 0.82 + sleeveWidth),
        shoulderY + sleeveLength,
      );
      context.lineTo(
        centerX + side * (half * 0.62 + sleeveWidth * 0.5),
        shoulderY + sleeveLength + sleeveWidth * 0.35,
      );
      context.lineTo(centerX + side * half * 0.62, shoulderY + bodyHeight * 0.3);
      context.closePath();
      context.fill();
      context.stroke();
    }
  }

  context.beginPath();
  if (skirted) {
    context.moveTo(centerX - half * 0.6, shoulderY);
    context.lineTo(centerX + half * 0.6, shoulderY);
    context.lineTo(centerX + half * 1.15, bottom);
    context.lineTo(centerX - half * 1.15, bottom);
    context.closePath();
  } else {
    context.moveTo(centerX - half * 0.72, top);
    context.lineTo(centerX - half, shoulderY);
    context.lineTo(centerX - half * 0.86, bottom);
    context.lineTo(centerX + half * 0.86, bottom);
    context.lineTo(centerX + half, shoulderY);
    context.lineTo(centerX + half * 0.72, top);
    context.quadraticCurveTo(
      centerX,
      top + bodyHeight * 0.1,
      centerX - half * 0.72,
      top,
    );
    context.closePath();
  }
  context.fill();
  context.stroke();

  // Neck opening.
  context.beginPath();
  context.ellipse(
    centerX,
    top + bodyHeight * 0.035,
    half * 0.32,
    bodyHeight * 0.028,
    0,
    0,
    Math.PI * 2,
  );
  context.fillStyle = style.secondary;
  context.fill();
  context.strokeStyle = style.accent;
  context.stroke();

  context.lineWidth = Math.max(1.5, bodyWidth * 0.006);
  if (back) {
    context.beginPath();
    context.moveTo(centerX, shoulderY + bodyHeight * 0.1);
    context.lineTo(centerX, bottom - bodyHeight * 0.02);
    context.stroke();
    context.beginPath();
    context.moveTo(centerX - half * 0.72, shoulderY + bodyHeight * 0.16);
    context.quadraticCurveTo(
      centerX,
      shoulderY + bodyHeight * 0.24,
      centerX + half * 0.72,
      shoulderY + bodyHeight * 0.16,
    );
    context.stroke();
  } else {
    context.beginPath();
    context.moveTo(centerX, shoulderY + bodyHeight * 0.08);
    context.lineTo(centerX, bottom - bodyHeight * 0.02);
    context.stroke();

    if (!skirted && style.silhouette !== 'sweater') {
      context.fillStyle = style.accent;
      for (let index = 0; index < 4; index += 1) {
        const buttonY = shoulderY + bodyHeight * (0.2 + index * 0.16);
        context.beginPath();
        context.arc(
          centerX + bodyWidth * 0.045,
          buttonY,
          Math.max(2, bodyWidth * 0.014),
          0,
          Math.PI * 2,
        );
        context.fill();
      }
    }
  }

  if (
    style.silhouette === 'jacket' ||
    style.silhouette === 'coat' ||
    style.silhouette === 'shirt'
  ) {
    for (const side of [-1, 1] as const) {
      const pocketX = centerX + side * half * 0.46;
      const pocketY = shoulderY + bodyHeight * 0.58;
      context.strokeRect(
        pocketX - bodyWidth * 0.085,
        pocketY,
        bodyWidth * 0.17,
        bodyHeight * 0.095,
      );
    }
  }

  if (skirted) {
    context.strokeStyle = style.secondary;
    for (let index = 1; index < 6; index += 1) {
      const ratio = index / 6;
      context.beginPath();
      context.moveTo(
        centerX + (ratio - 0.5) * half * 0.9,
        shoulderY + bodyHeight * 0.2,
      );
      context.lineTo(centerX + (ratio - 0.5) * half * 1.8, bottom - bodyHeight * 0.02);
      context.stroke();
    }
  }

  context.restore();
}

function drawRuler(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  style: SampleStyle,
): void {
  context.save();

  // Faint garment behind the tape so the measurement still reads as clothing.
  context.globalAlpha = 0.32;
  drawGarment(context, style, width * 0.5, height * 0.42, width * 0.34, height * 0.5, false);
  context.globalAlpha = 1;

  const tapeHeight = Math.round(height * 0.16);
  const tapeY = Math.round(height * 0.7);

  context.fillStyle = '#FFD400';
  context.fillRect(0, tapeY, width, tapeHeight);
  context.strokeStyle = '#111827';
  context.lineWidth = 2;
  context.strokeRect(0.5, tapeY + 0.5, width - 1, tapeHeight - 1);

  const inches = 24;
  const step = width / inches;
  context.strokeStyle = '#111827';
  context.fillStyle = '#111827';
  context.textBaseline = 'top';

  for (let inch = 0; inch <= inches; inch += 1) {
    const tickX = inch * step;
    const major = inch % 2 === 0;
    context.beginPath();
    context.lineWidth = major ? 3 : 2;
    context.moveTo(tickX, tapeY);
    context.lineTo(tickX, tapeY + (major ? tapeHeight * 0.55 : tapeHeight * 0.32));
    context.stroke();

    if (major) {
      context.textAlign = inch === 0 ? 'left' : inch === inches ? 'right' : 'center';
      context.font = 'bold 22px "Helvetica Neue", Arial, sans-serif';
      context.fillText(`${inch}"`, tickX, tapeY + tapeHeight * 0.58);
    }

    if (inch < inches) {
      const halfTickX = tickX + step / 2;
      context.beginPath();
      context.lineWidth = 1.5;
      context.moveTo(halfTickX, tapeY);
      context.lineTo(halfTickX, tapeY + tapeHeight * 0.22);
      context.stroke();
    }
  }

  context.fillStyle = '#111827';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `bold ${Math.round(width * 0.034)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText(
    'PIT TO PIT 22 IN · DO NOT CROP',
    width / 2,
    Math.round(height * 0.08),
  );

  context.restore();
}

function drawCareTag(
  context: CanvasRenderingContext2D,
  style: SampleStyle,
  sku: string,
  width: number,
  height: number,
): void {
  context.save();

  context.fillStyle = '#EDE9DF';
  context.fillRect(0, 0, width, height);
  context.strokeStyle = 'rgba(17,24,39,0.06)';
  context.lineWidth = 2;
  for (let x = 0; x <= width; x += 26) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
  }
  for (let y = 0; y <= height; y += 26) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }

  const tagWidth = width * 0.64;
  const tagHeight = height * 0.7;
  const tagX = (width - tagWidth) / 2;
  const tagY = (height - tagHeight) / 2;

  context.shadowColor = 'rgba(15,23,42,0.2)';
  context.shadowBlur = 16;
  context.shadowOffsetY = 6;
  roundedRectPath(context, tagX, tagY, tagWidth, tagHeight, 16);
  context.fillStyle = '#FFFFFF';
  context.fill();
  context.shadowColor = 'transparent';
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
  context.strokeStyle = style.accent;
  context.lineWidth = 3;
  context.stroke();

  context.setLineDash([8, 6]);
  roundedRectPath(context, tagX + 12, tagY + 12, tagWidth - 24, tagHeight - 24, 10);
  context.lineWidth = 2;
  context.strokeStyle = 'rgba(17,24,39,0.25)';
  context.stroke();
  context.setLineDash([]);

  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#111827';
  context.font = `bold ${Math.round(height * 0.055)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText('CARE & SIZE', width / 2, tagY + tagHeight * 0.14);
  context.font = `bold ${Math.round(height * 0.045)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText(style.fabric, width / 2, tagY + tagHeight * 0.36, tagWidth - 48);
  context.font = `bold ${Math.round(height * 0.06)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText('SIZE M', width / 2, tagY + tagHeight * 0.55);
  context.fillStyle = '#4B5563';
  context.font = `${Math.round(height * 0.034)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText('MACHINE WASH COLD', width / 2, tagY + tagHeight * 0.74);
  context.fillText('TUMBLE DRY LOW', width / 2, tagY + tagHeight * 0.83);
  context.font = `${Math.round(height * 0.028)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText(sku, width / 2, tagY + tagHeight * 0.92, tagWidth - 48);

  context.restore();
}

function drawFabricSwatch(
  context: CanvasRenderingContext2D,
  style: SampleStyle,
  centerX: number,
  centerY: number,
  swatchWidth: number,
  swatchHeight: number,
): void {
  const x = centerX - swatchWidth / 2;
  const y = centerY - swatchHeight / 2;

  context.save();
  roundedRectPath(context, x, y, swatchWidth, swatchHeight, 18);
  context.save();
  context.clip();
  context.fillStyle = style.primary;
  context.fillRect(x, y, swatchWidth, swatchHeight);
  context.globalAlpha = 0.35;
  context.strokeStyle = style.secondary;
  context.lineWidth = 3;
  for (
    let offset = -swatchHeight;
    offset < swatchWidth + swatchHeight;
    offset += 26
  ) {
    context.beginPath();
    context.moveTo(x + offset, y);
    context.lineTo(x + offset - swatchHeight, y + swatchHeight);
    context.stroke();
  }
  context.restore();

  roundedRectPath(context, x, y, swatchWidth, swatchHeight, 18);
  context.strokeStyle = style.accent;
  context.lineWidth = 4;
  context.stroke();

  context.strokeStyle = style.accent;
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(x + swatchWidth * 0.2, centerY);
  context.lineTo(x + swatchWidth * 0.8, centerY);
  context.stroke();

  context.fillStyle = 'rgba(17,24,39,0.72)';
  context.font = `bold ${Math.max(14, Math.round(swatchWidth * 0.055))}px "Helvetica Neue", Arial, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(
    'SIDE SEAM',
    centerX,
    centerY - swatchHeight * 0.16,
    swatchWidth * 0.8,
  );

  context.restore();
}

function drawDetailShot(
  context: CanvasRenderingContext2D,
  style: SampleStyle,
  width: number,
  height: number,
  rotated: boolean,
): void {
  if (rotated) {
    context.save();
    context.translate(width / 2, height / 2);
    context.rotate(Math.PI / 2);
    drawFabricSwatch(context, style, 0, 0, height * 0.56, width * 0.5);
    context.restore();

    drawPill(context, 'ROTATE +90°', width / 2, Math.round(height * 0.1), {
      fill: 'rgba(17,24,39,0.82)',
      color: '#FFFFFF',
      fontSize: Math.max(16, Math.round(width * 0.028)),
    });
  } else {
    context.save();
    drawFabricSwatch(context, style, width / 2, height / 2, width * 0.56, height * 0.5);
    context.restore();
  }
}

function drawFeatureShot(
  context: CanvasRenderingContext2D,
  style: SampleStyle,
  width: number,
  height: number,
  featureIndex: number,
): void {
  context.save();

  context.fillStyle = style.primary;
  context.fillRect(0, 0, width, height);
  context.globalAlpha = 0.22;
  context.strokeStyle = style.secondary;
  context.lineWidth = 3;
  for (let offset = -height; offset < width + height; offset += 34) {
    context.beginPath();
    context.moveTo(offset, 0);
    context.lineTo(offset - height, height);
    context.stroke();
  }
  context.globalAlpha = 1;

  context.strokeStyle = style.accent;
  context.fillStyle = style.secondary;
  context.lineWidth = 6;
  context.lineCap = 'round';

  const centerX = width / 2;
  const centerY = height * 0.46;

  if (featureIndex === 0) {
    // Collar with two lapels.
    context.beginPath();
    context.moveTo(centerX - width * 0.22, centerY - height * 0.12);
    context.lineTo(centerX, centerY + height * 0.02);
    context.lineTo(centerX + width * 0.22, centerY - height * 0.12);
    context.lineTo(centerX + width * 0.14, centerY + height * 0.08);
    context.lineTo(centerX, centerY + height * 0.16);
    context.lineTo(centerX - width * 0.14, centerY + height * 0.08);
    context.closePath();
    context.fill();
    context.stroke();
  } else if (featureIndex === 1) {
    // Cuff with two buttons.
    roundedRectPath(
      context,
      centerX - width * 0.2,
      centerY - height * 0.1,
      width * 0.4,
      height * 0.2,
      16,
    );
    context.fill();
    context.stroke();
    context.fillStyle = style.accent;
    for (const offset of [-0.1, 0.1] as const) {
      context.beginPath();
      context.arc(centerX + width * offset, centerY, 12, 0, Math.PI * 2);
      context.fill();
    }
  } else if (featureIndex === 2) {
    // Patch pocket with a top stitch.
    roundedRectPath(
      context,
      centerX - width * 0.18,
      centerY - height * 0.12,
      width * 0.36,
      height * 0.26,
      10,
    );
    context.fill();
    context.stroke();
    context.beginPath();
    context.moveTo(centerX - width * 0.16, centerY - height * 0.04);
    context.lineTo(centerX + width * 0.16, centerY - height * 0.04);
    context.stroke();
  } else if (featureIndex === 3) {
    // Two rows of zigzag stitching.
    for (const row of [0, 1] as const) {
      const baseY = centerY + row * height * 0.12;
      let x = centerX - width * 0.24;
      let up = row === 0;
      context.beginPath();
      context.moveTo(x, baseY);
      while (x < centerX + width * 0.24) {
        x += width * 0.03;
        context.lineTo(x, baseY + (up ? -height * 0.05 : height * 0.05));
        up = !up;
      }
      context.stroke();
    }
  } else {
    // Double-stitched hem.
    for (const offset of [0.03, 0.09] as const) {
      context.beginPath();
      context.moveTo(centerX - width * 0.28, centerY + height * offset);
      context.lineTo(centerX + width * 0.28, centerY + height * offset);
      context.stroke();
    }
  }

  context.restore();
}

function drawMarkerCard(
  context: CanvasRenderingContext2D,
  style: SampleStyle,
  sku: string,
  width: number,
  height: number,
): void {
  const backdrop = context.createLinearGradient(0, 0, 0, height);
  backdrop.addColorStop(0, '#F2F4F7');
  backdrop.addColorStop(1, '#DDE1E6');
  context.fillStyle = backdrop;
  context.fillRect(0, 0, width, height);

  const bagX = width * 0.06;
  const bagY = height * 0.08;
  const bagWidth = width * 0.88;
  const bagHeight = height * 0.78;

  context.save();
  context.shadowColor = 'rgba(15,23,42,0.2)';
  context.shadowBlur = 18;
  context.shadowOffsetY = 8;
  roundedRectPath(context, bagX, bagY, bagWidth, bagHeight, 22);
  const bagGradient = context.createLinearGradient(
    bagX,
    bagY,
    bagX + bagWidth,
    bagY + bagHeight,
  );
  bagGradient.addColorStop(0, '#FFFFFF');
  bagGradient.addColorStop(1, '#D7DCE2');
  context.fillStyle = bagGradient;
  context.fill();
  context.restore();

  // Flap seam and closure tape strip.
  context.strokeStyle = 'rgba(75,85,99,0.35)';
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(bagX + 16, bagY + bagHeight * 0.18);
  context.lineTo(bagX + bagWidth - 16, bagY + bagHeight * 0.18);
  context.stroke();
  context.fillStyle = style.secondary;
  context.globalAlpha = 0.5;
  context.fillRect(bagX + bagWidth * 0.62, bagY, bagWidth * 0.28, bagHeight * 0.18);
  context.globalAlpha = 1;

  // Handwritten SKU label, slightly tilted for a marker-on-plastic look.
  const labelWidth = bagWidth * 0.62;
  const labelHeight = bagHeight * 0.4;
  const labelCenterX = bagX + bagWidth * 0.46;
  const labelCenterY = bagY + bagHeight * 0.52;

  context.save();
  context.translate(labelCenterX, labelCenterY);
  context.rotate(-0.025);
  roundedRectPath(
    context,
    -labelWidth / 2,
    -labelHeight / 2,
    labelWidth,
    labelHeight,
    12,
  );
  context.fillStyle = '#FDFDFB';
  context.fill();
  context.strokeStyle = 'rgba(17,24,39,0.25)';
  context.lineWidth = 2;
  context.stroke();

  context.fillStyle = '#161616';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `bold ${Math.round(labelHeight * 0.5)}px "Marker Felt", "Bradley Hand", "Segoe Print", "Comic Sans MS", cursive`;
  context.fillText(sku, 0, -labelHeight * 0.08, labelWidth - 30);

  context.strokeStyle = '#161616';
  context.lineWidth = Math.max(4, labelHeight * 0.028);
  context.beginPath();
  context.moveTo(-labelWidth * 0.3, labelHeight * 0.22);
  context.quadraticCurveTo(0, labelHeight * 0.3, labelWidth * 0.3, labelHeight * 0.2);
  context.stroke();
  context.restore();

  // Small palette tab so every mailer still feels item-specific.
  context.fillStyle = style.primary;
  context.fillRect(
    bagX + bagWidth * 0.9,
    bagY + bagHeight * 0.28,
    bagWidth * 0.03,
    bagHeight * 0.2,
  );

  context.fillStyle = '#111827';
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.font = `bold ${Math.round(width * 0.033)}px "Helvetica Neue", Arial, sans-serif`;
  context.fillText(
    'POLY MAILER · MARKER PHOTO (EXCLUDE)',
    width / 2,
    bagY + bagHeight + height * 0.03,
    width * 0.9,
  );

  drawSampleMark(context, width, height);
}

function renderShot(
  context: CanvasRenderingContext2D,
  style: SampleStyle,
  sku: string,
  spec: ShotSpec,
  itemIndex: number,
): void {
  const { width, height } = spec;

  switch (spec.kind) {
    case 'front':
      fillBackdrop(context, width, height);
      drawGarment(context, style, width / 2, height * 0.54, width * 0.56, height * 0.56, false);
      drawBadge(context, sku, style.name, width);
      drawShotLabel(context, spec.label, width, height);
      drawSampleMark(context, width, height);
      break;
    case 'back':
      fillBackdrop(context, width, height);
      drawGarment(context, style, width / 2, height * 0.54, width * 0.56, height * 0.56, true);
      drawBadge(context, sku, style.name, width);
      drawShotLabel(context, spec.label, width, height);
      break;
    case 'flat':
      fillBackdrop(context, width, height);
      drawGarment(context, style, width / 2, height * 0.5, width * 0.42, height * 0.66, false);
      drawBadge(context, sku, style.name, width);
      drawShotLabel(context, spec.label, width, height);
      break;
    case 'ruler':
      fillBackdrop(context, width, height);
      drawRuler(context, width, height, style);
      drawShotLabel(context, spec.label, width, height);
      break;
    case 'care':
      drawCareTag(context, style, sku, width, height);
      break;
    case 'detail':
      fillBackdrop(context, width, height);
      drawDetailShot(
        context,
        style,
        width,
        height,
        ROTATED_DETAIL_ITEM_INDICES.has(itemIndex),
      );
      drawShotLabel(
        context,
        ROTATED_DETAIL_ITEM_INDICES.has(itemIndex) ? 'DETAIL / ROTATED' : 'DETAIL / FABRIC',
        width,
        height,
      );
      break;
    case 'feature':
      drawFeatureShot(context, style, width, height, spec.featureIndex ?? 0);
      drawShotLabel(context, spec.label, width, height);
      break;
    case 'marker':
      drawMarkerCard(context, style, sku, width, height);
      break;
  }
}

function encodeCanvasToJpeg(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode a sample image.'));
      },
      SAMPLE_IMAGE_MIME,
      quality,
    );
  });
}

/**
 * Generates the full 20-SKU / 240-photo sample batch in memory. The batch is
 * deterministic (styles, SKUs, file names and EXIF timestamps), and the shared
 * canvas is reused across every shot and zeroed in `finally`.
 */
export async function generateSampleBatch(
  onProgress?: (progress: { generated: number; total: number }) => void,
): Promise<IngestResult> {
  if (typeof document === 'undefined') {
    throw new Error('The sample generator requires a browser document.');
  }

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  const assets: PhotoAsset[] = [];
  const blobs = new Map<string, File>();
  let totalSizeBytes = 0;
  let generated = 0;

  try {
    for (let itemIndex = 0; itemIndex < SAMPLE_ITEM_COUNT; itemIndex += 1) {
      const style = SAMPLE_STYLES[itemIndex];
      const sku = `${SAMPLE_SKU_PREFIX}${SAMPLE_SKU_START + itemIndex}`;

      for (let shotIndex = 0; shotIndex < SAMPLE_PHOTOS_PER_ITEM; shotIndex += 1) {
        const globalIndex = itemIndex * SAMPLE_PHOTOS_PER_ITEM + shotIndex;
        const spec = getShotSpec(shotIndex);

        canvas.width = spec.width;
        canvas.height = spec.height;
        renderShot(context, style, sku, spec, itemIndex);

        const jpeg = await encodeCanvasToJpeg(canvas, SAMPLE_JPEG_QUALITY);
        const fileName = `IMG_${String(globalIndex + 1).padStart(4, '0')}.JPG`;
        const exifCapturedAtMs = SAMPLE_EXIF_START_MS + globalIndex * SAMPLE_EXIF_STEP_MS;
        const file = new File([jpeg], fileName, {
          type: SAMPLE_IMAGE_MIME,
          lastModified: exifCapturedAtMs,
        });
        const photoId = `sample-${String(globalIndex + 1).padStart(4, '0')}`;

        assets.push({
          id: photoId,
          originalName: fileName,
          relativePath: fileName,
          mimeType: SAMPLE_IMAGE_MIME,
          sizeBytes: file.size,
          lastModifiedMs: exifCapturedAtMs,
          exifCapturedAtMs,
          exifOrientation: 1,
          naturalWidth: spec.width,
          naturalHeight: spec.height,
          role: 'active',
          rotation: 0,
        });
        blobs.set(photoId, file);
        totalSizeBytes += file.size;

        generated += 1;
        onProgress?.({ generated, total: SAMPLE_TOTAL_PHOTOS });

        if (globalIndex % 8 === 0) {
          await yieldToUi();
        }
      }
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }

  const sortDecision: DefaultSortDecision = {
    sortMode: 'exif-asc',
    exifCount: SAMPLE_TOTAL_PHOTOS,
    totalCount: SAMPLE_TOTAL_PHOTOS,
    exifRatio: 1,
  };

  return {
    assets,
    blobs,
    skippedFiles: [],
    sortDecision,
    totalSizeBytes,
  };
}

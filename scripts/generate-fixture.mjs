#!/usr/bin/env node
/**
 * PackSKU stress fixture generator.
 *
 * Generates real, spec-compliant ITU-T T.81 Baseline JPEG files on disk for local
 * 300-photo (>= 1 GB) memory stress testing. Every file decodes at full resolution
 * in Chrome/Safari and carries a unique DateTimeOriginal EXIF timestamp.
 *
 * Zero dependencies. Usage:
 *   node scripts/generate-fixture.mjs
 *   node scripts/generate-fixture.mjs --out /tmp/batch --count 300 --min-bytes 3500000
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULTS = {
  out: '/tmp/packsku-stress-300',
  count: 300,
  width: 3072,
  height: 2304,
  minBytes: 3_500_000,
};

const QUALITY = 90;
const MAX_COM_DATA = 65_500;
const EXIF_BASE_MS = Date.UTC(2026, 0, 1, 8, 0, 0);
const EXIF_SECONDS_STEP = 5;

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40,
  48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
  54, 47, 55, 62, 63,
];

const LUMA_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16,
  24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109,
  103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120,
  101, 72, 92, 95, 98, 112, 100, 103, 99,
];

const CHROMA_QUANT = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56,
  99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

// ITU-T T.81 Annex K Huffman tables.
const DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUMA_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DC_CHROMA_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHROMA_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUMA_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06,
  0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
  0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72,
  0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45,
  0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
  0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75,
  0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3,
  0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
  0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9,
  0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4,
  0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];
const AC_CHROMA_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHROMA_VALS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41,
  0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
  0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1,
  0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44,
  0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
  0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74,
  0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a,
  0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
  0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7,
  0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4,
  0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];

function fail(message) {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  const flags = {
    '--out': 'out',
    '--count': 'count',
    '--width': 'width',
    '--height': 'height',
    '--min-bytes': 'minBytes',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(
        [
          'Usage: node scripts/generate-fixture.mjs [options]',
          '',
          '  --out <dir>          Output directory (default /tmp/packsku-stress-300)',
          '  --count <n>          Number of JPEG files (default 300)',
          '  --width <px>         Width in pixels, multiple of 8 (default 3072)',
          '  --height <px>        Height in pixels, multiple of 8 (default 2304)',
          '  --min-bytes <bytes>  Minimum bytes per file via legal COM padding (default 3500000)',
          '',
        ].join('\n'),
      );
      process.exit(0);
    }

    const key = flags[arg];
    if (!key) fail(`unknown option: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined) fail(`missing value for ${arg}`);
    i += 1;

    if (key === 'out') {
      opts.out = value;
    } else {
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        fail(`${arg} must be a positive integer`);
      }
      opts[key] = parsed;
    }
  }

  if (opts.width % 8 !== 0 || opts.height % 8 !== 0) {
    fail('--width and --height must be multiples of 8');
  }
  if (opts.width > 65_535 || opts.height > 65_535) {
    fail('--width and --height must be <= 65535');
  }
  return opts;
}

function scaledQuant(base) {
  const factor = QUALITY < 50 ? 5000 / QUALITY : 200 - QUALITY * 2;
  return Math.min(255, Math.max(1, Math.floor((base * factor + 50) / 100)));
}

function buildCodes(bits, values) {
  const codes = new Array(256);
  let code = 0;
  let index = 0;
  for (let length = 1; length <= 16; length += 1) {
    for (let i = 0; i < bits[length - 1]; i += 1) {
      codes[values[index]] = { code, length };
      code += 1;
      index += 1;
    }
    code <<= 1;
  }
  return codes;
}

class ByteWriter {
  constructor(initialCapacity = 1 << 20) {
    this.buf = new Uint8Array(initialCapacity);
    this.len = 0;
  }

  ensure(extra) {
    const needed = this.len + extra;
    if (needed <= this.buf.length) return;
    let capacity = this.buf.length;
    while (capacity < needed) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  u8(value) {
    this.ensure(1);
    this.buf[this.len] = value & 0xff;
    this.len += 1;
  }

  u16be(value) {
    this.ensure(2);
    this.buf[this.len] = (value >>> 8) & 0xff;
    this.buf[this.len + 1] = value & 0xff;
    this.len += 2;
  }

  bytes(array) {
    this.ensure(array.length);
    this.buf.set(array, this.len);
    this.len += array.length;
  }

  /** Appends zero bytes without touching the zero-initialised backing store. */
  zeros(count) {
    this.ensure(count);
    this.len += count;
  }

  result() {
    return this.buf.subarray(0, this.len);
  }
}

function writeMarker(writer, marker) {
  writer.u8(0xff);
  writer.u8(marker);
}

function writeSegment(writer, marker, payload) {
  writeMarker(writer, marker);
  writer.u16be(payload.length + 2);
  writer.bytes(payload);
}

function makeBitWriter(writer) {
  let bitBuffer = 0;
  let bitCount = 0;

  const emit = (byte) => {
    if (byte === 0xff) {
      writer.u8(0xff);
      writer.u8(0x00);
    } else {
      writer.u8(byte);
    }
  };

  return {
    write(code, length) {
      bitBuffer = ((bitBuffer << length) | (code & ((1 << length) - 1))) >>> 0;
      bitCount += length;
      while (bitCount >= 8) {
        bitCount -= 8;
        emit((bitBuffer >>> bitCount) & 0xff);
      }
      bitBuffer = bitCount > 0 ? bitBuffer & ((1 << bitCount) - 1) : 0;
    },
    flush() {
      if (bitCount > 0) {
        emit((bitBuffer << (8 - bitCount)) & 0xff);
        bitBuffer = 0;
        bitCount = 0;
      }
    },
  };
}

function writeDcDiff(bits, table, diff) {
  const magnitude = diff < 0 ? -diff : diff;
  const category = magnitude === 0 ? 0 : 32 - Math.clz32(magnitude);
  const entry = table[category];
  bits.write(entry.code, entry.length);
  if (category > 0) {
    const amplitude = diff < 0 ? diff + (1 << category) - 1 : diff;
    bits.write(amplitude, category);
  }
}

function u16le(target, offset, value) {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
}

function u32le(target, offset, value) {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function writeEntry(target, offset, tag, type, count, value) {
  u16le(target, offset, tag);
  u16le(target, offset + 2, type);
  u32le(target, offset + 4, count);
  u32le(target, offset + 8, value);
}

function writeAsciiDate(target, offset, date) {
  for (let i = 0; i < 20; i += 1) {
    target[offset + i] = i < date.length ? date.charCodeAt(i) : 0;
  }
}

function formatExifDate(epochMs) {
  const date = new Date(epochMs);
  const pad = (value) => String(value).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}:${pad(date.getUTCMonth() + 1)}:` +
    `${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:` +
    `${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  );
}

/** Builds an APP1 Exif segment with DateTime, DateTimeOriginal and DateTimeDigitized. */
function buildExifPayload(date) {
  const payload = new Uint8Array(6 + 128);
  payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0); // "Exif\0\0"
  const tiff = payload.subarray(6);

  tiff[0] = 0x49; // 'I'
  tiff[1] = 0x49; // 'I' (little-endian)
  tiff[2] = 0x2a;
  tiff[3] = 0x00;
  u32le(tiff, 4, 8);

  // IFD0: DateTime + Exif IFD pointer.
  u16le(tiff, 8, 2);
  writeEntry(tiff, 10, 0x0132, 2, 20, 68);
  writeEntry(tiff, 22, 0x8769, 4, 1, 38);
  u32le(tiff, 34, 0);

  // Exif IFD: DateTimeOriginal + DateTimeDigitized.
  u16le(tiff, 38, 2);
  writeEntry(tiff, 40, 0x9003, 2, 20, 88);
  writeEntry(tiff, 52, 0x9004, 2, 20, 108);
  u32le(tiff, 64, 0);

  writeAsciiDate(tiff, 68, date);
  writeAsciiDate(tiff, 88, date);
  writeAsciiDate(tiff, 108, date);
  return payload;
}

function buildJfifPayload() {
  return new Uint8Array([
    0x4a, 0x46, 0x49, 0x46, 0x00, // "JFIF\0"
    0x01, 0x01, // version 1.01
    0x00, // density units
    0x00, 0x01, 0x00, 0x01, // 1x1 density
    0x00, 0x00, // no thumbnail
  ]);
}

function buildDqtPayload(luma, chroma) {
  const payload = new Uint8Array(2 + 64 * 2);
  payload[0] = 0x00;
  for (let i = 0; i < 64; i += 1) payload[1 + i] = luma[ZIGZAG[i]];
  payload[65] = 0x01;
  for (let i = 0; i < 64; i += 1) payload[66 + i] = chroma[ZIGZAG[i]];
  return payload;
}

function buildSof0Payload(width, height) {
  return new Uint8Array([
    8,
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
    3,
    1, 0x22, 0, // Y: 2x2 sampling, quant table 0
    2, 0x11, 1, // Cb: 1x1, table 1
    3, 0x11, 1, // Cr: 1x1, table 1
  ]);
}

function buildDhtPayload() {
  const tables = [
    [0x00, DC_LUMA_BITS, DC_LUMA_VALS],
    [0x10, AC_LUMA_BITS, AC_LUMA_VALS],
    [0x01, DC_CHROMA_BITS, DC_CHROMA_VALS],
    [0x11, AC_CHROMA_BITS, AC_CHROMA_VALS],
  ];
  let size = 0;
  for (const [, bits, values] of tables) size += 1 + 16 + values.length;

  const payload = new Uint8Array(size);
  let offset = 0;
  for (const [info, bits, values] of tables) {
    payload[offset] = info;
    offset += 1;
    for (let i = 0; i < 16; i += 1) payload[offset + i] = bits[i];
    offset += 16;
    for (const value of values) {
      payload[offset] = value;
      offset += 1;
    }
  }
  return payload;
}

const SOS_PAYLOAD = new Uint8Array([
  3,
  1, 0x00,
  2, 0x11,
  3, 0x11,
  0, 63, 0,
]);

function hslToRgb(hue, saturation, lightness) {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n) => {
    const k = (n + hue * 12) % 12;
    return lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [
    Math.round(channel(0) * 255),
    Math.round(channel(8) * 255),
    Math.round(channel(4) * 255),
  ];
}

/**
 * Builds a 64-colour palette for one file. Index 63 is a bright "frame" colour
 * used on the outer block border so thumbnails are clearly non-blank.
 */
function buildPalette(fileIndex, lumaDcQuant, chromaDcQuant) {
  const baseHue = (fileIndex * 47) % 360;
  const palette = new Array(64);
  for (let i = 0; i < 64; i += 1) {
    const hue = (baseHue + i * 5.625 + (i % 7) * 3) / 360;
    const saturation = 0.55 + ((i * 3) % 5) * 0.05;
    const lightness = i === 63 ? 0.9 : 0.36 + ((i * 7) % 4) * 0.09;
    const [r, g, b] = hslToRgb(hue, saturation, lightness);
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
    const cr = 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
    palette[i] = {
      dcY: Math.round((8 * (y - 128)) / lumaDcQuant),
      dcCb: Math.round((8 * (cb - 128)) / chromaDcQuant),
      dcCr: Math.round((8 * (cr - 128)) / chromaDcQuant),
    };
  }
  return palette;
}

function blockPaletteIndex(x, y, blocksX, blocksY, fileIndex) {
  if (x === 0 || y === 0 || x === blocksX - 1 || y === blocksY - 1) return 63;
  return (x * 3 + y * 7 + fileIndex * 13) & 63;
}

/**
 * Encodes a full-resolution baseline JPEG whose 8x8 blocks are flat palette
 * colours. Encoding is block-DC-only, so 300 multi-megapixel files stay fast.
 */
function encodeJpeg(fileIndex, opts, tables) {
  const { width, height, minBytes } = opts;
  const mcuCols = Math.ceil(width / 16);
  const mcuRows = Math.ceil(height / 16);
  const blocksX = mcuCols * 2;
  const blocksY = mcuRows * 2;

  const palette = buildPalette(
    fileIndex,
    tables.lumaDcQuant,
    tables.chromaDcQuant,
  );
  const writer = new ByteWriter(1 << 20);

  writeMarker(writer, 0xd8); // SOI
  writeSegment(writer, 0xe0, buildJfifPayload()); // APP0
  writeSegment(
    writer,
    0xe1,
    buildExifPayload(
      formatExifDate(EXIF_BASE_MS + fileIndex * EXIF_SECONDS_STEP * 1000),
    ),
  ); // APP1
  writeSegment(writer, 0xdb, tables.dqtPayload); // DQT
  writeSegment(writer, 0xc0, buildSof0Payload(width, height)); // SOF0
  writeSegment(writer, 0xc4, tables.dhtPayload); // DHT
  writeSegment(writer, 0xda, SOS_PAYLOAD); // SOS

  const bits = makeBitWriter(writer);
  const eobLuma = tables.acCodesLuma[0x00];
  const eobChroma = tables.acCodesChroma[0x00];
  let prevY = 0;
  let prevCb = 0;
  let prevCr = 0;

  for (let mcuY = 0; mcuY < mcuRows; mcuY += 1) {
    for (let mcuX = 0; mcuX < mcuCols; mcuX += 1) {
      let sumCb = 0;
      let sumCr = 0;

      for (let by = 0; by < 2; by += 1) {
        for (let bx = 0; bx < 2; bx += 1) {
          const px = mcuX * 2 + bx;
          const py = mcuY * 2 + by;
          const entry =
            palette[blockPaletteIndex(px, py, blocksX, blocksY, fileIndex)];

          writeDcDiff(bits, tables.dcCodesLuma, entry.dcY - prevY);
          prevY = entry.dcY;
          bits.write(eobLuma.code, eobLuma.length);

          sumCb += entry.dcCb;
          sumCr += entry.dcCr;
        }
      }

      const cb = Math.round(sumCb / 4);
      writeDcDiff(bits, tables.dcCodesChroma, cb - prevCb);
      prevCb = cb;
      bits.write(eobChroma.code, eobChroma.length);

      const cr = Math.round(sumCr / 4);
      writeDcDiff(bits, tables.dcCodesChroma, cr - prevCr);
      prevCr = cr;
      bits.write(eobChroma.code, eobChroma.length);
    }
  }

  bits.flush();

  // Pad to --min-bytes with legal COM (0xFFFE) segments before EOI.
  for (;;) {
    const remaining = minBytes - (writer.len + 2);
    if (remaining <= 0) break;
    if (remaining <= 4) {
      writeMarker(writer, 0xfe);
      writer.u16be(2);
      break;
    }
    const dataLength = Math.min(MAX_COM_DATA, remaining - 4);
    writeMarker(writer, 0xfe);
    writer.u16be(dataLength + 2);
    writer.zeros(dataLength);
  }

  writeMarker(writer, 0xd9); // EOI
  return writer.result();
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(opts.out, { recursive: true });

  const lumaDcQuant = scaledQuant(LUMA_QUANT[0]);
  const chromaDcQuant = scaledQuant(CHROMA_QUANT[0]);
  const tables = {
    lumaDcQuant,
    chromaDcQuant,
    dqtPayload: buildDqtPayload(
      LUMA_QUANT.map(scaledQuant),
      CHROMA_QUANT.map(scaledQuant),
    ),
    dhtPayload: buildDhtPayload(),
    dcCodesLuma: buildCodes(DC_LUMA_BITS, DC_LUMA_VALS),
    dcCodesChroma: buildCodes(DC_CHROMA_BITS, DC_CHROMA_VALS),
    acCodesLuma: buildCodes(AC_LUMA_BITS, AC_LUMA_VALS),
    acCodesChroma: buildCodes(AC_CHROMA_BITS, AC_CHROMA_VALS),
  };

  const startedAt = Date.now();
  let totalBytes = 0;

  for (let i = 0; i < opts.count; i += 1) {
    const bytes = encodeJpeg(i, opts, tables);
    const filename = `IMG_${String(i + 1).padStart(4, '0')}.JPG`;
    writeFileSync(join(opts.out, filename), bytes);
    totalBytes += bytes.length;
    if (opts.count <= 10 || (i + 1) % 50 === 0 || i + 1 === opts.count) {
      process.stdout.write(
        `\rGenerated ${i + 1} / ${opts.count} (${(totalBytes / 1e9).toFixed(2)} GB)`,
      );
    }
  }
  process.stdout.write('\n');

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  process.stdout.write(
    [
      '',
      'PackSKU stress fixture complete',
      `  Output:      ${opts.out}`,
      `  Files:       ${opts.count}`,
      `  Resolution:  ${opts.width} x ${opts.height}`,
      `  Total:       ${(totalBytes / 1e9).toFixed(2)} GB (${totalBytes} bytes)`,
      `  Elapsed:     ${elapsed}s`,
      '',
    ].join('\n'),
  );
}

main();

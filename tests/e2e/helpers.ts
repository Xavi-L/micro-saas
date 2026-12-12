import { readFile } from 'node:fs/promises';
import type { Download } from '@playwright/test';

/**
 * Reads the full byte payload of a Playwright download. Prefers the live read
 * stream (works even when the browser deletes the temp file on close) and falls
 * back to the on-disk path.
 */
export async function readDownloadBytes(download: Download): Promise<Uint8Array> {
  const stream = await download.createReadStream();
  if (stream) {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    return new Uint8Array(Buffer.concat(chunks));
  }

  const filePath = await download.path();
  if (!filePath) {
    throw new Error(`Download "${download.suggestedFilename()}" has no data source.`);
  }
  return new Uint8Array(await readFile(filePath));
}

/**
 * JPEG Start-Of-Frame markers that carry the real pixel dimensions:
 * SOF0 (baseline 0xC0), SOF1 (extended sequential 0xC1) and SOF2 (progressive 0xC2).
 */
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2]);

/**
 * Scans real JPEG marker segments and returns the SOF pixel dimensions. JPEG
 * files produced by `canvas.toBlob` / `OffscreenCanvas` use SOF0 (baseline), so
 * this verifies the true encoded size rather than trusting a filename or DB row.
 */
export function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('Not a JPEG file (missing SOI marker).');
  }

  let offset = 2;
  while (offset + 1 < bytes.length) {
    // Skip any stray bytes until the next marker prefix.
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    let marker = bytes[offset + 1];
    // Collapse fill bytes (0xFF 0xFF ...).
    while (marker === 0xff) {
      offset += 1;
      marker = bytes[offset + 1];
    }

    // Standalone markers without a length field.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9) break; // EOI without any SOF.

    if (offset + 3 >= bytes.length) break;
    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segmentLength < 2) {
      throw new Error(`Malformed JPEG segment length at offset ${offset}.`);
    }

    if (SOF_MARKERS.has(marker)) {
      if (offset + 8 >= bytes.length) break;
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      return { width, height };
    }

    offset += 2 + segmentLength;
  }

  throw new Error('JPEG contains no Start-Of-Frame segment.');
}

/**
 * RFC 4180 parser: handles CRLF/CR/LF row separators, quoted fields, embedded
 * commas/newlines and doubled quotes (`""`) inside quoted fields.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let index = 0;

  const pushRow = (): void => {
    row.push(field);
    rows.push(row);
    row = [];
    field = '';
  };

  while (index < text.length) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ',') {
      row.push(field);
      field = '';
      index += 1;
      continue;
    }
    if (char === '\r' || char === '\n') {
      pushRow();
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
      continue;
    }

    field += char;
    index += 1;
  }

  // Only append a final row if the input did not end with a line break.
  if (field !== '' || row.length > 0) {
    pushRow();
  }

  return rows;
}

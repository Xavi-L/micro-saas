/**
 * SKU list parsing, auto-numbering, OS-safe folder sanitizing and conflict
 * detection (see docs/goal1-demo/04 §4). Pure TypeScript — no DOM imports.
 */
import type { ItemGroup, SkuConflict } from './types';

const SKU_HEADER_ROW = new Set(['sku', 'sku_id', 'item_sku']);
const WINDOWS_RESERVED_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/** Extracts the first CSV column from a line, honoring quoted fields and "" escapes. */
function extractFirstCsvField(line: string): string {
  if (line.startsWith('"')) {
    let value = '';
    let index = 1;
    while (index < line.length) {
      const char = line[index];
      if (char === '"') {
        if (line[index + 1] === '"') {
          value += '"';
          index += 2;
          continue;
        }
        return value.trim();
      }
      value += char;
      index += 1;
    }
    return value.trim();
  }

  const commaIndex = line.indexOf(',');
  return (commaIndex >= 0 ? line.slice(0, commaIndex) : line).trim();
}

/**
 * Parses pasted SKU text: one SKU per line, first CSV column only, blank lines
 * skipped and a leading header row (SKU / sku_id / item_sku) ignored.
 */
export function parseSkuListText(rawText: string): string[] {
  const values: string[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const value = extractFirstCsvField(trimmed);
    if (value !== '') values.push(value);
  }

  if (values.length > 0 && SKU_HEADER_ROW.has(values[0].toLowerCase())) {
    values.shift();
  }
  return values;
}

export interface SkuPatternOptions {
  prefix: string;
  startNumber: number;
  padDigits: number;
  count: number;
}

/** Generates a padded SKU sequence, e.g. { prefix: 'SKU-', startNumber: 1, padDigits: 3 } => SKU-001. */
export function generateSkuPattern(options: SkuPatternOptions): string[] {
  const { prefix, startNumber, padDigits, count } = options;
  const width = Math.max(0, Math.trunc(padDigits));
  const total = Math.max(0, Math.trunc(count));
  const start = Math.max(0, Math.trunc(startNumber));
  const result: string[] = [];
  for (let i = 0; i < total; i += 1) {
    result.push(`${prefix}${String(start + i).padStart(width, '0')}`);
  }
  return result;
}

/**
 * Six-step OS-safe folder name derivation from 04 §4.2:
 * trim -> illegal/control chars to '-' -> whitespace to '_' -> collapse/strip
 * '-' and '.' -> Windows reserved suffix -> truncate to 64 chars.
 */
export function sanitizeSkuForPath(skuRaw: string): string {
  const trimmed = skuRaw.trim();
  if (trimmed === '') return '';

  // Step 2: Windows/macOS illegal path characters and ASCII control characters.
  let result = trimmed.replace(/[/\\:*?"<>|\x00-\x1f]/g, '-');
  // Step 3: whitespace runs become underscores.
  result = result.replace(/\s+/g, '_');
  // Step 4: collapse hyphens, strip leading/trailing dots and hyphens.
  result = result.replace(/-+/g, '-');
  result = result.replace(/^[.-]+/, '').replace(/[.-]+$/, '');
  // Step 5: Windows device reserved names.
  if (WINDOWS_RESERVED_NAME.test(result)) {
    result = `${result}_SKU`;
  }
  // Step 6: truncate and strip any trailing dot/hyphen exposed by truncation.
  result = result.slice(0, 64);
  result = result.replace(/[.-]+$/, '');
  // Re-check after truncation: e.g. "CON" + "." * 62 + "a" truncates to "CON".
  if (WINDOWS_RESERVED_NAME.test(result)) {
    result = `${result}_SKU`;
  }
  return result;
}

function pushInto(map: Map<string, string[]>, key: string, groupId: string): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(groupId);
  } else {
    map.set(key, [groupId]);
  }
}

/**
 * Detects both raw case-insensitive SKU duplicates and sanitized folder-name
 * collisions (e.g. "A/1" vs "A-1" both becoming "A-1").
 */
export function detectSkuConflicts(
  groups: ReadonlyArray<Pick<ItemGroup, 'id' | 'sku'>>,
): SkuConflict[] {
  const byRaw = new Map<string, string[]>();
  const bySafe = new Map<string, string[]>();

  for (const group of groups) {
    const raw = group.sku.trim();
    if (raw === '') continue;
    pushInto(byRaw, raw.toLowerCase(), group.id);
    const safe = sanitizeSkuForPath(raw).toLowerCase();
    if (safe !== '') pushInto(bySafe, safe, group.id);
  }

  const conflicts: SkuConflict[] = [];
  for (const [key, groupIds] of byRaw) {
    if (groupIds.length > 1) {
      conflicts.push({ type: 'duplicate-raw', key, groupIds: [...groupIds] });
    }
  }
  for (const [key, groupIds] of bySafe) {
    if (groupIds.length > 1) {
      conflicts.push({ type: 'duplicate-sanitized', key, groupIds: [...groupIds] });
    }
  }
  return conflicts;
}

/** Applies a SKU list to groups in order, either filling blanks or overwriting all. */
export function applySkuListToGroups(
  groups: ReadonlyArray<ItemGroup>,
  skuList: ReadonlyArray<string>,
  mode: 'fill-empty' | 'overwrite-all',
): ItemGroup[] {
  let cursor = 0;
  return groups.map((group) => {
    if (mode === 'overwrite-all') {
      if (cursor >= skuList.length) return { ...group };
      const sku = skuList[cursor].trim();
      cursor += 1;
      return { ...group, sku };
    }

    if (group.sku.trim() !== '' || cursor >= skuList.length) return { ...group };
    const sku = skuList[cursor].trim();
    cursor += 1;
    return { ...group, sku };
  });
}

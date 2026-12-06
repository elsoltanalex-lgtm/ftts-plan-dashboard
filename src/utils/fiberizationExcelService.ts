// src/utils/fiberizationExcelService.ts
// Excel parsers, multi-row/blank-row header detector, serial date converters, normalizers,
// quota engine, and template exporters for the Fiberization & Materials module

import * as XLSX from 'xlsx';
import { normalizeSectorName } from './sectorPermissions';
import type {
  CompanyActivityProgressItem,
  CompanyStockRecord,
  ConsumptionRateItem,
  FiberizationProjectRow,
  FiberizationProjectSummary,
  FiberizationTechnology,
  IssuanceQuotaCheckResult,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
  MaterialRequestCheckVerdict,
  ProjectAllocationRecord,
  ProjectCompanyBreakdown,
  ProjectMaterialQuotaStatus,
  QuotaStatus,
} from '../types/fiberization';

/**
 * Normalizes a write-off code (رقم الشطب) for matching while keeping leading zeros intact.
 * Collapses whitespace around slashes/hyphens (e.g. "7/5/ 1658" -> "7/5/1658").
 */
export function normalizeWriteOffCode(raw: unknown): string {
  const str = String(raw ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (!str) return '';
  return str
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

/**
 * Cleanly formats display write-off code without uppercasing non-latin text unnecessarily,
 * while removing stray spaces around separators.
 */
export function cleanWriteOffCodeDisplay(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ');
}

/**
 * Normalizes Technology strictly to 'Traditional' or 'ODN' (case-insensitive).
 */
export function normalizeTechnology(raw: unknown): FiberizationTechnology {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'odn' || val.includes('odn')) return 'ODN';
  return 'Traditional';
}

/**
 * Converts Excel serial dates (e.g. 46120), Date instances, or DD/MM/YYYY & YYYY/MM/DD strings
 * into clean 'YYYY-MM-DD' format, while preserving meaningful non-date strings like "لم يتم التكليف".
 */
export function convertExcelDateToISO(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getUTCFullYear();
    const m = String(raw.getUTCMonth() + 1).padStart(2, '0');
    const d = String(raw.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const trimmed = String(raw).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!trimmed) return '';

  // Pure numeric Excel serial date (covers ~1954 to ~2118)
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (serial >= 20000 && serial <= 80000) {
      const utcMs = Math.round(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
      const dt = new Date(utcMs);
      if (!Number.isNaN(dt.getTime())) {
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(dt.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    }
    return trimmed;
  }

  // ISO-like YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = trimmed.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s].*)?$/);
  if (ymdMatch) {
    const [, y, m, d] = ymdMatch;
    const month = Number(m);
    const day = Number(d);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Day-first DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const day = Number(d);
    const month = Number(m);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return trimmed;
}

function toNumberSafe(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw ?? '').replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundQty(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 10000) / 10000;
}

/**
 * Arabic + English header normalizer: unifies Alef/TaaMarbuta/Yaa and strips separators.
 */
export function cleanHeaderKey(header: unknown): string {
  return String(header ?? '')
    .replace(/[\u200B-\u200D\uFEFF\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim()
    .toLowerCase()
    .replace(/[\s_.\-/()]+/g, '');
}

function buildHeaderIndexMap(headers: unknown[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  headers.forEach((h, idx) => {
    const key = cleanHeaderKey(h);
    if (!key) return;
    const existing = map.get(key) || [];
    if (!existing.includes(idx)) existing.push(idx);
    map.set(key, existing);
  });
  return map;
}

interface HeaderBlockDetection {
  headerStartIdx: number;
  headerEndIdx: number;
  dataStartIdx: number;
  headerMap: Map<string, number[]>;
  score: number;
}

const FIBERIZATION_HEADER_KEYWORDS = new Set([
  'projectcode', 'projectlongcode', 'regionaldirectors', 'regionalsectors',
  'executionsectors', 'executiongms', 'executiondepartments', 'regionalgms',
  'projectname', 'exchange', 'plannedyear', 'msan', 'customers',
  'homepassed', 'passivenodes', 'technology', 'podate', 'company',
  'activity', 'achievedpassivenodes', 'achievedmsan',
]);

const MATERIALS_HEADER_KEYWORDS = new Set([
  'رقمالشطب', 'writeoffcode', 'materialcode', 'كودالشطب', 'كودالصنف',
  'اسمالصنف', 'اسمالصنف4', 'اسمالصنف1', 'itemname', 'description',
  'الوحده', 'unit',
]);

const RATES_HEADER_KEYWORDS = new Set([
  'رقمالشطب', 'writeoffcode', 'ratepermsan', 'rateperpassivenode',
  'معدلmsan', 'معدلpassivenode', 'لكلmsan', 'لكلpassivenode',
  'معدلكلكابينه', 'معدلالكابينه', 'ratepercabinet', 'مهماتتخصايمرحله', 'stage', 'المرحله',
  'technology', 'التقنيه', 'اسمالصنف', 'itemname',
]);

/**
 * Scans up to 35 leading rows (skipping blank/banner rows) and merges 2-row headers
 * when multi-row Excel headers split group titles and sub-headers across consecutive rows.
 */
function findBestHeaderBlock(
  aoa: unknown[][],
  keywords: Set<string>,
  requiredPredicate: (keys: Set<string>) => boolean
): HeaderBlockDetection | null {
  const maxScan = Math.min(35, aoa.length);
  let bestRowIdx = -1;
  let bestScore = 0;

  for (let i = 0; i < maxScan; i++) {
    const row = aoa[i];
    if (!Array.isArray(row) || row.every((c) => String(c ?? '').trim() === '')) continue;

    const cleanedCells = row.map(cleanHeaderKey).filter(Boolean);
    const uniqueMatched = new Set(cleanedCells.filter((k) => keywords.has(k)));
    if (uniqueMatched.size > bestScore) {
      bestScore = uniqueMatched.size;
      bestRowIdx = i;
    }
  }

  // Also check 2-row merged header combinations in case keywords are split across consecutive non-empty rows
  let bestMerged: HeaderBlockDetection | null = null;
  for (let i = 0; i < maxScan - 1; i++) {
    const r1 = aoa[i];
    const r2 = aoa[i + 1];
    if (!Array.isArray(r1) || !Array.isArray(r2)) continue;
    if (r1.every((c) => String(c ?? '').trim() === '') || r2.every((c) => String(c ?? '').trim() === '')) {
      continue;
    }
    const width = Math.max(r1.length, r2.length);
    const combinedMatched = new Set<string>();
    const r1Matched = new Set<string>();
    const r2Matched = new Set<string>();

    for (let col = 0; col < width; col++) {
      const k1 = cleanHeaderKey(r1[col]);
      const k2 = cleanHeaderKey(r2[col]);
      const kBoth = cleanHeaderKey(`${r1[col] ?? ''} ${r2[col] ?? ''}`);
      if (keywords.has(k1)) {
        combinedMatched.add(k1);
        r1Matched.add(k1);
      }
      if (keywords.has(k2)) {
        combinedMatched.add(k2);
        r2Matched.add(k2);
      }
      if (keywords.has(kBoth)) {
        combinedMatched.add(kBoth);
      }
    }

    const row2HasWriteOffCode = r2.some((c) => /^\s*\d{2,}\/\d{2,}/.test(String(c ?? '')));
    if (
      !row2HasWriteOffCode &&
      combinedMatched.size >= 2 &&
      requiredPredicate(combinedMatched) &&
      r2Matched.size > 0 &&
      (combinedMatched.size > bestScore || (i === bestRowIdx && r2Matched.size >= 1))
    ) {
      const extraFromR2 = Array.from(r2Matched).filter((k) => !r1Matched.has(k));
      const hasMergedConcatMatches = combinedMatched.size > r1Matched.size;
      if ((extraFromR2.length > 0 || hasMergedConcatMatches) && (!bestMerged || combinedMatched.size > bestMerged.score)) {
        const mergedMap = new Map<string, number[]>();
        for (let col = 0; col < width; col++) {
          for (const candidate of [
            cleanHeaderKey(r1[col]),
            cleanHeaderKey(r2[col]),
            cleanHeaderKey(`${r1[col] ?? ''} ${r2[col] ?? ''}`),
          ]) {
            if (!candidate) continue;
            const list = mergedMap.get(candidate) || [];
            if (!list.includes(col)) list.push(col);
            mergedMap.set(candidate, list);
          }
        }
        bestMerged = {
          headerStartIdx: i,
          headerEndIdx: i + 1,
          dataStartIdx: i + 2,
          headerMap: mergedMap,
          score: combinedMatched.size,
        };
      }
    }
  }

  if (bestMerged) return bestMerged;

  if (bestRowIdx === -1 || bestScore === 0) return null;
  const headerMap = buildHeaderIndexMap(aoa[bestRowIdx] || []);
  const keySet = new Set(headerMap.keys());
  if (!requiredPredicate(keySet)) return null;

  return {
    headerStartIdx: bestRowIdx,
    headerEndIdx: bestRowIdx,
    dataStartIdx: bestRowIdx + 1,
    headerMap,
    score: bestScore,
  };
}

function getRowCellByAliases(
  row: unknown[],
  headerMap: Map<string, number[]>,
  aliases: string[],
  preferLast = false
): unknown {
  for (const alias of aliases) {
    const key = cleanHeaderKey(alias);
    const indices = headerMap.get(key);
    if (indices && indices.length > 0) {
      const ordered = preferLast ? [...indices].reverse() : indices;
      for (const idx of ordered) {
        const val = row[idx];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return val;
        }
      }
      return row[ordered[0]];
    }
  }
  return '';
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface ParseFiberizationResult {
  rows: FiberizationProjectRow[];
  sheetName: string;
  headerRowNumber: number;
  totalDataRows: number;
  skippedRows: number;
  skippedReasons: string[];
}

const fiberizationPredicate = (keys: Set<string>) =>
  (keys.has('projectcode') || keys.has('projectlongcode') || keys.has('projectname')) &&
  (keys.has('msan') || keys.has('passivenodes') || keys.has('activity') || keys.has('technology') || keys.has('projectcode'));

/**
 * Parses a Fiberization2 / Sheet1 Excel workbook into normalized FiberizationProjectRow items.
 * Handles leading blank rows, banner rows, multi-row headers, and multi-sheet workbooks.
 */
export function parseFiberizationProjectsExcel(
  buffer: ArrayBuffer,
  forcedSheetName?: string
): ParseFiberizationResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف الإكسيل لا يحتوي على أي أوراق عمل.');
  }

  let chosenSheet = forcedSheetName || '';
  let chosenAoa: unknown[][] = [];
  let chosenHeader: HeaderBlockDetection | null = null;

  const orderedSheets = forcedSheetName
    ? [forcedSheetName]
    : [
        ...wb.SheetNames.filter((n) => n.toLowerCase().includes('fiberization')),
        ...wb.SheetNames.filter((n) => !n.toLowerCase().includes('fiberization')),
      ];

  for (const name of orderedSheets) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const detected = findBestHeaderBlock(aoa, FIBERIZATION_HEADER_KEYWORDS, fiberizationPredicate);
    if (detected && (!chosenHeader || detected.score > chosenHeader.score)) {
      chosenSheet = name;
      chosenAoa = aoa;
      chosenHeader = detected;
      if (name.toLowerCase().includes('fiberization')) break;
    }
  }

  if (!chosenHeader || !chosenSheet) {
    throw new Error(
      `لم يتم العثور على شيت أو أعمدة Fiberization2 المطلوبة (Project Code / Project Long Code / Project Name / MSAN / Passive Nodes / Activity) في الأوراق: [${wb.SheetNames.join(', ')}].`
    );
  }

  const { headerMap, dataStartIdx, headerEndIdx } = chosenHeader;
  const chosenWs = wb.Sheets[chosenSheet];
  const rangeStartRow = chosenWs?.['!ref'] ? XLSX.utils.decode_range(chosenWs['!ref']).s.r : 0;
  const rows: FiberizationProjectRow[] = [];
  let totalDataRows = 0;
  let skippedRows = 0;
  const skippedReasons: string[] = [];
  const now = new Date().toISOString();

  for (let i = dataStartIdx; i < chosenAoa.length; i++) {
    const r = chosenAoa[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) {
      continue;
    }
    totalDataRows++;

    const projectCode = String(getRowCellByAliases(r, headerMap, ['Project Code', 'project_code', 'كود المشروع'])).trim();
    const projectLongCode = String(getRowCellByAliases(r, headerMap, ['Project Long Code', 'project_long_code'])).trim();
    const projectName = String(getRowCellByAliases(r, headerMap, ['Project Name', 'project_name', 'اسم المشروع'])).trim();

    if (!projectCode && !projectLongCode && !projectName) {
      skippedRows++;
      if (skippedReasons.length < 5) {
        skippedReasons.push(`صف ${i + 1}: لا يحتوي على Project Code أو Project Long Code أو Project Name`);
      }
      continue;
    }

    const effectiveLongCode = projectLongCode || projectCode || projectName;
    const effectiveCode = projectCode || projectLongCode || projectName;

    rows.push({
      id: generateId('fib'),
      projectCode: effectiveCode,
      projectLongCode: effectiveLongCode,
      regionalDirectors: String(getRowCellByAliases(r, headerMap, ['Regional Directors', 'regional_directors'])).trim(),
      regionalSectors: String(getRowCellByAliases(r, headerMap, ['Regional Sectors', 'regional_sectors'])).trim(),
      executionSectors: String(getRowCellByAliases(r, headerMap, ['Execution Sectors', 'execution_sectors'])).trim(),
      executionGMs: String(getRowCellByAliases(r, headerMap, ['Execution GMs', 'execution_gms'])).trim(),
      executionDepartments: String(getRowCellByAliases(r, headerMap, ['Execution Departments', 'execution_departments'])).trim(),
      regionalGMs: String(getRowCellByAliases(r, headerMap, ['Regional GMs', 'regional_gms'])).trim(),
      projectName,
      exchange: String(getRowCellByAliases(r, headerMap, ['Exchange', 'exchange', 'السنترال'])).trim(),
      plannedYear: String(getRowCellByAliases(r, headerMap, ['Planned Year', 'planned_year'])).trim(),
      msan: toNumberSafe(getRowCellByAliases(r, headerMap, ['MSAN', 'msan'])),
      customers: toNumberSafe(getRowCellByAliases(r, headerMap, ['Customers', 'customers'])),
      homePassed: toNumberSafe(getRowCellByAliases(r, headerMap, ['Home Passed', 'home_passed'])),
      passiveNodes: toNumberSafe(getRowCellByAliases(r, headerMap, ['Passive Nodes', 'passive_nodes'])),
      technology: normalizeTechnology(getRowCellByAliases(r, headerMap, ['Technology', 'technology'])),
      poDate: convertExcelDateToISO(getRowCellByAliases(r, headerMap, ['PO Date', 'po_date'])),
      company: String(getRowCellByAliases(r, headerMap, ['Company', 'company', 'الشركة'])).trim(),
      activity: String(getRowCellByAliases(r, headerMap, ['Activity', 'activity'])).trim(),
      achievedPassiveNodes: toNumberSafe(getRowCellByAliases(r, headerMap, ['Achieved Passive Nodes', 'achieved_passive_nodes'])),
      achievedMsan: toNumberSafe(getRowCellByAliases(r, headerMap, ['Achieved MSAN', 'achieved_msan'])),
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    rows,
    sheetName: chosenSheet,
    headerRowNumber: rangeStartRow + headerEndIdx + 1,
    totalDataRows,
    skippedRows,
    skippedReasons,
  };
}

export interface ParseMaterialsResult {
  items: MaterialCatalogItem[];
  sheetName: string;
  headerRowNumber: number;
  totalDataRows: number;
  skippedRows: number;
  duplicatesMerged: number;
}

const materialsPredicate = (keys: Set<string>) =>
  (keys.has('رقمالشطب') || keys.has('writeoffcode') || keys.has('materialcode') || keys.has('كودالشطب')) &&
  (keys.has('اسمالصنف') || keys.has('اسمالصنف4') || keys.has('اسمالصنف1') || keys.has('itemname') || keys.has('description'));

/**
 * Parses the "بيان المهمات بأرقام الشطب" workbook/sheet into normalized MaterialCatalogItem entries.
 * Handles multi-row headers, leading blank rows, duplicate column names, and multi-sheet workbooks.
 */
export function parseMaterialsCatalogExcel(
  buffer: ArrayBuffer,
  forcedSheetName?: string
): ParseMaterialsResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف المهمات لا يحتوي على أي أوراق عمل.');
  }

  let chosenSheet = forcedSheetName || '';
  let chosenAoa: unknown[][] = [];
  let chosenHeader: HeaderBlockDetection | null = null;

  const orderedSheets = forcedSheetName
    ? [forcedSheetName]
    : [
        ...wb.SheetNames.filter((n) => n.includes('بيان المهمات') || n.includes('الشطب')),
        ...wb.SheetNames.filter((n) => !n.includes('بيان المهمات') && !n.includes('الشطب')),
      ];

  for (const name of orderedSheets) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const detected = findBestHeaderBlock(aoa, MATERIALS_HEADER_KEYWORDS, materialsPredicate);
    if (detected && (!chosenHeader || detected.score > chosenHeader.score)) {
      chosenSheet = name;
      chosenAoa = aoa;
      chosenHeader = detected;
      if (name.includes('بيان المهمات') || name.includes('الشطب')) break;
    }
  }

  if (!chosenHeader || !chosenSheet) {
    throw new Error(
      `لم يتم العثور على شيت أو أعمدة بيان المهمات المطلوبة (رقم الشطب / اسم الصنف / الوحدة) في الأوراق: [${wb.SheetNames.join(', ')}].`
    );
  }

  const { headerMap, dataStartIdx, headerEndIdx } = chosenHeader;
  const chosenMatWs = wb.Sheets[chosenSheet];
  const matRangeStartRow = chosenMatWs?.['!ref'] ? XLSX.utils.decode_range(chosenMatWs['!ref']).s.r : 0;
  const byCode = new Map<string, MaterialCatalogItem>();
  let totalDataRows = 0;
  let skippedRows = 0;
  let duplicatesMerged = 0;
  const now = new Date().toISOString();

  for (let i = dataStartIdx; i < chosenAoa.length; i++) {
    const r = chosenAoa[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) continue;
    totalDataRows++;

    const rawCode = getRowCellByAliases(
      r,
      headerMap,
      ['رقم الشطب', 'write_off_code', 'Write-Off Code', 'كود الشطب', 'كود الصنف', 'Material Code'],
      true
    );
    const writeOffCode = cleanWriteOffCodeDisplay(rawCode);
    const normalized = normalizeWriteOffCode(writeOffCode);
    if (!normalized) {
      skippedRows++;
      continue;
    }

    const itemNameMain = String(
      getRowCellByAliases(r, headerMap, ['اسم الصنف', 'أسم _الصنف', 'item_name', 'Item Name', 'Description'], true)
    ).trim();
    const itemNameAlt = String(
      getRowCellByAliases(r, headerMap, ['اسم الصنف4', 'اسم الصنف1', 'item_name_alt'], false)
    ).trim();
    const unit = String(getRowCellByAliases(r, headerMap, ['الوحدة', 'unit', 'Unit'], false)).trim();

    const finalName = itemNameMain || itemNameAlt;
    if (!finalName) {
      skippedRows++;
      continue;
    }

    const existing = byCode.get(normalized);
    if (existing) {
      duplicatesMerged++;
      byCode.set(normalized, {
        ...existing,
        itemName: existing.itemName || finalName,
        itemNameAlt: existing.itemNameAlt || itemNameAlt || undefined,
        unit: existing.unit || unit,
      });
    } else {
      byCode.set(normalized, {
        id: generateId('mat'),
        writeOffCode,
        normalizedWriteOffCode: normalized,
        itemName: finalName,
        itemNameAlt: itemNameAlt || undefined,
        unit: unit || '( وحدة )',
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  return {
    items: Array.from(byCode.values()),
    sheetName: chosenSheet,
    headerRowNumber: matRangeStartRow + headerEndIdx + 1,
    totalDataRows,
    skippedRows,
    duplicatesMerged,
  };
}

export interface ParseRatesResult {
  rates: ConsumptionRateItem[];
  sheetName: string;
}

const ratesPredicate = (keys: Set<string>) =>
  (keys.has('رقمالشطب') || keys.has('writeoffcode')) &&
  (
    keys.has('ratepermsan') ||
    keys.has('rateperpassivenode') ||
    keys.has('معدلmsan') ||
    keys.has('معدلpassivenode') ||
    keys.has('معدلكلكابينه') ||
    keys.has('معدلالكابينه') ||
    keys.has('ratepercabinet')
  );

/**
 * Parses an Excel workbook of Cabinet Consumption Rates per MSAN & Passive Nodes.
 */
export function parseConsumptionRatesExcel(
  buffer: ArrayBuffer,
  forcedSheetName?: string
): ParseRatesResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف معدلات الاستهلاك لا يحتوي على أي أوراق عمل.');
  }

  let chosenSheet = forcedSheetName || wb.SheetNames[0];
  let chosenAoa: unknown[][] = [];
  let chosenHeader: HeaderBlockDetection | null = null;

  const candidates = forcedSheetName ? [forcedSheetName] : wb.SheetNames;
  for (const name of candidates) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const detected = findBestHeaderBlock(aoa, RATES_HEADER_KEYWORDS, ratesPredicate);
    if (detected && (!chosenHeader || detected.score > chosenHeader.score)) {
      chosenSheet = name;
      chosenAoa = aoa;
      chosenHeader = detected;
    }
  }

  if (!chosenHeader) {
    // Fallback to row 0 of first sheet
    chosenSheet = forcedSheetName || wb.SheetNames[0];
    chosenAoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[chosenSheet], { header: 1, defval: '' });
    if (chosenAoa.length < 2) {
      throw new Error('شيت معدلات الاستهلاك فارغ.');
    }
    chosenHeader = {
      headerStartIdx: 0,
      headerEndIdx: 0,
      dataStartIdx: 1,
      headerMap: buildHeaderIndexMap(chosenAoa[0] || []),
      score: 1,
    };
  }

  const { headerMap, dataStartIdx } = chosenHeader;
  const rates: ConsumptionRateItem[] = [];
  const now = new Date().toISOString();

  for (let i = dataStartIdx; i < chosenAoa.length; i++) {
    const r = chosenAoa[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) continue;

    const rawCode = getRowCellByAliases(r, headerMap, ['رقم الشطب', 'Write-Off Code', 'write_off_code']);
    const writeOffCode = cleanWriteOffCodeDisplay(rawCode);
    const normalized = normalizeWriteOffCode(writeOffCode);
    if (!normalized) continue;

    const itemName = String(
      getRowCellByAliases(r, headerMap, ['اسم الصنف', 'Item Name', 'item_name'])
    ).trim();
    const unit = String(getRowCellByAliases(r, headerMap, ['الوحدة', 'Unit', 'unit'])).trim() || '( وحدة )';
    const rawTech = String(getRowCellByAliases(r, headerMap, ['Technology', 'technology', 'التقنية'])).trim();
    const techLower = rawTech.toLowerCase();
    const technology: FiberizationTechnology | 'ALL' =
      techLower === 'all' || techLower === 'الكل' || rawTech === ''
        ? 'ALL'
        : techLower.includes('odn')
          ? 'ODN'
          : 'Traditional';

    const ratePerMsan = roundQty(
      toNumberSafe(getRowCellByAliases(r, headerMap, ['Rate per MSAN', 'rate_per_msan', 'معدل MSAN', 'لكل MSAN']))
    );
    const genericCabinetRate = roundQty(
      toNumberSafe(
        getRowCellByAliases(r, headerMap, ['معدل كل كابينه', 'معدل كل كابينة', 'معدل الكابينة', 'Rate per Cabinet', 'rate_per_cabinet'])
      )
    );
    const rawPassiveRate = roundQty(
      toNumberSafe(
        getRowCellByAliases(r, headerMap, ['Rate per Passive Node', 'rate_per_passive_node', 'معدل Passive Node', 'لكل Passive Node'])
      )
    );
    const ratePerPassiveNode = rawPassiveRate > 0 ? rawPassiveRate : genericCabinetRate;
    const stage = String(
      getRowCellByAliases(r, headerMap, ['مهمات تخص اى مرحله', 'مهمات تخص أي مرحلة', 'المرحلة', 'Stage', 'stage'])
    ).trim();
    const notes = String(getRowCellByAliases(r, headerMap, ['Notes', 'notes', 'ملاحظات', 'تصنيف'])).trim();

    if (ratePerMsan === 0 && ratePerPassiveNode === 0 && !rawCode) continue;

    rates.push({
      id: generateId('rate'),
      writeOffCode,
      normalizedWriteOffCode: normalized,
      itemName: itemName || writeOffCode,
      unit,
      technology,
      stage: stage || undefined,
      ratePerMsan,
      ratePerPassiveNode,
      notes: notes || undefined,
      updatedAt: now,
    });
  }

  if (rates.length === 0) {
    throw new Error('لم يتم قراءة أي صفوف معدلات صالحة. تأكد من وجود عمود رقم الشطب ومعدلات MSAN / Passive Node.');
  }

  return { rates, sheetName: chosenSheet };
}

export interface SmartWorkbookParseResult {
  projectsResult?: ParseFiberizationResult;
  materialsResult?: ParseMaterialsResult;
  ratesResult?: ParseRatesResult;
  allocationResult?: ParseAllocationResult;
  stockResult?: ParseCompanyStockResult;
  issuancesResult?: ParseIssuedMaterialsResult;
  inspectedSheets: string[];
}

/**
 * Inspects every sheet of an uploaded Excel workbook and extracts whichever datasets
 * are present (Fiberization2 projects, شيت التخصيص allocations, رصيد الشركة stock,
 * بيان المهمات المنصرفة issuances, بيان المهمات بأرقام الشطب materials, Consumption Rates).
 */
export function parseSmartFiberizationWorkbook(buffer: ArrayBuffer): SmartWorkbookParseResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف الإكسيل لا يحتوي على أي أوراق عمل.');
  }

  let projectsResult: ParseFiberizationResult | undefined;
  let materialsResult: ParseMaterialsResult | undefined;
  let ratesResult: ParseRatesResult | undefined;
  let allocationResult: ParseAllocationResult | undefined;
  let stockResult: ParseCompanyStockResult | undefined;
  let issuancesResult: ParseIssuedMaterialsResult | undefined;

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });

    if (!projectsResult) {
      const fibHeader = findBestHeaderBlock(aoa, FIBERIZATION_HEADER_KEYWORDS, fiberizationPredicate);
      if (fibHeader) {
        const res = parseFiberizationProjectsExcel(buffer, sheetName);
        if (res.rows.length > 0) {
          projectsResult = res;
          continue;
        }
      }
    }

    if (!allocationResult) {
      const allocHeader = findBestHeaderBlock(aoa, ALLOCATION_HEADER_KEYWORDS, allocationPredicate);
      if (allocHeader) {
        try {
          const res = parseAllocationSheetExcel(buffer, { forcedSheetName: sheetName });
          if (res.records.length > 0) {
            allocationResult = res;
            continue;
          }
        } catch {
          // continue checking other specialized schemas
        }
      }
    }

    if (!stockResult) {
      const stkHeader = findBestHeaderBlock(aoa, STOCK_HEADER_KEYWORDS, stockPredicate);
      if (stkHeader) {
        try {
          const res = parseCompanyStockExcel(buffer, { forcedSheetName: sheetName });
          if (res.records.length > 0) {
            stockResult = res;
            continue;
          }
        } catch {
          // continue
        }
      }
    }

    if (!issuancesResult) {
      const issHeader = findBestHeaderBlock(aoa, ISSUANCES_HEADER_KEYWORDS, issuancesPredicate);
      if (issHeader) {
        try {
          const res = parseIssuedMaterialsExcel(buffer, { forcedSheetName: sheetName });
          if (res.issuances.length > 0) {
            issuancesResult = res;
            continue;
          }
        } catch {
          // continue
        }
      }
    }

    if (!ratesResult) {
      const rateHeader = findBestHeaderBlock(aoa, RATES_HEADER_KEYWORDS, ratesPredicate);
      if (rateHeader) {
        try {
          const res = parseConsumptionRatesExcel(buffer, sheetName);
          if (res.rates.length > 0) {
            ratesResult = res;
            continue;
          }
        } catch {
          // try materials check next
        }
      }
    }

    if (!materialsResult) {
      const matHeader = findBestHeaderBlock(aoa, MATERIALS_HEADER_KEYWORDS, materialsPredicate);
      if (matHeader) {
        const res = parseMaterialsCatalogExcel(buffer, sheetName);
        if (res.items.length > 0) {
          materialsResult = res;
        }
      }
    }
  }

  if (
    !projectsResult &&
    !materialsResult &&
    !ratesResult &&
    !allocationResult &&
    !stockResult &&
    !issuancesResult
  ) {
    throw new Error(
      `لم يتم التعرف على أعمدة Fiberization2 أو التخصيص أو الرصيد أو المهمات في أي من الأوراق: [${wb.SheetNames.join(', ')}].`
    );
  }

  return {
    projectsResult,
    materialsResult,
    ratesResult,
    allocationResult,
    stockResult,
    issuancesResult,
    inspectedSheets: wb.SheetNames,
  };
}

/**
 * Aggregates project activity rows by Project Long Code.
 * MSAN & Passive Nodes represent project-level totals (same value repeated across the project's activity rows),
 * so we take Math.max across rows rather than summing across activities.
 */
export function aggregateFiberizationProjects(rows: FiberizationProjectRow[]): FiberizationProjectSummary[] {
  const grouped = new Map<string, FiberizationProjectRow[]>();

  for (const row of rows) {
    const key = (row.projectLongCode || row.projectCode || row.id).trim();
    if (!key) continue;
    const list = grouped.get(key) || [];
    list.push(row);
    grouped.set(key, list);
  }

  const summaries: FiberizationProjectSummary[] = [];

  for (const [projectLongCode, activities] of grouped.entries()) {
    const first = activities[0];
    const projectCodes = Array.from(new Set(activities.map((a) => a.projectCode).filter(Boolean)));
    const msan = activities.reduce((m, a) => Math.max(m, a.msan || 0), 0);
    const passiveNodes = activities.reduce((m, a) => Math.max(m, a.passiveNodes || 0), 0);
    const customers = activities.reduce((m, a) => Math.max(m, a.customers || 0), 0);
    const homePassed = activities.reduce((m, a) => Math.max(m, a.homePassed || 0), 0);
    const achievedMsan = activities.reduce((m, a) => Math.max(m, a.achievedMsan || 0), 0);
    const achievedPassiveNodes = activities.reduce((m, a) => Math.max(m, a.achievedPassiveNodes || 0), 0);
    const completedActivities = activities.filter(
      (a) => (a.achievedMsan || 0) > 0 || (a.achievedPassiveNodes || 0) > 0
    ).length;

    const poDateRow =
      activities.find((a) => a.poDate && /^\d{4}-\d{2}-\d{2}$/.test(a.poDate)) ||
      activities.find((a) => a.poDate) ||
      first;
    const techRow = activities.find((a) => a.technology === 'ODN') || first;

    summaries.push({
      projectLongCode,
      projectCodes,
      primaryProjectCode: projectCodes[0] || projectLongCode,
      projectName: activities.find((a) => a.projectName)?.projectName || projectLongCode,
      exchange: activities.find((a) => a.exchange)?.exchange || '',
      plannedYear: activities.find((a) => a.plannedYear)?.plannedYear || '',
      regionalDirectors: activities.find((a) => a.regionalDirectors)?.regionalDirectors || '',
      regionalSectors: activities.find((a) => a.regionalSectors)?.regionalSectors || '',
      executionSectors: activities.find((a) => a.executionSectors)?.executionSectors || '',
      executionGMs: activities.find((a) => a.executionGMs)?.executionGMs || '',
      executionDepartments: activities.find((a) => a.executionDepartments)?.executionDepartments || '',
      regionalGMs: activities.find((a) => a.regionalGMs)?.regionalGMs || '',
      company: activities.find((a) => a.company)?.company || '',
      companies: Array.from(new Set(activities.map((a) => a.company).filter(Boolean))),
      technology: techRow.technology,
      poDate: poDateRow.poDate || '',
      msan,
      customers,
      homePassed,
      passiveNodes,
      achievedMsan,
      achievedPassiveNodes,
      activityCount: activities.length,
      completedActivities,
      activities,
    });
  }

  return summaries;
}

/**
 * Resolves the applicable Consumption Rate for a write-off code and project technology.
 * Exact technology match ('Traditional' or 'ODN') takes precedence over 'ALL'.
 */
export function resolveConsumptionRate(
  rates: ConsumptionRateItem[],
  writeOffCode: string,
  technology: FiberizationTechnology
): ConsumptionRateItem | undefined {
  const normCode = normalizeWriteOffCode(writeOffCode);
  if (!normCode) return undefined;

  const exactMatch = rates.find(
    (r) => normalizeWriteOffCode(r.writeOffCode) === normCode && r.technology === technology
  );
  if (exactMatch) return exactMatch;

  return rates.find(
    (r) => normalizeWriteOffCode(r.writeOffCode) === normCode && r.technology === 'ALL'
  );
}

/**
 * Computes Allowed Quota = (MSAN * ratePerMsan) + (PassiveNodes * ratePerPassiveNode)
 */
export function calculateAllowedQuota(
  msan: number,
  passiveNodes: number,
  rate?: Pick<ConsumptionRateItem, 'ratePerMsan' | 'ratePerPassiveNode'> | null
): number {
  if (!rate) return 0;
  const total =
    Math.max(0, Number(msan) || 0) * Math.max(0, Number(rate.ratePerMsan) || 0) +
    Math.max(0, Number(passiveNodes) || 0) * Math.max(0, Number(rate.ratePerPassiveNode) || 0);
  return roundQty(total);
}

/**
 * Evaluates a candidate issuance quantity against a project's Allowed Quota & prior issuances.
 */
export function evaluateIssuanceAgainstQuota(params: {
  project: Pick<FiberizationProjectSummary, 'msan' | 'passiveNodes' | 'technology'>;
  writeOffCode: string;
  rates: ConsumptionRateItem[];
  existingIssuances: MaterialIssuanceRecord[];
  projectLongCode: string;
  requestedQty: number;
  excludeIssuanceId?: string;
}): IssuanceQuotaCheckResult {
  const { project, writeOffCode, rates, existingIssuances, projectLongCode, requestedQty, excludeIssuanceId } = params;
  const normCode = normalizeWriteOffCode(writeOffCode);
  const rate = resolveConsumptionRate(rates, normCode, project.technology);
  const allowedQuota = calculateAllowedQuota(project.msan, project.passiveNodes, rate);

  const alreadyIssuedQty = roundQty(
    existingIssuances
      .filter(
        (rec) =>
          rec.id !== excludeIssuanceId &&
          rec.projectLongCode.trim() === projectLongCode.trim() &&
          normalizeWriteOffCode(rec.writeOffCode) === normCode
      )
      .reduce((sum, rec) => sum + (Number(rec.issuedQty) || 0), 0)
  );

  const safeRequested = Math.max(0, roundQty(requestedQty));
  const projectedTotalIssued = roundQty(alreadyIssuedQty + safeRequested);
  const remainingBefore = roundQty(allowedQuota - alreadyIssuedQty);
  const remainingAfter = roundQty(allowedQuota - projectedTotalIssued);
  const hasConfiguredRate = Boolean(rate);
  const wouldExceed = hasConfiguredRate
    ? projectedTotalIssued > allowedQuota + 1e-9
    : safeRequested > 0;
  const excessQty = wouldExceed ? roundQty(Math.max(0, projectedTotalIssued - allowedQuota)) : 0;

  return {
    allowedQuota,
    alreadyIssuedQty,
    requestedQty: safeRequested,
    projectedTotalIssued,
    remainingBefore,
    remainingAfter,
    wouldExceed,
    excessQty,
    hasConfiguredRate,
  };
}

/**
 * Builds complete Quota & Issuance status rows for a project (or all projects).
 */
export function buildProjectQuotaReport(
  projects: FiberizationProjectSummary[],
  rates: ConsumptionRateItem[],
  issuances: MaterialIssuanceRecord[],
  catalog: MaterialCatalogItem[] = []
): ProjectMaterialQuotaStatus[] {
  const catalogByCode = new Map<string, MaterialCatalogItem>();
  for (const item of catalog) {
    const code = normalizeWriteOffCode(item.writeOffCode);
    if (code && !catalogByCode.has(code)) catalogByCode.set(code, item);
  }

  const issuanceByProjectAndCode = new Map<string, { qty: number; itemName: string; unit: string; rawCode: string }>();
  for (const rec of issuances) {
    const normCode = normalizeWriteOffCode(rec.writeOffCode);
    if (!rec.projectLongCode || !normCode) continue;
    const key = `${rec.projectLongCode.trim()}__${normCode}`;
    const prev = issuanceByProjectAndCode.get(key);
    issuanceByProjectAndCode.set(key, {
      qty: roundQty((prev?.qty || 0) + (Number(rec.issuedQty) || 0)),
      itemName: prev?.itemName || rec.itemName,
      unit: prev?.unit || rec.unit,
      rawCode: prev?.rawCode || rec.writeOffCode,
    });
  }

  const results: ProjectMaterialQuotaStatus[] = [];

  for (const proj of projects) {
    const codesForProject = new Set<string>();
    for (const r of rates) {
      if (r.technology === 'ALL' || r.technology === proj.technology) {
        codesForProject.add(normalizeWriteOffCode(r.writeOffCode));
      }
    }
    for (const rec of issuances) {
      if (rec.projectLongCode.trim() === proj.projectLongCode.trim()) {
        codesForProject.add(normalizeWriteOffCode(rec.writeOffCode));
      }
    }

    for (const normCode of codesForProject) {
      const rate = resolveConsumptionRate(rates, normCode, proj.technology);
      const issuedEntry = issuanceByProjectAndCode.get(`${proj.projectLongCode.trim()}__${normCode}`);
      const issuedQty = issuedEntry?.qty || 0;
      const allowedQuota = calculateAllowedQuota(proj.msan, proj.passiveNodes, rate);

      if (allowedQuota === 0 && issuedQty === 0) continue;

      const remainingAllowed = roundQty(allowedQuota - issuedQty);
      const exceedsQuota = rate ? issuedQty > allowedQuota + 1e-9 : issuedQty > 0;
      const excessQty = exceedsQuota ? roundQty(Math.max(0, issuedQty - allowedQuota)) : 0;
      const utilizationPct =
        allowedQuota > 0
          ? Math.round((issuedQty / allowedQuota) * 1000) / 10
          : issuedQty > 0
            ? 100
            : 0;

      let status: QuotaStatus = 'within_quota';
      if (!rate) {
        status = 'no_rate';
      } else if (exceedsQuota) {
        status = 'exceeded';
      } else if (allowedQuota > 0 && utilizationPct >= 85) {
        status = 'near_limit';
      }

      const catItem = catalogByCode.get(normCode);
      results.push({
        projectLongCode: proj.projectLongCode,
        projectName: proj.projectName,
        company: proj.company,
        executionSectors: proj.executionSectors,
        technology: proj.technology,
        msan: proj.msan,
        passiveNodes: proj.passiveNodes,
        writeOffCode: rate?.writeOffCode || issuedEntry?.rawCode || catItem?.writeOffCode || normCode,
        normalizedWriteOffCode: normCode,
        itemName: rate?.itemName || catItem?.itemName || issuedEntry?.itemName || normCode,
        unit: rate?.unit || catItem?.unit || issuedEntry?.unit || '( وحدة )',
        ratePerMsan: rate?.ratePerMsan || 0,
        ratePerPassiveNode: rate?.ratePerPassiveNode || 0,
        allowedQuota,
        issuedQty,
        remainingAllowed,
        utilizationPct,
        exceedsQuota,
        excessQty,
        status,
        hasConfiguredRate: Boolean(rate),
      });
    }
  }

  return results;
}

/**
 * Formats quantities cleanly (exact integer if whole, up to 2 decimal places if fractional).
 */
export function formatQtyClean(val: number): string {
  const num = Number(val) || 0;
  if (Math.abs(num - Math.round(num)) < 1e-6) {
    return Math.round(num).toLocaleString();
  }
  return (Math.round(num * 100) / 100).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function roundTwo(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;
}

/**
 * Builds a complete per-company & per-activity breakdown for a specific project,
 * including MSAN & Passive Node targets/achieved/remaining and per-company Material Quota vs Issued.
 */
export function buildProjectCompanyBreakdown(
  project: FiberizationProjectSummary,
  rates: ConsumptionRateItem[],
  issuances: MaterialIssuanceRecord[],
  catalog: MaterialCatalogItem[] = []
): ProjectCompanyBreakdown[] {
  const byCompany = new Map<string, FiberizationProjectRow[]>();
  for (const row of project.activities) {
    const co = String(row.company || '').trim() || 'غير محدد';
    const list = byCompany.get(co) || [];
    list.push(row);
    byCompany.set(co, list);
  }

  const totalCompaniesCount = byCompany.size;
  const projectIssuances = issuances.filter(
    (rec) => rec.projectLongCode.trim() === project.projectLongCode.trim()
  );

  const catalogByCode = new Map<string, MaterialCatalogItem>();
  for (const item of catalog) {
    const code = normalizeWriteOffCode(item.writeOffCode);
    if (code && !catalogByCode.has(code)) catalogByCode.set(code, item);
  }

  const breakdowns: ProjectCompanyBreakdown[] = [];

  for (const [company, rows] of byCompany.entries()) {
    const msanTarget = rows.reduce((m, r) => Math.max(m, r.msan || 0), 0);
    const passiveTarget = rows.reduce((m, r) => Math.max(m, r.passiveNodes || 0), 0);
    const msanAchievedMax = roundTwo(rows.reduce((m, r) => Math.max(m, r.achievedMsan || 0), 0));
    const passiveAchievedMax = roundTwo(rows.reduce((m, r) => Math.max(m, r.achievedPassiveNodes || 0), 0));

    // Physical installation progress: prefer Cabinet Installation / Delivery if present, else average/max across non-PO activities
    const physicalRow =
      rows.find((r) => r.activity.toLowerCase().includes('delivery')) ||
      rows.find((r) => r.activity.toLowerCase().includes('cabinet installation')) ||
      rows.find((r) => !r.activity.toLowerCase().includes('issue p.o')) ||
      rows[0];

    const msanAchievedPhysical = roundTwo(physicalRow?.achievedMsan || 0);
    const passiveAchievedPhysical = roundTwo(physicalRow?.achievedPassiveNodes || 0);
    const msanRemainingPhysical = roundTwo(Math.max(0, msanTarget - msanAchievedPhysical));
    const passiveRemainingPhysical = roundTwo(Math.max(0, passiveTarget - passiveAchievedPhysical));

    const activityItems: CompanyActivityProgressItem[] = rows.map((r) => {
      const mT = r.msan || 0;
      const mA = roundTwo(r.achievedMsan || 0);
      const mR = roundTwo(Math.max(0, mT - mA));
      const mPct = mT > 0 ? Math.min(100, Math.round((mA / mT) * 1000) / 10) : 0;

      const pT = r.passiveNodes || 0;
      const pA = roundTwo(r.achievedPassiveNodes || 0);
      const pR = roundTwo(Math.max(0, pT - pA));
      const pPct = pT > 0 ? Math.min(100, Math.round((pA / pT) * 1000) / 10) : 0;

      return {
        id: r.id,
        projectCode: r.projectCode,
        activity: r.activity || '—',
        executionDepartments: r.executionDepartments || '—',
        executionGMs: r.executionGMs || '—',
        poDate: r.poDate || '—',
        msanTarget: mT,
        msanAchieved: mA,
        msanRemaining: mR,
        msanCompletionPct: mPct,
        passiveTarget: pT,
        passiveAchieved: pA,
        passiveRemaining: pR,
        passiveCompletionPct: pPct,
      };
    });

    const activeActivitiesCount = activityItems.filter(
      (a) => a.msanAchieved > 0 || a.passiveAchieved > 0
    ).length;

    const avgCompletionPct =
      activityItems.length > 0
        ? Math.round(
            (activityItems.reduce((s, a) => {
              const pct = a.passiveTarget > 0 ? a.passiveCompletionPct : a.msanCompletionPct;
              return s + pct;
            }, 0) /
              activityItems.length) *
              10
          ) / 10
        : 0;

    // Issuances belonging to this company (or untagged issuances if only 1 company works on the project)
    const companyIssuances = projectIssuances.filter((rec) => {
      const recCo = String(rec.company || '').trim();
      if (recCo) return recCo === company;
      return totalCompaniesCount === 1;
    });

    const issuedMap = new Map<string, { qty: number; itemName: string; unit: string; rawCode: string }>();
    for (const rec of companyIssuances) {
      const norm = normalizeWriteOffCode(rec.writeOffCode);
      if (!norm) continue;
      const prev = issuedMap.get(norm);
      issuedMap.set(norm, {
        qty: roundQty((prev?.qty || 0) + (Number(rec.issuedQty) || 0)),
        itemName: prev?.itemName || rec.itemName,
        unit: prev?.unit || rec.unit,
        rawCode: prev?.rawCode || rec.writeOffCode,
      });
    }

    const codes = new Set<string>();
    for (const r of rates) {
      if (r.technology === 'ALL' || r.technology === project.technology) {
        codes.add(normalizeWriteOffCode(r.writeOffCode));
      }
    }
    for (const k of issuedMap.keys()) {
      codes.add(k);
    }

    const materialQuotas: ProjectMaterialQuotaStatus[] = [];
    for (const normCode of codes) {
      const rate = resolveConsumptionRate(rates, normCode, project.technology);
      const issuedEntry = issuedMap.get(normCode);
      const issuedQty = issuedEntry?.qty || 0;
      const allowedQuota = calculateAllowedQuota(msanTarget, passiveTarget, rate);
      if (allowedQuota === 0 && issuedQty === 0) continue;

      const remainingAllowed = roundQty(allowedQuota - issuedQty);
      const exceedsQuota = rate ? issuedQty > allowedQuota + 1e-9 : issuedQty > 0;
      const excessQty = exceedsQuota ? roundQty(Math.max(0, issuedQty - allowedQuota)) : 0;
      const utilizationPct =
        allowedQuota > 0
          ? Math.round((issuedQty / allowedQuota) * 1000) / 10
          : issuedQty > 0
            ? 100
            : 0;

      let status: QuotaStatus = 'within_quota';
      if (!rate) status = 'no_rate';
      else if (exceedsQuota) status = 'exceeded';
      else if (allowedQuota > 0 && utilizationPct >= 85) status = 'near_limit';

      const catItem = catalogByCode.get(normCode);
      materialQuotas.push({
        projectLongCode: project.projectLongCode,
        projectName: project.projectName,
        company,
        executionSectors: project.executionSectors,
        technology: project.technology,
        msan: msanTarget,
        passiveNodes: passiveTarget,
        writeOffCode: rate?.writeOffCode || issuedEntry?.rawCode || catItem?.writeOffCode || normCode,
        normalizedWriteOffCode: normCode,
        itemName: rate?.itemName || catItem?.itemName || issuedEntry?.itemName || normCode,
        unit: rate?.unit || catItem?.unit || issuedEntry?.unit || '( وحدة )',
        ratePerMsan: rate?.ratePerMsan || 0,
        ratePerPassiveNode: rate?.ratePerPassiveNode || 0,
        allowedQuota,
        issuedQty,
        remainingAllowed,
        utilizationPct,
        exceedsQuota,
        excessQty,
        status,
        hasConfiguredRate: Boolean(rate),
      });
    }

    breakdowns.push({
      company,
      msanTarget,
      msanAchievedMax,
      msanAchievedPhysical,
      msanRemainingPhysical,
      passiveTarget,
      passiveAchievedMax,
      passiveAchievedPhysical,
      passiveRemainingPhysical,
      activitiesCount: activityItems.length,
      activeActivitiesCount,
      avgCompletionPct,
      activities: activityItems,
      materialQuotas,
    });
  }

  return breakdowns;
}

/**
 * Checks whether a requested issuance quantity for a project (optionally scoped to a Company)
 * is allowed against the cabinet consumption quota or exceeds the allowed limit.
 */
export function checkMaterialIssuanceRequest(params: {
  project: FiberizationProjectSummary;
  companyFilter?: string;
  writeOffCode: string;
  rates: ConsumptionRateItem[];
  existingIssuances: MaterialIssuanceRecord[];
  requestedQty: number;
}): MaterialRequestCheckVerdict {
  const { project, companyFilter, writeOffCode, rates, existingIssuances, requestedQty } = params;
  const trimmedCompany = String(companyFilter || '').trim();
  const isScopedCompany = Boolean(trimmedCompany && trimmedCompany !== 'ALL');

  const scopedRows = isScopedCompany
    ? project.activities.filter((a) => (String(a.company || '').trim() || 'غير محدد') === trimmedCompany)
    : project.activities;

  const msanCount =
    scopedRows.length > 0 ? scopedRows.reduce((m, r) => Math.max(m, r.msan || 0), 0) : project.msan;
  const passiveCount =
    scopedRows.length > 0
      ? scopedRows.reduce((m, r) => Math.max(m, r.passiveNodes || 0), 0)
      : project.passiveNodes;

  const totalCompaniesCount = new Set(
    project.activities.map((a) => String(a.company || '').trim() || 'غير محدد')
  ).size;

  const scopedIssuances = existingIssuances.filter((rec) => {
    if (rec.projectLongCode.trim() !== project.projectLongCode.trim()) return false;
    if (!isScopedCompany) return true;
    const recCo = String(rec.company || '').trim();
    if (recCo) return recCo === trimmedCompany;
    return totalCompaniesCount <= 1;
  });

  const evalRes = evaluateIssuanceAgainstQuota({
    project: {
      msan: msanCount,
      passiveNodes: passiveCount,
      technology: project.technology,
    },
    writeOffCode,
    rates,
    existingIssuances: scopedIssuances,
    projectLongCode: project.projectLongCode,
    requestedQty,
  });

  if (!evalRes.hasConfiguredRate) {
    return {
      ...evalRes,
      verdict: 'NO_RATE',
      verdictLabelAr: 'لا يوجد معدل استهلاك محدد لهذا الصنف',
    };
  }

  if (evalRes.wouldExceed) {
    return {
      ...evalRes,
      verdict: 'EXCEEDS_QUOTA',
      verdictLabelAr: `تجاوز الحد — لا يُصرف (زيادة ${formatQtyClean(evalRes.excessQty)})`,
    };
  }

  return {
    ...evalRes,
    verdict: 'ALLOWED',
    verdictLabelAr: 'مسموح بالصرف',
  };
}

export function getRowAuditSector(row: Pick<FiberizationProjectRow, 'executionSectors' | 'regionalSectors' | 'regionalDirectors'>): string {
  const raw = String(row.executionSectors || row.regionalSectors || row.regionalDirectors || '').trim();
  if (!raw) return 'غير محدد';
  return normalizeSectorName(raw) || raw;
}

export function getCascadingSectorOptions(rows: FiberizationProjectRow[]): string[] {
  const set = new Set<string>();
  for (const r of rows) {
    const sec = getRowAuditSector(r);
    if (sec) set.add(sec);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
}

export function getCascadingCompanyOptions(
  rows: FiberizationProjectRow[],
  selectedSector: string
): string[] {
  if (!selectedSector) return [];
  const set = new Set<string>();
  for (const r of rows) {
    if (getRowAuditSector(r) !== selectedSector) continue;
    const co = String(r.company || '').trim();
    if (co) set.add(co);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
}

export function getCascadingProjectOptions(
  rows: FiberizationProjectRow[],
  selectedSector: string,
  selectedCompany: string
): FiberizationProjectSummary[] {
  if (!selectedSector || !selectedCompany) return [];
  const filteredRows = rows.filter(
    (r) =>
      getRowAuditSector(r) === selectedSector &&
      String(r.company || '').trim() === selectedCompany
  );
  return aggregateFiberizationProjects(filteredRows).sort((a, b) =>
    a.projectName.localeCompare(b.projectName, 'ar')
  );
}

export interface CompanyProjectMaterialAuditRow {
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  ratePerMsan: number;
  ratePerPassiveNode: number;
  hasConfiguredRate: boolean;
  totalAllowed: number;
  usedIssued: number;
  availableToRequest: number;
  utilizationPct: number;
  exceedsQuota: boolean;
  excessQty: number;
  status: QuotaStatus;
}

export interface CompanyProjectMaterialAuditSummary {
  sector: string;
  company: string;
  project: FiberizationProjectSummary;
  msanTarget: number;
  msanAchieved: number;
  msanRemaining: number;
  passiveTarget: number;
  passiveAchieved: number;
  passiveRemaining: number;
  materialRows: CompanyProjectMaterialAuditRow[];
  projectCompanyIssuances: MaterialIssuanceRecord[];
}

/**
 * Builds the 3-step cascading Company-in-Project Material Audit summary:
 * - Cabinet Summary (MSAN & Passive Nodes: Target, Achieved, Remaining)
 * - Materials table (Allowed, Used/Issued, Available to Request)
 * - Company-in-Project issuance ledger
 */
export function buildCompanyProjectMaterialAudit(params: {
  rows: FiberizationProjectRow[];
  selectedSector: string;
  selectedCompany: string;
  selectedProjectLongCode: string;
  rates: ConsumptionRateItem[];
  issuances: MaterialIssuanceRecord[];
  catalog: MaterialCatalogItem[];
  includeUnconfiguredCatalog?: boolean;
}): CompanyProjectMaterialAuditSummary | null {
  const {
    rows,
    selectedSector,
    selectedCompany,
    selectedProjectLongCode,
    rates,
    issuances,
    catalog,
    includeUnconfiguredCatalog = false,
  } = params;

  if (!selectedSector || !selectedCompany || !selectedProjectLongCode) return null;

  const matchingRows = rows.filter(
    (r) =>
      getRowAuditSector(r) === selectedSector &&
      String(r.company || '').trim() === selectedCompany &&
      (r.projectLongCode || r.projectCode || '').trim() === selectedProjectLongCode.trim()
  );
  if (matchingRows.length === 0) return null;

  const projectSummary = aggregateFiberizationProjects(matchingRows)[0];
  if (!projectSummary) return null;

  const breakdown = buildProjectCompanyBreakdown(projectSummary, rates, issuances, catalog)[0];
  const msanTarget = projectSummary.msan;
  const msanAchieved = breakdown ? breakdown.msanAchievedPhysical : projectSummary.achievedMsan;
  const msanRemaining = roundTwo(Math.max(0, msanTarget - msanAchieved));
  const passiveTarget = projectSummary.passiveNodes;
  const passiveAchieved = breakdown ? breakdown.passiveAchievedPhysical : projectSummary.achievedPassiveNodes;
  const passiveRemaining = roundTwo(Math.max(0, passiveTarget - passiveAchieved));

  const projectCompaniesCount = new Set(
    rows
      .filter((r) => (r.projectLongCode || r.projectCode || '').trim() === selectedProjectLongCode.trim())
      .map((r) => String(r.company || '').trim())
      .filter(Boolean)
  ).size;

  const projectCompanyIssuances = issuances.filter((rec) => {
    if (rec.projectLongCode.trim() !== projectSummary.projectLongCode.trim()) return false;
    const recCo = String(rec.company || '').trim();
    if (recCo) return recCo === selectedCompany;
    return projectCompaniesCount <= 1;
  });

  const issuedMap = new Map<string, { qty: number; itemName: string; unit: string; rawCode: string }>();
  for (const rec of projectCompanyIssuances) {
    const norm = normalizeWriteOffCode(rec.writeOffCode);
    if (!norm) continue;
    const prev = issuedMap.get(norm);
    issuedMap.set(norm, {
      qty: roundQty((prev?.qty || 0) + (Number(rec.issuedQty) || 0)),
      itemName: prev?.itemName || rec.itemName,
      unit: prev?.unit || rec.unit,
      rawCode: prev?.rawCode || rec.writeOffCode,
    });
  }

  const catalogByCode = new Map<string, MaterialCatalogItem>();
  for (const item of catalog) {
    const norm = normalizeWriteOffCode(item.writeOffCode);
    if (norm && !catalogByCode.has(norm)) catalogByCode.set(norm, item);
  }

  const codes = new Set<string>();
  for (const r of rates) {
    if (r.technology === 'ALL' || r.technology === projectSummary.technology) {
      codes.add(normalizeWriteOffCode(r.writeOffCode));
    }
  }
  for (const k of issuedMap.keys()) {
    codes.add(k);
  }
  if (includeUnconfiguredCatalog) {
    for (const k of catalogByCode.keys()) {
      codes.add(k);
    }
  }

  const materialRows: CompanyProjectMaterialAuditRow[] = [];
  for (const normCode of codes) {
    const rate = resolveConsumptionRate(rates, normCode, projectSummary.technology);
    const issuedEntry = issuedMap.get(normCode);
    const usedIssued = issuedEntry?.qty || 0;
    const totalAllowed = calculateAllowedQuota(msanTarget, passiveTarget, rate);
    const availableToRequest = roundQty(totalAllowed - usedIssued);
    const hasConfiguredRate = Boolean(rate);
    const exceedsQuota = hasConfiguredRate ? usedIssued > totalAllowed + 1e-9 : usedIssued > 0;
    const excessQty = exceedsQuota ? roundQty(Math.max(0, usedIssued - totalAllowed)) : 0;
    const utilizationPct =
      totalAllowed > 0
        ? Math.round((usedIssued / totalAllowed) * 1000) / 10
        : usedIssued > 0
          ? 100
          : 0;

    let status: QuotaStatus = 'within_quota';
    if (!hasConfiguredRate) status = 'no_rate';
    else if (exceedsQuota) status = 'exceeded';
    else if (totalAllowed > 0 && utilizationPct >= 85) status = 'near_limit';

    const cat = catalogByCode.get(normCode);
    materialRows.push({
      writeOffCode: rate?.writeOffCode || issuedEntry?.rawCode || cat?.writeOffCode || normCode,
      normalizedWriteOffCode: normCode,
      itemName: rate?.itemName || cat?.itemName || issuedEntry?.itemName || normCode,
      unit: rate?.unit || cat?.unit || issuedEntry?.unit || '( وحدة )',
      ratePerMsan: rate?.ratePerMsan || 0,
      ratePerPassiveNode: rate?.ratePerPassiveNode || 0,
      hasConfiguredRate,
      totalAllowed,
      usedIssued,
      availableToRequest,
      utilizationPct,
      exceedsQuota,
      excessQty,
      status,
    });
  }

  materialRows.sort((a, b) => {
    if (a.hasConfiguredRate !== b.hasConfiguredRate) return a.hasConfiguredRate ? -1 : 1;
    if (a.totalAllowed !== b.totalAllowed) return b.totalAllowed - a.totalAllowed;
    return a.writeOffCode.localeCompare(b.writeOffCode);
  });

  return {
    sector: selectedSector,
    company: selectedCompany,
    project: projectSummary,
    msanTarget,
    msanAchieved,
    msanRemaining,
    passiveTarget,
    passiveAchieved,
    passiveRemaining,
    materialRows,
    projectCompanyIssuances,
  };
}

/**
 * Generates and downloads an Excel template matching any Fiberization & Materials pillar.
 */
export function downloadFiberizationTemplate(
  kind: 'projects' | 'materials' | 'rates' | 'stock' | 'allocation' | 'issuances'
): void {
  const wb = XLSX.utils.book_new();
  if (kind === 'projects') {
    const aoa = [
      [
        'Project Code', 'Project Long Code', 'Regional Directors', 'Regional Sectors',
        'Execution Sectors', 'Execution GMs', 'Execution Departments', 'Regional GMs',
        'Project Name', 'Exchange', 'Planned Year', 'MSAN', 'Customers', 'Home Passed',
        'Passive Nodes', 'Technology', 'PO Date', 'Company', 'Activity',
        'Achieved Passive Nodes', 'Achieved MSAN',
      ],
      [
        'East-150-1', 'الإسماعيلية*1', 'الشرقية', 'الإسماعيلية',
        'الشرقية', 'البحر الأحمر و مدن القناة', 'الإسماعيلية ومدن القناة', 'الإسماعيلية',
        'مشروع ش المستشفى حى السلام', 'الإسماعيلية', 2027, 3, 1797, 13500,
        9, 'Traditional', '2026-04-08', 'المعادي', 'Issue P.O',
        9, 3,
      ],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Fiberization2');
    XLSX.writeFile(wb, 'Fiberization2_Template.xlsx');
    return;
  }

  if (kind === 'materials') {
    const aoa = [
      ['اسم الصنف4', 'الوحدة', 'رقم الشطب', 'اسم الصنف'],
      ['كابينة توزيع 800 خط بالمشتملات', '( وحدة )', '008/002/0005', 'كابينة توزيع 800 خط بالمشتملات'],
      ['كابينة باسييف U15', '( وحدة )', '007/002/0148', 'كابينة باسييف U15'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'بيان المهمات بأرقام الشطب');
    XLSX.writeFile(wb, 'Materials_WriteOff_Template.xlsx');
    return;
  }

  if (kind === 'stock') {
    const today = new Date().toISOString().slice(0, 10);
    const aoa = [
      ['رقم الشطب', 'أسم _الصنف', 'الوحده', 'رصيد الشركة', 'اسم الشركه', 'القطاع', 'تاريخ الجرد', 'ملاحظات'],
      ['007/005/1451', 'كابل فيبر 4 فرعة ABF', '( متر )', 120000, 'تحالف الكابلات', 'غرب ووسط الدلتا', today, 'جرد ربع سنوي'],
      ['007/002/0113', 'Microduct 1 Way ( 7/3.5 mm )', '( متر )', 15000, 'تحالف الكابلات', 'غرب ووسط الدلتا', today, 'جرد ربع سنوي'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'رصيد الشركة');
    XLSX.writeFile(wb, 'Company_Stock_Template.xlsx');
    return;
  }

  if (kind === 'allocation') {
    const aoa = [
      [
        'رقم الشطب', 'أسم _الصنف', 'الوحده', 'Regional Directors', 'Execution Sectors',
        'Execution Departments', 'Project Code', 'Project Number', 'Project Long Code',
        'اسم الشركه', 'خطه تنفيذ عام', 'رقم العقد 1', 'رقم العقد 2', 'رقم العقد 3',
        'اجمالى التخطيط', 'اجمالي ما تم صرفه', 'مناقلات وارد من مشاريع اخري',
        'مناقلات صادر الي مشاريع اخري', 'منصرف على اعمال تم تنفيذها طبقا Fieldbook',
        'صافي البند', 'المتبقي طرف الشركه علي نفس المشروع', 'ملاحظات', 'المطلوب صرفه',
      ],
      [
        '007/005/1451', 'كابل فيبر 4 فرعة ABF', '( متر )', 'الإسكندرية ومطروح', 'الإسكندرية',
        'العامرية', 'Alex-101', '4211', 'العامرية*1', 'تحالف الكابلات', '2026',
        'C-100', '', '', 60000, 42000, 3000, 1000, 36000, 44000, 8000, 'مطابقة شيت التخصيص', 6000,
      ],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'شيت التخصيص');
    XLSX.writeFile(wb, 'Allocation_Sheet_Template.xlsx');
    return;
  }

  if (kind === 'issuances') {
    const aoa = [
      [
        'التاريخ', 'رئاسة قطاعات', 'القطاع', 'الإدارة العامة', 'نوع الصرف', 'رقم الشطب',
        'اسم الصنف', 'الوحدة', 'الكمية', 'رقم المشروع او القرية', 'Project Long Code',
        'اسم المشروع من القطاعات', 'اسم الشركة', 'Month', 'ملاحظات',
      ],
      [
        '2026-06-15', 'غرب الدلتا', 'الإسكندرية', 'العامرية', 'Fiberization', '007/005/1451',
        'كابل فيبر 4 فرعة ABF', '( متر )', 18000, '4211', 'العامرية*1',
        'مشروع العامرية 1', 'تحالف الكابلات', 'Jun-26', 'إذن صرف مخزني',
      ],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'بيان المهمات المنصرفة');
    XLSX.writeFile(wb, 'Issued_Materials_Template.xlsx');
    return;
  }

  const aoa = [
    ['رقم الشطب', 'اسم الصنف', 'الوحدة', 'Technology', 'مهمات تخص اى مرحله', 'Rate per MSAN', 'Rate per Passive Node', 'Notes'],
    ['008/002/0005', 'كابينة توزيع 800 خط بالمشتملات', '( وحدة )', 'Traditional', 'Cabinet Installation', 1, 0, 'كابينة MSAN رئيسية'],
    ['007/002/0148', 'كابينة باسييف U15', '( وحدة )', 'Traditional', 'Secondary Civil', 0, 1, 'كابينة Passive لكل نود'],
    ['007/005/1451', 'كابل فيبر 4 فرعة ABF', '( متر )', 'ALL', 'Secondary Electrical', 0, 6000, '6000 متر لكل كابينة'],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Consumption_Rates');
  XLSX.writeFile(wb, 'Consumption_Rates_Template.xlsx');
}

// ---------------------------------------------------------------------------
// Governance Sheet Parsers (Company Stock, Allocation Sheet, Issued Materials)
// ---------------------------------------------------------------------------

const STOCK_HEADER_KEYWORDS = new Set([
  'رقمالشطب', 'writeoffcode', 'اسمالصنف', 'itemname',
  'رصيدالشركه', 'companystock', 'stockqty', 'اسمالشركه', 'company', 'الوحده', 'unit',
]);

const stockPredicate = (keys: Set<string>) =>
  (keys.has('رقمالشطب') || keys.has('writeoffcode')) &&
  (keys.has('رصيدالشركه') || keys.has('companystock') || keys.has('stockqty') || keys.has('الرصيد'));

export interface ParseCompanyStockResult {
  records: CompanyStockRecord[];
  sheetName: string;
  skippedRows: number;
}

const isSummaryLabelRow = (val: unknown): boolean => {
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'total' || s === 'grand total' || s === 'sum' || s === 'الاجمالي' || s === 'الإجمالي' || s === 'المجموع';
};

/**
 * Parses Company Physical Stock / Inventory Count ("رصيد الشركة").
 */
export function parseCompanyStockExcel(
  buffer: ArrayBuffer,
  options?: { defaultCompany?: string; defaultSnapshotDate?: string; forcedSheetName?: string }
): ParseCompanyStockResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف رصيد الشركة لا يحتوي على أي أوراق عمل.');
  }

  let chosenSheet = options?.forcedSheetName || wb.SheetNames[0];
  let chosenAoa: unknown[][] = [];
  let chosenHeader: HeaderBlockDetection | null = null;
  const candidates = options?.forcedSheetName ? [options.forcedSheetName] : wb.SheetNames;

  for (const name of candidates) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const detected = findBestHeaderBlock(aoa, STOCK_HEADER_KEYWORDS, stockPredicate);
    if (detected && (!chosenHeader || detected.score > chosenHeader.score)) {
      chosenSheet = name;
      chosenAoa = aoa;
      chosenHeader = detected;
    }
  }

  if (!chosenHeader) {
    throw new Error('لم يتم العثور على عمود رقم الشطب وعمود رصيد الشركة في الملف المرفوع.');
  }

  const { headerMap, dataStartIdx } = chosenHeader;
  const records: CompanyStockRecord[] = [];
  let skippedRows = 0;
  const now = new Date().toISOString();
  const fallbackDate = options?.defaultSnapshotDate || now.slice(0, 10);

  for (let i = dataStartIdx; i < chosenAoa.length; i++) {
    const r = chosenAoa[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) continue;

    const rawCode = getRowCellByAliases(r, headerMap, ['رقم الشطب', 'كود الشطب', 'Write-Off Code', 'write_off_code']);
    if (isSummaryLabelRow(rawCode)) continue;
    const writeOffCode = cleanWriteOffCodeDisplay(rawCode);
    const normalizedWriteOffCode = normalizeWriteOffCode(writeOffCode);
    if (!normalizedWriteOffCode) {
      skippedRows++;
      continue;
    }

    const itemName = String(
      getRowCellByAliases(r, headerMap, ['أسم _الصنف', 'أسم الصنف', 'اسم الصنف', 'الصنف', 'Item Name', 'item_name'])
    ).trim();
    const unit = String(getRowCellByAliases(r, headerMap, ['الوحده', 'الوحدة', 'Unit', 'unit'])).trim() || '( وحدة )';
    const rawCompany = String(
      getRowCellByAliases(r, headerMap, ['اسم الشركه', 'اسم الشركة', 'الشركة', 'Company', 'company'])
    ).trim();
    const company = rawCompany || options?.defaultCompany?.trim() || chosenSheet.trim();
    const stockQty = roundQty(
      toNumberSafe(getRowCellByAliases(r, headerMap, ['رصيد الشركة', 'رصيد الشركه', 'الرصيد الفعلي', 'Company Stock', 'stock_qty', 'الرصيد']))
    );
    const executionSectors = normalizeSectorName(
      String(getRowCellByAliases(r, headerMap, ['القطاع', 'Execution Sectors', 'execution_sectors', 'Sector'])).trim()
    );
    const rawDate = getRowCellByAliases(r, headerMap, ['تاريخ الجرد', 'Snapshot Date', 'snapshot_date', 'التاريخ']);
    const snapshotDate = convertExcelDateToISO(rawDate) || fallbackDate;
    const notes = String(getRowCellByAliases(r, headerMap, ['ملاحظات', 'Notes', 'notes'])).trim();

    records.push({
      id: generateId('stk'),
      company,
      executionSectors: executionSectors || undefined,
      writeOffCode,
      normalizedWriteOffCode,
      itemName: itemName || writeOffCode,
      unit,
      stockQty,
      snapshotDate,
      notes: notes || undefined,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (records.length === 0) {
    throw new Error(
      `لم يتم العثور على صفوف صالحة في شيت "${chosenSheet}" (تم فحص الصفوف بعد صف العناوين، وتخطي ${skippedRows} صف بدون رقم شطب صالح).`
    );
  }

  return { records, sheetName: chosenSheet, skippedRows };
}

const ALLOCATION_HEADER_KEYWORDS = new Set([
  'رقمالشطب', 'كودالشطب', 'writeoffcode',
  'اسمالصنف', 'الصنف', 'itemname', 'الوحده', 'unit',
  'اجماليالتخطيط', 'التخطيط', 'plannedqty',
  'اجماليماتمصرفه', 'اجماليماصرفه', 'المنصرف', 'totalissued', 'issuedqty',
  'مناقلاتواردمنمشاريعاخري', 'مناقلاتوارد', 'transferin',
  'مناقلاتصادراليمشاريعاخري', 'مناقلاتصادر', 'transferout',
  'منصرفعلياعمالتمتنفيذهاطبقاfieldbook', 'منفذطبقاfieldbook', 'المنفذطبقاfieldbook', 'fieldbook',
  'صافيالبند', 'netbalance',
  'المتبقيطرفالشركهعلينفسالمشروع', 'المتبقيطرفالشركه', 'remainingwithcompany',
  'المطلوبصرفه', 'requestedqty',
  'projectcode', 'كودالمشروع', 'projectnumber', 'رقمالمشروع', 'projectlongcode', 'المشروع',
  'اسمالشركه', 'الشركه', 'company', 'executionsectors', 'القطاع', 'regionaldirectors', 'رئاسهالقطاع',
]);

const allocationPredicate = (keys: Set<string>) =>
  (keys.has('رقمالشطب') || keys.has('كودالشطب') || keys.has('writeoffcode')) &&
  (
    keys.has('اجماليالتخطيط') ||
    keys.has('اجماليماتمصرفه') ||
    keys.has('صافيالبند') ||
    keys.has('المتبقيطرفالشركهعلينفسالمشروع') ||
    keys.has('المتبقيطرفالشركه') ||
    keys.has('منصرفعلياعمالتمتنفيذهاطبقاfieldbook') ||
    keys.has('plannedqty') ||
    keys.has('netbalance') ||
    keys.has('fieldbook')
  );

export interface ParseAllocationResult {
  records: ProjectAllocationRecord[];
  sheetName: string;
  skippedRows: number;
  usedZeroBaselineFallback?: boolean;
  diagnosticMessage?: string;
}

/**
 * Parses the Allocation Sheet ("شيت التخصيص") tracking planned quantities,
 * issued quantities, inter-project transfers, fieldbook consumption, and remaining company balance.
 */
export function parseAllocationSheetExcel(
  buffer: ArrayBuffer,
  options?: { defaultCompany?: string; forcedSheetName?: string }
): ParseAllocationResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف شيت التخصيص لا يحتوي على أي أوراق عمل.');
  }

  const populatedRecords: ProjectAllocationRecord[] = [];
  const zeroBaselineRecords: ProjectAllocationRecord[] = [];
  let chosenSheet = options?.forcedSheetName || wb.SheetNames[0];
  let skippedMissingCode = 0;
  let skippedBlankUnpopulated = 0;
  const now = new Date().toISOString();
  const candidates = options?.forcedSheetName ? [options.forcedSheetName] : wb.SheetNames;
  let matchedAnySheet = false;

  for (const sheetName of candidates) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const header = findBestHeaderBlock(aoa, ALLOCATION_HEADER_KEYWORDS, allocationPredicate);
    if (!header) continue;

    matchedAnySheet = true;
    chosenSheet = sheetName;
    const { headerMap, dataStartIdx } = header;

    for (let i = dataStartIdx; i < aoa.length; i++) {
      const r = aoa[i];
      if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) continue;

      const rawCode = getRowCellByAliases(r, headerMap, ['رقم الشطب', 'كود الشطب', 'Write-Off Code', 'write_off_code']);
      if (isSummaryLabelRow(rawCode)) continue;
      const writeOffCode = cleanWriteOffCodeDisplay(rawCode);
      const normalizedWriteOffCode = normalizeWriteOffCode(writeOffCode);
      if (!normalizedWriteOffCode) {
        skippedMissingCode++;
        continue;
      }

      const itemName = String(
        getRowCellByAliases(r, headerMap, ['أسم _الصنف', 'أسم الصنف', 'اسم الصنف', 'الصنف', 'Item Name', 'item_name'])
      ).trim();
      const unit = String(getRowCellByAliases(r, headerMap, ['الوحده', 'الوحدة', 'Unit', 'unit'])).trim() || '( وحدة )';
      const regionalDirectors = normalizeSectorName(
        String(getRowCellByAliases(r, headerMap, ['Regional Directors', 'regional_directors', 'رئاسة القطاع'])).trim()
      );
      const executionSectors = normalizeSectorName(
        String(getRowCellByAliases(r, headerMap, ['Execution Sectors', 'execution_sectors', 'القطاع', 'قطاع التنفيذ'])).trim()
      );
      const executionDepartments = String(
        getRowCellByAliases(r, headerMap, ['Execution Departments', 'الإدارة العامة', 'execution_departments'])
      ).trim();
      const projectCode = String(
        getRowCellByAliases(r, headerMap, ['Project Code', 'project_code', 'كود المشروع', 'المشروع'])
      ).trim();
      const projectNumber = String(
        getRowCellByAliases(r, headerMap, ['Project Number', 'project_number', 'رقم المشروع', 'رقم المشروع او القرية'])
      ).trim();
      const rawLongCode = String(
        getRowCellByAliases(r, headerMap, ['Project Long Code', 'project_long_code', 'كود المشروع الطويل'])
      ).trim();
      const projectName = String(
        getRowCellByAliases(r, headerMap, ['Project Name', 'اسم المشروع', 'project_name'])
      ).trim();
      const rawCompany = String(
        getRowCellByAliases(r, headerMap, ['اسم الشركه', 'اسم الشركة', 'الشركة', 'Company', 'company'])
      ).trim();

      const plannedQty = roundQty(
        toNumberSafe(getRowCellByAliases(r, headerMap, ['اجمالى التخطيط', 'اجمالي التخطيط', 'التخطيط', 'Planned Qty', 'planned_qty']))
      );
      const issuedQty = roundQty(
        toNumberSafe(getRowCellByAliases(r, headerMap, ['اجمالي ما تم صرفه', 'اجمالي ما تم صرفه ', 'إجمالي ما تم صرفه', 'Total Issued', 'issued_qty', 'المنصرف']))
      );
      const transferInQty = roundQty(
        toNumberSafe(getRowCellByAliases(r, headerMap, ['مناقلات وارد من مشاريع اخري', 'مناقلات وارد', 'Incoming Transfers', 'Transfer In', 'transfer_in_qty']))
      );
      const transferOutQty = roundQty(
        toNumberSafe(getRowCellByAliases(r, headerMap, ['مناقلات صادر الي مشاريع اخري', 'مناقلات صادر', 'Outgoing Transfers', 'Transfer Out', 'transfer_out_qty']))
      );
      const fieldbookUsedQty = roundQty(
        toNumberSafe(
          getRowCellByAliases(r, headerMap, [
            'منصرف على اعمال تم تنفيذها طبقا Fieldbook',
            'منصرف على اعمال تم تنفيذها طبقا Fieldbook ',
            'منصرف على أعمال تم تنفيذها طبقا Fieldbook',
            'منفذ طبقا Fieldbook',
            'المنفذ طبقا Fieldbook',
            'Fieldbook Executed',
            'fieldbook_used_qty',
            'Fieldbook',
          ])
        )
      );
      const requestedQty = roundQty(
        toNumberSafe(getRowCellByAliases(r, headerMap, ['المطلوب صرفه', 'Requested Qty', 'requested_qty']))
      );

      const computedNet = roundQty(issuedQty + transferInQty - transferOutQty);
      const rawNet = getRowCellByAliases(r, headerMap, ['صافي البند', 'Net Balance', 'net_balance', 'net_item_qty']);
      const netBalance = String(rawNet ?? '').trim() !== '' ? roundQty(toNumberSafe(rawNet)) : computedNet;

      const rawRem = getRowCellByAliases(r, headerMap, [
        'المتبقي طرف الشركه علي نفس المشروع',
        'المتبقي طرف الشركة على نفس المشروع',
        'المتبقي طرف الشركة',
        'Remaining With Company',
        'remaining_with_company',
      ]);
      const remainingWithCompany =
        String(rawRem ?? '').trim() !== '' ? roundQty(toNumberSafe(rawRem)) : roundQty(netBalance - fieldbookUsedQty);

      const company = rawCompany || options?.defaultCompany?.trim() || sheetName.trim();
      const projectLongCode = rawLongCode || projectCode || projectNumber || `${company || 'ALLOC'}-${executionSectors || 'ALL'}`;

      const record: ProjectAllocationRecord = {
        id: generateId('alloc'),
        projectCode,
        projectLongCode,
        projectNumber,
        projectName: projectName || undefined,
        company,
        regionalDirectors,
        executionSectors,
        executionDepartments: executionDepartments || undefined,
        executionYear: String(getRowCellByAliases(r, headerMap, ['خطه تنفيذ عام', 'خطة تنفيذ عام', 'Planned Year', 'execution_year'])).trim(),
        contract1: String(getRowCellByAliases(r, headerMap, ['رقم العقد 1', 'Contract 1'])).trim(),
        contract2: String(getRowCellByAliases(r, headerMap, ['رقم العقد 2', 'Contract 2'])).trim(),
        contract3: String(getRowCellByAliases(r, headerMap, ['رقم العقد 3', 'Contract 3'])).trim(),
        writeOffCode,
        normalizedWriteOffCode,
        itemName: itemName || writeOffCode,
        unit,
        plannedQty,
        issuedQty,
        transferInQty,
        transferOutQty,
        fieldbookUsedQty,
        netBalance,
        remainingWithCompany,
        requestedQty,
        notes: String(getRowCellByAliases(r, headerMap, ['ملاحظات', 'Notes', 'notes'])).trim() || undefined,
        createdAt: now,
        updatedAt: now,
      };

      const isPopulated =
        plannedQty !== 0 ||
        issuedQty !== 0 ||
        transferInQty !== 0 ||
        transferOutQty !== 0 ||
        fieldbookUsedQty !== 0 ||
        requestedQty !== 0 ||
        netBalance !== 0 ||
        remainingWithCompany !== 0 ||
        Boolean(projectCode || projectNumber || rawLongCode || projectName || rawCompany || executionSectors || regionalDirectors);

      if (isPopulated) {
        populatedRecords.push(record);
      } else {
        zeroBaselineRecords.push(record);
      }
    }
  }

  if (!matchedAnySheet) {
    throw new Error(
      `لم يتم التعرف على أعمدة شيت التخصيص في الأوراق: [${wb.SheetNames.join(' ، ')}]. تأكد من وجود عمود "رقم الشطب" مع أعمدة التخطيط / المنصرف / Fieldbook / صافي البند.`
    );
  }

  if (populatedRecords.length > 0) {
    skippedBlankUnpopulated = zeroBaselineRecords.length;
    const totalSkipped = skippedMissingCode + skippedBlankUnpopulated;
    return {
      records: populatedRecords,
      sheetName: chosenSheet,
      skippedRows: totalSkipped,
      usedZeroBaselineFallback: false,
      diagnosticMessage:
        totalSkipped > 0
          ? `تم استيراد ${populatedRecords.length} سجل مملوء وتخطي ${skippedBlankUnpopulated} صف بدون كميات/مشروع و${skippedMissingCode} صف بدون رقم شطب.`
          : undefined,
    };
  }

  if (zeroBaselineRecords.length > 0) {
    return {
      records: zeroBaselineRecords,
      sheetName: chosenSheet,
      skippedRows: skippedMissingCode,
      usedZeroBaselineFallback: true,
      diagnosticMessage: `الشيت "${chosenSheet}" يحتوي على ${zeroBaselineRecords.length} صنف بأرقام الشطب لكن بدون قيم في أعمدة التخطيط/المنصرف/Fieldbook (جميع الكميات = 0). تم استيرادها كسجلات مبدئية باسم "${options?.defaultCompany?.trim() || chosenSheet.trim()}" — قم بتحديث الكميات في الشيت لإظهار التطابق الفعلي.`,
    };
  }

  throw new Error(
    `تم التعرف على ورقة "${chosenSheet}" ولكن لم يتم العثور على أي صفوف أصناف صالحة (تم تخطي ${skippedMissingCode} صف لعدم وجود رقم شطب).`
  );
}

const ISSUANCES_HEADER_KEYWORDS = new Set([
  'رقمالشطب', 'writeoffcode', 'الكميه', 'issuedqty', 'الكميهالمنصرفه',
  'اسمالصنف', 'itemname', 'التاريخ', 'issuedate', 'نوعالصرف', 'disbursementtype',
  'القطاع', 'رئاسهقطاعات', 'رقمالمشروعوالقريه', 'رقمالمشروعاوالقريه', 'projectlongcode',
]);

const issuancesPredicate = (keys: Set<string>) =>
  (keys.has('رقمالشطب') || keys.has('writeoffcode')) &&
  (keys.has('الكميه') || keys.has('issuedqty') || keys.has('الكميهالمنصرفه'));

export interface ParseIssuedMaterialsResult {
  issuances: MaterialIssuanceRecord[];
  sheetName: string;
  totalScanned: number;
  filteredOutCount: number;
  detectedDisbursementTypes: string[];
}

/**
 * Parses "بيان المهمات المنصرفة" (يوميات الصرف or standardized issuance ledger).
 */
export function parseIssuedMaterialsExcel(
  buffer: ArrayBuffer,
  options?: { disbursementFilter?: 'FIBERIZATION_ONLY' | 'ALL'; forcedSheetName?: string }
): ParseIssuedMaterialsResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف بيان المهمات المنصرفة لا يحتوي على أي أوراق عمل.');
  }

  let chosenSheet = options?.forcedSheetName || wb.SheetNames[0];
  let chosenAoa: unknown[][] = [];
  let chosenHeader: HeaderBlockDetection | null = null;
  const candidates = options?.forcedSheetName ? [options.forcedSheetName] : wb.SheetNames;

  // Prefer sheet named يوميات* when not forced
  const orderedCandidates = options?.forcedSheetName
    ? candidates
    : [...candidates].sort((a, b) => (a.includes('يوميات') ? -1 : b.includes('يوميات') ? 1 : 0));

  for (const name of orderedCandidates) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const detected = findBestHeaderBlock(aoa, ISSUANCES_HEADER_KEYWORDS, issuancesPredicate);
    if (detected && (!chosenHeader || detected.score > chosenHeader.score)) {
      chosenSheet = name;
      chosenAoa = aoa;
      chosenHeader = detected;
    }
  }

  if (!chosenHeader) {
    throw new Error('لم يتم العثور على أعمدة بيان المهمات المنصرفة (رقم الشطب + الكمية).');
  }

  const { headerMap, dataStartIdx } = chosenHeader;
  const rawRows: MaterialIssuanceRecord[] = [];
  const disbursementTypesSet = new Set<string>();
  let totalScanned = 0;
  const now = new Date().toISOString();

  for (let i = dataStartIdx; i < chosenAoa.length; i++) {
    const r = chosenAoa[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) continue;

    const rawCode = getRowCellByAliases(r, headerMap, ['رقم الشطب', 'Write-Off Code', 'write_off_code']);
    const writeOffCode = cleanWriteOffCodeDisplay(rawCode);
    const normalizedWriteOffCode = normalizeWriteOffCode(writeOffCode);
    if (!normalizedWriteOffCode) continue;

    const issuedQty = roundQty(
      toNumberSafe(getRowCellByAliases(r, headerMap, ['الكمية', 'الكميه', 'Issued Qty', 'issued_qty', 'المنصرف الفعلي']))
    );
    if (issuedQty === 0) continue;

    totalScanned++;
    const disbursementType = String(
      getRowCellByAliases(r, headerMap, ['نوع الصرف', 'نوع المشروع', 'Disbursement Type'])
    ).trim();
    if (disbursementType) disbursementTypesSet.add(disbursementType);

    const itemName = String(
      getRowCellByAliases(r, headerMap, ['اسم الصنف', 'أسم الصنف', 'Item Name'])
    ).trim();
    const unit = String(getRowCellByAliases(r, headerMap, ['الوحدة', 'الوحده', 'Unit'])).trim() || '( وحدة )';
    const rawSector = String(
      getRowCellByAliases(r, headerMap, ['رئاسة قطاعات', 'Execution Sectors', 'القطاع', 'Sector'])
    ).trim();
    const executionSectors = normalizeSectorName(rawSector);
    const executionDepartments = String(
      getRowCellByAliases(r, headerMap, ['القطاع', 'الإدارة العامة', 'Execution Departments'])
    ).trim();
    const projectNumber = String(
      getRowCellByAliases(r, headerMap, ['رقم المشروع او القرية', 'رقم المشروع', 'Project Number', 'Project Code'])
    ).trim();
    const projectName = String(
      getRowCellByAliases(r, headerMap, ['اسم المشروع من القطاعات', 'اسم المشروع', 'Project Name'])
    ).trim();
    const rawLongCode = String(
      getRowCellByAliases(r, headerMap, ['Project Long Code', 'project_long_code'])
    ).trim();
    const company = String(getRowCellByAliases(r, headerMap, ['اسم الشركة', 'اسم الشركه', 'Company'])).trim();
    const rawDate = getRowCellByAliases(r, headerMap, ['التاريخ', 'تاريخ الصرف من المخزن', 'Issue Date', 'issue_date']);
    const issueDate = convertExcelDateToISO(rawDate) || now.slice(0, 10);
    const explicitMonth = String(getRowCellByAliases(r, headerMap, ['New', 'Month', 'month_key'])).trim();
    const monthKey = explicitMonth || (/^\d{4}-\d{2}/.test(issueDate) ? issueDate.slice(0, 7) : '');
    const notes = String(
      getRowCellByAliases(r, headerMap, ['بيان', 'ملاحظات', 'Notes'])
    ).trim();

    rawRows.push({
      id: generateId('iss'),
      projectLongCode: rawLongCode || projectName || projectNumber || executionDepartments || executionSectors || 'GENERAL',
      projectCode: projectNumber || undefined,
      projectNumber: projectNumber || undefined,
      projectName: projectName || undefined,
      company: company || undefined,
      executionSectors: executionSectors || undefined,
      executionDepartments: executionDepartments || undefined,
      disbursementType: disbursementType || 'Fiberization',
      monthKey: monthKey || undefined,
      writeOffCode,
      normalizedWriteOffCode,
      itemName: itemName || writeOffCode,
      unit,
      issuedQty,
      issueDate,
      sourceType: 'yomiat_import',
      notes: notes || undefined,
      createdAt: now,
      updatedAt: now,
    });
  }

  const hasFiberizationType = Array.from(disbursementTypesSet).some((t) =>
    t.toLowerCase().includes('fiber')
  );
  const filterMode =
    options?.disbursementFilter || (hasFiberizationType ? 'FIBERIZATION_ONLY' : 'ALL');

  const issuances =
    filterMode === 'FIBERIZATION_ONLY' && hasFiberizationType
      ? rawRows.filter((rec) => (rec.disbursementType || '').toLowerCase().includes('fiber'))
      : rawRows;

  return {
    issuances,
    sheetName: chosenSheet,
    totalScanned,
    filteredOutCount: Math.max(0, rawRows.length - issuances.length),
    detectedDisbursementTypes: Array.from(disbursementTypesSet),
  };
}

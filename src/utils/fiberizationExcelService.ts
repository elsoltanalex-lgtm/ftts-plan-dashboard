// src/utils/fiberizationExcelService.ts
// Excel parsers, serial date converters, normalizers, quota engine, and template exporters
// for the Fiberization & Materials module

import * as XLSX from 'xlsx';
import type {
  ConsumptionRateItem,
  FiberizationProjectRow,
  FiberizationProjectSummary,
  FiberizationTechnology,
  IssuanceQuotaCheckResult,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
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

function cleanHeaderKey(header: unknown): string {
  return String(header ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_.-]+/g, '');
}

function buildHeaderIndexMap(headers: unknown[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  headers.forEach((h, idx) => {
    const key = cleanHeaderKey(h);
    if (!key) return;
    const existing = map.get(key) || [];
    existing.push(idx);
    map.set(key, existing);
  });
  return map;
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
  skippedRows: number;
}

/**
 * Parses a Fiberization2 / Sheet1 Excel workbook into normalized FiberizationProjectRow items.
 */
export function parseFiberizationProjectsExcel(buffer: ArrayBuffer): ParseFiberizationResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف الإكسيل لا يحتوي على أي أوراق عمل.');
  }

  // Prefer sheet named Fiberization2 / Fiberization / Sheet1 or first sheet containing Project Code
  let chosenSheet = wb.SheetNames[0];
  for (const name of wb.SheetNames) {
    const lower = name.toLowerCase();
    if (lower.includes('fiberization')) {
      chosenSheet = name;
      break;
    }
    const aoaPreview = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' });
    const firstRowKeys = (aoaPreview[0] || []).map(cleanHeaderKey);
    if (firstRowKeys.includes('projectcode') || firstRowKeys.includes('projectlongcode')) {
      chosenSheet = name;
      break;
    }
  }

  const ws = wb.Sheets[chosenSheet];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (aoa.length < 2) {
    throw new Error('الشيت فارغ أو لا يحتوي على صفوف بيانات.');
  }

  // Find header row (usually row 0)
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(5, aoa.length); i++) {
    const keys = (aoa[i] || []).map(cleanHeaderKey);
    if (keys.includes('projectcode') || keys.includes('projectlongcode') || keys.includes('projectname')) {
      headerRowIdx = i;
      break;
    }
  }

  const headerMap = buildHeaderIndexMap(aoa[headerRowIdx] || []);
  const hasRequiredColumn =
    headerMap.has('projectcode') || headerMap.has('projectlongcode') || headerMap.has('projectname');
  if (!hasRequiredColumn) {
    throw new Error('لم يتم العثور على أعمدة Fiberization2 المطلوبة (Project Code / Project Long Code / Project Name).');
  }

  const rows: FiberizationProjectRow[] = [];
  let skippedRows = 0;
  const now = new Date().toISOString();

  for (let i = headerRowIdx + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) {
      continue;
    }

    const projectCode = String(getRowCellByAliases(r, headerMap, ['Project Code', 'project_code'])).trim();
    const projectLongCode = String(getRowCellByAliases(r, headerMap, ['Project Long Code', 'project_long_code'])).trim();
    const projectName = String(getRowCellByAliases(r, headerMap, ['Project Name', 'project_name'])).trim();

    if (!projectCode && !projectLongCode && !projectName) {
      skippedRows++;
      continue;
    }

    const effectiveLongCode = projectLongCode || projectCode;
    const effectiveCode = projectCode || projectLongCode;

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

  return { rows, sheetName: chosenSheet, skippedRows };
}

export interface ParseMaterialsResult {
  items: MaterialCatalogItem[];
  sheetName: string;
  duplicatesMerged: number;
}

/**
 * Parses the "بيان المهمات بأرقام الشطب" workbook/sheet into normalized MaterialCatalogItem entries.
 */
export function parseMaterialsCatalogExcel(buffer: ArrayBuffer): ParseMaterialsResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف المهمات لا يحتوي على أي أوراق عمل.');
  }

  let chosenSheet = wb.SheetNames[0];
  for (const name of wb.SheetNames) {
    if (name.includes('بيان المهمات') || name.includes('الشطب')) {
      chosenSheet = name;
      break;
    }
    const aoaPreview = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' });
    const row0 = (aoaPreview[0] || []).map(cleanHeaderKey);
    if (row0.some((k) => k.includes('رقمالشطب') || k.includes('writeoffcode'))) {
      chosenSheet = name;
      break;
    }
  }

  const ws = wb.Sheets[chosenSheet];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (aoa.length < 2) {
    throw new Error('شيت المهمات فارغ أو لا يحتوي على صفوف بيانات.');
  }

  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(5, aoa.length); i++) {
    const keys = (aoa[i] || []).map(cleanHeaderKey);
    if (keys.some((k) => k.includes('رقمالشطب') || k.includes('writeoffcode') || k.includes('اسمالصنف'))) {
      headerRowIdx = i;
      break;
    }
  }

  const headerMap = buildHeaderIndexMap(aoa[headerRowIdx] || []);
  const hasWriteOff = headerMap.has('رقمالشطب') || headerMap.has('writeoffcode');
  const hasItemName = headerMap.has('اسمالصنف') || headerMap.has('اسمالصنف4') || headerMap.has('itemname');
  if (!hasWriteOff || !hasItemName) {
    throw new Error('لم يتم العثور على أعمدة بيان المهمات المطلوبة (رقم الشطب / اسم الصنف / الوحدة).');
  }

  const byCode = new Map<string, MaterialCatalogItem>();
  let duplicatesMerged = 0;
  const now = new Date().toISOString();

  for (let i = headerRowIdx + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) continue;

    const rawCode = getRowCellByAliases(r, headerMap, ['رقم الشطب', 'write_off_code', 'Write-Off Code'], true);
    const writeOffCode = cleanWriteOffCodeDisplay(rawCode);
    const normalized = normalizeWriteOffCode(writeOffCode);
    if (!normalized) continue;

    const itemNameMain = String(
      getRowCellByAliases(r, headerMap, ['اسم الصنف', 'item_name', 'Item Name'], true)
    ).trim();
    const itemNameAlt = String(
      getRowCellByAliases(r, headerMap, ['اسم الصنف4', 'اسم الصنف1', 'item_name_alt'], false)
    ).trim();
    const unit = String(getRowCellByAliases(r, headerMap, ['الوحدة', 'unit', 'Unit'], false)).trim();

    const finalName = itemNameMain || itemNameAlt;
    if (!finalName) continue;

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
    duplicatesMerged,
  };
}

export interface ParseRatesResult {
  rates: ConsumptionRateItem[];
  sheetName: string;
}

/**
 * Parses an Excel workbook of Cabinet Consumption Rates per MSAN & Passive Nodes.
 */
export function parseConsumptionRatesExcel(buffer: ArrayBuffer): ParseRatesResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('ملف معدلات الاستهلاك لا يحتوي على أي أوراق عمل.');
  }

  const chosenSheet = wb.SheetNames[0];
  const ws = wb.Sheets[chosenSheet];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (aoa.length < 2) {
    throw new Error('شيت معدلات الاستهلاك فارغ.');
  }

  const headerMap = buildHeaderIndexMap(aoa[0] || []);
  const rates: ConsumptionRateItem[] = [];
  const now = new Date().toISOString();

  for (let i = 1; i < aoa.length; i++) {
    const r = aoa[i];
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
    const ratePerPassiveNode = roundQty(
      toNumberSafe(
        getRowCellByAliases(r, headerMap, ['Rate per Passive Node', 'rate_per_passive_node', 'معدل Passive Node', 'لكل Passive Node'])
      )
    );
    const notes = String(getRowCellByAliases(r, headerMap, ['Notes', 'notes', 'ملاحظات'])).trim();

    rates.push({
      id: generateId('rate'),
      writeOffCode,
      normalizedWriteOffCode: normalized,
      itemName: itemName || writeOffCode,
      unit,
      technology,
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

    const poDateRow = activities.find((a) => a.poDate && /^\d{4}-\d{2}-\d{2}$/.test(a.poDate)) || activities.find((a) => a.poDate) || first;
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
    // Collect distinct write-off codes relevant to this project: all configured rates + any issued items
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

      // Skip zero-quota rows when nothing has been issued and both rates are 0
      if (allowedQuota === 0 && issuedQty === 0) continue;

      const remainingAllowed = roundQty(allowedQuota - issuedQty);
      const exceedsQuota = rate ? issuedQty > allowedQuota + 1e-9 : issuedQty > 0;
      const excessQty = exceedsQuota ? roundQty(Math.max(0, issuedQty - allowedQuota)) : 0;
      const utilizationPct = allowedQuota > 0 ? Math.round((issuedQty / allowedQuota) * 1000) / 10 : issuedQty > 0 ? 100 : 0;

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
 * Generates and downloads an Excel template matching a given sub-module.
 */
export function downloadFiberizationTemplate(kind: 'projects' | 'materials' | 'rates'): void {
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

  const aoa = [
    ['رقم الشطب', 'اسم الصنف', 'الوحدة', 'Technology', 'Rate per MSAN', 'Rate per Passive Node', 'Notes'],
    ['008/002/0005', 'كابينة توزيع 800 خط بالمشتملات', '( وحدة )', 'Traditional', 1, 0, 'كابينة MSAN رئيسية'],
    ['007/002/0148', 'كابينة باسييف U15', '( وحدة )', 'Traditional', 0, 1, 'كابينة Passive لكل نود'],
    ['007/005/1449', 'كابينة باسييف SMC 22U', '( وحدة )', 'ODN', 0, 1, 'كابينة ODN Passive'],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Consumption_Rates');
  XLSX.writeFile(wb, 'Consumption_Rates_Template.xlsx');
}

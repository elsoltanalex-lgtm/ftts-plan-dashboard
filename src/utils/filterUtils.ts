// src/utils/filterUtils.ts
// Utility functions for Multi-Select filtering and array normalization

import type { SiteRecord } from '../types/dashboard';
import { isRecordInSector } from './sectorPermissions';
import { getSiteClassification, isClassificationCompleted, isClassificationBlocked } from '../data/dashboardData';

/**
 * Converts a string, comma-separated string, or array into a normalized string array.
 */
export function toFilterArray(val: string | string[] | undefined | null): string[] {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val
      .map((s) => String(s || '').trim())
      .filter((s) => Boolean(s) && s !== 'All' && s !== 'ALL');
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || trimmed === 'All' || trimmed === 'ALL') return [];
    if (trimmed.includes(',')) {
      return trimmed
        .split(',')
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== 'All' && s !== 'ALL');
    }
    return [trimmed];
  }
  return [];
}

/**
 * Checks if a site matches the multi-selection for a given field
 */
export function siteMatchesMultiFilter(
  site: SiteRecord,
  key: 'sector' | 'generalAdmin' | 'subSector' | 'competentAdmin' | 'classification' | 'status' | 'obstacleReason',
  filterValue: string | string[] | undefined | null
): boolean {
  const activeValues = toFilterArray(filterValue);
  if (activeValues.length === 0) return true;

  if (key === 'sector') {
    return activeValues.some(
      (sec) => isRecordInSector(sec, site) || String(site.sector || '').trim() === sec
    );
  }

  if (key === 'classification' || key === 'excelStatus') {
    const siteCat = getSiteClassification(site);
    const rawCls = String(site.classification || site.excelStatus || site.rawRecord?.['التصنيف'] || '').trim();
    const normRawCls = (rawCls === 'تعذر' || rawCls === 'متعذرات' || rawCls === 'متعذر') ? 'متعذر' : rawCls;
    const normSiteCat = (siteCat === 'تعذر' || siteCat === 'متعذرات' || siteCat === 'متعذر') ? 'متعذر' : siteCat;
    return activeValues.some((c) => {
      const normC = (c === 'تعذر' || c === 'متعذرات' || c === 'متعذر') ? 'متعذر' : c;
      return normSiteCat === normC || normRawCls === normC;
    });
  }

  if (key === 'status') {
    const siteCat = getSiteClassification(site);
    const siteStatus = String(site.status || '').trim();
    const siteCls = String(site.classification || '').trim();

    return activeValues.some((st) => {
      if (st === siteCat || siteStatus === st || siteCls === st) return true;
      if (st === 'المكتمل' || st === 'Completed') return isClassificationCompleted(siteCat);
      if (st === 'متعذر / معوقات' || st === 'Blocked / On Hold') return isClassificationBlocked(siteCat);
      return false;
    });
  }

  const val = String(site[key] || '').trim();
  return activeValues.includes(val);
}

/**
 * Helper to toggle an item in a multi-select array
 */
export function toggleFilterValue(
  current: string | string[] | undefined | null,
  item: string
): string[] {
  const existing = toFilterArray(current);
  const trimmed = item.trim();
  if (existing.includes(trimmed)) {
    return existing.filter((x) => x !== trimmed);
  } else {
    return [...existing, trimmed];
  }
}

/**
 * Converts various date formats (Excel serial number like 45656, ISO date string, or Date)
 * into a valid YYYY-MM-DD string suitable for HTML date inputs (<input type="date">).
 */
export function parseToDateInputValue(val: any): string {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number') {
    // Excel serial dates: e.g. 45656 is around year 2024
    if (val > 30000 && val < 70000) {
      const d = new Date(Math.round((val - 25569) * 86400 * 1000));
      if (!isNaN(d.getTime())) {
        return d.toISOString().split('T')[0];
      }
    }
    const d = new Date(val);
    if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
    return '';
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return '';
    // If it's already YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    // If it's YYYY/MM/DD
    const ymdSlash = trimmed.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (ymdSlash) {
      return `${ymdSlash[1]}-${ymdSlash[2].padStart(2, '0')}-${ymdSlash[3].padStart(2, '0')}`;
    }
    // If it's ISO like 2024-12-30T...
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) return trimmed.split('T')[0];
    // If it's pure digits like "45656"
    const num = Number(trimmed);
    if (!isNaN(num) && num > 30000 && num < 70000) {
      const d = new Date(Math.round((num - 25569) * 86400 * 1000));
      if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
    }
    // Try DD/MM/YYYY or DD-MM-YYYY
    if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}$/.test(trimmed)) {
      const parts = trimmed.split(/[\/\-]/);
      return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
    // Try native Date parsing
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    return trimmed;
  }
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const day = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return '';
}

const MONTH_NAME_TO_NUM: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

/**
 * Resolves any site expected completion date (including ISO strings, DD/MM/YYYY,
 * Excel serial numbers, and weekly tokens like "W3. Dec." / "W4-Nov") to YYYY-MM-DD.
 * Returns "" for unscheduled placeholders such as "Waiting 1st. Visit" or "Pending Org".
 */
export function resolveExpectedDateIso(siteOrVal: any, fallbackYear = 2026): string {
  const rawVal =
    siteOrVal && typeof siteOrVal === 'object' && !(siteOrVal instanceof Date)
      ? (siteOrVal.expectedDate ||
          siteOrVal.rawRecord?.['التاريخ المتوقع للانتهاء'] ||
          siteOrVal.rawRecord?.['تاريخ الانتهاء المتوقع'] ||
          siteOrVal.rawRecord?.['تاريخ الانتهاء'] ||
          (siteOrVal.rawRecord?.['خطة'] ? `${siteOrVal.rawRecord['خطة']}-12-31` : ''))
      : siteOrVal;

  if (rawVal === undefined || rawVal === null || rawVal === '') return '';

  const parsed = parseToDateInputValue(rawVal);
  if (/^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
    return parsed;
  }

  const str = String(rawVal).trim();
  const weekMatch = str.match(/w\s*([1-4])\s*[.\-\s/]*([a-z]{3,9})(?:\s*[.\-\s/]*(\d{4}))?/i);
  if (weekMatch) {
    const wNum = Number(weekMatch[1]);
    const monthNum = MONTH_NAME_TO_NUM[weekMatch[2].toLowerCase()];
    const yearNum = weekMatch[3] ? Number(weekMatch[3]) : fallbackYear;
    if (monthNum && yearNum >= 2020 && yearNum <= 2100) {
      const daysInMonth = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
      const endDay = wNum === 1 ? 7 : wNum === 2 ? 14 : wNum === 3 ? 21 : daysInMonth;
      return `${yearNum}-${String(monthNum).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`;
    }
  }

  return '';
}

/**
 * Checks whether an Expected Date ("التاريخ المتوقع") is strictly earlier than
 * the start of today's local calendar date (00:00:00 local time).
 * Supports ISO YYYY-MM-DD, ISO timestamps, DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY,
 * Excel serial numbers, and Date objects.
 * Returns false for empty, placeholder, invalid, today, or future dates.
 */
export function isExpectedDateOverdue(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (
      !trimmed ||
      trimmed === '-' ||
      trimmed === '—' ||
      trimmed === '---' ||
      trimmed === 'N/A' ||
      trimmed === 'غير محدد'
    ) {
      return false;
    }
  }

  const normalized = resolveExpectedDateIso(val) || parseToDateInputValue(val);
  if (!normalized || !/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return false;
  }

  const [yStr, mStr, dStr] = normalized.split('-');
  const year = Number(yStr);
  let month = Number(mStr);
  let day = Number(dStr);

  // Gracefully handle MM/DD/YYYY strings where DD was placed into month (> 12)
  if (month > 12 && day >= 1 && day <= 12) {
    const tmp = month;
    month = day;
    day = tmp;
  }

  if (!year || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const expectedLocal = new Date(year, month - 1, day);
  if (
    expectedLocal.getFullYear() !== year ||
    expectedLocal.getMonth() !== month - 1 ||
    expectedLocal.getDate() !== day
  ) {
    return false;
  }

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return expectedLocal.getTime() < startOfToday.getTime();
}


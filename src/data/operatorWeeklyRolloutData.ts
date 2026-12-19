// src/data/operatorWeeklyRolloutData.ts
// Official Mobile Sites Weekly Target vs Delivery Dataset for WE, Vodafone, Orange
// Weeks: W1-Oct-2026 through W2-Nov-2026
// Extracted from official operations tracking spreadsheet

import type { SiteRecord } from '../types/dashboard';
import { getSiteClassification } from './dashboardData';

export type FttsOperatorKey = 'WE' | 'Vodafone' | 'Orange';

const DAY_MS = 86_400_000;

export const FTTS_WEEKLY_BASELINE_STORAGE_KEY = 'ftts_weekly_delivery_baseline_v1';

// Authoritative 8-week delivered counts extracted from attached Excel file (Oct W1-W4 & Nov W1-W4 2026)
export const FTTS_WEEKLY_DELIVERED_BASELINE: Record<FttsOperatorKey, Record<string, number>> = {
  WE: {
    'W1-Oct-2026': 42,
    'W2-Oct-2026': 4,
    'W3-Oct-2026': 0,
    'W4-Oct-2026': 4,
    'W1-Nov-2026': 4,
    'W2-Nov-2026': 6,
    'W3-Nov-2026': 0,
    'W4-Nov-2026': 0,
  },
  Vodafone: {
    'W1-Oct-2026': 171,
    'W2-Oct-2026': 1,
    'W3-Oct-2026': 3,
    'W4-Oct-2026': 6,
    'W1-Nov-2026': 2,
    'W2-Nov-2026': 1,
    'W3-Nov-2026': 1,
    'W4-Nov-2026': 0,
  },
  Orange: {
    'W1-Oct-2026': 24,
    'W2-Oct-2026': 0,
    'W3-Oct-2026': 2,
    'W4-Oct-2026': 2,
    'W1-Nov-2026': 4,
    'W2-Nov-2026': 0,
    'W3-Nov-2026': 0,
    'W4-Nov-2026': 0,
  },
};

export function loadFttsWeeklyBaseline(): Record<FttsOperatorKey, Record<string, number>> {
  try {
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(FTTS_WEEKLY_BASELINE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.WE && parsed.Vodafone && parsed.Orange) {
          return parsed;
        }
      }
      localStorage.setItem(FTTS_WEEKLY_BASELINE_STORAGE_KEY, JSON.stringify(FTTS_WEEKLY_DELIVERED_BASELINE));
    }
  } catch {
    // ignore storage errors
  }
  return FTTS_WEEKLY_DELIVERED_BASELINE;
}

function normArStatus(val?: string | null): string {
  return String(val ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

/**
 * Returns true if the site's current status/classification is "تم الانتهاء" or "تم التشغيل فايبر".
 * Any site NOT matching these two statuses is included in the FTTS active Target.
 */
export function isFttsCompletedOrFiberActive(site: SiteRecord): boolean {
  if (!site) return false;
  const canonical = getSiteClassification(site);
  if (canonical) {
    return canonical === 'تم الانتهاء' || canonical === 'تم التشغيل فايبر';
  }
  const candidates = [
    site.classification,
    site.status,
    site.rawRecord?.['التصنيف'],
    site.rawRecord?.['Site Status'],
  ];
  const doneNorm = normArStatus('تم الانتهاء');
  const deliveredNorm = normArStatus('تم التسليم');
  const fiberNorm = normArStatus('تم التشغيل فايبر');
  return candidates.some((c) => {
    const n = normArStatus(String(c || ''));
    if (!n) return false;
    if (n.includes('لم يتم') || n.includes('لم ينته') || n.includes('لم تسلم') || n.includes('غير مسلم')) {
      return false;
    }
    if (n === normArStatus('تم مدني') || (n.includes('مدن') && n.startsWith('تم') && !n.includes('انتهاء'))) {
      return false;
    }
    return (
      n === doneNorm ||
      n === deliveredNorm ||
      n === fiberNorm ||
      n.includes(doneNorm) ||
      n.includes(deliveredNorm) ||
      n.includes(fiberNorm)
    );
  });
}

export interface OperatorWeeklyRow {
  admin: string;
  canonicalAdmin: string;
  weekKey: string;
  totalSites: number;
  delivered: number;
  targetRate: number;
  company: 'Vodafone' | 'Orange' | 'WE';
}

export interface OperatorWeekDef {
  key: string;
  shortAr: string;
  fullAr: string;
  fullEn: string;
  dateRangeAr: string;
  weekIndex: number;
  startUtcMs: number;
  endUtcMs: number;
}

const MONTH_META = [
  { en: 'Jan', ar: 'يناير' },
  { en: 'Feb', ar: 'فبراير' },
  { en: 'Mar', ar: 'مارس' },
  { en: 'Apr', ar: 'أبريل' },
  { en: 'May', ar: 'مايو' },
  { en: 'Jun', ar: 'يونيو' },
  { en: 'Jul', ar: 'يوليو' },
  { en: 'Aug', ar: 'أغسطس' },
  { en: 'Sep', ar: 'سبتمبر' },
  { en: 'Oct', ar: 'أكتوبر' },
  { en: 'Nov', ar: 'نوفمبر' },
  { en: 'Dec', ar: 'ديسمبر' },
] as const;

const WEEK_ORDINAL_AR = [
  'الأسبوع الأول',
  'الأسبوع الثاني',
  'الأسبوع الثالث',
  'الأسبوع الرابع',
  'الأسبوع الخامس',
] as const;

/**
 * Local Sunday 00:00:00.000 start of the week containing `date`.
 * Unified rule across FTTS, Availability, and Digital Transformation:
 * Sunday (day 0) 00:00:00 -> Saturday (day 6) 23:59:59.999.
 */
export function getWeekStart(date: Date): Date {
  const dayOfWeek = date.getDay(); // 0 = Sunday .. 6 = Saturday
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - dayOfWeek, 0, 0, 0, 0);
}

/**
 * Local Saturday 23:59:59.999 end of the week containing `date`.
 */
export function getWeekEnd(date: Date): Date {
  const start = getWeekStart(date);
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
}

/**
 * Dynamically generates continuous Sunday -> Saturday weekly buckets from Oct 2026
 * up to and including the live Sunday-Saturday week containing `now`
 * (never emitting future weeks beyond `now`).
 */
export function generateDynamicOperatorWeeks(now: Date = new Date()): OperatorWeekDef[] {
  const weekStartLocal = getWeekStart(now);
  const activeWeekStartMs = Date.UTC(
    weekStartLocal.getFullYear(),
    weekStartLocal.getMonth(),
    weekStartLocal.getDate()
  );
  // First full Sunday-Saturday week of October 2026 starts Sun Oct 4, 2026
  const firstSundayMs = Date.UTC(2026, 9, 4);
  const anchorEndWeekStartMs = Math.max(activeWeekStartMs, firstSundayMs);

  const weeks: OperatorWeekDef[] = [];
  const monthWeekCounter = new Map<string, number>();
  let weekIndex = 1;

  // Hard safety cap of 520 weeks (~10 years) to prevent runaway loops on invalid clocks
  for (let wIter = 0; wIter < 520; wIter++) {
    const startUtcMs = firstSundayMs + wIter * 7 * DAY_MS;
    if (startUtcMs > anchorEndWeekStartMs) {
      break;
    }
    const endUtcMs = startUtcMs + 6 * DAY_MS;

    // Assign month/year label by the Wednesday of this Sunday-Saturday week
    const wed = new Date(startUtcMs + 3 * DAY_MS);
    const year = wed.getUTCFullYear();
    const month = wed.getUTCMonth();
    const meta = MONTH_META[month];
    const ymKey = `${year}-${month}`;
    const wNum = (monthWeekCounter.get(ymKey) || 0) + 1;
    monthWeekCounter.set(ymKey, wNum);

    const sDate = new Date(startUtcMs);
    const eDate = new Date(endUtcMs);
    const sMeta = MONTH_META[sDate.getUTCMonth()];
    const eMeta = MONTH_META[eDate.getUTCMonth()];
    const sYear = sDate.getUTCFullYear();
    const eYear = eDate.getUTCFullYear();
    const sDay = sDate.getUTCDate();
    const eDay = eDate.getUTCDate();

    let dateRangeAr: string;
    if (sYear !== eYear) {
      dateRangeAr = `${sMeta.en} ${sDay}, ${sYear} - ${eMeta.en} ${eDay}, ${eYear}`;
    } else if (sDate.getUTCMonth() !== eDate.getUTCMonth()) {
      dateRangeAr = `${sMeta.en} ${sDay} - ${eMeta.en} ${eDay}, ${eYear}`;
    } else {
      dateRangeAr = `${sMeta.en} ${sDay} - ${eDay}, ${eYear}`;
    }

    const ordinalAr = WEEK_ORDINAL_AR[wNum - 1] || `الأسبوع ${wNum}`;
    weeks.push({
      key: `W${wNum}-${meta.en}-${year}`,
      shortAr: `${meta.en} W${wNum}`,
      fullAr: `${meta.ar} - ${ordinalAr} ${year}`,
      fullEn: `Week ${wNum} - ${meta.en} ${year}`,
      dateRangeAr,
      weekIndex: weekIndex++,
      startUtcMs,
      endUtcMs,
    });
  }

  return weeks;
}

export const OPERATOR_WEEKS: OperatorWeekDef[] = generateDynamicOperatorWeeks();

export const CANONICAL_DEPARTMENTS: { raw: string; canonical: string; short: string }[] = [
  { raw: 'الاداة العامة لتنفيذ شرق الدلتا 1', canonical: 'الإدارة العامة لتنفيذ شرق الدلتا 1', short: 'شرق الدلتا 1' },
  { raw: 'الاداة العامة لتنفيذ شرق الدلتا 2', canonical: 'الإدارة العامة لتنفيذ شرق الدلتا 2', short: 'شرق الدلتا 2' },
  { raw: 'الادارة العامة لتنفيذ مدن القناة وسيناء', canonical: 'الإدارة العامة لتنفيذ مدن القناة وسيناء', short: 'مدن القناة وسيناء' },
  { raw: 'الادارة العامة لتنفيذ شبكات غرب الدلتا', canonical: 'الإدارة العامة لتنفيذ شبكات غرب الدلتا', short: 'غرب الدلتا' },
  { raw: 'الادارة العامة لتنفيذ شبكات وسط الدلتا', canonical: 'الإدارة العامة لتنفيذ شبكات وسط الدلتا', short: 'وسط الدلتا' },
  { raw: 'تنفيذ شبكات الاسكندرية', canonical: 'الإدارة العامة لتنفيذ شبكات الإسكندرية', short: 'الإسكندرية' },
  { raw: 'تنفيذ شبكات الساحل ومطروح', canonical: 'الإدارة العامة لتنفيذ شبكات الساحل ومطروح', short: 'الساحل ومطروح' }
];

export function toCanonicalDepartment(dept: string): string {
  const norm = String(dept ?? '').trim().replace(/[إأآا]/g, 'ا').replace(/ة/g, 'ه').replace(/ي/g, 'ى');
  if (norm.includes('شرق الدلتا 1') || norm.includes('شرق دلتا 1')) return 'الإدارة العامة لتنفيذ شرق الدلتا 1';
  if (norm.includes('شرق الدلتا 2') || norm.includes('شرق دلتا 2')) return 'الإدارة العامة لتنفيذ شرق الدلتا 2';
  if (norm.includes('القناه') || norm.includes('سيناء') || norm.includes('سينا')) return 'الإدارة العامة لتنفيذ مدن القناة وسيناء';
  if (norm.includes('غرب الدلتا') || norm.includes('غرب دلتا')) return 'الإدارة العامة لتنفيذ شبكات غرب الدلتا';
  if (norm.includes('وسط الدلتا') || norm.includes('وسط دلتا')) return 'الإدارة العامة لتنفيذ شبكات وسط الدلتا';
  if (norm.includes('اسكندر') || norm.includes('الاسكندر')) return 'الإدارة العامة لتنفيذ شبكات الإسكندرية';
  if (norm.includes('ساحل') || norm.includes('مطروح')) return 'الإدارة العامة لتنفيذ شبكات الساحل ومطروح';
  return String(dept ?? '').trim();
}

export const OPERATOR_WEEKLY_DATA: OperatorWeeklyRow[] = [
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W2-Nov-2026",
    "totalSites": 70,
    "delivered": 59,
    "targetRate": 49.85,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W2-Nov-2026",
    "totalSites": 87,
    "delivered": 40,
    "targetRate": 61.96,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W2-Nov-2026",
    "totalSites": 27,
    "delivered": 11,
    "targetRate": 19.23,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W2-Nov-2026",
    "totalSites": 64,
    "delivered": 22,
    "targetRate": 45.58,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W2-Nov-2026",
    "totalSites": 51,
    "delivered": 35,
    "targetRate": 36.32,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W2-Nov-2026",
    "totalSites": 14,
    "delivered": 12,
    "targetRate": 9.97,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W2-Nov-2026",
    "totalSites": 34,
    "delivered": 4,
    "targetRate": 24.21,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W1-Nov-2026",
    "totalSites": 70,
    "delivered": 59,
    "targetRate": 48.24,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W1-Nov-2026",
    "totalSites": 87,
    "delivered": 40,
    "targetRate": 59.96,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W1-Nov-2026",
    "totalSites": 27,
    "delivered": 11,
    "targetRate": 18.61,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W1-Nov-2026",
    "totalSites": 64,
    "delivered": 22,
    "targetRate": 44.11,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W1-Nov-2026",
    "totalSites": 51,
    "delivered": 35,
    "targetRate": 35.15,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W1-Nov-2026",
    "totalSites": 14,
    "delivered": 12,
    "targetRate": 9.65,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W1-Nov-2026",
    "totalSites": 34,
    "delivered": 4,
    "targetRate": 23.43,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W4-Oct-2026",
    "totalSites": 70,
    "delivered": 59,
    "targetRate": 46.64,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W4-Oct-2026",
    "totalSites": 87,
    "delivered": 40,
    "targetRate": 57.96,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W4-Oct-2026",
    "totalSites": 27,
    "delivered": 10,
    "targetRate": 17.99,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W4-Oct-2026",
    "totalSites": 64,
    "delivered": 22,
    "targetRate": 42.64,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W4-Oct-2026",
    "totalSites": 51,
    "delivered": 35,
    "targetRate": 33.98,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W4-Oct-2026",
    "totalSites": 14,
    "delivered": 12,
    "targetRate": 9.33,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W4-Oct-2026",
    "totalSites": 34,
    "delivered": 4,
    "targetRate": 22.65,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W3-Oct-2026",
    "totalSites": 70,
    "delivered": 58,
    "targetRate": 45.03,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W3-Oct-2026",
    "totalSites": 87,
    "delivered": 36,
    "targetRate": 55.96,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W3-Oct-2026",
    "totalSites": 26,
    "delivered": 10,
    "targetRate": 16.72,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W3-Oct-2026",
    "totalSites": 64,
    "delivered": 20,
    "targetRate": 41.17,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W3-Oct-2026",
    "totalSites": 50,
    "delivered": 33,
    "targetRate": 32.16,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W3-Oct-2026",
    "totalSites": 14,
    "delivered": 12,
    "targetRate": 9.01,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W3-Oct-2026",
    "totalSites": 34,
    "delivered": 3,
    "targetRate": 21.87,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W2-Oct-2026",
    "totalSites": 70,
    "delivered": 58,
    "targetRate": 43.42,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W2-Oct-2026",
    "totalSites": 87,
    "delivered": 36,
    "targetRate": 53.96,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W2-Oct-2026",
    "totalSites": 26,
    "delivered": 10,
    "targetRate": 16.13,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W2-Oct-2026",
    "totalSites": 64,
    "delivered": 20,
    "targetRate": 39.7,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W2-Oct-2026",
    "totalSites": 50,
    "delivered": 33,
    "targetRate": 31.01,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W2-Oct-2026",
    "totalSites": 14,
    "delivered": 12,
    "targetRate": 8.68,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W2-Oct-2026",
    "totalSites": 34,
    "delivered": 3,
    "targetRate": 21.09,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W1-Oct-2026",
    "totalSites": 74,
    "delivered": 62,
    "targetRate": 44.2,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W1-Oct-2026",
    "totalSites": 87,
    "delivered": 35,
    "targetRate": 51.96,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W1-Oct-2026",
    "totalSites": 28,
    "delivered": 12,
    "targetRate": 16.72,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W1-Oct-2026",
    "totalSites": 64,
    "delivered": 20,
    "targetRate": 38.23,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W1-Oct-2026",
    "totalSites": 50,
    "delivered": 33,
    "targetRate": 29.86,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W1-Oct-2026",
    "totalSites": 14,
    "delivered": 12,
    "targetRate": 8.36,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W1-Oct-2026",
    "totalSites": 34,
    "delivered": 3,
    "targetRate": 20.31,
    "company": "Vodafone",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W2-Nov-2026",
    "totalSites": 16,
    "delivered": 6,
    "targetRate": 7.32,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W2-Nov-2026",
    "totalSites": 31,
    "delivered": 0,
    "targetRate": 14.19,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W2-Nov-2026",
    "totalSites": 15,
    "delivered": 0,
    "targetRate": 6.87,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W2-Nov-2026",
    "totalSites": 19,
    "delivered": 3,
    "targetRate": 8.7,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W2-Nov-2026",
    "totalSites": 11,
    "delivered": 3,
    "targetRate": 5.03,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W2-Nov-2026",
    "totalSites": 13,
    "delivered": 10,
    "targetRate": 5.95,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W2-Nov-2026",
    "totalSites": 16,
    "delivered": 10,
    "targetRate": 7.32,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W1-Nov-2026",
    "totalSites": 16,
    "delivered": 6,
    "targetRate": 6.28,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W1-Nov-2026",
    "totalSites": 31,
    "delivered": 0,
    "targetRate": 12.16,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W1-Nov-2026",
    "totalSites": 15,
    "delivered": 0,
    "targetRate": 5.88,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W1-Nov-2026",
    "totalSites": 19,
    "delivered": 3,
    "targetRate": 7.45,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W1-Nov-2026",
    "totalSites": 11,
    "delivered": 3,
    "targetRate": 4.32,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W1-Nov-2026",
    "totalSites": 13,
    "delivered": 10,
    "targetRate": 5.1,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W1-Nov-2026",
    "totalSites": 16,
    "delivered": 10,
    "targetRate": 6.28,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W4-Oct-2026",
    "totalSites": 16,
    "delivered": 3,
    "targetRate": 5.23,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W4-Oct-2026",
    "totalSites": 31,
    "delivered": 0,
    "targetRate": 10.13,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W4-Oct-2026",
    "totalSites": 15,
    "delivered": 0,
    "targetRate": 4.9,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W4-Oct-2026",
    "totalSites": 19,
    "delivered": 3,
    "targetRate": 6.21,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W4-Oct-2026",
    "totalSites": 11,
    "delivered": 3,
    "targetRate": 3.6,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W4-Oct-2026",
    "totalSites": 13,
    "delivered": 9,
    "targetRate": 4.25,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W4-Oct-2026",
    "totalSites": 16,
    "delivered": 10,
    "targetRate": 5.23,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W3-Oct-2026",
    "totalSites": 16,
    "delivered": 2,
    "targetRate": 4.18,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W3-Oct-2026",
    "totalSites": 31,
    "delivered": 0,
    "targetRate": 8.11,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W3-Oct-2026",
    "totalSites": 15,
    "delivered": 0,
    "targetRate": 3.92,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W3-Oct-2026",
    "totalSites": 19,
    "delivered": 2,
    "targetRate": 4.97,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W3-Oct-2026",
    "totalSites": 11,
    "delivered": 3,
    "targetRate": 2.88,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W3-Oct-2026",
    "totalSites": 13,
    "delivered": 9,
    "targetRate": 3.4,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W3-Oct-2026",
    "totalSites": 16,
    "delivered": 10,
    "targetRate": 4.18,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W2-Oct-2026",
    "totalSites": 16,
    "delivered": 1,
    "targetRate": 3.14,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W2-Oct-2026",
    "totalSites": 31,
    "delivered": 0,
    "targetRate": 6.08,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W2-Oct-2026",
    "totalSites": 15,
    "delivered": 0,
    "targetRate": 2.94,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W2-Oct-2026",
    "totalSites": 19,
    "delivered": 2,
    "targetRate": 3.73,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W2-Oct-2026",
    "totalSites": 11,
    "delivered": 2,
    "targetRate": 2.16,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W2-Oct-2026",
    "totalSites": 13,
    "delivered": 9,
    "targetRate": 2.55,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W2-Oct-2026",
    "totalSites": 16,
    "delivered": 10,
    "targetRate": 3.14,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W1-Oct-2026",
    "totalSites": 16,
    "delivered": 1,
    "targetRate": 0.74,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W1-Oct-2026",
    "totalSites": 31,
    "delivered": 0,
    "targetRate": 1.42,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W1-Oct-2026",
    "totalSites": 15,
    "delivered": 0,
    "targetRate": 0.69,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W1-Oct-2026",
    "totalSites": 19,
    "delivered": 2,
    "targetRate": 0.87,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W1-Oct-2026",
    "totalSites": 11,
    "delivered": 2,
    "targetRate": 0.51,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W1-Oct-2026",
    "totalSites": 13,
    "delivered": 9,
    "targetRate": 0.6,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W1-Oct-2026",
    "totalSites": 16,
    "delivered": 10,
    "targetRate": 0.74,
    "company": "Orange",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W2-Nov-2026",
    "totalSites": 30,
    "delivered": 11,
    "targetRate": 22.56,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W2-Nov-2026",
    "totalSites": 41,
    "delivered": 14,
    "targetRate": 30.83,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W2-Nov-2026",
    "totalSites": 124,
    "delivered": 22,
    "targetRate": 93.24,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W2-Nov-2026",
    "totalSites": 52,
    "delivered": 13,
    "targetRate": 39.1,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W2-Nov-2026",
    "totalSites": 37,
    "delivered": 19,
    "targetRate": 27.82,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W2-Nov-2026",
    "totalSites": 58,
    "delivered": 42,
    "targetRate": 43.61,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W2-Nov-2026",
    "totalSites": 109,
    "delivered": 18,
    "targetRate": 81.96,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W1-Nov-2026",
    "totalSites": 29,
    "delivered": 11,
    "targetRate": 21.33,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W1-Nov-2026",
    "totalSites": 41,
    "delivered": 14,
    "targetRate": 30.16,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W1-Nov-2026",
    "totalSites": 121,
    "delivered": 22,
    "targetRate": 89,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W1-Nov-2026",
    "totalSites": 51,
    "delivered": 12,
    "targetRate": 37.51,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W1-Nov-2026",
    "totalSites": 37,
    "delivered": 19,
    "targetRate": 27.22,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W1-Nov-2026",
    "totalSites": 58,
    "delivered": 40,
    "targetRate": 42.66,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W1-Nov-2026",
    "totalSites": 109,
    "delivered": 15,
    "targetRate": 80.18,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W4-Oct-2026",
    "totalSites": 29,
    "delivered": 10,
    "targetRate": 20.86,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W4-Oct-2026",
    "totalSites": 40,
    "delivered": 14,
    "targetRate": 28.77,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W4-Oct-2026",
    "totalSites": 120,
    "delivered": 21,
    "targetRate": 86.31,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W4-Oct-2026",
    "totalSites": 51,
    "delivered": 12,
    "targetRate": 36.68,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W4-Oct-2026",
    "totalSites": 37,
    "delivered": 18,
    "targetRate": 26.61,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W4-Oct-2026",
    "totalSites": 58,
    "delivered": 39,
    "targetRate": 41.72,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W4-Oct-2026",
    "totalSites": 109,
    "delivered": 15,
    "targetRate": 78.4,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W3-Oct-2026",
    "totalSites": 29,
    "delivered": 10,
    "targetRate": 20.38,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W3-Oct-2026",
    "totalSites": 40,
    "delivered": 14,
    "targetRate": 28.12,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W3-Oct-2026",
    "totalSites": 121,
    "delivered": 19,
    "targetRate": 85.05,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W3-Oct-2026",
    "totalSites": 53,
    "delivered": 12,
    "targetRate": 37.25,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W3-Oct-2026",
    "totalSites": 37,
    "delivered": 18,
    "targetRate": 26.01,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W3-Oct-2026",
    "totalSites": 58,
    "delivered": 38,
    "targetRate": 40.77,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W3-Oct-2026",
    "totalSites": 109,
    "delivered": 14,
    "targetRate": 76.61,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W2-Oct-2026",
    "totalSites": 27,
    "delivered": 10,
    "targetRate": 18.54,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W2-Oct-2026",
    "totalSites": 41,
    "delivered": 14,
    "targetRate": 28.15,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W2-Oct-2026",
    "totalSites": 121,
    "delivered": 19,
    "targetRate": 83.07,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W2-Oct-2026",
    "totalSites": 51,
    "delivered": 12,
    "targetRate": 35.01,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W2-Oct-2026",
    "totalSites": 40,
    "delivered": 18,
    "targetRate": 27.46,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W2-Oct-2026",
    "totalSites": 59,
    "delivered": 38,
    "targetRate": 40.51,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W2-Oct-2026",
    "totalSites": 108,
    "delivered": 14,
    "targetRate": 74.15,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 1",
    "weekKey": "W1-Oct-2026",
    "totalSites": 26,
    "delivered": 10,
    "targetRate": 17.43,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 1"
  },
  {
    "admin": "الاداة العامة لتنفيذ شرق الدلتا 2",
    "weekKey": "W1-Oct-2026",
    "totalSites": 40,
    "delivered": 14,
    "targetRate": 26.81,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شرق الدلتا 2"
  },
  {
    "admin": "الادارة العامة لتنفيذ مدن القناة وسيناء",
    "weekKey": "W1-Oct-2026",
    "totalSites": 121,
    "delivered": 19,
    "targetRate": 81.09,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ مدن القناة وسيناء"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات غرب الدلتا",
    "weekKey": "W1-Oct-2026",
    "totalSites": 53,
    "delivered": 12,
    "targetRate": 35.52,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات غرب الدلتا"
  },
  {
    "admin": "الادارة العامة لتنفيذ شبكات وسط الدلتا",
    "weekKey": "W1-Oct-2026",
    "totalSites": 35,
    "delivered": 18,
    "targetRate": 23.46,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات وسط الدلتا"
  },
  {
    "admin": "تنفيذ شبكات الاسكندرية",
    "weekKey": "W1-Oct-2026",
    "totalSites": 59,
    "delivered": 34,
    "targetRate": 39.54,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الإسكندرية"
  },
  {
    "admin": "تنفيذ شبكات الساحل ومطروح",
    "weekKey": "W1-Oct-2026",
    "totalSites": 108,
    "delivered": 14,
    "targetRate": 72.38,
    "company": "WE",
    "canonicalAdmin": "الإدارة العامة لتنفيذ شبكات الساحل ومطروح"
  }
];

export interface OperatorWeekAggregated {
  weekKey: string;
  weekDef: OperatorWeekDef;
  totalSites: number;
  delivered: number;            // Cumulative Achieved (المحقق التراكمي)
  deliveredThisWeek: number;    // Weekly Delivered (المواقع المسلمة هذا الأسبوع)
  deliveredLast5Weeks: number;  // Rolling Last 5 Weeks (المواقع المسلمة آخر 5 أسابيع)
  targetRate: number;           // Cumulative Target (المستهدف التراكمي — غير المنتهي / غير المشغل فايبر)
  achievementPercent: number;
  remainingGap: number;         // Remaining sites to reach target
  gap: number;
  targetSites?: SiteRecord[];
  achievedSites?: SiteRecord[];
  deliveredThisWeekSites?: SiteRecord[];
  deliveredLast5WeeksSites?: SiteRecord[];
  deptRows: {
    rawAdmin: string;
    canonicalAdmin: string;
    shortAdmin: string;
    totalSites: number;
    delivered: number;
    targetRate: number;
    achievementPercent: number;
  }[];
}

export interface OperatorWeeklySummary {
  company: 'Vodafone' | 'Orange' | 'WE' | 'All';
  selectedDept?: string;
  weeks: OperatorWeekAggregated[];
  latestWeek: OperatorWeekAggregated;
  departmentSummaries: {
    canonicalAdmin: string;
    rawAdmin: string;
    shortAdmin: string;
    totalSites: number;
    delivered: number;
    targetRate: number;
    achievementPercent: number;
  }[];
}

const OCT_NOV_WEEK_RANGES: { start: number; end: number }[] = [
  { start: Date.UTC(2026, 9, 1), end: Date.UTC(2026, 9, 7, 23, 59, 59) },
  { start: Date.UTC(2026, 9, 8), end: Date.UTC(2026, 9, 14, 23, 59, 59) },
  { start: Date.UTC(2026, 9, 15), end: Date.UTC(2026, 9, 21, 23, 59, 59) },
  { start: Date.UTC(2026, 9, 22), end: Date.UTC(2026, 9, 31, 23, 59, 59) },
  { start: Date.UTC(2026, 10, 1), end: Date.UTC(2026, 10, 7, 23, 59, 59) },
  { start: Date.UTC(2026, 10, 8), end: Date.UTC(2026, 10, 14, 23, 59, 59) },
  { start: Date.UTC(2026, 10, 15), end: Date.UTC(2026, 10, 21, 23, 59, 59) },
  { start: Date.UTC(2026, 10, 22), end: Date.UTC(2026, 10, 30, 23, 59, 59) },
];

/**
 * Pure calendar-day UTC midnight parser (Date.UTC(Y, M-1, D)) to eliminate
 * local-timezone vs UTC off-by-one-day bugs across YYYY-MM-DD, DD/MM/YYYY,
 * Excel serial numbers, and Date objects.
 */
export function parseCalendarDateUtcMs(val: unknown): number | null {
  try {
    if (val == null || val === '') return null;
    if (val instanceof Date) {
      if (Number.isNaN(val.getTime())) return null;
      return Date.UTC(val.getFullYear(), val.getMonth(), val.getDate());
    }
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return null;
      if (val > 30000 && val < 60000) {
        return Date.UTC(1899, 11, 30 + Math.floor(val));
      }
      // Unix timestamp in milliseconds
      if (val >= 946_684_800_000 && val <= 4_102_444_800_000) {
        const dt = new Date(val);
        if (!Number.isNaN(dt.getTime())) {
          return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
        }
      }
      // Unix timestamp in seconds
      if (val >= 946_684_800 && val <= 4_102_444_800) {
        const dt = new Date(val * 1000);
        if (!Number.isNaN(dt.getTime())) {
          return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
        }
      }
      return null;
    }
    const str = String(val)
      .replace(/[\u200B-\u200F\uFEFF\u00A0]/g, ' ')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .trim();
    if (!str || str === '-' || str === '0' || str === 'N/A' || str === 'null' || str === 'undefined') {
      return null;
    }
    if (/^\d{5}(\.\d+)?$/.test(str)) {
      const serial = Number(str);
      if (serial > 30000 && serial < 60000) {
        return Date.UTC(1899, 11, 30 + Math.floor(serial));
      }
    }
    // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD (with optional ISO timestamp suffix)
    const isoMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const m = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return Date.UTC(y, m - 1, d);
      }
    }
    // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, or DD/MM/YY
    const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (dmyMatch) {
      const d = Number(dmyMatch[1]);
      const m = Number(dmyMatch[2]);
      const rawY = Number(dmyMatch[3]);
      const y = dmyMatch[3].length === 2 ? 2000 + rawY : rawY;
      if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return Date.UTC(y, m - 1, d);
      }
    }
    const fallback = new Date(str);
    if (!Number.isNaN(fallback.getTime())) {
      return Date.UTC(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
    }
    return null;
  } catch {
    return null;
  }
}

export interface ResolvedDeliveryDateInfo {
  ms: number | null;
  iso: string;
  source: 'manual' | 'entry' | 'none';
}

export function isUntouchedMigrationTimestamp(site: SiteRecord, rawObj?: Record<string, any>): boolean {
  const raw = rawObj || ((site?.rawRecord || {}) as Record<string, any>);
  const hasUserEditMeta = Boolean(raw._lastModifiedAt || raw._lastModifiedBy);
  if (hasUserEditMeta) return false;

  const creIso = String(raw._createdAt || site?.createdAt || (site as any)?.created_at || raw.created_at || '').trim();
  const updIso = String(raw._updatedAt || site?.updatedAt || (site as any)?.updated_at || raw.updated_at || '').trim();

  // 1) Original Nov-12 2026 Excel baseline seed
  const isUntouchedNov12Seed =
    raw._createdBy === 'bulk-excel-import' &&
    creIso.startsWith('2026-11-12') &&
    (!updIso || updIso.startsWith('2026-11-12'));
  if (isUntouchedNov12Seed) return true;

  // 2) Dec-8 2026 Supabase migration batch import where row was never manually edited afterwards
  if (
    raw._createdBy !== 'Availability Form UI' &&
    creIso.startsWith('2026-12-08') &&
    (!updIso || updIso.startsWith('2026-12-08'))
  ) {
    if (!updIso) return true;
    const creMs = Date.parse(creIso);
    const updMs = Date.parse(updIso);
    if (!Number.isNaN(creMs) && !Number.isNaN(updMs) && Math.abs(updMs - creMs) < 60_000) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves a site's effective delivery date with strict precedence:
 * 1) Explicit manual "تاريخ التسليم" / completion date entered by user/Excel when valid.
 * 2) System entry / recording / update timestamp fallback (`_lastModifiedAt` -> `_updatedAt` /
 *    `updated_at` -> `_createdAt` / `created_at`) when manual delivery date is blank/empty,
 *    preserving untouched Nov-12 and Dec-8 migration seed rows so historical Oct/Nov baseline
 *    distribution remains intact rather than colliding on migration import day.
 */
export function resolveSiteDeliveryDateInfo(site: SiteRecord): ResolvedDeliveryDateInfo {
  if (!site) return { ms: null, iso: '', source: 'none' };
  const raw = (site.rawRecord || {}) as Record<string, any>;

  const manualCandidates = [
    raw['تاريخ التسليم'],
    raw['تاريخ التسليم '],
    raw.deliveryDate,
    raw.delivery_date,
    raw['تاريخ_التسليم'],
    site.deliveryDate,
    (site as any).delivery_date,
    raw['تاريخ التسليم للمنطقة'],
    raw['تاريخ التسليم للمنطقه'],
    raw['تاريخ استلام اورانج'],
    raw['تاريخ استلام أورانج'],
    raw['التاريخ الفعلى للانتهاء'],
    raw['التاريخ الفعلي للانتهاء'],
    raw['تاريخ الانتهاء الفعلي'],
    raw.actualDate,
    (site as any).actualDate,
    raw['تاريخ التشغيل فايبر'],
    raw['تاريخ تنفيذ المسار الداخلي'],
    raw['تاريخ تنفيذ المسار الخارجي'],
  ];
  for (const val of manualCandidates) {
    const ms = parseCalendarDateUtcMs(val);
    if (ms !== null) {
      return { ms, iso: formatUtcIso(ms), source: 'manual' };
    }
  }

  if (!isUntouchedMigrationTimestamp(site, raw)) {
    const entryCandidates = [
      raw._lastModifiedAt,
      raw._updatedAt,
      raw.updated_at,
      site.updatedAt,
      (site as any).updated_at,
      raw._createdAt,
      raw.created_at,
      site.createdAt,
      (site as any).created_at,
    ];
    for (const val of entryCandidates) {
      const ms = parseCalendarDateUtcMs(val);
      if (ms !== null) {
        return { ms, iso: formatUtcIso(ms), source: 'entry' };
      }
    }
  }

  return { ms: null, iso: '', source: 'none' };
}

export function parseDeliveryDateMs(
  input: SiteRecord | string | number | Date | null | undefined
): number | null {
  try {
    if (input == null || input === '') return null;
    if (input instanceof Date || typeof input === 'string' || typeof input === 'number') {
      return parseCalendarDateUtcMs(input);
    }
    return resolveSiteDeliveryDateInfo(input).ms;
  } catch {
    return null;
  }
}

export interface WeDeliveryWindowBucket {
  startUtcMs: number;
  endUtcMs: number;
  startIso: string;
  endIso: string;
  labelRange: string;
  count: number;
  sites: SiteRecord[];
}

export interface WeLiveDeliveryWindows {
  asOfIso: string;
  thisWeek: WeDeliveryWindowBucket;
  lastWeek: WeDeliveryWindowBucket;
  last5Weeks: WeDeliveryWindowBucket;
}

function formatUtcIso(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortUtcRange(startMs: number, endMs: number): string {
  const s = new Date(startMs);
  const e = new Date(endMs);
  const sMon = s.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  const eMon = e.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  if (sMon === eMon) {
    return `${s.getUTCDate()} - ${e.getUTCDate()} ${sMon}`;
  }
  return `${s.getUTCDate()} ${sMon} - ${e.getUTCDate()} ${eMon}`;
}

function matchesOperatorFilter(
  site: SiteRecord,
  operatorFilter: 'WE' | 'Vodafone' | 'Orange' | 'All'
): boolean {
  if (operatorFilter === 'All') return true;
  const comp = String(site.company || '').trim().toLowerCase();
  if (!comp) return true;
  if (operatorFilter === 'WE') return comp.includes('we');
  if (operatorFilter === 'Vodafone') return comp.includes('voda');
  if (operatorFilter === 'Orange') return comp.includes('orange');
  return true;
}

function buildDeliveryWindowSummary(
  sites: SiteRecord[],
  operatorFilter: 'WE' | 'Vodafone' | 'Orange' | 'All',
  thisWeekStart: number,
  thisWeekEnd: number,
  lastWeekStart: number,
  lastWeekEnd: number,
  last5WeeksStart: number,
  last5WeeksEnd: number,
  asOfUtcMs: number
): WeLiveDeliveryWindows {
  const thisWeekSites: SiteRecord[] = [];
  const lastWeekSites: SiteRecord[] = [];
  const last5WeeksSites: SiteRecord[] = [];

  for (const site of sites || []) {
    if (!site) continue;
    if (!matchesOperatorFilter(site, operatorFilter)) continue;
    if (!isFttsCompletedOrFiberActive(site)) continue;

    const delMs = parseDeliveryDateMs(site);
    if (delMs === null) continue;

    if (delMs >= thisWeekStart && delMs <= thisWeekEnd) {
      thisWeekSites.push(site);
    }
    if (delMs >= lastWeekStart && delMs <= lastWeekEnd) {
      lastWeekSites.push(site);
    }
    if (delMs >= last5WeeksStart && delMs <= last5WeeksEnd) {
      last5WeeksSites.push(site);
    }
  }

  return {
    asOfIso: formatUtcIso(asOfUtcMs),
    thisWeek: {
      startUtcMs: thisWeekStart,
      endUtcMs: thisWeekEnd,
      startIso: formatUtcIso(thisWeekStart),
      endIso: formatUtcIso(thisWeekEnd),
      labelRange: formatShortUtcRange(thisWeekStart, thisWeekEnd),
      count: thisWeekSites.length,
      sites: thisWeekSites,
    },
    lastWeek: {
      startUtcMs: lastWeekStart,
      endUtcMs: lastWeekEnd,
      startIso: formatUtcIso(lastWeekStart),
      endIso: formatUtcIso(lastWeekEnd),
      labelRange: formatShortUtcRange(lastWeekStart, lastWeekEnd),
      count: lastWeekSites.length,
      sites: lastWeekSites,
    },
    last5Weeks: {
      startUtcMs: last5WeeksStart,
      endUtcMs: last5WeeksEnd,
      startIso: formatUtcIso(last5WeeksStart),
      endIso: formatUtcIso(last5WeeksEnd),
      labelRange: formatShortUtcRange(last5WeeksStart, last5WeeksEnd),
      count: last5WeeksSites.length,
      sites: last5WeeksSites,
    },
  };
}

/**
 * Computes FTTS delivered-site windows anchored dynamically to a SPECIFIC
 * hovered/selected chart week (`weekKey`) across WE, Vodafone, Orange, or All Operators.
 */
export function computeOperatorDeliveryWindowsForWeek(
  sites: SiteRecord[],
  weekKey: string,
  operatorFilter: 'WE' | 'Vodafone' | 'Orange' | 'All' = 'All',
  now: Date = new Date()
): WeLiveDeliveryWindows {
  const dynamicWeeks = generateDynamicOperatorWeeks(now);
  const weekIdx = dynamicWeeks.findIndex((w) => w.key === weekKey);
  const currentDef = weekIdx >= 0 ? dynamicWeeks[weekIdx] : null;
  if (!currentDef) {
    return computeOperatorLiveDeliveryWindows(sites, operatorFilter, now);
  }

  const thisWeekStart = currentDef.startUtcMs;
  const thisWeekEnd = currentDef.endUtcMs;

  const prevDef = weekIdx > 0 ? dynamicWeeks[weekIdx - 1] : null;
  const lastWeekStart = prevDef ? prevDef.startUtcMs : thisWeekStart - 7 * DAY_MS;
  const lastWeekEnd = prevDef ? prevDef.endUtcMs : thisWeekStart - DAY_MS;

  // 5 complete Sunday -> Saturday weeks ending on thisWeekEnd
  const last5WeeksStart = thisWeekStart - 28 * DAY_MS;
  const last5WeeksEnd = thisWeekEnd;

  return buildDeliveryWindowSummary(
    sites,
    operatorFilter,
    thisWeekStart,
    thisWeekEnd,
    lastWeekStart,
    lastWeekEnd,
    last5WeeksStart,
    last5WeeksEnd,
    thisWeekEnd
  );
}

/**
 * Computes FTTS delivered-site rolling windows anchored dynamically to `now`
 * across WE, Vodafone, Orange, or All Operators using Egypt's Saturday -> Friday work week.
 */
export function computeOperatorLiveDeliveryWindows(
  sites: SiteRecord[],
  operatorFilter: 'WE' | 'Vodafone' | 'Orange' | 'All' = 'All',
  now: Date = new Date()
): WeLiveDeliveryWindows {
  const todayUtcMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  // Unified Sunday (0) 00:00:00 -> Saturday (6) 23:59:59.999 week cycle
  const daysSinceSun = now.getDay();
  const thisWeekStart = todayUtcMs - daysSinceSun * DAY_MS;
  const thisWeekEnd = thisWeekStart + 6 * DAY_MS;

  const lastWeekStart = thisWeekStart - 7 * DAY_MS;
  const lastWeekEnd = thisWeekStart - DAY_MS;

  const last5WeeksStart = thisWeekStart - 28 * DAY_MS;
  const last5WeeksEnd = thisWeekEnd;

  return buildDeliveryWindowSummary(
    sites,
    operatorFilter,
    thisWeekStart,
    thisWeekEnd,
    lastWeekStart,
    lastWeekEnd,
    last5WeeksStart,
    last5WeeksEnd,
    todayUtcMs
  );
}

export function computeWeDeliveryWindowsForWeek(
  sites: SiteRecord[],
  weekKey: string,
  now: Date = new Date()
): WeLiveDeliveryWindows {
  return computeOperatorDeliveryWindowsForWeek(sites, weekKey, 'WE', now);
}

export function computeWeLiveDeliveryWindows(
  sites: SiteRecord[],
  now: Date = new Date()
): WeLiveDeliveryWindows {
  return computeOperatorLiveDeliveryWindows(sites, 'WE', now);
}

export function getOperatorWeeklyRollout(
  companyFilter: 'Vodafone' | 'Orange' | 'WE' | 'All' = 'All',
  deptFilter?: string | string[],
  liveSites?: SiteRecord[],
  now: Date = new Date()
): OperatorWeeklySummary {
  let targetCompanies: ('Vodafone' | 'Orange' | 'WE')[] = [];
  if (companyFilter === 'All' || !companyFilter) {
    targetCompanies = ['Vodafone', 'Orange', 'WE'];
  } else {
    const compLower = String(companyFilter).toLowerCase();
    if (compLower === 'vodafone' || compLower.includes('voda')) targetCompanies = ['Vodafone'];
    else if (compLower === 'orange') targetCompanies = ['Orange'];
    else if (compLower === 'we') targetCompanies = ['WE'];
    else targetCompanies = ['Vodafone', 'Orange', 'WE'];
  }

  const activeDepts = Array.isArray(deptFilter)
    ? deptFilter.filter(Boolean)
    : deptFilter && deptFilter !== 'All' && deptFilter !== 'ALL'
      ? [deptFilter]
      : [];

  const hasLiveSites = Array.isArray(liveSites);
  const liveDeptStats = new Map<string, { total: number; target: number; completed: number }>();

  const BASELINE_OPERATOR_TOTALS: Record<FttsOperatorKey, number> = {
    WE: 1029,
    Vodafone: 699,
    Orange: 480,
  };
  const expectedOperatorTotal = targetCompanies.reduce((sum, c) => sum + BASELINE_OPERATOR_TOTALS[c], 0);

  let scopedLive: SiteRecord[] = [];
  if (hasLiveSites && liveSites) {
    const companyScoped = liveSites.filter((s) => {
      if (!s) return false;
      const compStr = String(s.company || '').toLowerCase();
      if (targetCompanies.length < 3) {
        return targetCompanies.some((tc) => compStr.includes(tc.toLowerCase()));
      }
      return true;
    });

    // Build department summary stats across company-scoped sites
    companyScoped.forEach((s) => {
      const rawDept = String(
        s.generalAdmin ||
        s.rawRecord?.['الادارة العامة المنفذة'] ||
        s.rawRecord?.['الادارة العامة لتنفيذ الشبكات'] ||
        s.rawRecord?.['الادارة العامة'] ||
        ''
      ).trim();
      const cAdmin = toCanonicalDepartment(rawDept);
      const isDoneOrFiber = isFttsCompletedOrFiberActive(s);

      const curr = liveDeptStats.get(cAdmin) || { total: 0, target: 0, completed: 0 };
      curr.total++;
      curr.target++; // Full site scope is the target
      if (isDoneOrFiber) curr.completed++;
      liveDeptStats.set(cAdmin, curr);
    });

    // Narrow to selected department(s) if active
    scopedLive = activeDepts.length > 0
      ? companyScoped.filter((s) => {
        const rawDept = String(
          s.generalAdmin ||
          s.rawRecord?.['الادارة العامة المنفذة'] ||
          s.rawRecord?.['الادارة العامة لتنفيذ الشبكات'] ||
          s.rawRecord?.['الادارة العامة'] ||
          ''
        ).trim();
        const cAdmin = toCanonicalDepartment(rawDept);
        return activeDepts.some((ad) => toCanonicalDepartment(ad) === cAdmin);
      })
      : companyScoped;
  }

  const dynamicWeeks = generateDynamicOperatorWeeks(now);
  const baseline = loadFttsWeeklyBaseline();
  const baselineWeights = dynamicWeeks.map((wDef) =>
    targetCompanies.reduce((sum, comp) => sum + (baseline[comp]?.[wDef.key] || 0), 0)
  );
  const baselineTotalWeight = baselineWeights.reduce((sum, n) => sum + n, 0) || 1;

  // Partition all live completed ("تم الانتهاء" + "تم التشغيل فايبر") sites into the dynamic weekly buckets
  // extending through the live current week so Cumulative Achieved === exact live completed+lit count
  const completedSites = scopedLive.filter(isFttsCompletedOrFiberActive);
  const weekBuckets: SiteRecord[][] = dynamicWeeks.map(() => []);
  const undatedCompleted: SiteRecord[] = [];

  completedSites.forEach((site) => {
    const ms = parseDeliveryDateMs(site);
    if (ms === null) {
      undatedCompleted.push(site);
      return;
    }
    if (ms < dynamicWeeks[0].startUtcMs) {
      weekBuckets[0].push(site);
      return;
    }
    const wIdx = dynamicWeeks.findIndex((w) => ms >= w.startUtcMs && ms <= w.endUtcMs);
    if (wIdx >= 0) {
      weekBuckets[wIdx].push(site);
    } else {
      // Any dated delivery beyond the last bucket's end (e.g. same-week edge) lands in the latest active week
      weekBuckets[dynamicWeeks.length - 1].push(site);
    }
  });

  // Reconcile undated completed sites along historical baseline weights (leaving newly auto-extended weeks clean!)
  if (undatedCompleted.length > 0) {
    const desiredPerWeek = baselineWeights.map((w) =>
      Math.floor((w / baselineTotalWeight) * undatedCompleted.length)
    );
    let assignedCount = desiredPerWeek.reduce((s, n) => s + n, 0);
    // Distribute any rounding remainder starting from W1-Oct (prior baseline anchor)
    let remIdx = 0;
    const weightedIndices = baselineWeights
      .map((w, idx) => (w > 0 ? idx : -1))
      .filter((idx) => idx >= 0);
    const remainderTargets = weightedIndices.length > 0 ? weightedIndices : [0];
    while (assignedCount < undatedCompleted.length) {
      desiredPerWeek[remainderTargets[remIdx % remainderTargets.length]] += 1;
      assignedCount += 1;
      remIdx += 1;
    }
    let cursor = 0;
    for (let wIdx = 0; wIdx < dynamicWeeks.length; wIdx++) {
      const take = desiredPerWeek[wIdx];
      for (let k = 0; k < take && cursor < undatedCompleted.length; k++) {
        weekBuckets[wIdx].push(undatedCompleted[cursor++]);
      }
    }
  }

  // Cumulative Target = ALL live sites in scope (constant across all weeks)
  const effectiveTotalSites = hasLiveSites ? scopedLive.length : expectedOperatorTotal;
  const effectiveTarget = effectiveTotalSites;

  const runningAchievedSites: SiteRecord[] = [];

  const weeksAgg: OperatorWeekAggregated[] = dynamicWeeks.map((wDef, wIdx) => {
    const thisWeekSites = weekBuckets[wIdx];
    runningAchievedSites.push(...thisWeekSites);
    const achievedUpToWeek = [...runningAchievedSites];

    const windowStart = Math.max(0, wIdx - 4);
    const last5Sites: SiteRecord[] = [];
    for (let j = windowStart; j <= wIdx; j++) {
      last5Sites.push(...weekBuckets[j]);
    }

    const deliveredThisWeek = hasLiveSites ? thisWeekSites.length : (baselineWeights[wIdx] || 0);
    const cumAchieved = hasLiveSites
      ? achievedUpToWeek.length
      : baselineWeights.slice(0, wIdx + 1).reduce((s, n) => s + n, 0);
    const deliveredLast5Weeks = hasLiveSites
      ? last5Sites.length
      : baselineWeights.slice(windowStart, wIdx + 1).reduce((s, n) => s + n, 0);

    const cumTarget = effectiveTarget;
    const achievementPercent =
      cumTarget > 0 ? Math.min(100, Math.round((cumAchieved / cumTarget) * 100)) : cumAchieved > 0 ? 100 : 0;
    const remainingGap = Math.max(0, cumTarget - cumAchieved);

    const deptRows = CANONICAL_DEPARTMENTS.filter(
      (cd) => activeDepts.length === 0 || activeDepts.some((ad) => toCanonicalDepartment(ad) === cd.canonical)
    ).map((cd) => {
      const stat = liveDeptStats.get(cd.canonical) || { total: 0, target: 0, completed: 0 };
      const pct = stat.target > 0 ? Math.round((stat.completed / stat.target) * 100) : stat.completed > 0 ? 100 : 0;
      return {
        rawAdmin: cd.raw,
        canonicalAdmin: cd.canonical,
        shortAdmin: cd.short,
        totalSites: stat.total,
        delivered: stat.completed,
        targetRate: stat.target,
        achievementPercent: pct,
      };
    });

    return {
      weekKey: wDef.key,
      weekDef: wDef,
      totalSites: effectiveTotalSites,
      delivered: cumAchieved,
      deliveredThisWeek,
      deliveredLast5Weeks,
      targetRate: cumTarget,
      achievementPercent,
      remainingGap,
      gap: Number((cumAchieved - cumTarget).toFixed(1)),
      targetSites: scopedLive,
      achievedSites: achievedUpToWeek,
      deliveredThisWeekSites: thisWeekSites,
      deliveredLast5WeeksSites: last5Sites,
      deptRows,
    };
  });

  const latestWeek = weeksAgg[weeksAgg.length - 1];

  const departmentSummaries = latestWeek.deptRows.map(d => ({
    canonicalAdmin: d.canonicalAdmin,
    rawAdmin: d.rawAdmin,
    shortAdmin: d.shortAdmin,
    totalSites: d.totalSites,
    delivered: d.delivered,
    targetRate: d.targetRate,
    achievementPercent: d.achievementPercent
  }));

  return {
    company: companyFilter,
    selectedDept: activeDepts.length === 1 ? toCanonicalDepartment(activeDepts[0]) : undefined,
    weeks: weeksAgg,
    latestWeek,
    departmentSummaries
  };
}

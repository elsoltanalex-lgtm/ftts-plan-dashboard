// src/hooks/useTahawolAPI.ts
// Authoritative live state, legacy cache purge, & Supabase persistence hook for Digital Transformation (التحول الرقمي)

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { createDebouncedSync, hasFreshSessionSync, markSessionSynced } from '../utils/egressCache';
import type { SiteRecord } from '../types/dashboard';
import { TAHAWOL_RAW_RECORDS, type TahawolRecord } from '../data/tahawolSites';
import {
  supabaseFallback,
  supabaseClients,
  isTableKnownMissing,
  markTableMissing,
  isQuotaError,
  markClientQuotaRestricted,
  getClientQuotaRestriction,
} from '../lib/supabase';
import {
  fetchCloudDeletedCodes,
  addCloudDeletedCodes,
  removeCloudDeletedCode,
  SYNC_DELETED_CODES_ID,
  SYNC_DELETED_CODES_SITE_CODE,
} from '../utils/deletedSitesSync';
import { normalizeArabicText } from '../utils/etahaMetrics';
import { getSiteClassification } from '../data/dashboardData';
import { isWeSpecialTarget } from '../utils/specialTarget';
import { logActivity, buildRecordDiffSummary, getActiveActor } from '../utils/auditService';
import { formatSupabaseSaveError, invalidateDuplicateCheckCache } from '../utils/siteValidation';

export const TAHAWOL_STORAGE_KEY = 'digital_transformation_records_v3_496';
const PREV_TAHAWOL_STORAGE_KEY = 'digital_transformation_records_v2_417';

const LEGACY_TAHAWOL_STORAGE_KEYS = [
  'tahawol_records',
  'tahawol_records_v1',
  'ftts_tahawol_records_v1',
  'digital_transformation_records',
  'digital_transformation_records_v1',
  'dt_records',
  'dt_records_v1',
];

const TAHAWOL_TABLE_CANDIDATES = ['tahawol_records', 'digital_transformation', 'tahawol'] as const;

let inMemoryTahawolRecords: TahawolRecord[] = [];
let legacyPurged = false;

function purgeLegacyTahawolCaches(): void {
  if (legacyPurged || typeof window === 'undefined') return;
  legacyPurged = true;
  try {
    for (const k of LEGACY_TAHAWOL_STORAGE_KEYS) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

function deduplicateTahawolRecords(records: TahawolRecord[]): TahawolRecord[] {
  const seen = new Map<string, TahawolRecord>();
  for (const r of records) {
    if (!r) continue;
    const code = String(r['الكود'] || r.code || r.Code || '').trim().toUpperCase();
    if (!code) continue;
    seen.set(code, r);
  }
  return Array.from(seen.values());
}

export function loadStoredTahawolRecords(): TahawolRecord[] {
  purgeLegacyTahawolCaches();
  if (inMemoryTahawolRecords.length > 0) return inMemoryTahawolRecords;
  try {
    const raw = localStorage.getItem(TAHAWOL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        inMemoryTahawolRecords = deduplicateTahawolRecords(parsed);
        return inMemoryTahawolRecords;
      }
    }
  } catch {
    // fallback to authoritative Excel seed
  }
  // Merge baseline 496 records with any prior v2_417 user edits so zero existing edits are lost
  const mergedSeed = new Map<string, TahawolRecord>();
  for (const baseRec of TAHAWOL_RAW_RECORDS) {
    const c = String(baseRec['الكود'] || baseRec.code || '').trim().toUpperCase();
    if (c) mergedSeed.set(c, baseRec);
  }
  try {
    const prevRaw = localStorage.getItem(PREV_TAHAWOL_STORAGE_KEY);
    if (prevRaw) {
      const prevParsed = JSON.parse(prevRaw);
      if (Array.isArray(prevParsed)) {
        for (const r of prevParsed) {
          const c = String(r?.['الكود'] || r?.code || '').trim().toUpperCase();
          if (c) {
            const existing = mergedSeed.get(c);
            mergedSeed.set(c, existing ? { ...existing, ...r } : r);
          }
        }
      }
    }
  } catch {
    // ignore migration parse errors
  }
  inMemoryTahawolRecords = deduplicateTahawolRecords(Array.from(mergedSeed.values()));
  saveStoredTahawolRecords(inMemoryTahawolRecords);
  return inMemoryTahawolRecords;
}

export function saveStoredTahawolRecords(records: TahawolRecord[]): void {
  const deduped = deduplicateTahawolRecords(records);
  inMemoryTahawolRecords = deduped;
  try {
    localStorage.setItem(TAHAWOL_STORAGE_KEY, JSON.stringify(deduped));
  } catch {
    // storage quota fallback
  }
}

export function normalizeTahawolTags(raw: unknown): string[] {
  const items: string[] = [];
  if (Array.isArray(raw)) {
    for (const v of raw) {
      if (v != null) items.push(String(v));
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    for (const part of raw.split(/[,،|;]/)) {
      items.push(part);
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const cleaned = item.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function normalizeTahawolStatusText(val: unknown): string {
  const cleaned = String(val ?? '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/[\u0640\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return normalizeArabicText(cleaned);
}

export function isTahawolExternalDone(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const extVal = String(site.externalPath || raw['المسار الخارجي'] || '').replace(/\s+/g, ' ').trim();
  const extNorm = normalizeTahawolStatusText(extVal);
  const finalClsRaw = String(
    site.classification || site.excelStatus || raw['التصنيف النهائي'] || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  const finalNorm = normalizeTahawolStatusText(finalClsRaw);

  const isExtExplicitDone = Boolean(
    extNorm &&
    !extNorm.includes('لم يتم') &&
    !extNorm.includes('غير مطلوب') &&
    (extNorm === normalizeArabicText('تم التنفيذ') ||
      extNorm === normalizeArabicText('تمت تنفيذ') ||
      extNorm === normalizeArabicText('تم الانتهاء') ||
      extNorm === normalizeArabicText('تم الانتهاء من المسار الخارجي') ||
      extNorm === normalizeArabicText('تم التنفيذ خارجي') ||
      extNorm.startsWith(normalizeArabicText('تم التنفيذ')) ||
      extNorm.startsWith(normalizeArabicText('تمت تنفيذ')) ||
      extNorm.startsWith(normalizeArabicText('تم الانتهاء من المسار الخارجي')) ||
      extNorm.startsWith(normalizeArabicText('تم الانتهاء خارجي')))
  );
  if (isExtExplicitDone) return true;

  if (
    finalNorm &&
    (finalNorm.includes(normalizeArabicText('تم الانتهاء خارجي')) ||
      finalNorm.includes(normalizeArabicText('تم التنفيذ خارجي')) ||
      finalNorm.includes(normalizeArabicText('تم الانتهاء من المسار الخارجي')))
  ) {
    return true;
  }

  return false;
}

export function isTahawolInternalExecuted(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const val = String(site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '').replace(/\s+/g, ' ').trim();
  if (!val) return false;
  const norm = normalizeArabicText(val);
  if (norm.includes('لم يتم') || norm.includes('غير مطلوب')) return false;
  return (
    norm === normalizeArabicText('تم التنفيذ') ||
    norm === normalizeArabicText('تمت تنفيذ') ||
    norm === normalizeArabicText('تم الانتهاء') ||
    norm.startsWith(normalizeArabicText('تم التنفيذ')) ||
    norm.startsWith(normalizeArabicText('تمت تنفيذ'))
  );
}

export function isTahawolInternalNotRequired(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const val = String(site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '').replace(/\s+/g, ' ').trim();
  if (!val) return false;
  const norm = normalizeArabicText(val);
  return norm.includes(normalizeArabicText('غير مطلوب اعمال'));
}

export function isTahawolInternalDone(site: any): boolean {
  return isTahawolInternalExecuted(site) || isTahawolInternalNotRequired(site);
}

export function isCompletedOrNotRequired(val: unknown): boolean {
  const cleaned = String(val ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return false;
  const norm = normalizeArabicText(cleaned);
  if (norm.includes('لم يتم')) return false;
  return (
    norm === normalizeArabicText('تم التنفيذ') ||
    norm === normalizeArabicText('تمت تنفيذ') ||
    norm === normalizeArabicText('تم الانتهاء') ||
    norm.startsWith(normalizeArabicText('تم التنفيذ')) ||
    norm.startsWith(normalizeArabicText('تمت تنفيذ')) ||
    norm.includes(normalizeArabicText('غير مطلوب اعمال'))
  );
}

export function isDigitalTransformationOverallDone(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const extVal = site.externalPath || raw['المسار الخارجي'] || '';
  const intVal = site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '';
  return (isTahawolExternalDone(site) || isCompletedOrNotRequired(extVal)) && (isTahawolInternalDone(site) || isCompletedOrNotRequired(intVal));
}

export function computeTahawolOverallStatus(extVal: unknown, intVal: unknown): string {
  return isCompletedOrNotRequired(extVal) && isCompletedOrNotRequired(intVal)
    ? 'تم التنفيذ'
    : 'جاري الاستكمال';
}

export function isTahawolDelivered(site: any): boolean {
  return isDigitalTransformationOverallDone(site);
}

export function isTahawolPausedOnClient(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const intVal = normalizeArabicText(String(site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '').trim());
  const cls = normalizeArabicText(String(site.classification || site.excelStatus || raw['التصنيف النهائي'] || '').trim());
  return intVal.includes('مسئوليه العميل') || cls.includes('متوقف عميل') || cls.includes('متوقف علي العميل');
}

export function isTahawolBlocked(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const cls = normalizeArabicText(String(site.classification || site.excelStatus || raw['التصنيف النهائي'] || '').trim());
  return cls.includes('متعذر') || cls.includes('معوق');
}

export function computeTahawolKpis(sites: any[]) {
  // Deduplicate by siteCode / الكود to guarantee zero duplicate counting
  const uniqueSites: any[] = [];
  const seenCodes = new Set<string>();
  for (const s of sites || []) {
    if (!s) continue;
    const raw = s.rawRecord || s;
    const code = String(s.siteCode || raw['الكود'] || s.id || '').trim().toUpperCase();
    if (code) {
      if (seenCodes.has(code)) continue;
      seenCodes.add(code);
    }
    uniqueSites.push(s);
  }

  const totalSites = uniqueSites.length;
  let externalDone = 0;
  let internalExecuted = 0;
  let internalNotRequired = 0;
  let overallDone = 0;
  let completedCount = 0;
  let pausedOnClient = 0;
  let blockedCount = 0;

  for (const s of uniqueSites) {
    if (isTahawolExternalDone(s)) externalDone++;
    if (isTahawolInternalExecuted(s)) {
      internalExecuted++;
    } else if (isTahawolInternalNotRequired(s)) {
      internalNotRequired++;
    }
    if (isDigitalTransformationOverallDone(s)) overallDone++;
    if (getSiteClassification(s) === 'تم الانتهاء') completedCount++;
    if (isTahawolPausedOnClient(s)) pausedOnClient++;
    if (isTahawolBlocked(s)) blockedCount++;
  }

  const internalDone = internalExecuted + internalNotRequired;

  return {
    totalSites,
    externalDone,
    internalDone,
    internalExecuted,
    internalNotRequired,
    overallDone,
    completedCount,
    delivered: overallDone,
    pausedOnClient,
    blockedCount,
  };
}

export function mapTahawolRecordToSiteRecord(r: TahawolRecord, index = 0): SiteRecord {
  const rowData = (r as any).data && typeof (r as any).data === 'object' ? (r as any).data : {};
  const d: any = { ...r, ...rowData };

  const code = String(d['الكود'] || d.code || d.Code || `DT-${index + 1}`).trim();
  const ministry = String(d['اسم الوزارة'] || '').trim();
  const entity = String(d['الجهة'] || d['الجهات'] || '').trim();
  const building = String(d['المبنى'] || '').trim();
  const sector = String(d['قطاع التنفيذ'] || d['رئاسة القطاعات'] || d['القطاع'] || d['القطاعات'] || '').trim() || 'غير محدد';
  const generalAdmin = String(d['الادارة العامة للتنفيذ'] || 'الإدارة العامة للتنفيذ').trim();
  const competentAdmin = String(d['اداره التنفيذ المختصة'] || 'إدارة التنفيذ المختصة').trim();
  const governorate = String(d['المحافظة'] || '').trim();
  const central = String(d['سنترال الربط'] || governorate || 'سنترال رئيسي').trim();
  const externalPath = String(d['المسار الخارجي'] || '').trim();
  const internalPath = String(d['المسار الداخلى'] || d['المسار الداخلي'] || '').trim();
  const deliveryStatus = String(d['موقف التسليم'] || '').trim();
  const finalClass = String(d['التصنيف النهائي'] || '').trim() || 'جاري معاينة';
  const responsibility = String(d['مسئولية المسار الداخلي'] || 'المصرية للاتصالات').trim();
  const extObstacle = String(d['( المعوقات / المتعذرات ) المسار الخارجي'] || '').trim();
  const intObstacle = String(d['( المعوقات / المتعذرات ) المسار الداخلي'] || '').trim();
  const extNotes = String(d['ملاحظات المسار الخارجي'] || '').trim();
  const intNotes = String(d['ملاحظات المسار الداخلي'] || '').trim();

  const normCls = normalizeArabicText(finalClass);
  let status = finalClass;
  let executionCategory: 'Completed' | 'In Progress' | 'Blocked / On Hold' | 'Planned' = 'In Progress';
  let progressPercent = 35;

  if (normCls.includes('تم الانتهاء خارجي و داخلي') || normCls.includes('غير مطلوب اعمال داخلي')) {
    status = 'تم الانتهاء';
    executionCategory = 'Completed';
    progressPercent = 100;
  } else if (normCls.includes('تم الانتهاء خارجي')) {
    status = 'تم الانتهاء';
    executionCategory = 'Completed';
    progressPercent = 85;
  } else if (normCls.includes('متعذر')) {
    status = 'متعذر';
    executionCategory = 'Blocked / On Hold';
    progressPercent = 15;
  } else if (normCls.includes('معوق')) {
    status = 'معوقات';
    executionCategory = 'Blocked / On Hold';
    progressPercent = 30;
  } else if (normCls.includes('تصاريح') || normCls.includes('تصريح')) {
    status = 'جاري تصاريح';
    executionCategory = 'In Progress';
    progressPercent = 40;
  } else if (normCls.includes('معاين')) {
    status = 'جاري المعاينة';
    executionCategory = 'Planned';
    progressPercent = 20;
  } else if (normCls.includes('جاري') || normCls.includes('حياه كريمه')) {
    status = 'جاري العمل';
    executionCategory = 'In Progress';
    progressPercent = 60;
  }

  const obstacleReason = [extObstacle, intObstacle].filter((x) => x && x !== '0').join(' | ') || 'لا يوجد تعذر';
  const notes = [extNotes, intNotes].filter((x) => x && x !== '0').join(' | ');
  const siteNameParts = [ministry, building || entity].filter(Boolean);
  const siteName = siteNameParts.length > 0 ? siteNameParts.join(' - ') : `موقع تحول رقمي ${code}`;
  const isSpecial = isWeSpecialTarget(d);
  const normalizedTags = normalizeTahawolTags(d.tags ?? (r as any).tags);

  return {
    id: `DT-${code}`,
    siteCode: code,
    siteName,
    company: ministry || 'التحول الرقمي',
    status,
    executionCategory,
    linksCount: 1,
    sector,
    executionSector: sector,
    subSector: String(d['قطاع المناطق'] || '').trim(),
    generalAdmin,
    competentAdmin,
    governorate,
    central,
    civilContractor: responsibility,
    responsibility,
    executionResponsibility: responsibility,
    classification: finalClass,
    excelStatus: finalClass,
    obstacleReason,
    deliveryStatus: deliveryStatus || 'لم يتم التسليم',
    deliveryArea: deliveryStatus || '',
    externalPath,
    internalPath,
    deliveryDate: String(
      d['تاريخ التسليم'] ||
      d['تاريخ التسليم '] ||
      d.deliveryDate ||
      d.delivery_date ||
      d['تاريخ تنفيذ المسار الداخلي'] ||
      d['تاريخ تنفيذ المسار الخارجي'] ||
      ''
    ).trim(),
    expectedDate: String(d['تاريخ التكليف'] || '').trim() || '2026-12-31',
    createdAt: String(d._createdAt || d.created_at || '').trim() || undefined,
    updatedAt: String(d._lastModifiedAt || d._updatedAt || d.updated_at || '').trim() || undefined,
    progressPercent,
    notes,
    specialTarget: isSpecial,
    special_target: isSpecial,
    tags: normalizedTags,
    rawRecord: { ...d, tags: normalizedTags },
  };
}

export function normalizeTahawolRecord(rawRow: Record<string, any>): TahawolRecord {
  const rawObj = rawRow && typeof rawRow === 'object' ? rawRow : {};
  const nested = rawObj.data && typeof rawObj.data === 'object' ? rawObj.data : {};
  const { data: _stripDeep, ...cleanNested } = nested as Record<string, any>;
  const { data: _stripTop, ...topNoData } = rawObj as Record<string, any>;

  const base: Record<string, any> =
    Object.keys(cleanNested).length > 0
      ? { ...topNoData, ...cleanNested }
      : { ...topNoData };

  const rawCode = String(
    base['الكود'] || base.code || topNoData.code || topNoData.site_code || topNoData.id || ''
  ).trim();
  const cleanCode = rawCode.replace(/^DT-/i, '').trim();
  const mergedTags = normalizeTahawolTags(
    Array.isArray(topNoData.tags) && topNoData.tags.length > 0
      ? topNoData.tags
      : cleanNested.tags ?? topNoData.tags
  );
  const intVal = String(base['المسار الداخلى'] || base['المسار الداخلي'] || '').trim();
  const isSpecial = Boolean(
    topNoData.special_target ??
    base.specialTarget ??
    base.special_target ??
    base['سبيشال تارجت'] ??
    false
  );

  const normalized: Record<string, any> = {
    ...base,
    ...(cleanCode ? { 'الكود': cleanCode, code: cleanCode } : {}),
    ...(intVal ? { 'المسار الداخلى': intVal, 'المسار الداخلي': intVal } : {}),
    tags: mergedTags,
    specialTarget: isSpecial,
    special_target: isSpecial,
    'سبيشال تارجت': isSpecial,
    ...(topNoData.id ? { _id: String(topNoData.id) } : {}),
    ...(topNoData.created_at ? { _createdAt: topNoData.created_at } : {}),
    ...(topNoData.updated_at ? { _updatedAt: topNoData.updated_at } : {}),
  };
  delete normalized.data;
  return normalized as TahawolRecord;
}

export async function persistTahawolRecord(
  record: TahawolRecord,
  onStateSync?: (records: TahawolRecord[]) => void
): Promise<{ success: boolean; cloudSaved?: boolean; record?: TahawolRecord; error?: string }> {
  try {
    const { data: _stripIncomingNested, ...cleanIncoming } = record as any;
    const rawCode = String(cleanIncoming['الكود'] || cleanIncoming.code || '').trim();
    const code = rawCode.replace(/^DT-/i, '').trim();
    if (!code) return { success: false, cloudSaved: false, error: 'كود الموقع مطلوب قبل الحفظ' };

    const codeUpper = code.toUpperCase();
    const now = new Date().toISOString();
    const extVal = String(cleanIncoming['المسار الخارجي'] || '').trim();
    const intVal = String(cleanIncoming['المسار الداخلى'] || cleanIncoming['المسار الداخلي'] || '').trim();
    const overallStatus = computeTahawolOverallStatus(extVal, intVal);
    const actor = getActiveActor();
    const isSpecial = isWeSpecialTarget(cleanIncoming);
    const normalizedTags = normalizeTahawolTags(cleanIncoming.tags);
    const existingRowId = String(cleanIncoming._id || '').trim() || undefined;

    const current = loadStoredTahawolRecords();
    const idx = current.findIndex(
      (r) => String(r['الكود'] || r.code || '').trim().toUpperCase() === codeUpper
    );
    const oldRec = idx >= 0 ? current[idx] : null;
    const targetRowId = existingRowId || (oldRec?._id ? String(oldRec._id).trim() : undefined) || code;

    const enriched: TahawolRecord = {
      ...cleanIncoming,
      'الكود': code,
      code,
      ...(intVal ? { 'المسار الداخلى': intVal, 'المسار الداخلي': intVal } : {}),
      'الموقف العام': overallStatus,
      specialTarget: isSpecial,
      special_target: isSpecial,
      'سبيشال تارجت': isSpecial,
      tags: normalizedTags,
      _id: targetRowId,
      _createdAt: oldRec?._createdAt || cleanIncoming._createdAt || now,
      _updatedAt: now,
      _lastModifiedBy: actor.displayName,
      _lastModifiedAt: now,
    };

    let updated: TahawolRecord[];
    if (idx >= 0) {
      updated = [...current];
      updated[idx] = { ...updated[idx], ...enriched };
    } else {
      updated = [enriched, ...current];
    }

    saveStoredTahawolRecords(updated);
    onStateSync?.(updated);

    const TAHAWOL_RETURN_COLS = 'id, code, special_target, tags, data, created_at, updated_at';
    const TAHAWOL_FALLBACK_RETURN_COLS = 'id, code, data, created_at, updated_at';

    const updatePayloadWithCol = {
      code,
      special_target: isSpecial,
      tags: normalizedTags,
      data: enriched,
      updated_at: now,
    };
    const updatePayloadFallback = {
      code,
      data: enriched,
      updated_at: now,
    };

    const isMissingColumnError = (err: any): boolean => {
      const c = String(err?.code || '').trim();
      const msg = String(err?.message || '').toLowerCase();
      return (
        c === 'PGRST204' ||
        c === '42703' ||
        msg.includes('special_target') ||
        msg.includes("'tags' column") ||
        msg.includes('column "tags"')
      );
    };

    const isMissingTableError = (err: any): boolean => {
      const c = String(err?.code || '').trim();
      const msg = String(err?.message || '').toLowerCase();
      return c === 'PGRST205' || c === '42P01' || msg.includes('could not find the table');
    };

    let cloudSynced = false;
    let confirmedRow: Record<string, any> | null = null;
    let lastCloudError: any = null;
    const isKnownExistingEdit = Boolean(oldRec || existingRowId);

    clientLoop: for (const client of supabaseClients) {
      if (getClientQuotaRestriction(client)) {
        lastCloudError = new Error(getClientQuotaRestriction(client) || 'exceed_egress_quota');
        continue;
      }

      for (const table of TAHAWOL_TABLE_CANDIDATES) {
        if (isTableKnownMissing(client, table)) continue;
        try {
          const tryUpdateBy = async (col: 'id' | 'code', val: string) => {
            let res = await client
              .from(table)
              .update(updatePayloadWithCol)
              .eq(col, val)
              .select(TAHAWOL_RETURN_COLS);

            if (res.error && isMissingColumnError(res.error)) {
              res = await client
                .from(table)
                .update(updatePayloadFallback)
                .eq(col, val)
                .select(TAHAWOL_FALLBACK_RETURN_COLS);
            }
            return res;
          };

          // A. Direct UPDATE by primary `id` then `code` first, confirming >= 1 returned row
          const idToUpdate = targetRowId;
          let updRes = await tryUpdateBy('id', idToUpdate);
          if (updRes.error && isMissingTableError(updRes.error)) {
            markTableMissing(client, table);
            lastCloudError = updRes.error;
            continue;
          }
          if (!updRes.error && Array.isArray(updRes.data) && updRes.data.length >= 1) {
            cloudSynced = true;
            confirmedRow = updRes.data[0];
            break clientLoop;
          }
          if (updRes.error) {
            if (isQuotaError(updRes.error)) markClientQuotaRestricted(client, updRes.error);
            lastCloudError = updRes.error;
          }

          if (idToUpdate !== code) {
            const byCodeRes = await tryUpdateBy('code', code);
            if (!byCodeRes.error && Array.isArray(byCodeRes.data) && byCodeRes.data.length >= 1) {
              cloudSynced = true;
              confirmedRow = byCodeRes.data[0];
              break clientLoop;
            }
            if (byCodeRes.error) lastCloudError = byCodeRes.error;
          }

          // B. Case-insensitive fallback if code casing differed in DB
          const ilikeMatch = await client
            .from(table)
            .select('id, code')
            .ilike('code', code)
            .limit(1);
          if (!ilikeMatch.error && Array.isArray(ilikeMatch.data) && ilikeMatch.data.length >= 1) {
            const matchedId = String((ilikeMatch.data[0] as any).id || '').trim();
            if (matchedId) {
              const matchedUpd = await tryUpdateBy('id', matchedId);
              if (!matchedUpd.error && Array.isArray(matchedUpd.data) && matchedUpd.data.length >= 1) {
                cloudSynced = true;
                confirmedRow = matchedUpd.data[0];
                break clientLoop;
              }
              if (matchedUpd.error) lastCloudError = matchedUpd.error;
            }
          }

          // C. INSERT / UPSERT when adding a new record OR promoting a local seed record not yet in DB
          //    (If an error already occurred during UPDATE, e.g., RLS violation 42501 or quota block, abort cleanly)
          const hasHardUpdateError = Boolean(
            lastCloudError &&
            !isMissingTableError(lastCloudError) &&
            !isMissingColumnError(lastCloudError)
          );
          if (!hasHardUpdateError || !isKnownExistingEdit) {
            const insertPayloadWithCol = {
              id: targetRowId,
              ...updatePayloadWithCol,
              created_at: enriched._createdAt || now,
            };
            const insertPayloadFallback = {
              id: targetRowId,
              ...updatePayloadFallback,
              created_at: enriched._createdAt || now,
            };

            let insRes = await client
              .from(table)
              .upsert(insertPayloadWithCol, { onConflict: 'id' })
              .select(TAHAWOL_RETURN_COLS);

            if (insRes.error && isMissingColumnError(insRes.error)) {
              insRes = await client
                .from(table)
                .upsert(insertPayloadFallback, { onConflict: 'id' })
                .select(TAHAWOL_FALLBACK_RETURN_COLS);
            }

            if (!insRes.error && Array.isArray(insRes.data) && insRes.data.length >= 1) {
              cloudSynced = true;
              confirmedRow = insRes.data[0];
              break clientLoop;
            }

            if (insRes.error) {
              if (isMissingTableError(insRes.error)) {
                markTableMissing(client, table);
              } else if (isQuotaError(insRes.error)) {
                markClientQuotaRestricted(client, insRes.error);
              }
              lastCloudError = insRes.error;
            }
          }
        } catch (err: any) {
          lastCloudError = err;
        }
      }
      if (cloudSynced) break;

      // Live fallback on `we_records` ONLY if dedicated `tahawol_records` table was not available
      if (isTableKnownMissing(client, 'tahawol_records')) {
        try {
          const dtSiteCode = `DT-${code}`;
          const dtBasePayload = {
            site_code: dtSiteCode,
            'site code': dtSiteCode,
            'Exc Sectores': enriched['قطاع التنفيذ'] || '',
            'Sectores': enriched['رئاسة القطاعات'] || enriched['قطاع التنفيذ'] || '',
            'Exc sector': enriched['قطاع التنفيذ'] || '',
            'Sectore': enriched['رئاسة القطاعات'] || '',
            'Site Status': enriched['التصنيف النهائي'] || 'جاري معاينة',
            data: { ...enriched, company: 'Digital Transformation', tags: normalizedTags },
            updated_at: now,
          };
          const dtPayloadWithTags = { ...dtBasePayload, tags: normalizedTags };

          let updRes = await client
            .from('we_records')
            .update(dtPayloadWithTags)
            .eq('site_code', dtSiteCode)
            .select('id, site_code, data, created_at, updated_at');
          if (updRes.error && isMissingColumnError(updRes.error)) {
            updRes = await client
              .from('we_records')
              .update(dtBasePayload)
              .eq('site_code', dtSiteCode)
              .select('id, site_code, data, created_at, updated_at');
          }
          if (!updRes.error && updRes.data && updRes.data.length >= 1) {
            cloudSynced = true;
            confirmedRow = updRes.data[0];
            break;
          }

          let insRes = await client
            .from('we_records')
            .insert([{ ...dtPayloadWithTags, created_at: enriched._createdAt || now }])
            .select('id, site_code, data, created_at, updated_at');
          if (insRes.error && isMissingColumnError(insRes.error)) {
            insRes = await client
              .from('we_records')
              .insert([{ ...dtBasePayload, created_at: enriched._createdAt || now }])
              .select('id, site_code, data, created_at, updated_at');
          }
          if (!insRes.error && insRes.data && insRes.data.length >= 1) {
            cloudSynced = true;
            confirmedRow = insRes.data[0];
            break;
          }
          if (insRes.error) lastCloudError = insRes.error;
        } catch (err: any) {
          lastCloudError = err;
        }
      }
    }

    if (!cloudSynced || !confirmedRow) {
      // Strict rollback so unpersisted edits never masquerade as saved
      saveStoredTahawolRecords(current);
      onStateSync?.(current);
      console.error(`[Tahawol Supabase] Failed to persist site ${code}:`, lastCloudError);
      return {
        success: false,
        cloudSaved: false,
        error: formatSupabaseSaveError(
          lastCloudError || {
            message: `تعذر تأكيد حفظ مشروع التحول الرقمي (${code}) في قاعدة البيانات (0 صفوف محدّثة).`,
          },
          code
        ),
      };
    }

    const confirmedNormalized = normalizeTahawolRecord(confirmedRow);
    const confirmedUpdated = updated.map((r) => {
      const rCode = String(r['الكود'] || r.code || '').trim().toUpperCase();
      return rCode === codeUpper ? { ...r, ...confirmedNormalized } : r;
    });
    saveStoredTahawolRecords(confirmedUpdated);
    onStateSync?.(confirmedUpdated);
    markSessionSynced('tahawol_records');
    invalidateDuplicateCheckCache('التحول الرقمي', code);

    logActivity({
      actionType: oldRec ? 'تعديل موقع' : 'إضافة موقع',
      module: 'التحول الرقمي',
      siteCode: code,
      details: buildRecordDiffSummary(oldRec, confirmedNormalized),
    });

    await removeCloudDeletedCode(code);
    return { success: true, cloudSaved: true, record: confirmedNormalized };
  } catch (err: any) {
    return { success: false, cloudSaved: false, error: err?.message || 'فشل حفظ بيانات مشروع التحول الرقمي' };
  }
}

export function useTahawolAPI() {
  const [tahawolRecords, setTahawolRecords] = useState<TahawolRecord[]>(() => loadStoredTahawolRecords());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchInFlightRef = useRef<Promise<void> | null>(null);

  const refetchTahawolRecords = useCallback(async (force = false) => {
    if (!force && hasFreshSessionSync('tahawol_records', 2 * 60_000)) {
      const local = loadStoredTahawolRecords();
      if (local.length > 0) {
        setTahawolRecords((prev) => (prev.length > 0 ? prev : local));
        return;
      }
    }
    if (fetchInFlightRef.current) {
      return fetchInFlightRef.current;
    }

    const run = (async () => {
      setLoading(true);
      try {
        const deletedCodes = await fetchCloudDeletedCodes();

        let quotaErr: any = null;
        const baseMap = new Map<string, TahawolRecord>();
        loadStoredTahawolRecords().forEach((r) => {
          const c = String(r['الكود'] || r.code || '').trim().toUpperCase();
          if (c && !deletedCodes.has(c)) baseMap.set(c, r);
        });
        let fetchedFromCloud = false;

        for (const client of supabaseClients) {
          if (getClientQuotaRestriction(client)) {
            quotaErr = new Error(getClientQuotaRestriction(client) || 'exceed_egress_quota');
            break;
          }
          for (const table of TAHAWOL_TABLE_CANDIDATES) {
            if (isTableKnownMissing(client, table)) continue;
            try {
              const cols =
                table === 'tahawol_records'
                  ? 'id, code, special_target, tags, data, created_at, updated_at'
                  : 'id, code, data, created_at, updated_at';
              const { data, error: sbError } = await client
                .from(table)
                .select(cols)
                .order('updated_at', { ascending: false })
                .limit(5000);
              if (sbError) {
                const errCode = String(sbError?.code || '').trim();
                const msg = String(sbError?.message || '').toLowerCase();
                if (errCode === 'PGRST205' || errCode === '42P01' || msg.includes('could not find the table')) {
                  markTableMissing(client, table);
                }
                if (isQuotaError(sbError)) {
                  markClientQuotaRestricted(client, sbError);
                  quotaErr = sbError;
                  break;
                }
                continue;
              }
              if (data && data.length > 0) {
                fetchedFromCloud = true;
                data.forEach((row: any) => {
                  const normRow = normalizeTahawolRecord(row);
                  const upper = String(normRow['الكود'] || normRow.code || '').trim().toUpperCase();
                  if (upper && upper !== SYNC_DELETED_CODES_SITE_CODE && !deletedCodes.has(upper)) {
                    const prev = baseMap.get(upper) || ({} as TahawolRecord);
                    baseMap.set(upper, {
                      ...prev,
                      ...normRow,
                      tags: normalizeTahawolTags(normRow.tags?.length ? normRow.tags : prev.tags),
                    });
                  }
                });
                break;
              }
            } catch {
              // try next candidate table
            }
          }
          if (quotaErr || fetchedFromCloud) break;
        }

        if (quotaErr) {
          setError(formatSupabaseSaveError(quotaErr));
          const local = loadStoredTahawolRecords().filter((r) => {
            const c = String(r['الكود'] || r.code || '').trim().toUpperCase();
            return !deletedCodes.has(c);
          });
          setTahawolRecords(local);
          return;
        }

        // Also merge any legacy Digital Transformation rows persisted in Supabase `we_records` (`DT-*`)
        for (const client of supabaseClients) {
          if (getClientQuotaRestriction(client)) {
            quotaErr = new Error(getClientQuotaRestriction(client) || 'exceed_egress_quota');
            break;
          }
          try {
            let dtRows: any[] | null = null;
            let dtErr: any = null;
            const withTagsRes = await client
              .from('we_records')
              .select('id, site_code, tags, data, created_at, updated_at')
              .ilike('site_code', 'DT-%')
              .order('updated_at', { ascending: false })
              .limit(5000);
            if (!withTagsRes.error) {
              dtRows = withTagsRes.data;
            } else if (isQuotaError(withTagsRes.error)) {
              markClientQuotaRestricted(client, withTagsRes.error);
              quotaErr = withTagsRes.error;
              break;
            } else {
              const fallbackRes = await client
                .from('we_records')
                .select('id, site_code, data, created_at, updated_at')
                .ilike('site_code', 'DT-%')
                .order('updated_at', { ascending: false })
                .limit(5000);
              dtRows = fallbackRes.data;
              dtErr = fallbackRes.error;
              if (dtErr && isQuotaError(dtErr)) {
                markClientQuotaRestricted(client, dtErr);
                quotaErr = dtErr;
                break;
              }
            }
            if (!dtErr && dtRows && dtRows.length > 0) {
              fetchedFromCloud = true;
              dtRows.forEach((row: any) => {
                const normRow = normalizeTahawolRecord(row);
                const upper = String(normRow['الكود'] || normRow.code || '').trim().toUpperCase();
                if (upper && upper !== SYNC_DELETED_CODES_SITE_CODE && !deletedCodes.has(upper)) {
                  const prev = baseMap.get(upper);
                  const prevTs = Date.parse(String(prev?._updatedAt || '')) || 0;
                  const rowTs = Date.parse(String(normRow._updatedAt || row.updated_at || '')) || 0;
                  if (!prev || rowTs > prevTs) {
                    baseMap.set(upper, {
                      ...(prev || {}),
                      ...normRow,
                      tags: normalizeTahawolTags(normRow.tags?.length ? normRow.tags : prev?.tags),
                    });
                  }
                }
              });
            }
            break;
          } catch {
            // continue to next client
          }
        }

        if (quotaErr) {
          setError(formatSupabaseSaveError(quotaErr));
        } else {
          setError(null);
          markSessionSynced('tahawol_records');
        }

        const finalMerged = (fetchedFromCloud ? Array.from(baseMap.values()) : loadStoredTahawolRecords()).filter((r) => {
          const c = String(r['الكود'] || r.code || '').trim().toUpperCase();
          return !deletedCodes.has(c);
        });
        if (fetchedFromCloud) {
          saveStoredTahawolRecords(finalMerged);
        }
        setTahawolRecords(finalMerged);
      } catch (err: any) {
        setError(err?.message || 'خطأ في تحميل بيانات التحول الرقمي');
      } finally {
        setLoading(false);
        fetchInFlightRef.current = null;
      }
    })();

    fetchInFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    void refetchTahawolRecords(true);

    const debouncedRealtimeSync = createDebouncedSync(() => {
      void refetchTahawolRecords(true);
    }, 1500);

    const channel = supabaseFallback
      .channel('tahawol_realtime_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'we_records' },
        (payload) => {
          const newRow = payload.new as any;
          const oldRow = payload.old as any;
          if (
            (newRow && (newRow.id === SYNC_DELETED_CODES_ID || newRow.site_code === SYNC_DELETED_CODES_SITE_CODE)) ||
            (oldRow && (oldRow.id === SYNC_DELETED_CODES_ID || oldRow.site_code === SYNC_DELETED_CODES_SITE_CODE))
          ) {
            debouncedRealtimeSync.trigger();
          }
        }
      )
      .subscribe();

    return () => {
      debouncedRealtimeSync.cancel();
      supabaseFallback.removeChannel(channel);
    };
  }, [refetchTahawolRecords]);

  const saveTahawolRecord = useCallback(
    async (record: TahawolRecord): Promise<{ success: boolean; cloudSaved?: boolean; record?: TahawolRecord; error?: string }> => {
      const res = await persistTahawolRecord(record, setTahawolRecords);
      if (res.success) {
        void refetchTahawolRecords(true);
      }
      return res;
    },
    [refetchTahawolRecords]
  );

  const deleteTahawolRecord = useCallback(async (code: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const norm = String(code ?? '').trim().toUpperCase();
      const targetCodes = new Set([norm, code]);
      if (norm.startsWith('DT-')) targetCodes.add(norm.slice(3));

      const current = loadStoredTahawolRecords();
      const filtered = current.filter((r) => {
        const c = String(r['الكود'] || r.code || '').trim().toUpperCase();
        return !targetCodes.has(c) && !targetCodes.has(`DT-${c}`);
      });
      saveStoredTahawolRecords(filtered);
      setTahawolRecords(filtered);

      const targetList = Array.from(targetCodes);
      await addCloudDeletedCodes(targetList);

      logActivity({
        actionType: 'حذف موقع',
        module: 'التحول الرقمي',
        siteCode: norm,
        details: `حذف مشروع تحول رقمي (${norm})`,
      });

      for (const client of supabaseClients) {
        for (const table of TAHAWOL_TABLE_CANDIDATES) {
          try {
            await client.from(table).delete().in('code', targetList);
            await client.from(table).delete().in('id', targetList);
          } catch {
            // continue
          }
        }
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل حذف مشروع التحول الرقمي' };
    }
  }, []);

  const deleteTahawolRecordsBulk = useCallback(async (codes: string[]): Promise<{ success: boolean; count?: number; error?: string }> => {
    try {
      if (!codes || codes.length === 0) return { success: true, count: 0 };
      const codeSet = new Set<string>();
      codes.forEach((c) => {
        const str = String(c || '').trim();
        if (!str) return;
        const upper = str.toUpperCase();
        codeSet.add(str);
        codeSet.add(upper);
        if (upper.startsWith('DT-')) codeSet.add(upper.slice(3));
      });

      const current = loadStoredTahawolRecords();
      const filtered = current.filter((r) => {
        const c = String(r['الكود'] || r.code || '').trim().toUpperCase();
        return !codeSet.has(c) && !codeSet.has(`DT-${c}`);
      });
      saveStoredTahawolRecords(filtered);
      setTahawolRecords(filtered);

      const codeArray = Array.from(codeSet);
      await addCloudDeletedCodes(codeArray);

      logActivity({
        actionType: 'حذف جماعي',
        module: 'التحول الرقمي',
        siteCode: `${codes.length} مشروعات`,
        details: `حذف جماعي لمشروعات التحول الرقمي (${codes.slice(0, 10).join(', ')}${codes.length > 10 ? '...' : ''})`,
      });

      for (const client of supabaseClients) {
        for (const table of TAHAWOL_TABLE_CANDIDATES) {
          try {
            await client.from(table).delete().in('code', codeArray);
            await client.from(table).delete().in('id', codeArray);
          } catch {
            // continue
          }
        }
      }

      return { success: true, count: current.length - filtered.length };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل الحذف الجماعي لمشروعات التحول الرقمي' };
    }
  }, []);

  const saveTahawolRecordsBulk = useCallback(async (
    records: TahawolRecord[]
  ): Promise<{ success: boolean; insertedCount?: number; error?: string }> => {
    try {
      if (!records || records.length === 0) return { success: true, insertedCount: 0 };

      const now = new Date().toISOString();
      const actor = getActiveActor();
      const current = loadStoredTahawolRecords();
      const existingCodeSet = new Set(
        current.map((r) => String(r['الكود'] || r.code || '').trim().toUpperCase())
      );

      const toAppend: TahawolRecord[] = [];
      const seenBatch = new Set<string>();
      for (const rawRec of records) {
        const code = String(rawRec['الكود'] || rawRec.code || '').trim();
        if (!code) continue;
        const codeUpper = code.toUpperCase();
        if (existingCodeSet.has(codeUpper) || seenBatch.has(codeUpper)) continue;
        seenBatch.add(codeUpper);

        const extVal = rawRec['المسار الخارجي'] || '';
        const intVal = rawRec['المسار الداخلى'] || rawRec['المسار الداخلي'] || '';
        const isSpecial = isWeSpecialTarget(rawRec);
        toAppend.push({
          ...rawRec,
          'الكود': code,
          'الموقف العام': computeTahawolOverallStatus(extVal, intVal),
          specialTarget: isSpecial,
          special_target: isSpecial,
          'سبيشال تارجت': isSpecial,
          _createdAt: rawRec._createdAt || now,
          _updatedAt: now,
          _lastModifiedBy: actor.displayName,
          _lastModifiedAt: now,
        });
      }

      if (toAppend.length === 0) {
        return { success: false, error: 'جميع الأكواد في الملف موجودة بالفعل — لم يتم إضافة أي مواقع جديدة.' };
      }

      const combined = [...current, ...toAppend];
      saveStoredTahawolRecords(combined);
      setTahawolRecords(combined);

      logActivity({
        actionType: 'إضافة جماعية (إكسيل)',
        module: 'التحول الرقمي',
        siteCode: `${toAppend.length} موقع`,
        details: `إضافة جماعية عبر قالب الإكسيل (${toAppend.slice(0, 8).map((r) => r['الكود']).join(', ')}${toAppend.length > 8 ? '...' : ''})`,
      });

      // Persist directly into primary `tahawol_records` table in batches of 25 (with `we_records` fallback)
      const BATCH_SIZE = 25;
      let anyCloudInserted = false;
      let lastBulkError: any = null;
      for (const client of supabaseClients) {
        if (getClientQuotaRestriction(client)) continue;
        let clientInserted = false;
        if (!isTableKnownMissing(client, 'tahawol_records')) {
          try {
            const tahawolRows = toAppend.map((rec) => {
              const code = rec['الكود'];
              return {
                id: code,
                code,
                special_target: Boolean(rec.specialTarget || rec.special_target),
                tags: normalizeTahawolTags(rec.tags),
                data: rec,
                created_at: rec._createdAt || now,
                updated_at: now,
              };
            });

            let batchSuccess = true;
            for (let i = 0; i < tahawolRows.length; i += BATCH_SIZE) {
              const batch = tahawolRows.slice(i, i + BATCH_SIZE);
              const { data: upData, error: upErr } = await client
                .from('tahawol_records')
                .upsert(batch, { onConflict: 'id' })
                .select('id');
              if (upErr || !upData || upData.length === 0) {
                lastBulkError = upErr || { message: 'لم تؤكد قاعدة البيانات حفظ الدفعة في tahawol_records' };
                batchSuccess = false;
                break;
              }
            }
            if (batchSuccess) {
              clientInserted = true;
              anyCloudInserted = true;
            }
          } catch (err: any) {
            lastBulkError = err;
          }
        }
        if (clientInserted) break;

        if (isTableKnownMissing(client, 'tahawol_records')) {
          try {
            const dtRows = toAppend.map((rec) => {
              const code = rec['الكود'];
              const dtSiteCode = `DT-${code}`;
              const rowId =
                typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                  ? crypto.randomUUID()
                  : `dt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
              return {
                id: rowId,
                site_code: dtSiteCode,
                'site code': dtSiteCode,
                'Exc Sectores': rec['قطاع التنفيذ'] || '',
                'Sectores': rec['رئاسة القطاعات'] || rec['قطاع التنفيذ'] || '',
                'Exc sector': rec['قطاع التنفيذ'] || '',
                'Sectore': rec['رئاسة القطاعات'] || '',
                'Site Status': rec['التصنيف النهائي'] || 'جاري معاينة',
                data: { ...rec, company: 'Digital Transformation' },
                created_at: rec._createdAt || now,
                updated_at: now,
              };
            });

            let batchSuccess = true;
            for (let i = 0; i < dtRows.length; i += BATCH_SIZE) {
              const batch = dtRows.slice(i, i + BATCH_SIZE);
              const { data: insData, error: insErr } = await client.from('we_records').insert(batch).select('id');
              if (insErr || !insData || insData.length === 0) {
                lastBulkError = insErr || { message: 'لم تؤكد قاعدة البيانات إدراج الدفعة' };
                batchSuccess = false;
                break;
              }
            }
            if (batchSuccess) {
              clientInserted = true;
              anyCloudInserted = true;
            }
          } catch (err: any) {
            lastBulkError = err;
          }
          if (clientInserted) break;
        }
      }

      if (!anyCloudInserted) {
        saveStoredTahawolRecords(current);
        setTahawolRecords(current);
        return {
          success: false,
          error: formatSupabaseSaveError(lastBulkError || { message: 'تعذر حفظ الإضافة الجماعية في Supabase' }, 'bulk-tahawol'),
        };
      }

      for (const rec of toAppend) {
        await removeCloudDeletedCode(rec['الكود']);
      }
      markSessionSynced('tahawol_records');
      invalidateDuplicateCheckCache('التحول الرقمي');

      return { success: true, insertedCount: toAppend.length };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل الإضافة الجماعية لمشروعات التحول الرقمي' };
    }
  }, []);

  const bulkUpdateTahawolTags = useCallback(async (
    codes: string[],
    rawTag: string,
    action: 'add' | 'remove'
  ): Promise<{ success: boolean; count?: number; error?: string }> => {
    try {
      const cleanTag = String(rawTag || '').replace(/\s+/g, ' ').trim();
      if (!cleanTag) return { success: false, error: 'يرجى إدخال أو اختيار اسم الوسم أولاً' };
      if (!codes || codes.length === 0) return { success: false, error: 'لم يتم تحديد أي مواقع' };

      const targetCodes = new Set<string>();
      codes.forEach((c) => {
        const s = String(c || '').trim().toUpperCase();
        if (!s) return;
        targetCodes.add(s);
        if (s.startsWith('DT-')) targetCodes.add(s.slice(3));
      });

      const now = new Date().toISOString();
      const actor = getActiveActor();
      const tagLower = cleanTag.toLowerCase();
      const previousRecords = loadStoredTahawolRecords();
      const updated = previousRecords.map((rec) => {
        const code = String(rec['الكود'] || rec.code || '').trim();
        const codeUpper = code.toUpperCase();
        if (!targetCodes.has(codeUpper) && !targetCodes.has(`DT-${codeUpper}`)) {
          return rec;
        }
        const existingTags = normalizeTahawolTags(rec.tags);
        let nextTags: string[];
        if (action === 'add') {
          const alreadyHas = existingTags.some((t) => t.toLowerCase() === tagLower);
          nextTags = alreadyHas ? existingTags : [...existingTags, cleanTag];
        } else {
          nextTags = existingTags.filter((t) => t.toLowerCase() !== tagLower);
        }

        const nextRec: TahawolRecord = {
          ...rec,
          tags: nextTags,
          _updatedAt: now,
          _lastModifiedBy: actor.displayName,
          _lastModifiedAt: now,
        };
        modifiedRecords.push(nextRec);
        return nextRec;
      });

      if (modifiedRecords.length === 0) {
        return { success: false, error: 'لم يتم العثور على مواقع مطابقة للتحديث' };
      }

      saveStoredTahawolRecords(updated);
      setTahawolRecords(updated);

      // Persist updated records to live Supabase in parallel chunks with verified row checks
      const CHUNK_SIZE = 10;
      const syncFailures: string[] = [];
      let lastDbError = '';

      for (let i = 0; i < modifiedRecords.length; i += CHUNK_SIZE) {
        const chunk = modifiedRecords.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          chunk.map(async (rec) => {
            const { data: _nestedData, ...cleanRec } = rec as any;
            const rowId = String(rec._id || rec['الكود'] || rec.code || '').trim();
            const code = String(rec['الكود'] || rec.code || rowId).trim();
            const normalizedTags = normalizeTahawolTags(rec.tags);
            const dtSiteCode = `DT-${code}`;
            let synced = false;

            for (const client of supabaseClients) {
              for (const table of TAHAWOL_TABLE_CANDIDATES) {
                try {
                  let res = await client
                    .from(table)
                    .update({ tags: normalizedTags, data: cleanRec, updated_at: now })
                    .eq('id', rowId)
                    .select('id');
                  if (res.error) {
                    res = await client
                      .from(table)
                      .update({ data: cleanRec, updated_at: now })
                      .eq('id', rowId)
                      .select('id');
                  }
                  if (!res.error && res.data && res.data.length > 0) {
                    synced = true;
                    break;
                  }

                  let upRes = await client
                    .from(table)
                    .upsert({ id: rowId || code, code, tags: normalizedTags, data: cleanRec, updated_at: now }, { onConflict: 'id' })
                    .select('id');
                  if (upRes.error) {
                    lastDbError = upRes.error.message || lastDbError;
                    upRes = await client
                      .from(table)
                      .upsert({ id: rowId || code, code, data: cleanRec, updated_at: now }, { onConflict: 'id' })
                      .select('id');
                  }
                  if (!upRes.error && upRes.data && upRes.data.length > 0) {
                    synced = true;
                    break;
                  }
                  if (upRes.error) lastDbError = upRes.error.message || lastDbError;
                } catch (err: any) {
                  lastDbError = err?.message || lastDbError;
                }
              }
              if (synced) break;

              try {
                const dtBasePayload = {
                  site_code: dtSiteCode,
                  'site code': dtSiteCode,
                  'Exc Sectores': rec['قطاع التنفيذ'] || '',
                  'Sectores': rec['رئاسة القطاعات'] || rec['قطاع التنفيذ'] || '',
                  'Exc sector': rec['قطاع التنفيذ'] || '',
                  'Sectore': rec['رئاسة القطاعات'] || '',
                  'Site Status': rec['التصنيف النهائي'] || 'جاري معاينة',
                  data: { ...cleanRec, company: 'Digital Transformation', tags: normalizedTags },
                  updated_at: now,
                };
                const dtWithTags = { ...dtBasePayload, tags: normalizedTags };
                let updRes = await client
                  .from('we_records')
                  .update(dtWithTags)
                  .eq('site_code', dtSiteCode)
                  .select('id');
                if (updRes.error) {
                  updRes = await client
                    .from('we_records')
                    .update(dtBasePayload)
                    .eq('site_code', dtSiteCode)
                    .select('id');
                }
                if (!updRes.error && updRes.data && updRes.data.length > 0) {
                  synced = true;
                  break;
                }
                let insRes = await client
                  .from('we_records')
                  .insert([{ ...dtWithTags, created_at: rec._createdAt || now }])
                  .select('id');
                if (insRes.error) {
                  lastDbError = insRes.error.message || lastDbError;
                  insRes = await client
                    .from('we_records')
                    .insert([{ ...dtBasePayload, created_at: rec._createdAt || now }])
                    .select('id');
                }
                if (!insRes.error && insRes.data && insRes.data.length > 0) {
                  synced = true;
                  break;
                }
                if (insRes.error) lastDbError = insRes.error.message || lastDbError;
              } catch (err: any) {
                lastDbError = err?.message || lastDbError;
              }
            }

            if (!synced) {
              syncFailures.push(code || rowId);
            }
          })
        );
      }

      if (syncFailures.length > 0) {
        saveStoredTahawolRecords(previousRecords);
        setTahawolRecords(previousRecords);
        return {
          success: false,
          error: `تعذر تثبيت تحديث الوسوم في قاعدة البيانات (${syncFailures.length} موقع)${lastDbError ? `: ${lastDbError}` : ''}`,
        };
      }

      markSessionSynced('tahawol_records');
      logActivity({
        actionType: 'تعديل موقع',
        module: 'التحول الرقمي',
        siteCode: `${modifiedRecords.length} موقع`,
        details: `${action === 'add' ? 'إسناد' : 'إزالة'} الوسم "${cleanTag}" لعدد ${modifiedRecords.length} موقع (${modifiedRecords.slice(0, 8).map((r) => r['الكود']).join(', ')}${modifiedRecords.length > 8 ? '...' : ''})`,
      });

      return { success: true, count: modifiedRecords.length };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل تحديث الوسوم الجماعي' };
    }
  }, []);

  const tahawolSites = useMemo(
    () => tahawolRecords.map((r, i) => mapTahawolRecordToSiteRecord(r, i)),
    [tahawolRecords]
  );

  const allTahawolTags = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of tahawolRecords) {
      const tags = normalizeTahawolTags(r.tags);
      for (const t of tags) {
        const key = t.toLowerCase();
        if (!map.has(key)) map.set(key, t);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [tahawolRecords]);

  return {
    tahawolRecords,
    tahawolSites,
    allTahawolTags,
    loading,
    error,
    refetchTahawolRecords,
    saveTahawolRecord,
    saveTahawolRecordsBulk,
    bulkUpdateTahawolTags,
    deleteTahawolRecord,
    deleteTahawolRecordsBulk,
  };
}

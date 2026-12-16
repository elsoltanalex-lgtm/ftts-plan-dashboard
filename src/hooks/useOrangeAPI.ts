// src/hooks/useOrangeAPI.ts
// Live state & persistence API hook for Orange FTTS dataset (with Supabase sync & localStorage fallback)

import { useState, useEffect, useCallback, useRef } from 'react';
import type { SiteRecord } from '../types/dashboard';
import type { OrangeRecord } from '../types/orange';
import { normalizeOrangeClassification } from '../types/orange';
import { ORANGE_RAW_RECORDS, ORANGE_SITES } from '../data/orangeSites';
import {
  supabase,
  supabaseFallback,
  supabaseClients,
  isUUID,
  isTableKnownMissing,
  markTableMissing,
  isQuotaError,
  markClientQuotaRestricted,
  getClientQuotaRestriction,
} from '../lib/supabase';
import { normalizeSectorName } from '../utils/sectorPermissions';
import {
  fetchCloudDeletedCodes,
  addCloudDeletedCodes,
  removeCloudDeletedCode,
  getLocalDeletedCodes,
  normalizeSiteCode,
  SYNC_DELETED_CODES_ID,
  SYNC_DELETED_CODES_SITE_CODE,
} from '../utils/deletedSitesSync';
import { logActivity, buildRecordDiffSummary, getActiveActor } from '../utils/auditService';
import { BG_SYNC_COOLDOWN_MS, createDebouncedSync, hasFreshSessionSync, markSessionSynced } from '../utils/egressCache';
import { formatSupabaseSaveError } from '../utils/siteValidation';
import { normalizeCodeKey } from '../utils/vodafoneNormalizer';
import { getSiteProofDocument, getSiteDocumentMetadataOnly } from '../utils/proofDocument';

const STORAGE_KEY = 'ftts_orange_records_v3';
const ORANGE_TABLE_CANDIDATES = ['orange_records', 'orange', 'we_records'];

function extractOrangeSiteCode(raw: any): string {
  if (!raw || typeof raw !== 'object') return '';
  const val =
    raw.site_code ??
    raw.Site_code ??
    raw['Site code'] ??
    raw['site code'] ??
    raw[' Site code'] ??
    raw.HUBID ??
    raw.hubid ??
    raw.siteCode ??
    '';
  return String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/^(ORG-|ORANGE-)/i, '')
    .trim();
}

function extractOrangeSiteName(raw: any): string {
  if (!raw || typeof raw !== 'object') return '';
  const candidates = [
    raw.site_name,
    raw['Site name'],
    raw['Site Name'],
    raw.siteName,
    raw['اسم الموقع'],
    raw['إسم الموقع'],
    raw.name,
  ];
  for (const c of candidates) {
    const s = String(c ?? '').trim();
    if (s && s !== 'undefined' && s !== 'null' && s !== '-') return s;
  }
  return '';
}

function normalizeOrangeCodeKey(code: unknown): string {
  const bare = String(code ?? '')
    .trim()
    .toUpperCase()
    .replace(/^(ORG-|ORANGE-)/i, '')
    .trim();
  return normalizeCodeKey(bare);
}

function normalizeOrangeStalledLabel(val: unknown): string {
  const s = String(val ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const norm = s
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
  if (
    norm === 'متعذر' ||
    norm === 'متعذرات' ||
    norm === 'تعذر' ||
    norm === 'متعثر' ||
    norm === 'متعثرات' ||
    norm.includes('متعذر') ||
    norm.includes('متعثر')
  ) {
    return 'متعذرات';
  }
  return s;
}

export function normalizeOrangeRecord(raw: any): OrangeRecord {
  const base: Record<string, any> =
    raw && typeof raw === 'object'
      ? raw.data && typeof raw.data === 'object'
        ? { ...raw, ...raw.data }
        : { ...raw }
      : {};
  delete base.data;

  const code = extractOrangeSiteCode(base);
  const siteName = extractOrangeSiteName(base);
  const preserveExactSector = Boolean(base._preserveExactSector);
  const rawSec = String(
    base['رئاسة قطاعات التنفيذ'] || base['رئاسة القطاعات '] || base['رئاسة القطاعات'] || base.sector || ''
  ).trim();
  const rawExecSec = String(base['قطاع التنفيذ'] || base.execution_sector || rawSec || '').trim();
  const sec = preserveExactSector ? rawSec : normalizeSectorName(rawSec);
  const execSec = preserveExactSector ? rawExecSec : normalizeSectorName(rawExecSec);
  const central = String(base['سنترال الربط'] ?? base.central ?? '').trim();
  const governorate = String(base['المحافظه'] ?? base['المحافظة'] ?? base.governorate ?? '').trim();
  const status = normalizeOrangeStalledLabel(
    base['التصنيف'] ?? base['التصنيف (مدني)'] ?? base.general_status ?? base.status ?? base.classification ?? ''
  );
  const civilStatus = normalizeOrangeStalledLabel(base['التصنيف (مدني)'] ?? status);

  return {
    ...base,
    company: 'Orange',
    site_code: code,
    'Site code': code,
    'site code': code,
    ' Site code': code,
    HUBID: code || base.HUBID,
    site_name: siteName,
    'Site name': siteName,
    'اسم الموقع': siteName,
    ...(sec ? { 'رئاسة قطاعات التنفيذ': sec, 'رئاسة القطاعات': sec, 'رئاسة القطاعات ': sec, sector: sec } : {}),
    ...(execSec ? { 'قطاع التنفيذ': execSec, execution_sector: execSec } : {}),
    ...(central ? { 'سنترال الربط': central, central } : {}),
    ...(governorate ? { 'المحافظه': governorate, governorate } : {}),
    ...(status ? { 'التصنيف': status, 'التصنيف (مدني)': civilStatus || status, classification: status } : {}),
  };
}

export function mapOrangeRecordToSiteRecord(rawInput: OrangeRecord, index = 0): SiteRecord {
  const r = normalizeOrangeRecord(rawInput);
  const code = extractOrangeSiteCode(r) || `ORG-${index + 1}`;
  const rawTasneef = String(r['التصنيف'] || r['التصنيف (مدني)'] || '').trim();

  const normTasneef = rawTasneef.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  const rawElecCls = String(r['التصنيف (كهربي)'] || '').replace(/\s+/g, ' ').trim();

  let status = 'جاري المعاينة';
  let executionCategory: 'Completed' | 'In Progress' | 'Blocked / On Hold' | 'Planned' = 'In Progress';
  let progressPercent = 20;

  if (
    normTasneef.includes('تسليم') ||
    normTasneef.includes('انتهاء') ||
    normTasneef.includes('مكتمل') ||
    normTasneef.includes('تشغيل') ||
    normTasneef.includes('فيبر') ||
    normTasneef.includes('فايبر') ||
    normTasneef === 'مشغل'
  ) {
    if (normTasneef.includes('الانتهاء مدني')) {
      status = 'جاري كهربي';
      executionCategory = 'In Progress';
      progressPercent = 75;
    } else {
      status = 'تم الانتهاء';
      executionCategory = 'Completed';
      progressPercent = 100;
    }
  } else if (normTasneef === 'تم مدني' || (normTasneef.includes('مدن') && (normTasneef.startsWith('تم') || normTasneef.includes('تم ')) && !normTasneef.includes('انتهاء'))) {
    status = 'جاري كهربي';
    executionCategory = 'In Progress';
    progressPercent = 75;
  } else if (normTasneef.includes('تصاريح') || normTasneef.includes('تصريح')) {
    status = 'جاري تصاريح';
    executionCategory = 'In Progress';
    progressPercent = 40;
  } else if (normTasneef.includes('معوق')) {
    status = 'معوقات';
    executionCategory = 'Blocked / On Hold';
    progressPercent = 30;
  } else if (normTasneef.includes('متعذر') || normTasneef.includes('تعذر') || normTasneef.includes('متعثر') || normTasneef.includes('متعذرات')) {
    status = 'متعذرات';
    executionCategory = 'Blocked / On Hold';
    progressPercent = 15;
  } else if (normTasneef.includes('كهرب') || rawElecCls.includes('جاري العمل كهرب')) {
    status = 'جاري كهربي';
    executionCategory = 'In Progress';
    progressPercent = 75;
  } else if (normTasneef.includes('مدن') || normTasneef.includes('عمل')) {
    status = 'جاري مدني';
    executionCategory = 'In Progress';
    progressPercent = 60;
  } else if (normTasneef.includes('معاين')) {
    status = 'جاري المعاينة';
    executionCategory = 'Planned';
    progressPercent = 20;
  } else {
    status = rawTasneef || 'جاري المعاينة';
  }

  const central = String(r['سنترال الربط'] || 'سنترال رئيسي').trim();
  const explicitName = extractOrangeSiteName(r);
  const displayName = explicitName || `موقع ${code} - ${central}`;
  const preserveExactSector = Boolean((r as any)._preserveExactSector);
  const rawMainSec = String(
    r['قطاع التنفيذ'] ||
    r['رئاسة قطاعات التنفيذ'] ||
    r['رئاسة القطاعات '] ||
    r['رئاسة القطاعات'] ||
    ''
  ).trim();
  const sector = (preserveExactSector ? rawMainSec : normalizeSectorName(rawMainSec)) || 'غير محدد';
  const generalAdmin = String(r['الادارة العامة لتنفيذ الشبكات'] || r['الادارة العامة للتنفيذ'] || r['الادارة العامة'] || 'الإدارة العامة لتنفيذ الشبكات').trim();
  const rawSubSec = String(r['قطاع التنفيذ'] || r['قطاع المناطق'] || r['القطاع'] || '').trim();
  const subSector = (preserveExactSector ? rawSubSec : normalizeSectorName(rawSubSec)) || 'إدارة مختصة';
  const competentAdmin = String(r['ادارة التنفيذ الفرعية'] || r['الادارة العامة للمنطقة'] || r['المنطقة'] || 'إدارة المنطقة').trim();
  const obstacleReason = String(
    r['نوع المعوق المدني'] ||
    r['اسباب التعّذر'] ||
    r['اسباب التعذر'] ||
    (r as any)['أسباب التعذر'] ||
    r['اسباب المعوق'] ||
    (r as any)['أسباب المعوق'] ||
    r['الملاحظات'] ||
    'لا يوجد تعذر'
  ).trim();
  const expectedDate = r['التاريخ المتوقع للانتهاء'] || (r['خطة'] ? `${r['خطة']}-12-31` : '2026-12-31');

  return {
    id: `ORG-${code}`,
    siteCode: code,
    siteName: displayName,
    company: 'Orange',
    status,
    executionCategory,
    linksCount: 1,
    // 4-tier exact hierarchy fields for Orange
    sector, // رئاسة القطاعات
    generalAdmin, // الإدارة العامة للتنفيذ
    subSector, // الإدارة المختصة
    competentAdmin, // إدارة المنطقة
    executionSector: preserveExactSector
      ? String(r['قطاع التنفيذ'] || rawMainSec || '').trim()
      : normalizeSectorName(String(r['قطاع التنفيذ'] || '').trim()),
    governorate: String(r['المحافظه'] || '').trim(),
    central,
    civilContractor: String(r['مسئولية التنفيذ'] || r['مسئوليه التنفيذ'] || 'التنفيذ').trim(),
    responsibility: String(r['مسئولية التنفيذ'] || r['مسئوليه التنفيذ'] || 'التنفيذ').trim(),
    classification: rawTasneef || 'FTTS Rollout',
    obstacleReason,
    obstacleType: String(r['نوع المعوق المدني'] || r['اسباب التعّذر'] || r['اسباب التعذر'] || r['اسباب المعوق'] || '').trim(),
    obstacleDetails: String(r['توضيح تفاصيل المعوق و المتعذر '] || (r as any).obstacleDetails || '').trim(),
    deliveryArea: String(r['تاكيد التسليم للمنطقه'] || '').trim(),
    electricalClassification: String(r['التصنيف (كهربي)'] || '').trim(),
    electricalStage: String(r['المرحله الكهربيه'] || '').trim(),
    progressPercent,
    expectedDate,
    deliveryDate: String(
      r['تاريخ التسليم'] ||
      (r as any)['تاريخ التسليم '] ||
      (r as any).deliveryDate ||
      (r as any).delivery_date ||
      r['التاريخ الفعلى للانتهاء'] ||
      (r as any)['التاريخ الفعلي للانتهاء'] ||
      ''
    ).trim(),
    createdAt: String(r._createdAt || (r as any).created_at || '').trim() || undefined,
    updatedAt: String((r as any)._lastModifiedAt || r._updatedAt || (r as any).updated_at || '').trim() || undefined,
    notes: String(r['الملاحظات'] || '').trim(),
    lat: r['احدثيات خط العرض'] || '',
    lng: r['احدثيات خط الطول'] || '',
    ...(() => {
      const resolvedDoc = getSiteProofDocument(r);
      const metaOnly = !resolvedDoc ? getSiteDocumentMetadataOnly(r) : null;
      const docUrlVal =
        resolvedDoc?.url ||
        String((r as any).stalledProofUrl || r.documentUrl || r.attachmentUrl || '').trim();
      const docNameVal =
        resolvedDoc?.name ||
        metaOnly?.name ||
        String((r as any).stalledProofName || r['المستند'] || (r as any)['مستند الموقف'] || '').trim();
      const driveIdVal =
        String((r as any).driveFileId || (r as any).stalledProofDriveFileId || resolvedDoc?.fileId || '').trim();
      return {
        documentUrl: docUrlVal,
        attachmentUrl: docUrlVal,
        documentName: docNameVal,
        ...(driveIdVal ? { driveFileId: driveIdVal } : {}),
      };
    })(),
    specialTarget: Boolean(
      r.specialTarget ??
      r.special_target ??
      (r as any)['specialTarget'] ??
      (r as any)['special_target'] ??
      r['سبيشال تارجت'] ??
      (r as any)['سبيشال_تارجت'] ??
      false
    ),
    special_target: Boolean(
      r.specialTarget ??
      r.special_target ??
      (r as any)['specialTarget'] ??
      (r as any)['special_target'] ??
      r['سبيشال تارجت'] ??
      (r as any)['سبيشال_تارجت'] ??
      false
    ),
    rawRecord: r,
  };
}

// In-memory cache
let inMemoryOrangeRecords: OrangeRecord[] = [];

function normalizeOrangeSector(r: OrangeRecord): OrangeRecord {
  return normalizeOrangeRecord(r);
}

function loadStoredOrangeRecords(): OrangeRecord[] {
  if (inMemoryOrangeRecords.length > 0) return inMemoryOrangeRecords;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        inMemoryOrangeRecords = parsed.map(normalizeOrangeSector);
        return inMemoryOrangeRecords;
      }
    }
  } catch {
    // fallback
  }
  inMemoryOrangeRecords = ORANGE_RAW_RECORDS.map(normalizeOrangeSector);
  return inMemoryOrangeRecords;
}

function saveStoredOrangeRecords(records: OrangeRecord[]): void {
  inMemoryOrangeRecords = records;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // storage limit fallback
  }
}

export function fetchOrangeSiteRecord(code: string): OrangeRecord | null {
  const targetKey = normalizeOrangeCodeKey(code);
  if (!targetKey) return null;
  const records = loadStoredOrangeRecords();
  return records.find((r) => normalizeOrangeCodeKey(extractOrangeSiteCode(r)) === targetKey) || null;
}

export function useOrangeAPI() {
  const [orangeRecords, setOrangeRecords] = useState<OrangeRecord[]>(() => loadStoredOrangeRecords());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchInFlightRef = useRef<Promise<void> | null>(null);

  const refetchOrangeRecords = useCallback(async (force = false) => {
    if (!force && hasFreshSessionSync('orange_records', 2 * 60_000)) {
      const local = loadStoredOrangeRecords();
      if (local.length > 0) {
        setOrangeRecords((prev) => (prev.length > 0 ? prev : local));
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

        // 1. Fetch live from Supabase across both `orange_records` (if created) and `we_records` (Orange rows)
        const fetchedRows: { row: any; source: string }[] = [];
        let quotaErr: any = null;
        for (const client of supabaseClients) {
          if (getClientQuotaRestriction(client)) {
            quotaErr = new Error(getClientQuotaRestriction(client) || 'exceed_egress_quota');
            break;
          }
          let clientFoundAny = false;
          for (const table of ORANGE_TABLE_CANDIDATES) {
            if (isTableKnownMissing(client, table)) continue;
            try {
              const cols =
                table === 'we_records'
                  ? 'id, site_code, "site code", "Site Status", data, created_at, updated_at'
                  : 'id, site_code, "site code", "Site code", " Site code", central, sector, general_admin, competent_admin, status, classification, "التصنيف", "الملاحظات", "مسئولية التنفيذ", "مستند الموقف", special_target, data, created_at, updated_at';
              let query = client.from(table).select(cols).limit(5000);
              if (table === 'we_records') {
                query = query.eq('data->>company', 'Orange');
              }
              const { data, error: sbError } = await query;
              if (sbError) {
                const code = String(sbError?.code || '').trim();
                const msg = String(sbError?.message || '').toLowerCase();
                if (code === 'PGRST205' || code === '42P01' || msg.includes('could not find the table')) {
                  markTableMissing(client, table);
                }
                if (isQuotaError(sbError)) {
                  markClientQuotaRestricted(client, sbError);
                  quotaErr = sbError;
                  break;
                }
              } else if (Array.isArray(data) && data.length > 0) {
                data.forEach((row: any) => fetchedRows.push({ row, source: table }));
                clientFoundAny = true;
              }
            } catch { }
          }
          if (clientFoundAny || quotaErr) break;
        }
        if (quotaErr) {
          setError(formatSupabaseSaveError(quotaErr));
        } else {
          setError(null);
        }

        if (fetchedRows.length > 0) {
          const baseMap = new Map<string, OrangeRecord>();
          loadStoredOrangeRecords().forEach((r) => {
            const normRec = normalizeOrangeRecord(r);
            const code = extractOrangeSiteCode(normRec);
            const key = normalizeOrangeCodeKey(code);
            if (key && !deletedCodes.has(code) && !deletedCodes.has(key) && !deletedCodes.has(`ORG-${key}`)) {
              baseMap.set(key, normRec);
            }
          });
          fetchedRows.forEach(({ row }) => {
            const normCloud = normalizeOrangeRecord(row);
            const code = extractOrangeSiteCode(normCloud);
            const key = normalizeOrangeCodeKey(code);
            if (
              key &&
              code !== SYNC_DELETED_CODES_SITE_CODE &&
              !deletedCodes.has(code) &&
              !deletedCodes.has(key) &&
              !deletedCodes.has(`ORG-${key}`)
            ) {
              const prev = baseMap.get(key) || {};
              const mergedRow = normalizeOrangeRecord({
                ...prev,
                ...normCloud,
                _id: isUUID(row.id) ? row.id : (normCloud._id || prev._id),
                ...(row.created_at ? { _createdAt: row.created_at } : {}),
                ...(row.updated_at ? { _updatedAt: row.updated_at } : {}),
              });
              baseMap.set(key, mergedRow);
            }
          });
          const merged = Array.from(baseMap.values()).filter((r) => {
            const code = extractOrangeSiteCode(r);
            const key = normalizeOrangeCodeKey(code);
            return !deletedCodes.has(code) && !deletedCodes.has(key) && !deletedCodes.has(`ORG-${key}`);
          });
          saveStoredOrangeRecords(merged);
          setOrangeRecords(merged);
          markSessionSynced('orange_records');
          return;
        }

        const records = loadStoredOrangeRecords().filter((r) => {
          const code = extractOrangeSiteCode(r);
          const key = normalizeOrangeCodeKey(code);
          return !deletedCodes.has(code) && !deletedCodes.has(key) && !deletedCodes.has(`ORG-${key}`);
        });
        setOrangeRecords(records);
        if (!quotaErr) markSessionSynced('orange_records');
      } catch (err: any) {
        setError(err?.message || 'Error fetching Orange records');
      } finally {
        setLoading(false);
        fetchInFlightRef.current = null;
      }
    })();

    fetchInFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    void refetchOrangeRecords(true);

    const debouncedRealtimeSync = createDebouncedSync(() => {
      void refetchOrangeRecords(true);
    }, 1500);

    // Supabase Realtime channel for instant cross-device updates on both orange_records & we_records
    const channel = supabaseFallback
      .channel('orange_realtime_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orange_records' },
        () => {
          debouncedRealtimeSync.trigger();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'we_records' },
        (payload) => {
          const newRow = payload.new as any;
          const oldRow = payload.old as any;
          if (
            (newRow && (newRow.data?.company === 'Orange' || newRow.id === SYNC_DELETED_CODES_ID || newRow.site_code === SYNC_DELETED_CODES_SITE_CODE)) ||
            (oldRow && (oldRow.data?.company === 'Orange' || oldRow.id === SYNC_DELETED_CODES_ID || oldRow.site_code === SYNC_DELETED_CODES_SITE_CODE))
          ) {
            debouncedRealtimeSync.trigger();
          }
        }
      )
      .subscribe();

    // Throttled refresh when switching back to the tab (10m cooldown; Realtime handles live changes)
    let lastBgSync = Date.now();
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastBgSync < BG_SYNC_COOLDOWN_MS) return;
      lastBgSync = Date.now();
      void refetchOrangeRecords(true);
    };

    window.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      debouncedRealtimeSync.cancel();
      supabaseFallback.removeChannel(channel);
      window.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refetchOrangeRecords]);

  const saveOrangeRecord = useCallback(async (record: OrangeRecord): Promise<{ success: boolean; cloudSaved?: boolean; message?: string; error?: string }> => {
    try {
      const code = extractOrangeSiteCode(record);
      const codeKey = normalizeOrangeCodeKey(code);
      if (!code || !codeKey) return { success: false, error: 'يرجى إدخال كود الموقع قبل الحفظ (Site Code)' };

      const originalCodeRaw = String((record as any)._originalSiteCode || '').trim().toUpperCase();
      const originalCodeKey = originalCodeRaw ? normalizeOrangeCodeKey(originalCodeRaw) : '';
      const isRenamingCode = Boolean(originalCodeKey && originalCodeKey !== codeKey);

      const current = loadStoredOrangeRecords();
      if (isRenamingCode) {
        const dupIdx = current.findIndex((r) => normalizeOrangeCodeKey(extractOrangeSiteCode(r)) === codeKey);
        if (dupIdx >= 0) {
          return {
            success: false,
            error: `كود الموقع الجديد (${code}) مستخدم بالفعل لموقع آخر في Orange — يرجى اختيار كود فريد.`,
          };
        }
      }

      let idx = isRenamingCode
        ? current.findIndex(
          (r) =>
            normalizeOrangeCodeKey(extractOrangeSiteCode(r)) === originalCodeKey ||
            (record._id && r._id && String(r._id) === String(record._id))
        )
        : current.findIndex((r) => normalizeOrangeCodeKey(extractOrangeSiteCode(r)) === codeKey);
      if (idx < 0 && record._id && isUUID(record._id)) {
        idx = current.findIndex((r) => String(r._id || '') === String(record._id));
      }
      const oldRec = idx >= 0 ? current[idx] : null;

      const now = new Date().toISOString();
      const isSpecial = Boolean(
        record.specialTarget ??
        record.special_target ??
        (record as any)['specialTarget'] ??
        (record as any)['special_target'] ??
        record['سبيشال تارجت'] ??
        (record as any)['سبيشال_تارجت'] ??
        false
      );

      const resolvedDocFromInput = getSiteProofDocument(record);
      const docUrl = String(
        record.documentUrl ||
        (record as any).attachmentUrl ||
        (record as any).stalledProofUrl ||
        resolvedDocFromInput?.url ||
        ''
      ).trim();
      const resolvedDriveId = String(
        (record as any).driveFileId ||
        (record as any).stalledProofDriveFileId ||
        resolvedDocFromInput?.fileId ||
        ''
      ).trim();
      const isInlineDataUrl = docUrl.startsWith('data:');
      const existingRowUuid =
        (record._id && isUUID(record._id) ? record._id : null) ||
        (oldRec?._id && isUUID(oldRec._id) ? oldRec._id : null);
      const recordUuid =
        existingRowUuid ||
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : undefined);

      const canonSec = normalizeSectorName(
        record['قطاع التنفيذ'] || record['رئاسة قطاعات التنفيذ'] || record['رئاسة القطاعات '] || record['رئاسة القطاعات'] || ''
      );
      const canonTasneef =
        normalizeOrangeStalledLabel(record['التصنيف (مدني)'] || record['التصنيف'] || '') || 'جاري المعاينة';
      const isObstacleOrStalled =
        canonTasneef.includes('متعذر') ||
        canonTasneef.includes('تعذر') ||
        canonTasneef.includes('متعثر') ||
        canonTasneef.includes('معوق');
      const unifiedReason = isObstacleOrStalled
        ? String(
          record['نوع المعوق المدني'] ||
          record['اسباب التعّذر'] ||
          record['اسباب التعذر'] ||
          (record as any)['أسباب التعذر'] ||
          record['اسباب المعوق'] ||
          (record as any)['أسباب المعوق'] ||
          (record as any).obstacleReason ||
          ''
        ).trim()
        : '';
      const unifiedDetails = isObstacleOrStalled
        ? String(record['توضيح تفاصيل المعوق و المتعذر '] || (record as any).obstacleDetails || '').trim()
        : '';

      const { _originalSiteCode: _ignoredOrigCode, ...cleanRecordInput } = record as any;
      const actor = getActiveActor();
      const enriched: OrangeRecord = normalizeOrangeRecord({
        ...cleanRecordInput,
        ...(recordUuid ? { _id: recordUuid } : {}),
        company: 'Orange',
        ' Site code': code,
        'Site code': code,
        'site code': code,
        site_code: code,
        HUBID: code,
        ...(canonSec ? {
          'رئاسة قطاعات التنفيذ': canonSec,
          'رئاسة القطاعات ': canonSec,
          'رئاسة القطاعات': canonSec,
          'قطاع التنفيذ': canonSec,
        } : {}),
        'التصنيف': canonTasneef,
        'التصنيف (مدني)': canonTasneef,
        classification: canonTasneef,
        'نوع المعوق المدني': unifiedReason,
        'اسباب التعّذر': unifiedReason,
        'اسباب التعذر': unifiedReason,
        'أسباب التعذر': unifiedReason,
        'اسباب المعوق': unifiedReason,
        'أسباب المعوق': unifiedReason,
        obstacleReason: unifiedReason,
        'توضيح تفاصيل المعوق و المتعذر ': unifiedDetails,
        obstacleDetails: unifiedDetails,
        documentUrl: docUrl,
        attachmentUrl: isInlineDataUrl ? '' : docUrl,
        ...(resolvedDriveId ? { driveFileId: resolvedDriveId } : {}),
        'المستند': record['المستند'] || (record as any)['مستند الموقف'] || (docUrl ? `Doc-Orange-${code}.pdf` : ''),
        'مستند الموقف': record['المستند'] || (record as any)['مستند الموقف'] || (docUrl ? `Doc-Orange-${code}.pdf` : ''),
        'موقف المرفقات': docUrl ? 'تم الارفاق' : (record['موقف المرفقات'] || 'لم يتم الارفاق'),
        specialTarget: isSpecial,
        special_target: isSpecial,
        'سبيشال تارجت': isSpecial,
        _createdAt: oldRec?._createdAt || record._createdAt || now,
        _updatedAt: now,
        _lastModifiedBy: actor.displayName,
        _lastModifiedAt: now,
      });

      // 1. Ensure code & ORG- prefixed variant are removed from deleted-codes registry BEFORE updating state/cloud
      await removeCloudDeletedCode(code);
      await removeCloudDeletedCode(`ORG-${code}`);

      // 2. Instant local optimistic update
      let updated: OrangeRecord[];
      if (idx >= 0) {
        updated = [...current];
        updated[idx] = { ...updated[idx], ...enriched };
      } else {
        updated = [enriched, ...current];
      }
      saveStoredOrangeRecords(updated);
      setOrangeRecords(updated);

      const toNullableText = (v: any): string | null => {
        const s = String(v ?? '').trim();
        return s ? s : null;
      };

      const buildCloudPayload = (dataObj: OrangeRecord, physicalSiteCode: string, table: string): Record<string, any> => {
        if (table === 'orange_records' || table === 'orange') {
          const resolvedStatus = toNullableText(dataObj['التصنيف'] || dataObj['التصنيف (مدني)']) || 'جاري المعاينة';
          const p: Record<string, any> = {
            site_code: physicalSiteCode,
            site_name: toNullableText(extractOrangeSiteName(dataObj)),
            'site code': physicalSiteCode,
            'Site code': physicalSiteCode,
            ' Site code': physicalSiteCode,
            sector: toNullableText(dataObj['رئاسة قطاعات التنفيذ'] || dataObj['قطاع التنفيذ']),
            execution_sector: toNullableText(dataObj['قطاع التنفيذ']),
            governorate: toNullableText(dataObj['المحافظه']),
            central: toNullableText(dataObj['سنترال الربط']),
            general_admin: toNullableText(
              dataObj['الادارة العامة لتنفيذ الشبكات'] ||
                (dataObj as any)['الادارة العامه'] ||
                (dataObj as any).general_admin
            ),
            competent_admin: toNullableText(
              dataObj['ادارة التنفيذ الفرعية'] ||
                (dataObj as any)['الاداره المختصه'] ||
                (dataObj as any).competent_admin
            ),
            status: resolvedStatus,
            classification: resolvedStatus,
            'التصنيف': resolvedStatus,
            'الملاحظات': toNullableText(dataObj['الملاحظات']),
            'مسئولية التنفيذ': toNullableText(dataObj['مسئولية التنفيذ']),
            'مستند الموقف': toNullableText((dataObj as any)['مستند الموقف'] || dataObj['المستند']),
            special_target: Boolean(
              dataObj.specialTarget ??
                dataObj.special_target ??
                (dataObj as any)['specialTarget'] ??
                (dataObj as any)['special_target'] ??
                dataObj['سبيشال تارجت'] ??
                false
            ),
            data: dataObj,
            updated_at: now,
          };
          if (recordUuid) p.id = recordUuid;
          return p;
        }

        // Physical columns verified on live `we_records` table
        const p: Record<string, any> = {
          site_code: physicalSiteCode,
          'site code': physicalSiteCode,
          'Exc Sectores': dataObj['قطاع التنفيذ'] || dataObj['رئاسة قطاعات التنفيذ'] || '',
          'Sectores': dataObj['رئاسة قطاعات التنفيذ'] || dataObj['قطاع التنفيذ'] || '',
          'Exc sector': dataObj['قطاع التنفيذ'] || '',
          'Sectore': dataObj['رئاسة قطاعات التنفيذ'] || '',
          'Site Status': dataObj['التصنيف (مدني)'] || dataObj['التصنيف'] || 'جاري المعاينة',
          'NLatitude': toNullableText(dataObj['احدثيات خط العرض']),
          'NLongitude': toNullableText(dataObj['احدثيات خط الطول']),
          data: dataObj,
          updated_at: now,
        };
        if (recordUuid) p.id = recordUuid;
        return p;
      };

      const cloudDataPrimary: OrangeRecord = isInlineDataUrl ? { ...enriched, attachmentUrl: '' } : enriched;
      const cloudDataMetadataOnly: OrangeRecord = {
        ...enriched,
        documentUrl: isInlineDataUrl ? '' : docUrl,
        attachmentUrl: isInlineDataUrl ? '' : docUrl,
      };

      // Persist directly into Supabase (`orange_records` if created, otherwise `we_records` with company='Orange')
      let cloudSaved = false;
      let confirmedRowId: string | undefined = existingRowUuid || recordUuid;
      let lastCloudError: any = null;
      const physicalCodesToTry = [code, `ORG-${code}`];
      const originalPhysicalCodes = isRenamingCode ? [originalCodeRaw, `ORG-${originalCodeRaw}`] : [];

      clientLoop: for (const client of supabaseClients) {
        if (getClientQuotaRestriction(client)) continue;
        for (const table of ORANGE_TABLE_CANDIDATES) {
          if (isTableKnownMissing(client, table)) continue;
          // If renaming Site Code, update the existing row in place first (by UUID or original site_code)
          if (isRenamingCode) {
            const renamePayload = buildCloudPayload(cloudDataPrimary, code, table);
            const { id: _omitRenameId, ...renameUpdatePayload } = renamePayload;
            try {
              if (existingRowUuid) {
                const { data: uuidRenameData, error: uuidRenameErr } = await client
                  .from(table)
                  .update(renameUpdatePayload)
                  .eq('id', existingRowUuid)
                  .select('id, site_code');
                if (!uuidRenameErr && uuidRenameData && uuidRenameData.length > 0) {
                  cloudSaved = true;
                  confirmedRowId = uuidRenameData[0]?.id || confirmedRowId;
                  break clientLoop;
                }
                if (uuidRenameErr?.code === '23505') {
                  lastCloudError = {
                    code: '23505',
                    message: `كود الموقع الجديد (${code}) مستخدم بالفعل في قاعدة البيانات — يرجى اختيار كود آخر.`,
                  };
                  break clientLoop;
                }
                if (uuidRenameErr?.code === 'PGRST205') {
                  markTableMissing(client, table);
                  lastCloudError = uuidRenameErr;
                  continue;
                }
              }

              for (const origPhys of originalPhysicalCodes) {
                let renameQuery = client
                  .from(table)
                  .update(renameUpdatePayload)
                  .eq('site_code', origPhys);
                if (table === 'we_records') {
                  renameQuery = renameQuery.eq('data->>company', 'Orange');
                }
                const { data: origRenameData, error: origRenameErr } = await renameQuery.select('id, site_code');
                if (!origRenameErr && origRenameData && origRenameData.length > 0) {
                  cloudSaved = true;
                  confirmedRowId = origRenameData[0]?.id || confirmedRowId;
                  break clientLoop;
                }
                if (origRenameErr?.code === '23505') {
                  lastCloudError = {
                    code: '23505',
                    message: `كود الموقع الجديد (${code}) مستخدم بالفعل في قاعدة البيانات — يرجى اختيار كود آخر.`,
                  };
                  break clientLoop;
                }
                if (origRenameErr?.code === 'PGRST205') {
                  markTableMissing(client, table);
                  lastCloudError = origRenameErr;
                  break;
                }
              }
            } catch (err: any) {
              lastCloudError = err;
            }
          }

          // A. Try UPDATE by exact verified Supabase UUID first when editing an existing row
          let tableNotFound = false;
          if (existingRowUuid) {
            const primaryPayload = buildCloudPayload(cloudDataPrimary, code, table);
            const { id: _omitId, ...updateByUuidPayload } = primaryPayload;
            try {
              let uuidQuery = client
                .from(table)
                .update(updateByUuidPayload)
                .eq('id', existingRowUuid);
              if (table === 'we_records') {
                uuidQuery = uuidQuery.eq('data->>company', 'Orange');
              }
              const { data: uuidData, error: uuidErr } = await uuidQuery.select('id, site_code');
              if (!uuidErr && uuidData && uuidData.length > 0) {
                cloudSaved = true;
                confirmedRowId = uuidData[0]?.id || confirmedRowId;
                break clientLoop;
              }
              if (uuidErr?.code === 'PGRST205') {
                markTableMissing(client, table);
                lastCloudError = uuidErr;
                continue;
              }
              if (uuidErr) {
                lastCloudError = uuidErr;
              }
            } catch (err: any) {
              lastCloudError = err;
            }
          }

          for (const physicalCode of physicalCodesToTry) {
            const safePayload = buildCloudPayload(cloudDataPrimary, physicalCode, table);
            const { id: _omitId, ...updateOnlyPayload } = safePayload;
            try {
              // B. Direct UPDATE scoped to Orange so we never overwrite a WE/Vodafone row
              let updateQuery = client
                .from(table)
                .update(updateOnlyPayload)
                .eq('site_code', physicalCode);
              if (table === 'we_records') {
                updateQuery = updateQuery.eq('data->>company', 'Orange');
              }
              const { data: updateData, error: updateErr } = await updateQuery.select('id, site_code');

              if (!updateErr && updateData && updateData.length > 0) {
                cloudSaved = true;
                confirmedRowId = updateData[0]?.id || confirmedRowId;
                break clientLoop;
              }
              if (updateErr?.code === 'PGRST205') {
                markTableMissing(client, table);
                lastCloudError = updateErr;
                tableNotFound = true;
                break;
              }
              if (updateErr) {
                lastCloudError = updateErr;
              }
            } catch (err: any) {
              lastCloudError = err;
            }
          }

          if (tableNotFound) continue;

          // C. UPSERT new row ONLY when creating a new row without an existing Supabase UUID
          if (!existingRowUuid) {
            for (const physicalCode of physicalCodesToTry) {
              const safePayload = buildCloudPayload(cloudDataPrimary, physicalCode, table);
              try {
                const insertPayload: Record<string, any> = {
                  ...safePayload,
                  created_at: enriched._createdAt || now,
                };

                let { data: insertData, error: insertErr } = await client
                  .from(table)
                  .upsert([insertPayload], { onConflict: 'id' })
                  .select('id, site_code');

                // Retry with metadata-only payload if large inline Base64 caused a payload error
                if (insertErr && isInlineDataUrl && insertErr.code !== 'PGRST205' && insertErr.code !== '23505') {
                  const retryPayload = {
                    ...buildCloudPayload(cloudDataMetadataOnly, physicalCode, table),
                    created_at: enriched._createdAt || now,
                  };
                  const retryRes = await client
                    .from(table)
                    .upsert([retryPayload], { onConflict: 'id' })
                    .select('id, site_code');
                  insertData = retryRes.data;
                  insertErr = retryRes.error;
                }

                if (!insertErr && insertData && insertData.length > 0) {
                  cloudSaved = true;
                  confirmedRowId = insertData[0]?.id || confirmedRowId;
                  break clientLoop;
                }

                if (insertErr) {
                  if (isQuotaError(insertErr)) markClientQuotaRestricted(client, insertErr);
                  lastCloudError = insertErr;
                  if (insertErr.code === 'PGRST205') {
                    markTableMissing(client, table);
                    break;
                  }
                  if (insertErr.code === '23505') continue; // Try ORG-${code} next
                }
              } catch (err: any) {
                lastCloudError = err;
              }
            }
          }
        }
      }

      if (!cloudSaved) {
        // Strict rollback: never keep unpersisted optimistic data or log false activity
        saveStoredOrangeRecords(current);
        setOrangeRecords(current);
        console.error(`[Orange Supabase] Failed to persist site ${code}:`, lastCloudError);
        return {
          success: false,
          cloudSaved: false,
          error: formatSupabaseSaveError(
            lastCloudError || { message: 'لم تؤكد قاعدة البيانات حفظ السجل' },
            code
          ),
        };
      }

      // Sync confirmed UUID & session timestamp
      if (confirmedRowId && isUUID(confirmedRowId)) {
        const synced = updated.map((r) =>
          normalizeOrangeCodeKey(extractOrangeSiteCode(r)) === codeKey ? { ...r, _id: confirmedRowId } : r
        );
        saveStoredOrangeRecords(synced);
        setOrangeRecords(synced);
      }
      markSessionSynced('orange_records');

      logActivity({
        actionType: oldRec ? 'تعديل موقع' : 'إضافة موقع',
        module: 'Orange',
        siteCode: code,
        details: buildRecordDiffSummary(oldRec, enriched, docUrl ? `مرفق: ${enriched['المستند']}` : undefined),
      });

      return {
        success: true,
        cloudSaved: true,
        ...(confirmedRowId ? { id: confirmedRowId } : {}),
        message: `تم الحفظ في قاعدة بيانات Orange بنجاح (${code}) ✅`,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل حفظ بيانات الموقع' };
    }
  }, []);

  const deleteOrangeRecord = useCallback(async (code: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const norm = String(code ?? '').trim().toUpperCase();
      const targetCodes = new Set([norm, code]);
      if (norm.startsWith('ORG-')) targetCodes.add(norm.slice(4));
      if (norm.startsWith('ORANGE-')) targetCodes.add(norm.slice(7));

      const current = loadStoredOrangeRecords();
      const filtered = current.filter((r) => {
        const c = String(r[' Site code'] || r['Site code'] || r['site code'] || (r as any).HUBID || (r as any).hubid || (r as any).site_code || (r as any)._id || (r as any).id || '').trim().toUpperCase();
        return !targetCodes.has(c);
      });
      saveStoredOrangeRecords(filtered);
      setOrangeRecords(filtered);

      const targetList = Array.from(targetCodes);

      // Persist to authoritative Cloud Deleted Codes in Supabase for cross-device sync
      await addCloudDeletedCodes(targetList);

      logActivity({
        actionType: 'حذف موقع',
        module: 'Orange',
        siteCode: norm,
        details: `حذف موقع Orange (${norm})`,
      });

      // Delete from Supabase tables across active clients (Client 2 Fallback hosts active live dataset)
      for (const client of supabaseClients) {
        for (const table of ORANGE_TABLE_CANDIDATES) {
          try {
            await client.from(table).delete().in('site_code', targetList);
            await client.from(table).delete().in('site code', targetList);
            await client.from(table).delete().in('Site code', targetList);
            await client.from(table).delete().in('id', targetList);
          } catch (delErr) {
            console.error(`[Orange Supabase] Delete exception on table ${table}:`, delErr);
          }
        }
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل حذف الموقع' };
    }
  }, []);

  const deleteOrangeRecordsBulk = useCallback(async (codes: string[]): Promise<{ success: boolean; count?: number; error?: string }> => {
    try {
      if (!codes || codes.length === 0) return { success: true, count: 0 };
      const codeSet = new Set<string>();
      codes.forEach((c) => {
        const str = String(c || '').trim();
        if (!str) return;
        const upper = str.toUpperCase();
        codeSet.add(str);
        codeSet.add(upper);
        if (upper.startsWith('ORG-')) codeSet.add(upper.slice(4));
        if (upper.startsWith('ORANGE-')) codeSet.add(upper.slice(7));
      });

      const current = loadStoredOrangeRecords();
      const filtered = current.filter((r) => {
        const c = String(r[' Site code'] || r['Site code'] || r['site code'] || (r as any).HUBID || (r as any).hubid || (r as any).site_code || (r as any)._id || (r as any).id || '').trim().toUpperCase();
        return !codeSet.has(c);
      });
      saveStoredOrangeRecords(filtered);
      setOrangeRecords(filtered);

      // Batch delete from Supabase tables across active clients
      const codeArray = Array.from(codeSet);

      // Persist to authoritative Cloud Deleted Codes in Supabase for cross-device sync
      await addCloudDeletedCodes(codeArray);

      logActivity({
        actionType: 'حذف جماعي',
        module: 'Orange',
        siteCode: `${codes.length} مواقع`,
        details: `حذف جماعي لمواقع Orange (${codes.slice(0, 10).join(', ')}${codes.length > 10 ? '...' : ''})`,
      });

      for (const client of supabaseClients) {
        for (const table of ORANGE_TABLE_CANDIDATES) {
          try {
            await client.from(table).delete().in('site_code', codeArray);
            await client.from(table).delete().in('site code', codeArray);
            await client.from(table).delete().in('Site code', codeArray);
            await client.from(table).delete().in('id', codeArray);
          } catch (bulkErr) {
            console.error(`[Orange Supabase] Bulk delete exception on table ${table}:`, bulkErr);
          }
        }
      }

      if (typeof window !== 'undefined') {
        try {
          const k1 = 'ftts_deleted_site_codes_v3';
          const k2 = 'we_deleted_codes_cache';
          const raw1 = localStorage.getItem(k1);
          const set = new Set(raw1 ? JSON.parse(raw1) : []);
          codeArray.forEach((c) => set.add(c));
          const arr = Array.from(set);
          localStorage.setItem(k1, JSON.stringify(arr));
          localStorage.setItem(k2, JSON.stringify(arr));
        } catch { }
      }

      return { success: true, count: current.length - filtered.length };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل حذف مواقع Orange' };
    }
  }, []);

  const bulkImportOrangeRecords = useCallback(async (recordsToImport: OrangeRecord[]): Promise<{
    success: boolean;
    savedCount: number;
    insertedCount: number;
    updatedCount: number;
    failedCount: number;
    errors: string[];
    error?: string;
  }> => {
    try {
      const current = loadStoredOrangeRecords();
      const recordMap = new Map<string, OrangeRecord>();
      current.forEach((r) => {
        const c = String(r[' Site code'] || r['Site code'] || r['site code'] || '').trim().toUpperCase();
        if (c) recordMap.set(c, r);
      });

      const now = new Date().toISOString();
      let savedCount = 0;
      let insertedCount = 0;
      let updatedCount = 0;
      let failedCount = 0;
      const errors: string[] = [];

      for (const rec of recordsToImport) {
        const rawCode = rec[' Site code'] || rec['Site code'] || rec['site code'] || (rec as any).site_code;
        const code = String(rawCode || '').trim().toUpperCase();
        if (!code) continue;

        const isExisting = recordMap.has(code);
        const existing = recordMap.get(code);
        const finalRec: OrangeRecord = isExisting
          ? { ...existing, ...rec, _updatedAt: now }
          : { ...rec, _createdAt: now, _updatedAt: now };

        recordMap.set(code, finalRec);

        // Standardized Supabase payload matching database schema
        finalRec.company = 'Orange';
        const payload: any = {
          site_code: code,
          'site code': code,
          'Exc Sectores': finalRec['رئاسة قطاعات التنفيذ'] || finalRec['قطاع التنفيذ'] || '',
          'Sectores': finalRec['رئاسة قطاعات التنفيذ'] || finalRec['قطاع التنفيذ'] || '',
          'Exc sector': finalRec['قطاع التنفيذ'] || finalRec['رئاسة قطاعات التنفيذ'] || '',
          'Sectore': finalRec['رئاسة قطاعات التنفيذ'] || finalRec['قطاع التنفيذ'] || '',
          'Site Status': finalRec['التصنيف (مدني)'] || finalRec['التصنيف'] || 'جاري',
          data: finalRec,
          updated_at: now,
        };
        if (finalRec._id && isUUID(finalRec._id)) {
          payload.id = finalRec._id;
        }

        clientLoop: for (const client of supabaseClients) {
          for (const table of ORANGE_TABLE_CANDIDATES) {
            try {
              if (isExisting) {
                const { data: updateData, error: updateErr } = await client
                  .from(table)
                  .update(payload)
                  .eq('site_code', code)
                  .select();

                if (!updateErr && updateData && updateData.length > 0) {
                  break clientLoop;
                }
              }

              // Insert new record or if update found 0 rows
              const { data: insertData, error: insertErr } = await client
                .from(table)
                .insert([payload])
                .select();

              if (!insertErr && insertData && insertData.length > 0) {
                break clientLoop;
              }
            } catch (err: any) {
              console.warn(`[Orange Supabase] Error saving row ${code} to ${table}:`, err);
            }
          }
        }

        savedCount++;
        if (isExisting) {
          updatedCount++;
        } else {
          insertedCount++;
        }
      }

      const merged = Array.from(recordMap.values());
      saveStoredOrangeRecords(merged);
      setOrangeRecords(merged);

      return {
        success: savedCount > 0,
        savedCount,
        insertedCount,
        updatedCount,
        failedCount,
        errors,
      };
    } catch (err: any) {
      return {
        success: false,
        savedCount: 0,
        insertedCount: 0,
        updatedCount: 0,
        failedCount: 0,
        errors: [err?.message || 'فشل الاستيراد الجماعي'],
        error: err?.message || 'فشل الاستيراد الجماعي',
      };
    }
  }, []);

  // Convert Orange records to SiteRecord format
  const orangeSites = orangeRecords.map((r, i) => mapOrangeRecordToSiteRecord(r, i));

  return {
    orangeRecords,
    orangeSites,
    loading,
    error,
    refetchOrangeRecords,
    saveOrangeRecord,
    deleteOrangeRecord,
    deleteOrangeRecordsBulk,
    bulkImportOrangeRecords,
  };
}


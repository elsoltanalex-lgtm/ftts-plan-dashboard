// src/utils/localCloudSync.ts
// Detects unsynced offline/localStorage records across الإتاحة, WE, Vodafone, Orange, and التحول الرقمي
// and safely pushes them to live Supabase without overwriting newer local edits or uploading untouched Excel seed rows.

import { supabaseClients, isUUID } from '../lib/supabase';
import { ETAHA_RAW_RECORDS, type EtahaRecord } from '../data/etahaSites';
import { VODAFONE_RAW_RECORDS } from '../data/vodafoneSites';
import { ORANGE_RAW_RECORDS } from '../data/orangeSites';
import { TAHAWOL_RAW_RECORDS } from '../data/tahawolSites';
import { fetchCloudDeletedCodes, removeCloudDeletedCode, SYNC_DELETED_CODES_SITE_CODE } from './deletedSitesSync';
import { logActivity, getActiveActor } from './auditService';
import { normalizeSectorName } from './sectorPermissions';

export interface UnsyncedSummary {
  total: number;
  etaha: number;
  vodafone: number;
  orange: number;
  tahawol: number;
}

export interface LocalCloudSyncResult {
  success: boolean;
  pushedCount: number;
  failedCount: number;
  byModule: {
    etaha: number;
    vodafone: number;
    orange: number;
    tahawol: number;
  };
  errors: string[];
}

const ETAHA_STORAGE_KEY = 'availability_etaha_records_v7_368';
const VODAFONE_STORAGE_KEY = 'ftts_vodafone_records_v1';
const ORANGE_STORAGE_KEY = 'ftts_orange_records_v3';
const TAHAWOL_STORAGE_KEY = 'digital_transformation_records_v2_417';

const ETAHA_BASELINE_CODES = new Set(
  ETAHA_RAW_RECORDS.map((r) => String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '')).filter(Boolean)
);
const VODAFONE_BASELINE_CODES = new Set(
  VODAFONE_RAW_RECORDS.map((r) => String(r[' Site code'] || r['Site code'] || r['site code'] || r.site_code || '').trim().toUpperCase().replace(/^VDF-/, '')).filter(Boolean)
);
const ORANGE_BASELINE_CODES = new Set(
  ORANGE_RAW_RECORDS.map((r) => String(r[' Site code'] || r['Site code'] || r['site code'] || r.HUBID || '').trim().toUpperCase().replace(/^(ORG-|ORANGE-)/, '')).filter(Boolean)
);
const TAHAWOL_BASELINE_CODES = new Set(
  TAHAWOL_RAW_RECORDS.map((r) => String(r['الكود'] || r.code || '').trim().toUpperCase().replace(/^DT-/, '')).filter(Boolean)
);

function parseIsoMs(val?: string | null): number {
  if (!val) return 0;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function readLocalArray<T = any>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isLocalEtahaCandidateModified(r: any): boolean {
  if (!r || typeof r !== 'object') return false;
  const code = String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
  if (!code || code === SYNC_DELETED_CODES_SITE_CODE) return false;
  if (!ETAHA_BASELINE_CODES.has(code)) return true; // Brand-new local record
  return Boolean(r._updatedAt || r._lastModifiedAt || r._createdBy);
}

/**
 * Fetches a map of existing cloud updated_at timestamps for each module on live Supabase.
 */
async function fetchCloudTimestampMaps(): Promise<{
  etaha: Map<string, { id: string; updatedAtMs: number }>;
  vodafone: Map<string, { id: string; updatedAtMs: number }>;
  orange: Map<string, { id: string; updatedAtMs: number }>;
  tahawol: Map<string, { id: string; updatedAtMs: number }>;
}> {
  const etaha = new Map<string, { id: string; updatedAtMs: number }>();
  const vodafone = new Map<string, { id: string; updatedAtMs: number }>();
  const orange = new Map<string, { id: string; updatedAtMs: number }>();
  const tahawol = new Map<string, { id: string; updatedAtMs: number }>();

  const client = supabaseClients[0];
  if (!client) return { etaha, vodafone, orange, tahawol };

  // 1. Check dedicated tables if they exist (ignoring PGRST205)
  const dedicatedChecks: Array<{
    table: string;
    map: Map<string, { id: string; updatedAtMs: number }>;
    codeCol: string;
    prefixRe: RegExp;
  }> = [
    { table: 'etaha_records', map: etaha, codeCol: 'code', prefixRe: /^ETAH-/i },
    { table: 'vodafone_records', map: vodafone, codeCol: 'site_code', prefixRe: /^VDF-/i },
    { table: 'orange_records', map: orange, codeCol: 'site_code', prefixRe: /^(ORG-|ORANGE-)/i },
    { table: 'tahawol_records', map: tahawol, codeCol: 'code', prefixRe: /^DT-/i },
  ];

  await Promise.all(
    dedicatedChecks.map(async ({ table, map, codeCol, prefixRe }) => {
      try {
        const { data, error } = await client.from(table).select(`id, ${codeCol}, updated_at`).limit(5000);
        if (!error && Array.isArray(data)) {
          data.forEach((row: any) => {
            const c = String(row[codeCol] || '').trim().toUpperCase().replace(prefixRe, '');
            if (c) {
              map.set(c, { id: String(row.id || ''), updatedAtMs: parseIsoMs(row.updated_at) });
            }
          });
        }
      } catch { }
    })
  );

  // 2. Check live `we_records` for Availability, Vodafone, Orange, and Tahawol rows
  try {
    const { data, error } = await client
      .from('we_records')
      .select('id, site_code, updated_at, data')
      .limit(5000);
    if (!error && Array.isArray(data)) {
      data.forEach((row: any) => {
        const comp = String(row?.data?.company || '').trim();
        const sc = String(row.site_code || '').trim().toUpperCase();
        const updatedAtMs = parseIsoMs(row.updated_at || row?.data?._updatedAt);
        const entry = { id: String(row.id || ''), updatedAtMs };
        if (comp === 'Availability' || sc.startsWith('ETAH-')) {
          const c = sc.replace(/^ETAH-/, '');
          if (c && (!etaha.has(c) || updatedAtMs > (etaha.get(c)?.updatedAtMs || 0))) {
            etaha.set(c, entry);
          }
        } else if (comp === 'Vodafone') {
          const c = sc.replace(/^VDF-/, '');
          if (c && (!vodafone.has(c) || updatedAtMs > (vodafone.get(c)?.updatedAtMs || 0))) {
            vodafone.set(c, entry);
          }
        } else if (comp === 'Orange') {
          const c = sc.replace(/^(ORG-|ORANGE-)/, '');
          if (c && (!orange.has(c) || updatedAtMs > (orange.get(c)?.updatedAtMs || 0))) {
            orange.set(c, entry);
          }
        } else if (comp === 'DigitalTransformation' || sc.startsWith('DT-')) {
          const c = sc.replace(/^DT-/, '');
          if (c && (!tahawol.has(c) || updatedAtMs > (tahawol.get(c)?.updatedAtMs || 0))) {
            tahawol.set(c, entry);
          }
        }
      });
    }
  } catch { }

  return { etaha, vodafone, orange, tahawol };
}

/**
 * Counts how many locally added/edited records in localStorage are NOT yet persisted in live Supabase.
 */
export async function detectUnsyncedLocalRecords(): Promise<{
  summary: UnsyncedSummary;
  etahaRecords: EtahaRecord[];
  vodafoneRecords: any[];
  orangeRecords: any[];
  tahawolRecords: any[];
}> {
  const deletedCodes = await fetchCloudDeletedCodes();
  const cloudMaps = await fetchCloudTimestampMaps();

  const unsyncedEtaha: EtahaRecord[] = [];
  readLocalArray<EtahaRecord>(ETAHA_STORAGE_KEY).forEach((r) => {
    if (!isLocalEtahaCandidateModified(r)) return;
    const code = String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
    if (!code || deletedCodes.has(code) || deletedCodes.has(`ETAH-${code}`)) return;
    const cloud = cloudMaps.etaha.get(code);
    const localMs = Math.max(parseIsoMs(r._updatedAt), parseIsoMs((r as any)._lastModifiedAt));
    // Unsynced if not in cloud yet, OR local edit is strictly newer by > 2s
    if (!cloud || (localMs > 0 && localMs > cloud.updatedAtMs + 2000)) {
      unsyncedEtaha.push(r);
    }
  });

  const unsyncedVodafone: any[] = [];
  readLocalArray<any>(VODAFONE_STORAGE_KEY).forEach((r) => {
    const code = String(r[' Site code'] || r['Site code'] || r['site code'] || r.site_code || '').trim().toUpperCase().replace(/^VDF-/, '');
    if (!code || deletedCodes.has(code) || deletedCodes.has(`VDF-${code}`)) return;
    const isModified = !VODAFONE_BASELINE_CODES.has(code) || Boolean(r._lastModifiedAt || (r._updatedAt && !String(r._createdBy || '').includes('bulk-excel-import')));
    if (!isModified) return;
    const cloud = cloudMaps.vodafone.get(code);
    const localMs = Math.max(parseIsoMs(r._updatedAt), parseIsoMs(r._lastModifiedAt));
    if (!cloud || (localMs > 0 && localMs > cloud.updatedAtMs + 2000)) {
      unsyncedVodafone.push(r);
    }
  });

  const unsyncedOrange: any[] = [];
  readLocalArray<any>(ORANGE_STORAGE_KEY).forEach((r) => {
    const code = String(r[' Site code'] || r['Site code'] || r['site code'] || r.HUBID || '').trim().toUpperCase().replace(/^(ORG-|ORANGE-)/, '');
    if (!code || deletedCodes.has(code) || deletedCodes.has(`ORG-${code}`)) return;
    const isModified = !ORANGE_BASELINE_CODES.has(code) || Boolean(r._lastModifiedAt || (r._updatedAt && !String(r._createdBy || '').includes('bulk-excel-import')));
    if (!isModified) return;
    const cloud = cloudMaps.orange.get(code);
    const localMs = Math.max(parseIsoMs(r._updatedAt), parseIsoMs(r._lastModifiedAt));
    if (!cloud || (localMs > 0 && localMs > cloud.updatedAtMs + 2000)) {
      unsyncedOrange.push(r);
    }
  });

  const unsyncedTahawol: any[] = [];
  readLocalArray<any>(TAHAWOL_STORAGE_KEY).forEach((r) => {
    const code = String(r['الكود'] || r.code || '').trim().toUpperCase().replace(/^DT-/, '');
    if (!code || deletedCodes.has(code) || deletedCodes.has(`DT-${code}`)) return;
    const isModified = !TAHAWOL_BASELINE_CODES.has(code) || Boolean(r._updatedAt || r._lastModifiedAt);
    if (!isModified) return;
    const cloud = cloudMaps.tahawol.get(code);
    const localMs = Math.max(parseIsoMs(r._updatedAt), parseIsoMs(r._lastModifiedAt));
    if (!cloud || (localMs > 0 && localMs > cloud.updatedAtMs + 2000)) {
      unsyncedTahawol.push(r);
    }
  });

  const summary: UnsyncedSummary = {
    total: unsyncedEtaha.length + unsyncedVodafone.length + unsyncedOrange.length + unsyncedTahawol.length,
    etaha: unsyncedEtaha.length,
    vodafone: unsyncedVodafone.length,
    orange: unsyncedOrange.length,
    tahawol: unsyncedTahawol.length,
  };

  return {
    summary,
    etahaRecords: unsyncedEtaha,
    vodafoneRecords: unsyncedVodafone,
    orangeRecords: unsyncedOrange,
    tahawolRecords: unsyncedTahawol,
  };
}

/**
 * Pushes a single Etaha record directly to Supabase (`etaha_records` if present, else `we_records` with ETAH- prefix).
 */
export async function pushSingleEtahaRecordToCloud(rec: EtahaRecord): Promise<{ ok: boolean; error?: string }> {
  const code = String(rec.Code || rec.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
  if (!code) return { ok: false, error: 'كود غير صالح' };

  const now = new Date().toISOString();
  const actor = getActiveActor();
  const recordUuid =
    rec._id && isUUID(rec._id)
      ? rec._id
      : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : undefined;

  const enriched: any = {
    ...rec,
    ...(recordUuid ? { _id: recordUuid } : {}),
    company: 'Availability',
    Code: code,
    code,
    _updatedAt: rec._updatedAt || now,
    _lastModifiedBy: (rec as any)._lastModifiedBy || actor.displayName,
    _lastModifiedAt: (rec as any)._lastModifiedAt || now,
  };

  await removeCloudDeletedCode(code);
  await removeCloudDeletedCode(`ETAH-${code}`);

  const physicalCode = `ETAH-${code}`;
  let lastErr: any = null;

  for (const client of supabaseClients) {
    for (const table of ['etaha_records', 'we_records'] as const) {
      try {
        const payload: Record<string, any> =
          table === 'we_records'
            ? {
                ...(recordUuid ? { id: recordUuid } : {}),
                site_code: physicalCode,
                'site code': physicalCode,
                'Exc Sectores': enriched['قطاع التنفيذ'] || enriched['القطاعات'] || '',
                'Sectores': enriched['القطاعات'] || enriched['قطاع التنفيذ'] || '',
                'Exc sector': enriched['قطاع التنفيذ'] || '',
                'Sectore': enriched['القطاعات'] || '',
                'Site Status': enriched['التصنيف'] || enriched['موقف التسليم'] || 'جاري العمل',
                data: enriched,
                updated_at: enriched._updatedAt,
              }
            : {
                ...(recordUuid ? { id: recordUuid } : {}),
                code,
                client_name: String(enriched['اسم العميل'] || enriched['الجهة'] || '').trim() || null,
                sector: String(enriched['القطاعات'] || enriched['قطاع التنفيذ'] || '').trim() || null,
                execution_sector: String(enriched['قطاع التنفيذ'] || '').trim() || null,
                governorate: String(enriched['المحافظة'] || enriched['المحافظه'] || '').trim() || null,
                central: String(enriched['سنترال الربط'] || '').trim() || null,
                status: String(enriched['التصنيف'] || '').trim() || 'جاري العمل',
                delivery_status: String(enriched['موقف التسليم'] || '').trim() || 'لم يتم',
                data: enriched,
                updated_at: enriched._updatedAt,
              };

        // Try update first
        const uq =
          table === 'we_records'
            ? client.from(table).update(payload).eq('site_code', physicalCode).eq('data->>company', 'Availability')
            : client.from(table).update(payload).eq('code', code);
        const { data: uData, error: uErr } = await uq.select('id');
        if (!uErr && uData && uData.length > 0) return { ok: true };
        if (uErr?.code === 'PGRST205') continue;

        // Otherwise upsert on id
        const { data: iData, error: iErr } = await client
          .from(table)
          .upsert([{ ...payload, created_at: enriched._createdAt || now }], { onConflict: 'id' })
          .select('id');
        if (!iErr && iData && iData.length > 0) return { ok: true };
        if (iErr) lastErr = iErr;
      } catch (e: any) {
        lastErr = e;
      }
    }
  }
  return { ok: false, error: lastErr?.message || 'فشل الرفع للسحابة' };
}

async function pushOperatorOrTahawolRecord(
  module: 'Vodafone' | 'Orange' | 'التحول الرقمي',
  rec: any
): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString();
  const rawCode =
    module === 'التحول الرقمي'
      ? rec['الكود'] || rec.code
      : rec[' Site code'] || rec['Site code'] || rec['site code'] || rec.site_code || rec.HUBID;
  const code = String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/^(VDF-|ORG-|ORANGE-|DT-)/i, '');
  if (!code) return { ok: false, error: 'كود غير صالح' };

  const recordUuid =
    rec._id && isUUID(rec._id)
      ? rec._id
      : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : undefined;

  const company = module === 'التحول الرقمي' ? 'DigitalTransformation' : module;
  const prefix = module === 'Vodafone' ? 'VDF-' : module === 'Orange' ? 'ORG-' : 'DT-';
  const canonSec = normalizeSectorName(rec['رئاسة قطاعات التنفيذ'] || rec['قطاع التنفيذ'] || '');
  const enriched = {
    ...rec,
    ...(recordUuid ? { _id: recordUuid } : {}),
    company,
    _updatedAt: rec._updatedAt || now,
  };

  const client = supabaseClients[0];
  if (!client) return { ok: false, error: 'لا يوجد اتصال بقاعدة البيانات' };

  const physicalCodes = module === 'التحول الرقمي' ? [`${prefix}${code}`] : [code, `${prefix}${code}`];
  let lastErr: any = null;
  for (const phys of physicalCodes) {
    try {
      const payload: Record<string, any> = {
        ...(recordUuid ? { id: recordUuid } : {}),
        site_code: phys,
        'site code': phys,
        'Exc Sectores': canonSec || '',
        'Sectores': canonSec || '',
        'Exc sector': canonSec || '',
        'Sectore': canonSec || '',
        'Site Status': String(rec['التصنيف'] || rec['التصنيف النهائي'] || 'جاري العمل'),
        data: enriched,
        updated_at: enriched._updatedAt,
      };
      const { data: uData, error: uErr } = await client
        .from('we_records')
        .update(payload)
        .eq('site_code', phys)
        .eq('data->>company', company)
        .select('id');
      if (!uErr && uData && uData.length > 0) return { ok: true };

      const { data: iData, error: iErr } = await client
        .from('we_records')
        .upsert([{ ...payload, created_at: rec._createdAt || now }], { onConflict: 'id' })
        .select('id');
      if (!iErr && iData && iData.length > 0) return { ok: true };
      if (iErr) {
        lastErr = iErr;
        if (iErr.code === '23505') continue;
      }
    } catch (e: any) {
      lastErr = e;
    }
  }
  return { ok: false, error: lastErr?.message || 'فشل الرفع للسحابة' };
}

/**
 * Pushes ALL unsynced localStorage records across الإتاحة, Vodafone, Orange, and التحول الرقمي
 * up to live Supabase, logging each recovered record in `activity_logs` under the active user.
 */
export async function syncAllLocalCachesToCloud(): Promise<LocalCloudSyncResult> {
  const detected = await detectUnsyncedLocalRecords();
  const byModule = { etaha: 0, vodafone: 0, orange: 0, tahawol: 0 };
  const errors: string[] = [];
  let pushedCount = 0;
  let failedCount = 0;

  for (const rec of detected.etahaRecords) {
    const code = String(rec.Code || rec.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
    const res = await pushSingleEtahaRecordToCloud(rec);
    if (res.ok) {
      pushedCount++;
      byModule.etaha++;
      logActivity({
        actionType: 'تعديل موقع',
        module: 'الإتاحة',
        siteCode: code,
        details: `مزامنة تلقائية/يدوية من الكاش المحلي للسحابة (${rec['اسم العميل'] || code})`,
      });
    } else {
      failedCount++;
      errors.push(`إتاحة ${code}: ${res.error}`);
    }
  }

  for (const rec of detected.vodafoneRecords) {
    const code = String(rec['Site code'] || rec.site_code || '').trim().toUpperCase();
    const res = await pushOperatorOrTahawolRecord('Vodafone', rec);
    if (res.ok) {
      pushedCount++;
      byModule.vodafone++;
      logActivity({
        actionType: 'تعديل موقع',
        module: 'Vodafone',
        siteCode: code,
        details: `مزامنة من الكاش المحلي للسحابة`,
      });
    } else {
      failedCount++;
      errors.push(`Vodafone ${code}: ${res.error}`);
    }
  }

  for (const rec of detected.orangeRecords) {
    const code = String(rec['Site code'] || rec.site_code || rec.HUBID || '').trim().toUpperCase();
    const res = await pushOperatorOrTahawolRecord('Orange', rec);
    if (res.ok) {
      pushedCount++;
      byModule.orange++;
      logActivity({
        actionType: 'تعديل موقع',
        module: 'Orange',
        siteCode: code,
        details: `مزامنة من الكاش المحلي للسحابة`,
      });
    } else {
      failedCount++;
      errors.push(`Orange ${code}: ${res.error}`);
    }
  }

  for (const rec of detected.tahawolRecords) {
    const code = String(rec['الكود'] || rec.code || '').trim().toUpperCase();
    const res = await pushOperatorOrTahawolRecord('التحول الرقمي', rec);
    if (res.ok) {
      pushedCount++;
      byModule.tahawol++;
      logActivity({
        actionType: 'تعديل موقع',
        module: 'التحول الرقمي',
        siteCode: code,
        details: `مزامنة من الكاش المحلي للسحابة`,
      });
    } else {
      failedCount++;
      errors.push(`التحول الرقمي ${code}: ${res.error}`);
    }
  }

  return {
    success: failedCount === 0,
    pushedCount,
    failedCount,
    byModule,
    errors,
  };
}

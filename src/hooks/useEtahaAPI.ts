// src/hooks/useEtahaAPI.ts
// Live state & persistence API hook for Availability / Etaha project dataset

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { BG_SYNC_COOLDOWN_MS, createDebouncedSync, hasFreshSessionSync, markSessionSynced } from '../utils/egressCache';
import type { SiteRecord } from '../types/dashboard';
import { ETAHA_RAW_RECORDS, type EtahaRecord } from '../data/etahaSites';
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
import { parseToDateInputValue } from '../utils/filterUtils';
import { isSpecialTargetRecord } from '../utils/specialTarget';
import {
  normalizeEtahaInternalPath,
  normalizeEtahaDeliveryStatus,
} from '../utils/etahaMetrics';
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
import { formatSupabaseSaveError } from '../utils/siteValidation';

const STORAGE_KEY = 'availability_etaha_records_v7_368';
const ETAHA_TABLE_CANDIDATES = ['etaha_records', 'etaha', 'availability', 'we_records'] as const;

let inMemoryEtahaRecords: EtahaRecord[] = [];

function normalizeEtahaRecordFields(r: EtahaRecord): EtahaRecord {
  const rowData = (r as any).data && typeof (r as any).data === 'object' ? (r as any).data : {};
  const merged: any = { ...r, ...rowData };
  const rawInt = merged['المسار الداخلي'] || merged['المسار الداخلى'] || merged['المسار_الداخلي'] || merged['المسار_الداخلى'] || merged.internalPath || '';
  const normInt = normalizeEtahaInternalPath(rawInt);
  const rawDel = merged['موقف التسليم'] || merged['موقف_التسليم'] || merged.deliveryStatus || '';
  const normDel = normalizeEtahaDeliveryStatus(rawDel);
  let rawExt = String(merged['المسار الخارجي'] || merged['المسار_الخارجي'] || merged.externalPath || '').trim();
  if (rawExt === 'تعذر' || rawExt === 'متعذرات' || rawExt === 'متعذر') rawExt = 'متعذر';
  let rawCls = String(merged['التصنيف'] || merged.classification || '').trim();
  if (rawCls === 'تعذر' || rawCls === 'متعذرات' || rawCls === 'متعذر') rawCls = 'متعذر';

  const result: EtahaRecord = { ...merged };
  if (normInt) {
    result['المسار الداخلي'] = normInt;
    result['المسار الداخلى'] = normInt;
    result.internalPath = normInt;
  }
  if (normDel) {
    result['موقف التسليم'] = normDel;
    result.deliveryStatus = normDel;
  }
  if (rawExt) {
    result['المسار الخارجي'] = rawExt;
    result.externalPath = rawExt;
  }
  if (rawCls) {
    result['التصنيف'] = rawCls;
    result.classification = rawCls;
  }
  return result;
}

export function loadStoredEtahaRecords(): EtahaRecord[] {
  if (inMemoryEtahaRecords.length > 0) return inMemoryEtahaRecords;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        inMemoryEtahaRecords = parsed.map(normalizeEtahaRecordFields);
        return inMemoryEtahaRecords;
      }
    }
  } catch {
    // fallback
  }
  inMemoryEtahaRecords = ETAHA_RAW_RECORDS.map(normalizeEtahaRecordFields);
  return inMemoryEtahaRecords;
}

export function saveStoredEtahaRecords(records: EtahaRecord[]): void {
  inMemoryEtahaRecords = records;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // storage limit fallback
  }
}

export function mapEtahaRecordToSiteRecord(r: EtahaRecord, index = 0): SiteRecord {
  const rowData = (r as any).data && typeof (r as any).data === 'object' ? (r as any).data : {};
  const d: any = { ...r, ...rowData };

  const siteCode = String(d.Code || d.code || `ETAH-${index + 1}`).trim();
  const clientName = String(d['اسم العميل'] || d.clientName || '').trim();
  const branchName = String(d['اسم الفرع'] || d.branchName || '').trim();
  const address = String(d['العنوان'] || d.address || '').trim();
  let rawStatus = String(d['التصنيف'] || d.classification || '').trim();
  if (rawStatus === 'تعذر' || rawStatus === 'متعذرات' || rawStatus === 'متعذر') {
    rawStatus = 'متعذر';
  }
  const internalPath = normalizeEtahaInternalPath(
    String(d['المسار الداخلي'] || d['المسار الداخلى'] || d['المسار_الداخلى'] || d['المسار_الداخلي'] || d.internalPath || '').trim()
  );
  let externalPath = String(d['المسار الخارجي'] || d['المسار_الخارجي'] || d.externalPath || '').trim();
  if (externalPath === 'تعذر' || externalPath === 'متعذرات' || externalPath === 'متعذر') {
    externalPath = 'متعذر';
  }
  const deliveryStatus = normalizeEtahaDeliveryStatus(
    String(d['موقف التسليم'] || d['موقف_التسليم'] || d.deliveryStatus || '').trim()
  );
  if (internalPath) {
    d['المسار الداخلي'] = internalPath;
    d['المسار الداخلى'] = internalPath;
    d.internalPath = internalPath;
  }
  if (deliveryStatus) {
    d['موقف التسليم'] = deliveryStatus;
    d.deliveryStatus = deliveryStatus;
  }
  const splicingStatus = String(d['موقف اللحامات'] || d['موقف_اللحامات'] || d.splicingStatus || '').trim();
  const rawDelDate = String(d['تاريخ التسليم '] || d['تاريخ التسليم'] || d.deliveryDate || d.delivery_date || d['تاريخ_التسليم'] || '').trim();
  const deliveryDate = parseToDateInputValue(rawDelDate);

  let status = 'جاري المعاينة';
  let executionCategory: 'Completed' | 'In Progress' | 'Blocked / On Hold' | 'Planned' = 'In Progress';
  let progressPercent = 25;

  if (
    deliveryStatus === 'تم التسليم' ||
    deliveryStatus.includes('تم التسليم') ||
    rawStatus === 'تم الانتهاء والتسليم' ||
    rawStatus === 'تم التسليم' ||
    rawStatus.includes('تسليم') ||
    Boolean(deliveryDate)
  ) {
    status = 'تم التسليم';
    executionCategory = 'Completed';
    progressPercent = 100;
  } else if (
    (internalPath === 'تم الانتهاء' || internalPath === 'تم الانتهاء بالكامل') &&
    externalPath === 'تم الانتهاء'
  ) {
    status = 'تم الانتهاء';
    executionCategory = 'Completed';
    progressPercent = 95;
  } else if (rawStatus.includes('تم خارجي') || rawStatus.includes('متوقف علي العميل')) {
    status = 'تم الانتهاء';
    executionCategory = 'Completed';
    progressPercent = 85;
  } else if (rawStatus.includes('تصاريح')) {
    status = 'جاري تصاريح';
    executionCategory = 'In Progress';
    progressPercent = 40;
  } else if (rawStatus.includes('معوق')) {
    status = 'معوقات';
    executionCategory = 'Blocked / On Hold';
    progressPercent = 30;
  } else if (rawStatus.includes('تعذر') || rawStatus.includes('متعذر')) {
    status = 'متعذر';
    executionCategory = 'Blocked / On Hold';
    progressPercent = 15;
  } else if (rawStatus.includes('مدن') || rawStatus.includes('جاري خارجي') || rawStatus.includes('تنفيذ')) {
    status = 'جاري مدني';
    executionCategory = 'In Progress';
    progressPercent = 60;
  } else if (rawStatus.includes('كهرب')) {
    status = 'جاري كهربي';
    executionCategory = 'In Progress';
    progressPercent = 75;
  } else if (rawStatus.includes('معاين') || rawStatus.includes('منتظر')) {
    status = 'جاري المعاينة';
    executionCategory = 'Planned';
    progressPercent = 20;
  }

  // Drive Etaha sector strictly from قطاع التنفيذ in Excel dataset
  const rawExecSector = String(d['قطاع التنفيذ'] || d.executionSector || '').replace(/\s+/g, ' ').trim();
  const rawAltSector = String(d['القطاعات'] || d.sector || '').replace(/\s+/g, ' ').trim();
  const sector = rawExecSector || rawAltSector || 'قطاع غير محدد';

  const generalAdmin = String(d['الادارة العامة المنفذة'] || d['الادارة العامة لتنفيذ الشبكات'] || 'الإدارة العامة لتنفيذ الشبكات').replace(/\s+/g, ' ').trim();
  const competentAdmin = String(d['ادارة التنفيذ'] || d['إدارة التنفيذ المختصة'] || rawExecSector || 'إدارة التنفيذ المختصة').replace(/\s+/g, ' ').trim();
  const governorate = String(d['المحافظة'] || d['المحافظه'] || d.governorate || '').trim();
  const central = String(d['سنترال الربط'] || d.central || governorate || 'سنترال رئيسي').trim();

  let clientCategory = 'المؤسسات والشركات';
  if (clientName.includes('بنك') || clientName.includes('مصرف') || clientName.includes('CIB') || clientName.includes('QNB')) {
    clientCategory = 'البنوك والقطاع المصرفي';
  } else if (clientName.includes('تعليم') || clientName.includes('مدرسة') || clientName.includes('جامعة') || clientName.includes('أزهر')) {
    clientCategory = 'التربية والتعليم والجامعات';
  } else if (clientName.includes('صحة') || clientName.includes('إسعاف') || clientName.includes('مستشفى') || clientName.includes('بلازما')) {
    clientCategory = 'الصحة والمستشفيات';
  } else if (clientName.includes('كهرباء') || clientName.includes('مياه') || clientName.includes('بترول') || clientName.includes('غاز')) {
    clientCategory = 'المرافق والبنية التحتية';
  } else if (clientName.includes('ضرائب') || clientName.includes('جمارك') || clientName.includes('شرطة') || clientName.includes('داخلية')) {
    clientCategory = 'الجهات والوزارات الحكومية';
  }

  const obstacleReason = String(
    d['سبب المعوق او التعذر'] ||
    d['تصنيف سبب المسار الخارجي'] ||
    d.external_reason_category ||
    d['ملحوظه في حاله عدم الانتهاء'] ||
    d.obstacleReason ||
    'لا يوجد تعذر'
  ).trim();
  const expectedDate = d['تاريخ الانتهاء'] || d.expectedDate || '2026-12-31';
  const rawResponsibility = String(d['مسئوليه التنفيذ'] || d['مسؤولية التنفيذ'] || d.responsibility || d.executionResponsibility || 'التنفيذ').replace(/\s+/g, ' ').trim();

  return {
    id: `ETAH-${siteCode}`,
    siteCode,
    siteName: `${clientName} - ${branchName && branchName !== '0' ? branchName : (address || siteCode)}`,
    company: clientCategory,
    status,
    executionCategory,
    linksCount: 1,
    sector,
    generalAdmin,
    competentAdmin,
    executionSector: rawExecSector || sector,
    subSector: competentAdmin,
    governorate,
    central,
    civilContractor: rawResponsibility,
    responsibility: rawResponsibility,
    executionResponsibility: rawResponsibility,
    classification: rawStatus || 'إتاحة',
    obstacleReason,
    obstacleType: rawStatus.includes('معوق') ? 'معوقات' : (rawStatus.includes('تعذر') || rawStatus === 'متعذر') ? 'متعذر' : '',
    deliveryArea: deliveryStatus || '',
    expectedDate,
    progressPercent,
    documentUrl: String(d.stalledProofUrl || d.stalled_proof_url || d.documentUrl || d.attachmentUrl || '').trim(),
    attachmentUrl: String(d.attachmentUrl || d.documentUrl || d.stalledProofUrl || d.stalled_proof_url || '').trim(),
    documentName: String(d.stalledProofName || d.stalled_proof_name || d['المستند'] || d['مستند الإثبات'] || d.documentName || '').trim(),
    notes: [d['ملحوظه في حاله عدم الانتهاء'], d['اسم ورقم تليفون مدير الادارة'], d.notes].filter(Boolean).join(' | '),
    externalPath,
    internalPath,
    splicingStatus,
    deliveryStatus,
    deliveryDate,
    createdAt: String(d._createdAt || d.created_at || '').trim() || undefined,
    updatedAt: String(d._lastModifiedAt || d._updatedAt || d.updated_at || '').trim() || undefined,
    excelStatus: rawStatus || 'إتاحة',
    paymentAndStartDate: parseToDateInputValue(
      d['تاريخ السداد والبدء في التنفيذ'] ||
      d['تاريخ السداد و البدء فى التنفيذ'] ||
      d.paymentAndStartDate ||
      d.payment_and_start_date
    ),
    specialTarget: isSpecialTargetRecord(d),
    special_target: isSpecialTargetRecord(d),
    rawRecord: d,
  };
}

export async function persistEtahaRecord(
  record: EtahaRecord,
  onSyncState?: (next: EtahaRecord[]) => void
): Promise<{ success: boolean; cloudSaved?: boolean; message?: string; error?: string; record?: EtahaRecord }> {
  try {
    const code = String(record.Code || record.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
    if (!code) return { success: false, error: 'يرجى إدخال كود المشروع قبل الحفظ (Code)' };

    const current = loadStoredEtahaRecords();
    const idx = current.findIndex(
      (r) => String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '') === code
    );
    const oldRec = idx >= 0 ? current[idx] : null;
    let updated: EtahaRecord[];

    const now = new Date().toISOString();
    const intVal = normalizeEtahaInternalPath(String(record['المسار الداخلي'] || record['المسار الداخلى'] || record.internalPath || '').trim());
    let extVal = String(record['المسار الخارجي'] || record.externalPath || '').trim();
    if (extVal === 'تعذر' || extVal === 'متعذرات' || extVal === 'متعذر') {
      extVal = 'متعذر';
    }
    const spliceVal = String(record['موقف اللحامات'] || record.splicingStatus || '').trim();
    const delVal = normalizeEtahaDeliveryStatus(String(record['موقف التسليم'] || record.deliveryStatus || '').trim());
    let clsVal = String(record['التصنيف'] || record.classification || '').trim();
    if (clsVal === 'تعذر' || clsVal === 'متعذرات' || clsVal === 'متعذر' || clsVal.includes('تعذر')) {
      clsVal = 'متعذر';
    }
    const rawDelDate = String(
      record['تاريخ التسليم'] ||
      record['تاريخ التسليم '] ||
      record['تاريخ_التسليم'] ||
      record.deliveryDate ||
      record.delivery_date ||
      ''
    ).trim();
    const delDate = rawDelDate ? parseToDateInputValue(rawDelDate) || rawDelDate : '';

    const recordUuid =
      (record._id && isUUID(record._id) ? record._id : null) ||
      (oldRec?._id && isUUID(oldRec._id) ? oldRec._id : null) ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : undefined);

    const actor = getActiveActor();
    const enriched: EtahaRecord = {
      ...record,
      ...(recordUuid ? { _id: recordUuid } : {}),
      company: 'Availability',
      Code: code,
      code,
      _createdAt: oldRec?._createdAt || record._createdAt || now,
      _updatedAt: now,
      _lastModifiedBy: actor.displayName,
      _lastModifiedAt: now,
    };

    if (intVal) {
      enriched['المسار الداخلي'] = intVal;
      enriched['المسار الداخلى'] = intVal;
      enriched.internalPath = intVal;
    }
    if (extVal) {
      enriched['المسار الخارجي'] = extVal;
      enriched.externalPath = extVal;
    }
    if (spliceVal) {
      enriched['موقف اللحامات'] = spliceVal;
      enriched.splicingStatus = spliceVal;
    }
    if (delVal) {
      enriched['موقف التسليم'] = delVal;
      enriched.deliveryStatus = delVal;
    }
    if (clsVal) {
      enriched['التصنيف'] = clsVal;
      enriched.classification = clsVal;
    }
    if (delDate) {
      enriched['تاريخ التسليم'] = delDate;
      enriched['تاريخ التسليم '] = delDate;
      enriched['تاريخ_التسليم'] = delDate;
      enriched.deliveryDate = delDate;
      enriched.delivery_date = delDate;
      if ('تاريخ التسليم للمنطقة' in enriched) {
        enriched['تاريخ التسليم للمنطقة'] = delDate;
      }
    } else {
      // Leave manual delivery date blank so charts cleanly fall back to system entry/record timestamp
      enriched['تاريخ التسليم'] = '';
      enriched['تاريخ التسليم '] = '';
      enriched['تاريخ_التسليم'] = '';
      enriched.deliveryDate = '';
      enriched.delivery_date = '';
      if ('تاريخ التسليم للمنطقة' in enriched) {
        enriched['تاريخ التسليم للمنطقة'] = '';
      }
    }

    // 1. Purge any deleted-code variants before saving
    await removeCloudDeletedCode(code);
    await removeCloudDeletedCode(`ETAH-${code}`);

    // 2. Optimistic local update (will roll back strictly if Supabase rejects write)
    if (idx >= 0) {
      updated = [...current];
      updated[idx] = { ...updated[idx], ...enriched };
    } else {
      updated = [enriched, ...current];
    }
    saveStoredEtahaRecords(updated);
    onSyncState?.(updated);

    const toSafeText = (v: any): string => String(v ?? '').trim();

    const physicalEtahaCode = `ETAH-${code}`;
    const buildCloudPayload = (table: string): Record<string, any> => {
      if (table === 'we_records') {
        const p: Record<string, any> = {
          site_code: physicalEtahaCode,
          'site code': physicalEtahaCode,
          'Exc Sectores': enriched['قطاع التنفيذ'] || enriched['القطاعات'] || '',
          'Sectores': enriched['القطاعات'] || enriched['قطاع التنفيذ'] || '',
          'Exc sector': enriched['قطاع التنفيذ'] || '',
          'Sectore': enriched['القطاعات'] || '',
          'Site Status': clsVal || delVal || 'جاري العمل',
          data: enriched,
          updated_at: now,
        };
        if (recordUuid) p.id = recordUuid;
        return p;
      }

      // Dedicated `etaha_records` schema (DEFAULT '' text columns to prevent 23502 NOT NULL errors)
      const clientNameVal = toSafeText(enriched['اسم العميل'] || enriched['الجهة']);
      const branchNameVal = toSafeText(enriched['اسم الفرع']);
      const addressVal = toSafeText(enriched['العنوان']);
      const govVal = toSafeText(enriched['المحافظة'] || enriched['المحافظه']);
      const centralVal = toSafeText(enriched['سنترال الربط']);
      const statusVal = toSafeText(clsVal || enriched['التصنيف']) || 'جاري العمل';
      const p: Record<string, any> = {
        code,
        client_name: clientNameVal,
        branch_name: branchNameVal,
        address: addressVal,
        sector: toSafeText(enriched['القطاعات'] || enriched['قطاع التنفيذ']),
        execution_sector: toSafeText(enriched['قطاع التنفيذ']),
        governorate: govVal,
        central: centralVal,
        status: statusVal,
        classification: statusVal,
        'التصنيف': statusVal,
        'اسم العميل': clientNameVal,
        'اسم الفرع': branchNameVal,
        'العنوان': addressVal,
        'المحافظة': govVal,
        'سنترال الربط': centralVal,
        delivery_status: toSafeText(delVal || enriched['موقف التسليم']) || 'لم يتم',
        delivery_date: toSafeText(delDate),
        external_reason_category: toSafeText(
          enriched['تصنيف سبب المسار الخارجي'] || enriched.external_reason_category
        ),
        support_entity: toSafeText(
          enriched['الجهة المطلوب الدعم منها'] || enriched.support_entity
        ),
        special_target: Boolean(
          enriched.specialTarget || enriched['سبيشال تارجت'] || enriched['سبيشال_تارجت']
        ),
        data: enriched,
        updated_at: now,
      };
      if (recordUuid) p.id = recordUuid;
      return p;
    };

    const extractMissingColumn = (err: any): string | null => {
      const msg = String(err?.message || '');
      const pgrstMatch = msg.match(/Could not find the '([^']+)' column/i);
      if (pgrstMatch && pgrstMatch[1]) return pgrstMatch[1];
      const pgMatch = msg.match(/column\s+"?([a-zA-Z0-9_\u0600-\u06FF\s]+)"?\s+of relation/i);
      if (pgMatch && pgMatch[1]) return pgMatch[1].trim();
      return null;
    };

    let cloudSaved = false;
    let confirmedRowId: string | undefined = recordUuid;
    let lastCloudError: any = null;

    clientLoop: for (const client of supabaseClients) {
      for (const table of ETAHA_TABLE_CANDIDATES) {
        const safePayload = { ...buildCloudPayload(table) };
        const maxRetries = table === 'we_records' ? 1 : 6;

        for (let attempt = 0; attempt < maxRetries; attempt++) {
          let missingColFound = false;
          const handleMissingColErr = (err: any): boolean => {
            if (!err) return false;
            const errCode = String(err.code || '').trim();
            const errMsg = String(err.message || '').toLowerCase();
            // Handle NOT NULL constraint (23502) by coercing null values to empty string
            if (errCode === '23502' || errMsg.includes('not-null')) {
              let coercedAny = false;
              for (const k of Object.keys(safePayload)) {
                if (safePayload[k] === null) {
                  safePayload[k] = '';
                  coercedAny = true;
                }
              }
              if (coercedAny) {
                missingColFound = true;
                return true;
              }
            }
            const isColMissing =
              errCode === 'PGRST204' ||
              errCode === '42703' ||
              errMsg.includes('column');
            if (!isColMissing) return false;
            const colName = extractMissingColumn(err);
            if (colName && colName in safePayload) {
              delete safePayload[colName];
              missingColFound = true;
              return true;
            }
            let strippedAny = false;
            for (const optCol of [
              'delivery_date',
              'external_reason_category',
              'support_entity',
              'delivery_status',
              'execution_sector',
              'special_target',
            ]) {
              if (optCol in safePayload) {
                delete safePayload[optCol];
                strippedAny = true;
              }
            }
            if (strippedAny) {
              missingColFound = true;
              return true;
            }
            return false;
          };

          try {
            // A. Direct UPDATE scoped to Availability / exact code
            const updateQuery =
              table === 'we_records'
                ? client
                  .from(table)
                  .update(safePayload)
                  .eq('site_code', physicalEtahaCode)
                  .eq('data->>company', 'Availability')
                : client.from(table).update(safePayload).eq('code', code);

            const { data: updateData, error: updateErr } = await updateQuery.select('id');
            if (!updateErr && updateData && updateData.length > 0) {
              cloudSaved = true;
              confirmedRowId = updateData[0]?.id || confirmedRowId;
              break clientLoop;
            }
            if (updateErr?.code === 'PGRST205') {
              lastCloudError = updateErr;
              break;
            }
            if (updateErr) {
              lastCloudError = updateErr;
              if (handleMissingColErr(updateErr)) continue;
            }

            // B. Try UPDATE by exact UUID
            if (recordUuid) {
              const { data: uuidData, error: uuidErr } = await client
                .from(table)
                .update(safePayload)
                .eq('id', recordUuid)
                .select('id');
              if (!uuidErr && uuidData && uuidData.length > 0) {
                cloudSaved = true;
                confirmedRowId = uuidData[0]?.id || confirmedRowId;
                break clientLoop;
              }
              if (uuidErr) {
                lastCloudError = uuidErr;
                if (handleMissingColErr(uuidErr)) continue;
              }
            }

            // C. UPSERT new row and require returned row confirmation
            const insertPayload: Record<string, any> = {
              ...safePayload,
              created_at: enriched._createdAt || now,
            };
            const { data: insertData, error: insertErr } = await client
              .from(table)
              .upsert([insertPayload], { onConflict: 'id' })
              .select('id');

            if (!insertErr && insertData && insertData.length > 0) {
              cloudSaved = true;
              confirmedRowId = insertData[0]?.id || confirmedRowId;
              break clientLoop;
            }
            if (insertErr) {
              lastCloudError = insertErr;
              if (handleMissingColErr(insertErr)) continue;
            }
          } catch (err: any) {
            lastCloudError = err;
          }
          if (!missingColFound) break;
        }
      }
    }

    if (!cloudSaved) {
      saveStoredEtahaRecords(current);
      onSyncState?.(current);
      console.error(`[Etaha Supabase] Failed to persist project ${code}:`, lastCloudError);
      return {
        success: false,
        cloudSaved: false,
        error: formatSupabaseSaveError(
          lastCloudError || { message: 'لم تؤكد قاعدة البيانات حفظ مشروع الإتاحة' },
          code
        ),
      };
    }

    let finalRecord = enriched;
    if (confirmedRowId && isUUID(confirmedRowId)) {
      finalRecord = { ...enriched, _id: confirmedRowId };
      const synced = updated.map((r) =>
        String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '') === code
          ? { ...r, _id: confirmedRowId }
          : r
      );
      saveStoredEtahaRecords(synced);
      onSyncState?.(synced);
    }

    logActivity({
      actionType: oldRec ? 'تعديل موقع' : 'إضافة موقع',
      module: 'الإتاحة',
      siteCode: code,
      details: buildRecordDiffSummary(oldRec, finalRecord),
    });

    return {
      success: true,
      cloudSaved: true,
      record: finalRecord,
      message: `تم الحفظ في قاعدة بيانات الإتاحة السحابية بنجاح (${code}) ✅`,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'فشل حفظ بيانات المشروع' };
  }
}

export function useEtahaAPI() {
  const [etahaRecords, setEtahaRecords] = useState<EtahaRecord[]>(() => loadStoredEtahaRecords());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchInFlightRef = useRef<Promise<void> | null>(null);

  const refetchEtahaRecords = useCallback(async (force = false) => {
    if (!force && hasFreshSessionSync('etaha_records', 2 * 60_000)) {
      const local = loadStoredEtahaRecords();
      if (local.length > 0) {
        setEtahaRecords((prev) => (prev.length > 0 ? prev : local));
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

        // Fetch live from Supabase across dedicated `etaha_records` (if created) AND live `we_records` (company='Availability')
        const fetchedRows: { row: any; source: string }[] = [];
        let quotaErr: any = null;
        for (const client of supabaseClients) {
          if (getClientQuotaRestriction(client)) {
            quotaErr = new Error(getClientQuotaRestriction(client) || 'exceed_egress_quota');
            break;
          }
          let clientFoundAny = false;
          for (const table of ETAHA_TABLE_CANDIDATES) {
            if (isTableKnownMissing(client, table)) continue;
            try {
              const cols =
                table === 'we_records'
                  ? 'id, site_code, data, created_at, updated_at'
                  : 'id, code, client_name, branch_name, address, sector, governorate, central, status, classification, "التصنيف", "اسم العميل", "اسم الفرع", "العنوان", "المحافظة", "سنترال الربط", project_type, special_target, data, created_at, updated_at';
              let query = client.from(table).select(cols).limit(5000);
              if (table === 'we_records') {
                query = query.eq('data->>company', 'Availability');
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
          const baseMap = new Map<string, EtahaRecord>();

          // 1. Seed baseMap from localStorage baseline
          loadStoredEtahaRecords().forEach((r) => {
            const c = String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
            if (c && !deletedCodes.has(c) && !deletedCodes.has(`ETAH-${c}`)) {
              baseMap.set(c, r);
            }
          });

          // 2. Merge authoritative live cloud rows (prefer newer updated_at / primary etaha_records over fallback we_records)
          const cloudMetaMap = new Map<string, { ts: number; source: string }>();
          fetchedRows.forEach(({ row, source }) => {
            const rowData = row.data && typeof row.data === 'object' ? row.data : row;
            const rawCode =
              rowData.Code ||
              rowData.code ||
              row.Code ||
              row.code ||
              row.site_code ||
              row.id ||
              '';
            const code = String(rawCode).trim().toUpperCase().replace(/^ETAH-/, '');
            if (
              code &&
              code !== SYNC_DELETED_CODES_SITE_CODE &&
              !deletedCodes.has(code) &&
              !deletedCodes.has(`ETAH-${code}`)
            ) {
              const rowTs = Date.parse(String(row.updated_at || rowData._updatedAt || '')) || 0;
              const existingMeta = cloudMetaMap.get(code);
              if (existingMeta) {
                const sameOrNewerFromPrimary =
                  source === 'etaha_records' && existingMeta.source !== 'etaha_records' && rowTs >= existingMeta.ts;
                if (!sameOrNewerFromPrimary && rowTs <= existingMeta.ts) {
                  return;
                }
              }
              cloudMetaMap.set(code, { ts: rowTs, source });

              const prev = baseMap.get(code);
              const cleaned: any = { ...(prev || {}), ...rowData };
              delete cleaned.data;
              const rowColDelivery = String(row.delivery_date || '').trim();
              if (
                rowColDelivery &&
                !String(
                  cleaned['تاريخ التسليم'] ||
                  cleaned['تاريخ التسليم '] ||
                  cleaned['تاريخ_التسليم'] ||
                  cleaned.deliveryDate ||
                  cleaned.delivery_date ||
                  ''
                ).trim()
              ) {
                cleaned['تاريخ التسليم'] = rowColDelivery;
                cleaned.deliveryDate = rowColDelivery;
                cleaned.delivery_date = rowColDelivery;
              }
              const mergedRow = normalizeEtahaRecordFields({
                ...cleaned,
                Code: code,
                code,
                _id: isUUID(row.id) ? row.id : (rowData._id || prev?._id),
                ...(row.created_at ? { _createdAt: row.created_at } : {}),
                ...(row.updated_at ? { _updatedAt: row.updated_at } : {}),
              });
              baseMap.set(code, mergedRow);
            }
          });

          const merged = Array.from(baseMap.values()).filter((r) => {
            const c = String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
            return !deletedCodes.has(c) && !deletedCodes.has(`ETAH-${c}`);
          });
          saveStoredEtahaRecords(merged);
          setEtahaRecords(merged);
          markSessionSynced('etaha_records');
          return;
        }

        const localOnlyRecords = loadStoredEtahaRecords().filter((r) => {
          const c = String(r.Code || r.code || '').trim().toUpperCase().replace(/^ETAH-/, '');
          return !deletedCodes.has(c) && !deletedCodes.has(`ETAH-${c}`);
        });
        setEtahaRecords(localOnlyRecords);
        if (!quotaErr) markSessionSynced('etaha_records');
      } catch (err: any) {
        setError(err?.message || 'Error fetching Etaha records');
      } finally {
        setLoading(false);
        fetchInFlightRef.current = null;
      }
    })();

    fetchInFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    void refetchEtahaRecords(true);

    const debouncedRealtimeSync = createDebouncedSync(() => {
      void refetchEtahaRecords(true);
    }, 1500);

    // Supabase Realtime channel for instant cross-user updates on both `etaha_records` and `we_records`
    const channel = supabaseFallback
      .channel('etaha_realtime_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'etaha_records' },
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
            (newRow && (
              newRow.data?.company === 'Availability' ||
              String(newRow.site_code || '').startsWith('ETAH-') ||
              newRow.id === SYNC_DELETED_CODES_ID ||
              newRow.site_code === SYNC_DELETED_CODES_SITE_CODE
            )) ||
            (oldRow && (
              oldRow.data?.company === 'Availability' ||
              String(oldRow.site_code || '').startsWith('ETAH-') ||
              oldRow.id === SYNC_DELETED_CODES_ID ||
              oldRow.site_code === SYNC_DELETED_CODES_SITE_CODE
            ))
          ) {
            debouncedRealtimeSync.trigger();
          }
        }
      )
      .subscribe();

    // Throttled refresh on tab return (10m cooldown; Realtime postgres_changes handles live updates)
    let lastBgSync = Date.now();
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastBgSync < BG_SYNC_COOLDOWN_MS) return;
      lastBgSync = Date.now();
      void refetchEtahaRecords(true);
    };

    window.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      debouncedRealtimeSync.cancel();
      supabaseFallback.removeChannel(channel);
      window.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refetchEtahaRecords]);

  const saveEtahaRecord = useCallback(async (record: EtahaRecord): Promise<{ success: boolean; cloudSaved?: boolean; message?: string; error?: string }> => {
    return persistEtahaRecord(record, setEtahaRecords);
  }, []);

  const deleteEtahaRecord = useCallback(async (code: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const norm = String(code ?? '').trim().toUpperCase();
      const targetCodes = new Set([norm, code]);
      if (norm.startsWith('ETAH-')) targetCodes.add(norm.slice(5));

      const current = loadStoredEtahaRecords();
      const filtered = current.filter((r) => {
        const c = String(r.Code || r.code || (r as any).id || '').trim().toUpperCase();
        return !targetCodes.has(c);
      });
      saveStoredEtahaRecords(filtered);
      setEtahaRecords(filtered);

      const targetList = Array.from(targetCodes);

      // Persist to authoritative Cloud Deleted Codes in Supabase for cross-device sync
      await addCloudDeletedCodes(targetList);

      logActivity({
        actionType: 'حذف موقع',
        module: 'الإتاحة',
        siteCode: norm,
        details: `حذف مشروع إتاحة (${norm})`,
      });

      // Delete from both dedicated `etaha_records` (if created) and live `we_records` (ETAH-*)
      const weTargets = targetList.map((c) => (c.startsWith('ETAH-') ? c : `ETAH-${c}`));
      for (const client of supabaseClients) {
        for (const table of ETAHA_TABLE_CANDIDATES) {
          try {
            if (table === 'we_records') {
              await client.from(table).delete().in('site_code', weTargets).eq('data->>company', 'Availability');
            } else {
              await client.from(table).delete().in('code', targetList);
            }
          } catch { }
        }
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'فشل حذف المشروع' };
    }
  }, []);

  const deleteEtahaRecordsBulk = useCallback(async (codes: string[]): Promise<{ success: boolean; count?: number; error?: string }> => {
    try {
      if (!codes || codes.length === 0) return { success: true, count: 0 };
      const codeSet = new Set<string>();
      codes.forEach((c) => {
        const str = String(c || '').trim();
        if (!str) return;
        const upper = str.toUpperCase();
        codeSet.add(str);
        codeSet.add(upper);
        if (upper.startsWith('ETAH-')) codeSet.add(upper.slice(5));
      });

      const current = loadStoredEtahaRecords();
      const filtered = current.filter((r) => {
        const c = String(r.Code || r.code || (r as any).id || '').trim().toUpperCase();
        return !codeSet.has(c);
      });
      saveStoredEtahaRecords(filtered);
      setEtahaRecords(filtered);

      // Attempt batch deletion in Supabase across all clients
      const codeArray = Array.from(codeSet);

      // Persist to authoritative Cloud Deleted Codes in Supabase for cross-device sync
      await addCloudDeletedCodes(codeArray);

      logActivity({
        actionType: 'حذف جماعي',
        module: 'الإتاحة',
        siteCode: `${codes.length} مشروعات`,
        details: `حذف جماعي لمشروعات الإتاحة (${codes.slice(0, 10).join(', ')}${codes.length > 10 ? '...' : ''})`,
      });

      for (const client of supabaseClients) {
        for (const table of ['etaha', 'etaha_records', 'availability']) {
          try {
            await client.from(table).delete().in('Code', codeArray);
            await client.from(table).delete().in('code', codeArray);
            await client.from(table).delete().in('id', codeArray);
          } catch { }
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
      return { success: false, error: err?.message || 'فشل حذف مشاريع الإتاحة' };
    }
  }, []);

  const bulkImportEtahaRecords = useCallback(async (recordsToImport: EtahaRecord[]): Promise<{
    success: boolean;
    savedCount: number;
    insertedCount: number;
    updatedCount: number;
    failedCount: number;
    errors: string[];
    error?: string;
  }> => {
    try {
      const current = loadStoredEtahaRecords();
      const recordMap = new Map<string, EtahaRecord>();
      current.forEach((r) => {
        const c = String(r.Code || r.code || '').trim().toUpperCase();
        if (c) recordMap.set(c, r);
      });

      const now = new Date().toISOString();
      let savedCount = 0;
      let insertedCount = 0;
      let updatedCount = 0;
      let failedCount = 0;
      const errors: string[] = [];

      for (const rec of recordsToImport) {
        const c = String(rec.Code || rec.code || '').trim().toUpperCase();
        if (!c) continue;

        const isExisting = recordMap.has(c);
        const existing = recordMap.get(c);
        const finalRec: EtahaRecord = isExisting
          ? { ...existing, ...rec, _updatedAt: now }
          : { ...rec, _createdAt: now, _updatedAt: now };

        recordMap.set(c, finalRec);

        if (finalRec['التصنيف'] === 'تعذر' || finalRec['التصنيف'] === 'متعذرات') {
          finalRec['التصنيف'] = 'متعذر';
          finalRec.classification = 'متعذر';
        }
        if (finalRec['المسار الخارجي'] === 'تعذر' || finalRec['المسار الخارجي'] === 'متعذرات') {
          finalRec['المسار الخارجي'] = 'متعذر';
          finalRec.externalPath = 'متعذر';
        }
        const bulkInt = normalizeEtahaInternalPath(String(finalRec['المسار الداخلي'] || finalRec['المسار الداخلى'] || finalRec.internalPath || '').trim());
        if (bulkInt) {
          finalRec['المسار الداخلي'] = bulkInt;
          finalRec['المسار الداخلى'] = bulkInt;
          finalRec.internalPath = bulkInt;
        }
        const bulkDel = normalizeEtahaDeliveryStatus(String(finalRec['موقف التسليم'] || finalRec.deliveryStatus || '').trim());
        if (bulkDel) {
          finalRec['موقف التسليم'] = bulkDel;
          finalRec.deliveryStatus = bulkDel;
        }

        const payload: any = {
          id: c,
          code: c,
          Code: c,
          'المشروع': finalRec['المشروع'] || finalRec.project || 'اتاحة',
          'التصنيف': finalRec['التصنيف'] || finalRec.classification || finalRec['موقف التسليم'] || '',
          'الجهة': finalRec['الجهة'] || '',
          'السنترال': finalRec['سنترال الربط'] || finalRec.central || '',
          'القطاع': finalRec['قطاع التنفيذ'] || finalRec['القطاعات'] || finalRec['رئاسة قطاعات التنفيذ'] || finalRec.sector || '',
          'المحافظة': finalRec['المحافظه'] || finalRec.governorate || '',
          'الملاحظات': finalRec['الملاحظات'] || finalRec.notes || '',
          data: finalRec,
          updated_at: now,
        };

        for (const table of ['etaha_records', 'etaha', 'availability']) {
          try {
            if (isExisting) {
              const { data: updateData, error: updateErr } = await supabase
                .from(table)
                .update(payload)
                .or(`Code.eq."${c}",code.eq."${c}",id.eq."${c}"`)
                .select();

              if (!updateErr && updateData && updateData.length > 0) {
                break;
              }
            }

            const { data: insertData, error: insertErr } = await supabase
              .from(table)
              .insert([payload])
              .select();

            if (!insertErr && insertData && insertData.length > 0) {
              break;
            }

            const { data: upsertData, error: upsertErr } = await supabase
              .from(table)
              .upsert(payload, { onConflict: 'id' })
              .select();

            if (!upsertErr && upsertData && upsertData.length > 0) {
              break;
            }
          } catch (err: any) {
            console.warn(`[Etaha Supabase] Error saving row ${c} to ${table}:`, err);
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
      saveStoredEtahaRecords(merged);
      setEtahaRecords(merged);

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

  const etahaSites = useMemo(() => etahaRecords.map((r, i) => mapEtahaRecordToSiteRecord(r, i)), [etahaRecords]);

  return {
    etahaRecords,
    etahaSites,
    loading,
    error,
    refetchEtahaRecords,
    saveEtahaRecord,
    deleteEtahaRecord,
    deleteEtahaRecordsBulk,
    bulkImportEtahaRecords,
  };
}


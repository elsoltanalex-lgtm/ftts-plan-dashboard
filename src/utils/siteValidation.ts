// src/utils/siteValidation.ts
// Unified duplicate site-code detection (local + live Supabase) and clear Arabic Supabase error translator
// Shared across WE, Vodafone, Orange, الإتاحة (Availability), and التحول الرقمي (Digital Transformation)

import { supabaseFallback } from '../lib/supabase';
import { getLocalDeletedCodes } from './deletedSitesSync';

export type SiteModuleType = 'WE' | 'Vodafone' | 'Orange' | 'الإتاحة' | 'التحول الرقمي';

export interface DuplicateSiteMatch {
  siteCode: string;
  sector: string;
  central: string;
  status: string;
  message: string;
}

export function buildDuplicateSiteMessage(siteCode: string, sector: string, status: string): string {
  const sec = sector?.trim() || 'غير محدد';
  const st = status?.trim() || 'غير محدد';
  return `هذا الكود (${siteCode}) موجود بالفعل في النظام — القطاع: ${sec} | الموقف الحالي: ${st}`;
}

export function isAuthoritativeCloudError(error: any): boolean {
  if (!error) return false;
  const code = String(error?.code || error?.status || '').trim();
  const msg = String(error?.message || error?.details || error || '').toLowerCase();
  return (
    msg.includes('exceed_egress_quota') ||
    msg.includes('spend caps') ||
    msg.includes('project is restricted') ||
    code === '42501' ||
    code === '401' ||
    code === '403' ||
    code === '413' ||
    msg.includes('row-level security') ||
    msg.includes('permission denied') ||
    msg.includes('payload too large') ||
    msg.includes('request entity too large')
  );
}

/**
 * Translates raw Supabase/network errors into clear, actionable Arabic failure reasons
 */
export function formatSupabaseSaveError(error: any, siteCode?: string): string {
  if (!error) return 'تعذر الحفظ في قاعدة البيانات لسبب غير معروف. يرجى المحاولة مرة أخرى.';
  const code = String(error?.code || error?.status || '').trim();
  const msg = String(error?.message || error?.details || error || '').trim();
  const lower = msg.toLowerCase();

  if (lower.includes('exceed_egress_quota') || lower.includes('spend caps') || lower.includes('project is restricted')) {
    return 'تعذر الحفظ في قاعدة البيانات السحابية: مشروع Supabase (srqkxzgaijcagseesvej) موقوف حالياً بسبب تجاوز حصة نقل البيانات (exceed_egress_quota). يرجى رفع الحد / إزالة Spend Cap أو ترقية الباقة من لوحة Supabase لاستعادة القراءة والكتابة.';
  }
  if (code === 'PGRST205' || lower.includes('could not find the table') || lower.includes('schema cache')) {
    return 'تعذر الحفظ في قاعدة البيانات السحابية: الجداول لم تُنشأ بعد في مشروع Supabase (srqkxzgaijcagseesvej) — يرجى تشغيل ملف supabase_schema.sql مرة واحدة في SQL Editor لاستعادة الجداول وتحديث Schema Cache.';
  }
  if (lower.includes('bucket not found') || code === 'NoSuchBucket') {
    return 'تعذر رفع المرفق: حاوية التخزين (Storage Bucket: site-attachments) غير منشأة بعد في مشروع Supabase (srqkxzgaijcagseesvej) — يرجى تشغيل supabase_schema.sql لإنشائها تلقائياً.';
  }
  if (code === '23505' || lower.includes('duplicate key') || lower.includes('unique constraint')) {
    return siteCode
      ? `تعذر تسجيل الموقع بسبب تكرار الكود (${siteCode}) في قاعدة البيانات`
      : 'تعذر تسجيل الموقع بسبب تكرار الكود في قاعدة البيانات';
  }
  if (code === '42501' || code === '401' || code === '403' || lower.includes('row-level security') || lower.includes('permission denied')) {
    return 'تعذر الحفظ في قاعدة البيانات: خطأ في صلاحيات الوصول (RLS / Permission Denied)';
  }
  if (code === '413' || lower.includes('payload too large') || lower.includes('request entity too large')) {
    return 'تعذر الحفظ في قاعدة البيانات: حجم المرفق كبير جداً، يرجى تقليل حجم الملف وإعادة المحاولة';
  }
  if (code === '22P02' || code === '23502' || code === '23503' || lower.includes('invalid input syntax') || lower.includes('not-null')) {
    return `تعذر الحفظ في قاعدة البيانات: تنسيق حقل غير صالح أو قيمة إلزامية ناقصة (${msg})`;
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('timeout') || lower.includes('err_internet')) {
    return 'تعذر الاتصال بقاعدة البيانات السحابية — يرجى التحقق من الاتصال بالإنترنت وإعادة المحاولة';
  }
  return `تعذر الحفظ في قاعدة البيانات: ${msg || code || 'خطأ غير متوقع'}`;
}

/**
 * Synchronous check against currently loaded sites array (instant UI warning while typing)
 */
function normalizeComparableCode(code: unknown): string {
  const cleaned = String(code ?? '')
    .trim()
    .toUpperCase()
    .replace(/^(VDF-|VODAFONE-|ORG-|ORANGE-|ETAH-|WE-)/i, '')
    .trim();
  if (/^\d+$/.test(cleaned)) {
    return cleaned.replace(/^0+/, '') || '0';
  }
  return cleaned;
}

export function findDuplicateInLocalSites(
  siteCode: string,
  sitesData?: any[],
  allSiteCodes?: string[]
): DuplicateSiteMatch | null {
  const norm = normalizeComparableCode(siteCode);
  if (!norm) return null;

  const deleted = getLocalDeletedCodes();
  if (deleted.has(norm) || deleted.has(`VDF-${norm}`)) return null;

  if (Array.isArray(sitesData)) {
    const matched = sitesData.find((s) => {
      const c = normalizeComparableCode(
        s?.siteCode || s?.site_code || s?.['Site code'] || s?.['site code'] || s?.[' Site code'] || s?.Code || s?.['الكود'] || ''
      );
      return c === norm;
    });
    if (matched) {
      const raw = matched.rawRecord || matched;
      const sector = String(
        matched.sector ||
        raw['رئاسة قطاعات التنفيذ'] ||
        raw['قطاع التنفيذ'] ||
        raw['Sectore'] ||
        raw['القطاع'] ||
        'غير محدد'
      ).trim();
      const central = String(
        matched.central || raw['سنترال الربط'] || raw['السنترال'] || 'غير محدد'
      ).trim();
      const status = String(
        matched.classification ||
        matched.status ||
        raw['التصنيف النهائي'] ||
        raw['التصنيف'] ||
        raw['موقف التسليم'] ||
        'غير محدد'
      ).trim();
      return {
        siteCode: norm,
        sector,
        central,
        status,
        message: buildDuplicateSiteMessage(norm, sector, status),
      };
    }
  }

  if (Array.isArray(allSiteCodes)) {
    const inCodes = allSiteCodes.find((c) => String(c ?? '').trim().toUpperCase() === norm);
    if (inCodes) {
      return {
        siteCode: norm,
        sector: 'غير محدد',
        central: 'غير محدد',
        status: 'مسجل مسبقاً',
        message: buildDuplicateSiteMessage(norm, 'غير محدد', 'مسجل مسبقاً'),
      };
    }
  }

  return null;
}

const dupCheckCache = new Map<string, { checkedAt: number; match: DuplicateSiteMatch | null }>();
const DUP_CHECK_CACHE_TTL_MS = 30_000;

export function invalidateDuplicateCheckCache(module?: SiteModuleType, siteCode?: string): void {
  if (!module && !siteCode) {
    dupCheckCache.clear();
    return;
  }
  const norm = siteCode ? normalizeComparableCode(siteCode) : '';
  for (const key of dupCheckCache.keys()) {
    if ((!module || key.startsWith(`${module}::`)) && (!norm || key.endsWith(`::${norm}`))) {
      dupCheckCache.delete(key);
    }
  }
}

/**
 * Live check against active Supabase (`https://srqkxzgaijcagseesvej.supabase.co`) before inserting a new site.
 * Uses minimal column/JSON-path projection and a short 30s cache to minimize Supabase egress.
 */
export async function checkDuplicateSiteInSupabase(
  module: SiteModuleType,
  siteCode: string
): Promise<DuplicateSiteMatch | null> {
  const norm = normalizeComparableCode(siteCode);
  if (!norm) return null;

  const deleted = getLocalDeletedCodes();
  if (deleted.has(norm) || deleted.has(`VDF-${norm}`)) return null;

  const cacheKey = `${module}::${norm}`;
  const cached = dupCheckCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < DUP_CHECK_CACHE_TTL_MS) {
    return cached.match;
  }

  let matchResult: DuplicateSiteMatch | null = null;
  try {
    if (module === 'Vodafone') {
      try {
        const { data: vfData, error: vfErr } = await supabaseFallback
          .from('vodafone_records')
          .select('id, site_code, sector, status, central, "التصنيف"')
          .or(`site_code.eq.${norm},site_code.eq.VDF-${norm}`)
          .limit(1);
        if (!vfErr && Array.isArray(vfData) && vfData.length > 0) {
          const row: any = vfData[0];
          const sector = String(row.sector || 'غير محدد').trim();
          const central = String(row.central || 'غير محدد').trim();
          const status = String(row['التصنيف'] || row.status || 'غير محدد').trim();
          matchResult = {
            siteCode: norm,
            sector,
            central,
            status,
            message: buildDuplicateSiteMessage(norm, sector, status),
          };
          dupCheckCache.set(cacheKey, { checkedAt: Date.now(), match: matchResult });
          return matchResult;
        }
      } catch {
        // Table may not exist yet — fall through to we_records
      }
    }

    if (module === 'Orange') {
      try {
        const { data: orgData, error: orgErr } = await supabaseFallback
          .from('orange_records')
          .select('id, site_code, sector, status, central, "التصنيف"')
          .or(`site_code.eq.${norm},site_code.eq.ORG-${norm}`)
          .limit(1);
        if (!orgErr && Array.isArray(orgData) && orgData.length > 0) {
          const row: any = orgData[0];
          const sector = String(row.sector || 'غير محدد').trim();
          const central = String(row.central || 'غير محدد').trim();
          const status = String(row['التصنيف'] || row.status || 'غير محدد').trim();
          matchResult = {
            siteCode: norm,
            sector,
            central,
            status,
            message: buildDuplicateSiteMessage(norm, sector, status),
          };
          dupCheckCache.set(cacheKey, { checkedAt: Date.now(), match: matchResult });
          return matchResult;
        }
      } catch {
        // Table may not exist yet — fall through to we_records
      }
    }

    if (module === 'WE' || module === 'Vodafone' || module === 'Orange') {
      const prefix = module === 'Vodafone' ? `VDF-${norm}` : module === 'Orange' ? `ORG-${norm}` : norm;
      const { data, error } = await supabaseFallback
        .from('we_records')
        .select('id, site_code, "Site Status", "Sectores", "Exc Sectores", "السنترال", company:data->>company, cls:data->>"التصنيف", alt_cls:data->>classification')
        .or(`site_code.eq.${norm},site_code.eq.${prefix}`)
        .limit(5);

      if (!error && Array.isArray(data) && data.length > 0) {
        const match: any = data.find((row: any) => {
          const rowComp = String(row?.company || 'WE').toLowerCase();
          if (module === 'WE') return rowComp === 'we' || !row?.company;
          return rowComp === module.toLowerCase();
        });
        if (match) {
          const sector = String(match['Sectores'] || match['Exc Sectores'] || 'غير محدد').trim();
          const central = String(match['السنترال'] || 'غير محدد').trim();
          const status = String(match.cls || match.alt_cls || match['Site Status'] || 'غير محدد').trim();
          matchResult = {
            siteCode: norm,
            sector,
            central,
            status,
            message: buildDuplicateSiteMessage(norm, sector, status),
          };
          dupCheckCache.set(cacheKey, { checkedAt: Date.now(), match: matchResult });
          return matchResult;
        }
      }
    } else if (module === 'الإتاحة') {
      const { data, error } = await supabaseFallback
        .from('etaha_records')
        .select('id, code, sector, central, status, classification, "التصنيف"')
        .or(`code.eq.${norm},id.eq.${norm}`)
        .limit(1);
      if (!error && Array.isArray(data) && data.length > 0) {
        const row: any = data[0];
        const sector = String(row.sector || 'غير محدد').trim();
        const central = String(row.central || 'غير محدد').trim();
        const status = String(row['التصنيف'] || row.classification || row.status || 'غير محدد').trim();
        matchResult = {
          siteCode: norm,
          sector,
          central,
          status,
          message: buildDuplicateSiteMessage(norm, sector, status),
        };
        dupCheckCache.set(cacheKey, { checkedAt: Date.now(), match: matchResult });
        return matchResult;
      }
      const { data: weEtaha, error: weEtahaErr } = await supabaseFallback
        .from('we_records')
        .select('id, site_code, "Site Status", "Sectores", "السنترال", cls:data->>"التصنيف"')
        .eq('site_code', `ETAH-${norm}`)
        .eq('data->>company', 'Availability')
        .limit(1);
      if (!weEtahaErr && Array.isArray(weEtaha) && weEtaha.length > 0) {
        const row: any = weEtaha[0];
        const sector = String(row['Sectores'] || 'غير محدد').trim();
        const central = String(row['السنترال'] || 'غير محدد').trim();
        const status = String(row.cls || row['Site Status'] || 'غير محدد').trim();
        matchResult = {
          siteCode: norm,
          sector,
          central,
          status,
          message: buildDuplicateSiteMessage(norm, sector, status),
        };
        dupCheckCache.set(cacheKey, { checkedAt: Date.now(), match: matchResult });
        return matchResult;
      }
    } else if (module === 'التحول الرقمي') {
      const { data, error } = await supabaseFallback
        .from('tahawol_records')
        .select('id, code, sector:data->>"قطاع التنفيذ", central:data->>"سنترال الربط", final_cls:data->>"التصنيف النهائي", delivery:data->>"موقف التسليم"')
        .or(`code.eq.${norm},id.eq.${norm}`)
        .limit(1);
      if (!error && Array.isArray(data) && data.length > 0) {
        const row: any = data[0];
        const sector = String(row.sector || 'غير محدد').trim();
        const central = String(row.central || 'غير محدد').trim();
        const status = String(row.final_cls || row.delivery || 'غير محدد').trim();
        matchResult = {
          siteCode: norm,
          sector,
          central,
          status,
          message: buildDuplicateSiteMessage(norm, sector, status),
        };
        dupCheckCache.set(cacheKey, { checkedAt: Date.now(), match: matchResult });
        return matchResult;
      }
    }
  } catch {
    // non-blocking if offline
  }

  dupCheckCache.set(cacheKey, { checkedAt: Date.now(), match: null });
  return null;
}

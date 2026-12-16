// src/utils/tahawolMetrics.ts
// Authoritative Digital Transformation (التحول الرقمي) normalization, KPI calculation, and 3-tier hierarchy rollup helpers.
// Guarantees 1:1 mathematical consistency between the 4 KPI cards and Sector -> General Admin -> Competent Admin totals.

import {
  getFilterSiteSector,
  normalizeArabicSectorKey,
  normalizeSectorName,
} from './sectorPermissions';

export interface TahawolKpiSummary {
  totalSites: number;
  externalDone: number;
  internalDone: number;
  internalExecuted: number;
  internalNotRequired: number;
  overallDone: number;
  completedCount: number;
  delivered: number;
  pausedOnClient: number;
  blockedCount: number;
}

export interface TahawolHierarchyCompetentNode {
  key: string;
  name: string;
  parentGeneralAdmin: string;
  parentSector: string;
  sites: any[];
  kpis: TahawolKpiSummary;
}

export interface TahawolHierarchyGeneralAdminNode {
  key: string;
  name: string;
  parentSector: string;
  sites: any[];
  kpis: TahawolKpiSummary;
  competentAdmins: TahawolHierarchyCompetentNode[];
}

export interface TahawolHierarchySectorNode {
  key: string;
  name: string;
  sites: any[];
  kpis: TahawolKpiSummary;
  generalAdmins: TahawolHierarchyGeneralAdminNode[];
}

export interface TahawolHierarchySummary {
  totals: TahawolKpiSummary;
  sectors: TahawolHierarchySectorNode[];
  allGeneralAdmins: TahawolHierarchyGeneralAdminNode[];
  allCompetentAdmins: TahawolHierarchyCompetentNode[];
}

/**
 * Unified Arabic text normalizer for Digital Transformation:
 * - Strips zero-width/invisible formatting chars, diacritics (تشكيل), and tatweel (ـ)
 * - Collapses extra whitespace and trims edges
 * - Unifies Alif variants (أ, إ, آ, ٱ -> ا), Taa Marbuta (ة -> ه), Yaa / Alef Maksura (ى -> ي)
 */
export function normalizeTahawolStatusText(val: unknown): string {
  return String(val ?? '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/[\u0640\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

/**
 * Normalizes General Admin / Competent Admin display names (collapses multi-spaces,
 * strips invisible chars, and unifies common fused-word variants like "كفرالشيخ" -> "كفر الشيخ").
 */
export function normalizeTahawolAdminDisplay(val: unknown): string {
  const cleaned = String(val ?? '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.replace(/كفرالشيخ/g, 'كفر الشيخ');
}

/**
 * Normalizes General Admin / Competent Admin names into a single comparison/grouping key
 * after full Arabic normalization so whitespace/hamza/taa-marbuta/fused-word variants never split buckets.
 */
export function normalizeTahawolAdminKey(val: unknown): string {
  return normalizeTahawolStatusText(normalizeTahawolAdminDisplay(val));
}

export function resolveTahawolSiteGeneralAdmin(site: any): string {
  if (!site || typeof site !== 'object') return 'الإدارة العامة للتنفيذ';
  const raw = (site.rawRecord && typeof site.rawRecord === 'object' ? site.rawRecord : site) as Record<string, any>;
  const picked =
    site.generalAdmin ||
    raw['الادارة العامة للتنفيذ'] ||
    raw['الإدارة العامة للتنفيذ'] ||
    raw['الادارة العامة المنفذة'] ||
    raw['الادارة العامة لتنفيذ الشبكات'] ||
    raw['الادارة العامة للمنطقة'] ||
    raw['الادارة العامة'] ||
    raw['الإدارة العامة'] ||
    '';
  return normalizeTahawolAdminDisplay(picked) || 'الإدارة العامة للتنفيذ';
}

export function resolveTahawolSiteCompetentAdmin(site: any): string {
  if (!site || typeof site !== 'object') return 'إدارة التنفيذ المختصة';
  const raw = (site.rawRecord && typeof site.rawRecord === 'object' ? site.rawRecord : site) as Record<string, any>;
  const picked =
    site.competentAdmin ||
    raw['اداره التنفيذ المختصة'] ||
    raw['ادارة التنفيذ المختصة'] ||
    raw['إدارة التنفيذ المختصة'] ||
    raw['ادارة التنفيذ'] ||
    raw['ادارة التنفيذ الفرعية'] ||
    raw['المنطقة'] ||
    raw['إدارة المنطقة'] ||
    '';
  return normalizeTahawolAdminDisplay(picked) || 'إدارة التنفيذ المختصة';
}

export function resolveTahawolSiteSector(site: any): string {
  const sec = getFilterSiteSector(site, 'TAHAWOL');
  return normalizeSectorName(sec) || sec || 'غير محدد';
}

function isUnfinishedMarker(norm: string): boolean {
  return (
    norm.includes('لم يتم') ||
    norm.includes('لم ينته') ||
    norm.includes('غير منفذ') ||
    norm.includes('جاري') ||
    norm.includes('متعذر') ||
    norm.includes('متعثر') ||
    norm.includes('معوق') ||
    norm.includes('مسئوليه العميل') ||
    norm.includes('مسؤوليه العميل') ||
    norm.includes('متوقف') ||
    norm.includes('منتظر')
  );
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
      !extNorm.includes('غير مطلوب') &&
      !isUnfinishedMarker(extNorm) &&
      (extNorm === 'تم التنفيذ' ||
        extNorm === 'تمت تنفيذ' ||
        extNorm === 'تم تنفيذ' ||
        extNorm === 'تم الانتهاء' ||
        extNorm === 'تم الانتهاء من المسار الخارجي' ||
        extNorm === 'تم التنفيذ خارجي' ||
        extNorm === 'تم الانتهاء خارجي' ||
        extNorm.startsWith('تم التنفيذ') ||
        extNorm.startsWith('تمت تنفيذ') ||
        extNorm.startsWith('تم تنفيذ') ||
        extNorm.startsWith('تم الانتهاء'))
  );
  if (isExtExplicitDone) return true;

  if (
    finalNorm &&
    !finalNorm.includes('لم يتم') &&
    (finalNorm.includes('تم الانتهاء خارجي') ||
      finalNorm.includes('تم التنفيذ خارجي') ||
      finalNorm.includes('تم الانتهاء من المسار الخارجي') ||
      finalNorm.includes('تم التنفيذ للمسار الخارجي'))
  ) {
    return true;
  }

  return false;
}

export function isTahawolInternalExecuted(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const val = String(site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '')
    .replace(/\s+/g, ' ')
    .trim();
  const norm = normalizeTahawolStatusText(val);
  const finalNorm = normalizeTahawolStatusText(
    site.classification || site.excelStatus || raw['التصنيف النهائي'] || ''
  );

  if (norm) {
    if (norm.includes('غير مطلوب') || isUnfinishedMarker(norm)) return false;
    if (
      norm === 'تم التنفيذ' ||
      norm === 'تمت تنفيذ' ||
      norm === 'تم تنفيذ' ||
      norm === 'تم الانتهاء' ||
      norm === 'تم الانتهاء من المسار الداخلي' ||
      norm === 'تم التنفيذ داخلي' ||
      norm === 'تم الانتهاء داخلي' ||
      norm === 'تم الانتهاء بالكامل' ||
      norm.startsWith('تم التنفيذ') ||
      norm.startsWith('تمت تنفيذ') ||
      norm.startsWith('تم تنفيذ') ||
      norm.startsWith('تم الانتهاء')
    ) {
      return true;
    }
    return false;
  }

  if (
    finalNorm &&
    !finalNorm.includes('غير مطلوب') &&
    !finalNorm.includes('لم يتم') &&
    (finalNorm.includes('تم الانتهاء خارجي و داخلي') ||
      finalNorm.includes('تم الانتهاء خارجي وداخلي') ||
      finalNorm.includes('تم الانتهاء داخلي') ||
      finalNorm.includes('تم التنفيذ داخلي') ||
      finalNorm.includes('تم الانتهاء من المسار الداخلي'))
  ) {
    return true;
  }

  return false;
}

export function isTahawolInternalNotRequired(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const val = String(site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '')
    .replace(/\s+/g, ' ')
    .trim();
  const norm = normalizeTahawolStatusText(val);
  if (norm) {
    return (
      !norm.includes('لم يتم') &&
      (norm.includes('غير مطلوب اعمال') || norm === 'غير مطلوب' || norm.includes('غير مطلوب'))
    );
  }
  const finalNorm = normalizeTahawolStatusText(
    site.classification || site.excelStatus || raw['التصنيف النهائي'] || ''
  );
  return Boolean(finalNorm && finalNorm.includes('غير مطلوب اعمال داخلي'));
}

export function isTahawolInternalDone(site: any): boolean {
  return isTahawolInternalExecuted(site) || isTahawolInternalNotRequired(site);
}

export function isCompletedOrNotRequired(val: unknown): boolean {
  const norm = normalizeTahawolStatusText(val);
  if (!norm) return false;
  if (norm.includes('لم يتم') || norm.includes('لم ينته') || norm.includes('غير منفذ')) return false;
  if (norm.includes('جاري') || norm.includes('متعذر') || norm.includes('معوق') || norm.includes('مسئوليه العميل') || norm.includes('متوقف') || norm.includes('منتظر')) {
    return false;
  }
  return (
    norm === 'تم التنفيذ' ||
    norm === 'تمت تنفيذ' ||
    norm === 'تم تنفيذ' ||
    norm === 'تم الانتهاء' ||
    norm.startsWith('تم التنفيذ') ||
    norm.startsWith('تمت تنفيذ') ||
    norm.startsWith('تم تنفيذ') ||
    norm.startsWith('تم الانتهاء') ||
    norm.includes('غير مطلوب اعمال') ||
    norm === 'غير مطلوب'
  );
}

export function isDigitalTransformationOverallDone(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const extVal = site.externalPath || raw['المسار الخارجي'] || '';
  const intVal = site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '';
  return (
    (isTahawolExternalDone(site) || isCompletedOrNotRequired(extVal)) &&
    (isTahawolInternalDone(site) || isCompletedOrNotRequired(intVal))
  );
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
  const intVal = normalizeTahawolStatusText(site.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '');
  const cls = normalizeTahawolStatusText(site.classification || site.excelStatus || raw['التصنيف النهائي'] || '');
  return (
    intVal.includes('مسئوليه العميل') ||
    intVal.includes('مسؤوليه العميل') ||
    cls.includes('متوقف عميل') ||
    cls.includes('متوقف علي العميل')
  );
}

export function isTahawolBlocked(site: any): boolean {
  if (!site) return false;
  const raw = site.rawRecord || site;
  const cls = normalizeTahawolStatusText(site.classification || site.excelStatus || raw['التصنيف النهائي'] || '');
  return cls.includes('متعذر') || cls.includes('معوق');
}

export function deduplicateTahawolSites(sites: any[]): any[] {
  const uniqueSites: any[] = [];
  const seenCodes = new Set<string>();
  for (const s of sites || []) {
    if (!s) continue;
    const raw = s.rawRecord || s;
    const code = String(s.siteCode || raw['الكود'] || raw.code || s.id || '').trim().toUpperCase();
    if (code) {
      if (seenCodes.has(code)) continue;
      seenCodes.add(code);
    }
    uniqueSites.push(s);
  }
  return uniqueSites;
}

export function computeTahawolKpis(sites: any[]): TahawolKpiSummary {
  const uniqueSites = deduplicateTahawolSites(sites);
  const totalSites = uniqueSites.length;
  let externalDone = 0;
  let internalExecuted = 0;
  let internalNotRequired = 0;
  let overallDone = 0;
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
    completedCount: overallDone,
    delivered: overallDone,
    pausedOnClient,
    blockedCount,
  };
}

/**
 * Computes the complete 3-tier hierarchical breakdown (Sector -> General Admin -> Competent Admin)
 * using the exact same deduplicated site pool and normalized Arabic keys as the 4 KPI cards and Filters.
 */
export function computeTahawolHierarchyBreakdown(sites: any[]): TahawolHierarchySummary {
  const uniqueSites = deduplicateTahawolSites(sites);
  const sectorMap = new Map<
    string,
    {
      name: string;
      sites: any[];
      gaMap: Map<
        string,
        {
          name: string;
          sites: any[];
          caMap: Map<string, { name: string; sites: any[] }>;
        }
      >;
    }
  >();

  for (const site of uniqueSites) {
    const secName = resolveTahawolSiteSector(site);
    const secKey = normalizeArabicSectorKey(secName) || secName;
    const gaName = resolveTahawolSiteGeneralAdmin(site);
    const gaKey = normalizeTahawolAdminKey(gaName) || gaName;
    const caName = resolveTahawolSiteCompetentAdmin(site);
    const caKey = normalizeTahawolAdminKey(caName) || caName;

    if (!sectorMap.has(secKey)) {
      sectorMap.set(secKey, { name: secName, sites: [], gaMap: new Map() });
    }
    const secEntry = sectorMap.get(secKey)!;
    secEntry.sites.push(site);

    if (!secEntry.gaMap.has(gaKey)) {
      secEntry.gaMap.set(gaKey, { name: gaName, sites: [], caMap: new Map() });
    }
    const gaEntry = secEntry.gaMap.get(gaKey)!;
    gaEntry.sites.push(site);

    if (!gaEntry.caMap.has(caKey)) {
      gaEntry.caMap.set(caKey, { name: caName, sites: [] });
    }
    gaEntry.caMap.get(caKey)!.sites.push(site);
  }

  const sectors: TahawolHierarchySectorNode[] = [];
  const allGeneralAdmins: TahawolHierarchyGeneralAdminNode[] = [];
  const allCompetentAdmins: TahawolHierarchyCompetentNode[] = [];

  for (const [secKey, secVal] of sectorMap.entries()) {
    const generalAdmins: TahawolHierarchyGeneralAdminNode[] = [];
    for (const [gaKey, gaVal] of secVal.gaMap.entries()) {
      const competentAdmins: TahawolHierarchyCompetentNode[] = [];
      for (const [caKey, caVal] of gaVal.caMap.entries()) {
        const caNode: TahawolHierarchyCompetentNode = {
          key: `${secKey}::${gaKey}::${caKey}`,
          name: caVal.name,
          parentGeneralAdmin: gaVal.name,
          parentSector: secVal.name,
          sites: caVal.sites,
          kpis: computeTahawolKpis(caVal.sites),
        };
        competentAdmins.push(caNode);
        allCompetentAdmins.push(caNode);
      }
      competentAdmins.sort((a, b) => b.kpis.totalSites - a.kpis.totalSites);

      const gaNode: TahawolHierarchyGeneralAdminNode = {
        key: `${secKey}::${gaKey}`,
        name: gaVal.name,
        parentSector: secVal.name,
        sites: gaVal.sites,
        kpis: computeTahawolKpis(gaVal.sites),
        competentAdmins,
      };
      generalAdmins.push(gaNode);
      allGeneralAdmins.push(gaNode);
    }
    generalAdmins.sort((a, b) => b.kpis.totalSites - a.kpis.totalSites);

    sectors.push({
      key: secKey,
      name: secVal.name,
      sites: secVal.sites,
      kpis: computeTahawolKpis(secVal.sites),
      generalAdmins,
    });
  }

  sectors.sort((a, b) => b.kpis.totalSites - a.kpis.totalSites);
  allGeneralAdmins.sort((a, b) => b.kpis.totalSites - a.kpis.totalSites);
  allCompetentAdmins.sort((a, b) => b.kpis.totalSites - a.kpis.totalSites);

  return {
    totals: computeTahawolKpis(uniqueSites),
    sectors,
    allGeneralAdmins,
    allCompetentAdmins,
  };
}

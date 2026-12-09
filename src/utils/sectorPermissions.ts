// src/utils/sectorPermissions.ts
// Robust normalization, canonical grouping, and permission matching for Egyptian telecom sectors

export const CANONICAL_SECTORS = [
  'قطاع إسكندرية والساحل',
  'قطاع شرق الدلتا',
  'قطاع مناطق غرب الدلتا',
  'قطاع مناطق وسط الدلتا',
  'قطاع مناطق السويس',
  'قطاع مناطق الإسماعيلية',
  'قطاع مناطق القاهرة الكبرى',
  'قطاع مناطق الجيزة وأكتوبر',
  'قطاع مناطق الصعيد',
] as const;

export const EXECUTION_SECTOR_OPTIONS = [
  'إسكندرية و الساحل',
  'قطاع الشرقية',
  'قطاع الغربية',
  'القاهرة الكبرى',
  'قطاع مناطق الجيزة وأكتوبر',
  'المنطقة الجنوبية',
  'قطاع مناطق وسط الدلتا',
  'قطاع مناطق السويس',
  'قطاع مناطق الإسماعيلية',
] as const;

export type CanonicalSector = typeof CANONICAL_SECTORS[number];

/**
 * Normalizes Arabic text for comparison:
 * - Strips zero-width characters and extra whitespace
 * - Unifies Alif (أ, إ, آ -> ا), Taa Marbuta (ة -> ه), Yaa (ى -> ي)
 * - Unifies optional spacing around conjunction "و" (e.g. "إسكندرية والساحل" === "إسكندرية و الساحل")
 */
export function normalizeArabicSectorKey(text?: string | null): string {
  if (!text) return '';
  return String(text)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/(\S)\s+و\s+(\S)/g, '$1 و$2')
    .replace(/(\S)\s+و(\S)/g, '$1 و$2')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Infers canonical execution sector from a General Administration name
 * when a record's direct sector field is missing or unmapped.
 */
export function inferSectorFromGeneralAdmin(generalAdmin?: string | null): string {
  const norm = normalizeArabicSectorKey(generalAdmin);
  if (!norm) return '';

  if (norm.includes('اسكندر') || norm.includes('ساحل') || norm.includes('مطروح')) {
    return 'إسكندرية و الساحل';
  }
  if (
    norm.includes('شرق الدلتا') ||
    norm.includes('مدن القناه') ||
    norm.includes('القناه') ||
    norm.includes('سيناء') ||
    norm.includes('سويس') ||
    norm.includes('اسماعيل') ||
    norm.includes('الشرقيه')
  ) {
    return 'قطاع الشرقية';
  }
  if (norm.includes('وسط الدلتا') || norm.includes('غرب الدلتا') || norm.includes('الغربيه')) {
    return 'قطاع الغربية';
  }
  if (norm.includes('قاهره')) {
    return 'القاهرة الكبرى';
  }
  if (norm.includes('جيزه') || norm.includes('اكتوبر')) {
    return 'قطاع مناطق الجيزة وأكتوبر';
  }
  if (norm.includes('صعيد') || norm.includes('جنوب') || norm.includes('اسوان') || norm.includes('اسيوط') || norm.includes('سوهاج')) {
    return 'المنطقة الجنوبية';
  }
  return '';
}

/**
 * Normalizes FTTS Sector (القطاع) display & storage names into single canonical labels:
 * 1. Alexandria & North Coast variants -> "إسكندرية و الساحل"
 * 2. Eastern Sector variants ("المنطقة الشرقية", "المنطقة الشرقية والغربية", "قطاع الشرقية") -> "قطاع الشرقية"
 * 3. Western Sector variants ("قطاع الغربية", "المنطقة الغربية") -> "قطاع الغربية"
 */
export function normalizeSectorName(sector?: string | null): string {
  if (!sector) return '';
  const trimmed = String(sector)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed) return '';

  const norm = trimmed
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  // 1. Alexandria & North Coast variants -> "إسكندرية و الساحل"
  if (
    (norm.includes('اسكندر') && (norm.includes('ساحل') || norm.includes('مطروح'))) ||
    norm === 'اسكندريه والساحل' ||
    norm === 'اسكندريه و الساحل' ||
    norm === 'الاسكندريه والساحل' ||
    norm === 'الاسكندريه و الساحل' ||
    norm === 'قطاع اسكندريه والساحل' ||
    norm === 'قطاع الاسكندريه والساحل' ||
    norm === 'قطاع اسكندريه والساحل الشمالي' ||
    norm === 'قطاع الاسكندريه والساحل الشمالي'
  ) {
    return 'إسكندرية و الساحل';
  }

  // 2. Eastern Sector variants -> "قطاع الشرقية"
  if (
    norm === 'المنطقه الشرقيه' ||
    norm === 'المنطقه الشرقيه والغربيه' ||
    norm === 'المنطقه الشرقيه و الغربيه' ||
    norm === 'تنفيذ شبكات المنطقه الشرقيه والغربيه' ||
    norm === 'قطاع تنفيذ الشبكات الشرقيه' ||
    norm === 'قطاع تنفيذ شبكات الشرقيه' ||
    norm === 'تنفيذ الشرقيه' ||
    norm === 'قطاع الشرقيه' ||
    norm === 'قطاعات المنطقه الشرقيه' ||
    norm === 'الشرقيه'
  ) {
    return 'قطاع الشرقية';
  }

  // 3. Western Sector variants -> "قطاع الغربية"
  if (
    norm === 'قطاع الغربيه' ||
    norm === 'قطاع تنفيذ شبكات الغربيه' ||
    norm === 'قطاع تنفيذ الشبكات الغربيه' ||
    norm === 'تنفيذ الغربيه' ||
    norm === 'المنطقه الغربيه' ||
    norm === 'قطاعات المنطقه الغربيه' ||
    norm === 'الغربيه'
  ) {
    return 'قطاع الغربية';
  }

  // 4. Greater Cairo / Giza & October / Southern variants
  if (norm === 'تنفيذ القاهره' || norm === 'القاهره الكبري' || norm === 'قطاع القاهره الكبري') {
    return 'القاهرة الكبرى';
  }
  if (norm === 'تنفيذ الجيزه واكتوبر' || norm === 'تنفيذ الجيزه و اكتوبر' || norm === 'الجيزه واكتوبر') {
    return 'قطاع مناطق الجيزة وأكتوبر';
  }
  if (norm === 'تنفيذ الجنوبيه' || norm === 'المنطقه الجنوبيه' || norm === 'قطاع المنطقه الجنوبيه') {
    return 'المنطقة الجنوبية';
  }

  return trimmed;
}

/**
 * Deterministic, mutually exclusive sector resolver for grouping, counting, and filtering.
 * Guarantees every site record maps to AT MOST ONE canonical sector bucket so that:
 *   sum(all sector counts) === filteredSites.length
 * without double-counting (e.g. Orange records whose parent directorate is
 * "تنفيذ شبكات المنطقة الشرقية والغربية" while their execution sector is "تنفيذ الغربية").
 */
export function getCanonicalSiteSector(site: any, isEtahaOrTahawol = false): string {
  if (!site || typeof site !== 'object') return 'غير محدد';
  const raw = (site.rawRecord && typeof site.rawRecord === 'object' ? site.rawRecord : site) as Record<string, any>;

  if (isEtahaOrTahawol) {
    const etahaSec = String(
      site.executionSector ||
        raw['قطاع التنفيذ'] ||
        site.sector ||
        raw['القطاعات'] ||
        raw['رئاسة القطاعات'] ||
        raw['رئاسة قطاعات التنفيذ'] ||
        raw['القطاع'] ||
        ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    return etahaSec || 'غير محدد';
  }

  const rawExec = String(
    site.executionSector ||
      raw['قطاع التنفيذ'] ||
      raw['Exc sector'] ||
      raw['Exc Sectores'] ||
      ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  const rawMain = String(
    site.sector ||
      raw['رئاسة قطاعات التنفيذ'] ||
      raw['رئاسة القطاعات '] ||
      raw['رئاسة القطاعات'] ||
      raw['القطاعات'] ||
      raw['القطاع'] ||
      raw['Sectore'] ||
      raw['Sectores'] ||
      ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  const mainNorm = rawMain
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();

  const isCombinedParentHeader =
    mainNorm.includes('الشرقيه والغربيه') || mainNorm.includes('الشرقيه و الغربيه');

  const chosen =
    (site.company === 'Orange' || isCombinedParentHeader) && rawExec && rawExec !== 'غير محدد'
      ? rawExec
      : rawMain || rawExec;

  if ((site._preserveExactSector || raw._preserveExactSector) && chosen) {
    return chosen;
  }

  const normalized = normalizeSectorName(chosen);
  return normalized || chosen || 'غير محدد';
}

/**
 * Single authoritative sector label resolver for Filter dropdown options, option counts,
 * and active dashboard table filtering across FTTS, Availability (Etaha), and Digital Transformation (Tahawol).
 * Ensures option labels, filter counts, and filtered table rows NEVER diverge.
 */
export function getFilterSiteSector(site: any, activeScope?: string): string {
  if (!site || typeof site !== 'object') return 'غير محدد';
  const raw = (site.rawRecord && typeof site.rawRecord === 'object' ? site.rawRecord : site) as Record<string, any>;
  const idStr = String(site.id || '').trim().toUpperCase();
  const isEtahaScope =
    activeScope === 'ETAHA' ||
    activeScope === 'AVAILABILITY' ||
    idStr.startsWith('ETAH-');
  const isTahawolScope =
    activeScope === 'TAHAWOL' ||
    idStr.startsWith('DT-');

  const generalAdminRaw = String(
    site.generalAdmin ||
      raw['الادارة العامة المنفذة'] ||
      raw['الادارة العامة لتنفيذ الشبكات'] ||
      raw['الادارة العامة للتنفيذ'] ||
      raw['الادارة العامة للمنطقة'] ||
      raw['الإدارة العامة'] ||
      raw['الإدارة العامة للتنفيذ'] ||
      ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  if (isEtahaScope) {
    const etahaSec = String(
      site.executionSector ||
        raw['قطاع التنفيذ'] ||
        site.sector ||
        raw['القطاعات'] ||
        raw['رئاسة القطاعات'] ||
        raw['رئاسة قطاعات التنفيذ'] ||
        raw['القطاع'] ||
        ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (etahaSec && etahaSec !== 'غير محدد') return etahaSec;
    return inferSectorFromGeneralAdmin(generalAdminRaw) || 'غير محدد';
  }

  if (isTahawolScope) {
    const dtSec = String(
      site.executionSector ||
        raw['قطاع التنفيذ'] ||
        site.sector ||
        raw['رئاسة القطاعات'] ||
        raw['القطاعات'] ||
        raw['القطاع'] ||
        ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    if ((site._preserveExactSector || raw._preserveExactSector) && dtSec) {
      return dtSec;
    }

    if (dtSec && dtSec !== 'غير محدد') {
      return normalizeSectorName(dtSec) || dtSec;
    }
    return inferSectorFromGeneralAdmin(generalAdminRaw) || 'غير محدد';
  }

  const resolved = getCanonicalSiteSector(site, false);
  if (resolved && resolved !== 'غير محدد') return resolved;
  return inferSectorFromGeneralAdmin(generalAdminRaw) || 'غير محدد';
}

export function doesSiteMatchFilterSector(
  site: any,
  targetSector: string,
  activeScope?: string
): boolean {
  const targetClean = String(targetSector || '').replace(/\s+/g, ' ').trim();
  if (!targetClean) return true;
  const siteSec = getFilterSiteSector(site, activeScope);
  if (siteSec === targetClean) return true;
  if (normalizeArabicSectorKey(siteSec) === normalizeArabicSectorKey(targetClean)) {
    return true;
  }
  const canonSite = normalizeSectorName(siteSec);
  const canonTarget = normalizeSectorName(targetClean);
  return Boolean(
    canonSite &&
      canonTarget &&
      normalizeArabicSectorKey(canonSite) === normalizeArabicSectorKey(canonTarget)
  );
}

/**
 * Standardize Arabic text for fuzzy sector matching:
 * - Unifies Hamzas (أ, إ, آ -> ا)
 * - Unifies Taa Marbuta (ة -> ه)
 * - Unifies Alef Maqsura (ى -> ي)
 * - Removes common organizational prefixes (قطاع, مناطق, منطقة, رئاسة, رئاسه)
 * - Cleans spaces and punctuation
 */
export function normalizeSectorString(text?: string | null): string {
  if (!text) return '';
  return text
    .toString()
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/^(قطاع|مناطق|منطقة|رئاسة|رئاسه)\s+/g, '')
    .replace(/^(قطاع|مناطق|منطقة|رئاسة|رئاسه)\s+/g, '') // twice if "قطاع مناطق"
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Maps any variant/synonym of a sector name to its official unified Canonical Name:
 * 1. شرق الدلتا: ("قطاع شرق الدلتا 1", "شرق الدلتا 2", "قطاع مناطق شرق الدلتا 1", ...) -> "قطاع شرق الدلتا"
 * 2. إسكندرية والساحل: ("قطاع مناطق مطروح والساحل الشمالي", "الساحل الشمالي", "الإسكندرية", "مطروح", ...) -> "قطاع إسكندرية والساحل"
 * 3. غرب الدلتا: ("مناطق غرب الدلتا", "قطاع مناطق غرب الدلتا", "غرب الدلتا") -> "قطاع مناطق غرب الدلتا"
 * 4. وسط الدلتا: ("مناطق وسط الدلتا", "قطاع مناطق وسط الدلتا", "وسط الدلتا") -> "قطاع مناطق وسط الدلتا"
 * 5. السويس: ("منطقة السويس", "قطاع مناطق السويس", "السويس") -> "قطاع مناطق السويس"
 * 6. الإسماعيلية: ("منطقة الاسماعيليه", "قطاع مناطق الإسماعيلية", "الإسماعيلية") -> "قطاع مناطق الإسماعيلية"
 */
export function toCanonicalSector(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.toString().trim();
  const norm = normalizeSectorString(trimmed);

  if (norm === 'all' || trimmed.toUpperCase() === 'ALL' || norm.includes('كافه') || norm.includes('الاداره العامه المركزيه')) {
    return 'ALL';
  }

  // 1. شرق الدلتا / المنطقة الشرقية
  if (norm.includes('شرق')) {
    return 'قطاع شرق الدلتا';
  }

  // 2. إسكندرية والساحل ومطروح
  if (norm.includes('اسكندر') || norm.includes('ساحل') || norm.includes('مطروح')) {
    return 'قطاع إسكندرية والساحل';
  }

  // 3. غرب الدلتا / المنطقة الغربية
  if (norm.includes('غرب')) {
    return 'قطاع مناطق غرب الدلتا';
  }

  // 4. وسط الدلتا
  if (norm.includes('وسط الدلتا')) {
    return 'قطاع مناطق وسط الدلتا';
  }

  // 5. الإسماعيلية
  if (norm.includes('اسماعيل')) {
    return 'قطاع مناطق الإسماعيلية';
  }

  // 6. السويس وسيناء
  if (norm.includes('سويس') || norm.includes('سيناء')) {
    return 'قطاع مناطق السويس';
  }

  // 7. القاهرة الكبرى
  if (norm.includes('قاهره') || norm.includes('قاهرة')) {
    return 'قطاع مناطق القاهرة الكبرى';
  }

  // 8. الجيزة وأكتوبر
  if (norm.includes('اكتوبر') || norm.includes('جيزه')) {
    return 'قطاع مناطق الجيزة وأكتوبر';
  }

  // 9. الصعيد / قبلي / المنطقة الجنوبية
  if (norm.includes('صعيد') || norm.includes('قبلي') || norm.includes('جنوب')) {
    return 'قطاع مناطق الصعيد';
  }

  return trimmed;
}

/**
 * Check if two sector names match under canonical and fuzzy normalization rules.
 */
export function isSectorMatch(userSector?: string | null, targetSector?: string | null): boolean {
  if (!userSector) return false;
  if (userSector.toUpperCase() === 'ALL') return true;
  if (!targetSector) return false;

  const uCanon = toCanonicalSector(userSector);
  const tCanon = toCanonicalSector(targetSector);

  // Direct canonical match
  if (uCanon && tCanon && uCanon === tCanon) return true;

  const uNorm = normalizeSectorString(userSector);
  const tNorm = normalizeSectorString(targetSector);

  if (!uNorm || !tNorm) return false;
  if (uNorm === tNorm) return true;

  // Geographic checks:
  if (uCanon === 'قطاع إسكندرية والساحل') {
    return tNorm.includes('اسكندر') || tNorm.includes('ساحل') || tNorm.includes('مطروح');
  }
  if (uCanon === 'قطاع شرق الدلتا') {
    return tNorm.includes('شرق الدلتا');
  }
  if (uCanon === 'قطاع مناطق غرب الدلتا') {
    return tNorm.includes('غرب الدلتا');
  }
  if (uCanon === 'قطاع مناطق وسط الدلتا') {
    return tNorm.includes('وسط الدلتا');
  }
  if (uCanon === 'قطاع مناطق السويس') {
    return tNorm.includes('سويس') || tNorm.includes('سيناء');
  }
  if (uCanon === 'قطاع مناطق الإسماعيلية') {
    return tNorm.includes('اسماعيل');
  }

  return uNorm.includes(tNorm) || tNorm.includes(uNorm);
}

/**
 * Collects all raw sector/region/administration values from any module record
 * (WE, Vodafone, Orange, Etaha/Availability, Tahawol/Digital Transformation, Fiberization).
 */
export function collectRecordSectorFields(record: any): string[] {
  if (!record || typeof record !== 'object') return [];
  const raw = (record.rawRecord && typeof record.rawRecord === 'object') ? record.rawRecord : {};
  const dataObj = (record.data && typeof record.data === 'object') ? record.data : {};
  const candidates = [
    record['Sectore'],
    record['Sectores'],
    record['sector'],
    record.sector,
    record['Exc sector'],
    record['Exc Sectores'],
    record['قطاع التنفيذ'],
    record['رئاسة قطاعات التنفيذ'],
    record['رئاسة القطاعات'],
    record['رئاسة القطاعات '],
    record['القطاعات'],
    record['القطاع'],
    record.executionSectors,
    record.regionalSectors,
    record.executionGMs,
    record.regionalGMs,
    record.regionalDirectors,
    record['Zone'],
    record['Exc Zone'],
    record['الادارة العامة المنفذة'],
    record['generalAdmin'],
    record['اداره التنفيذ المختصه'],
    record['الادارة العامة لتنفيذ الشبكات'],
    record['المحافظة'],
    raw['Sectore'],
    raw['Sectores'],
    raw['sector'],
    raw['Exc sector'],
    raw['Exc Sectores'],
    raw['قطاع التنفيذ'],
    raw['رئاسة قطاعات التنفيذ'],
    raw['رئاسة القطاعات'],
    raw['رئاسة القطاعات '],
    raw['القطاعات'],
    raw['القطاع'],
    raw['الادارة العامة المنفذة'],
    raw['المحافظة'],
    dataObj['Sectore'],
    dataObj['Sectores'],
    dataObj['sector'],
    dataObj['Exc sector'],
    dataObj['Exc Sectores'],
    dataObj['قطاع التنفيذ'],
    dataObj['رئاسة قطاعات التنفيذ'],
    dataObj['القطاعات'],
    dataObj['القطاع'],
    dataObj['execution_sectors'],
    dataObj['regional_sectors'],
  ];
  return Array.from(
    new Set(
      candidates
        .map((v) => String(v ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim())
        .filter((v) => Boolean(v) && v !== 'غير محدد' && v !== '-')
    )
  );
}

/**
 * Extract canonical sector name from any record structure (WeRecord, Etaha, Tahawol, Fiberization, or SiteRecord).
 */
export function extractRecordSector(record: any): string {
  if (!record) return '';
  const fields = collectRecordSectorFields(record);
  if (fields.length === 0) return '';
  return toCanonicalSector(fields[0]);
}

/**
 * Checks if a record belongs strictly to a user's sector domain across all modules.
 */
export function isRecordInSector(userSector?: string | null, record?: any): boolean {
  if (!userSector) return false;
  if (String(userSector).trim().toUpperCase() === 'ALL') return true;
  if (!record) return false;

  const uCanon = toCanonicalSector(userSector);

  // Check primary and multi-module sector fields
  const fields = collectRecordSectorFields(record);
  for (const fieldVal of fields) {
    if (normalizeSectorName(fieldVal) === normalizeSectorName(userSector)) {
      return true;
    }
    if (fieldVal.toLowerCase() === String(userSector).trim().toLowerCase()) {
      return true;
    }
    if (normalizeSectorString(fieldVal) === normalizeSectorString(userSector)) {
      return true;
    }
    if (toCanonicalSector(fieldVal) === uCanon) {
      return true;
    }
  }

  const code = (record.siteCode || record['site code'] || (record as any).site_code || '').toString().toUpperCase();
  const normalizedJoined = fields.map((f) => normalizeSectorString(f)).join(' | ');

  // 1. إسكندرية والساحل ومطروح
  if (uCanon === 'قطاع إسكندرية والساحل') {
    return (
      normalizedJoined.includes('اسكندر') ||
      normalizedJoined.includes('ساحل') ||
      normalizedJoined.includes('مطروح') ||
      normalizedJoined.includes('برج العرب')
    );
  }

  // 2. شرق الدلتا
  if (uCanon === 'قطاع شرق الدلتا') {
    return normalizedJoined.includes('شرق الدلتا') || normalizedJoined.includes('شرقيه');
  }

  // 3. غرب الدلتا
  if (uCanon === 'قطاع مناطق غرب الدلتا') {
    return normalizedJoined.includes('غرب الدلتا') || normalizedJoined.includes('غربيه');
  }

  // 4. وسط الدلتا
  if (uCanon === 'قطاع مناطق وسط الدلتا') {
    return normalizedJoined.includes('وسط الدلتا');
  }

  // 5. الإسماعيلية
  if (uCanon === 'قطاع مناطق الإسماعيلية') {
    return normalizedJoined.includes('اسماعيل') || code.startsWith('LSINI');
  }

  // 6. السويس
  if (uCanon === 'قطاع مناطق السويس') {
    return (
      normalizedJoined.includes('سويس') ||
      normalizedJoined.includes('سيناء') ||
      code.startsWith('LSINS') ||
      code.startsWith('BSIN')
    );
  }

  // 7. القاهرة الكبرى
  if (uCanon === 'قطاع مناطق القاهرة الكبرى') {
    return normalizedJoined.includes('قاهره');
  }

  // 8. الجيزة وأكتوبر
  if (uCanon === 'قطاع مناطق الجيزة وأكتوبر') {
    return normalizedJoined.includes('اكتوبر') || normalizedJoined.includes('جيزه');
  }

  // 9. الصعيد
  if (uCanon === 'قطاع مناطق الصعيد') {
    return (
      normalizedJoined.includes('صعيد') ||
      normalizedJoined.includes('قبلي') ||
      normalizedJoined.includes('جنوب')
    );
  }

  return isSectorMatch(userSector, extractRecordSector(record));
}

/**
 * Checks whether a target sector string is included in a user's allowedSectors array.
 */
export function isSectorAllowed(allowedSectors?: string[] | null, targetSector?: string | null): boolean {
  if (!Array.isArray(allowedSectors) || allowedSectors.length === 0) return false;
  if (allowedSectors.some((s) => String(s || '').trim().toUpperCase() === 'ALL')) return true;
  if (!targetSector || !String(targetSector).trim()) return false;
  return allowedSectors.some((allowed) => isSectorMatch(allowed, targetSector));
}

/**
 * Checks whether a site/record belongs to any of the user's allowed execution sectors.
 */
export function isRecordInAllowedSectors(allowedSectors?: string[] | null, record?: any): boolean {
  if (!Array.isArray(allowedSectors) || allowedSectors.length === 0) return false;
  if (allowedSectors.some((s) => String(s || '').trim().toUpperCase() === 'ALL')) return true;
  if (!record) return false;
  return allowedSectors.some((allowed) => isRecordInSector(allowed, record));
}

/**
 * Returns true if the user has global ('ALL' / Admin) sector visibility.
 */
export function hasGlobalSectorAccess(
  user?: { role?: string; sector?: string; allowedSectors?: string[] } | null
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (String(user.sector || '').trim().toUpperCase() === 'ALL') return true;
  return Array.isArray(user.allowedSectors) && user.allowedSectors.some((s) => String(s || '').trim().toUpperCase() === 'ALL');
}

/**
 * Returns the normalized non-empty allowed sectors array for a user.
 */
export function getUserAllowedSectors(
  user?: { role?: string; sector?: string; allowedSectors?: string[] } | null
): string[] {
  if (!user) return [];
  if (hasGlobalSectorAccess(user)) return ['ALL'];
  if (Array.isArray(user.allowedSectors) && user.allowedSectors.length > 0) {
    return user.allowedSectors.map((s) => String(s || '').trim()).filter(Boolean);
  }
  const single = String(user.sector || '').trim();
  return single ? [single] : [];
}

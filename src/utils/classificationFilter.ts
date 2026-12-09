import type { SiteRecord } from '../types/dashboard';
import { getSiteClassification } from '../data/dashboardData';
import { isElectricalInProgressSite } from './weSiteMerge';

const INVISIBLE_OR_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
const ARABIC_DIACRITICS_OR_TATWEEL_RE = /[\u0640\u064B-\u065F\u0670]/g;

/**
 * Strips invisible zero-width/bidi characters, tatweel, and Arabic diacritics,
 * collapses whitespace, and trims edges while preserving Arabic letter forms for display.
 */
export function cleanDisplayClassificationText(val?: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u00A0/g, ' ')
    .replace(INVISIBLE_OR_BIDI_RE, '')
    .replace(ARABIC_DIACRITICS_OR_TATWEEL_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Unified Arabic text normalization for grouping & matching:
 * - Strips zero-width/bidi/tatweel/diacritics and collapses spaces
 * - Normalizes Alif variants (أ/إ/آ -> ا)
 * - Normalizes Alif Maqsura / Yaa (ى -> ي)
 * - Normalizes Taa Marbuta / Haa (ة -> ه)
 */
export function normalizeArabicClassificationText(val?: unknown): string {
  const cleaned = cleanDisplayClassificationText(val);
  if (!cleaned) return '';
  return cleaned
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

/**
 * Detects "تم التشغيل فايبر" and its misspelled/distorted variants without the proper alif in "فايبر"
 * (such as "تم التشغيل فيبر", "تم تشغيل فيبر", "تم التشغيل فبر", "تم التشغيل فائبر", etc.).
 */
export function isFiberOperationClassification(val?: unknown): boolean {
  const norm = normalizeArabicClassificationText(val);
  if (!norm) return false;
  if (norm === 'فيبر' || norm === 'فايبر' || norm === 'مشغل') return true;
  if (norm.includes('فايبر') || norm.includes('فيبر')) return true;
  if ((norm.includes('تشغيل') || norm.includes('تم تشغيل')) && /ف[اأإآ\s]?[يئ]?بر/.test(norm)) {
    return true;
  }
  return false;
}

/**
 * Canonical grouping key so spelling variants like "جاري تصاريح", "جارى تصاريح",
 * "جاري  تصاريح", "جاري التصاريح", and "تم التشغيل فيبر" / "تم التشغيل فايبر"
 * merge into a single bucket.
 */
export function getClassificationGroupingKey(val?: unknown): string {
  const norm = normalizeArabicClassificationText(val);
  if (!norm) return '';
  if (norm === 'جاري تصاريح' || norm === 'جاري التصاريح') {
    return 'جاري تصاريح';
  }
  if (isFiberOperationClassification(norm)) {
    return 'تم التشغيل فايبر';
  }
  return norm;
}

const CANONICAL_DISPLAY_BY_KEY: Record<string, string> = {
  'جاري تصاريح': 'جاري تصاريح',
  'تم التشغيل فايبر': 'تم التشغيل فايبر',
  'جاري المعاينه': 'جاري المعاينة',
  'جاري العمل كهربي': 'جاري العمل كهربي',
  'جاري العمل مدني': 'جاري العمل مدني',
  'تم الانتهاء': 'تم الانتهاء',
  'تم الانتهاء كهربي': 'تم الانتهاء كهربي',
  'تم الانتهاء كهربي ولم يتم التسليم للمنطقه': 'تم الانتهاء كهربي ولم يتم التسليم للمنطقة',
};

function scoreArabicDisplayQuality(label: string): number {
  let score = 0;
  if (label.endsWith('ي') || /\sي|\Sي\s/.test(label)) score += 2;
  if (label.endsWith('ة')) score += 2;
  if (/[أإآ]/.test(label)) score += 1;
  if (label.endsWith('ى')) score -= 2;
  return score;
}

function preferCanonicalDisplayLabel(existing: string, candidate: string, groupKey: string): string {
  const fixed = CANONICAL_DISPLAY_BY_KEY[groupKey];
  if (fixed) return fixed;
  return scoreArabicDisplayQuality(candidate) > scoreArabicDisplayQuality(existing)
    ? candidate
    : existing;
}

export function getRawSiteClassificationLabel(site: SiteRecord): string {
  return cleanDisplayClassificationText(
    site.classification || site.rawRecord?.['التصنيف'] || site.rawRecord?.['التصنيف (مدني)'] || ''
  );
}

/**
 * Resolves a site's canonical classification option label for the Classification filter,
 * applying operator-specific rollups and Arabic spelling normalization.
 */
export function resolveSiteFilterClassificationLabel(site: SiteRecord): string {
  const rawCls = getRawSiteClassificationLabel(site);
  if (!rawCls) return '';

  const norm = normalizeArabicClassificationText(rawCls);

  if (
    site.company === 'Vodafone' &&
    (norm === 'متعذرات' || norm === 'متعذر' || norm === 'تعذر' || norm === 'متعثر' || norm === 'متعثرات')
  ) {
    return 'متعذر';
  }

  if (site.company === 'WE') {
    if (isFiberOperationClassification(norm)) {
      return 'تم التشغيل فايبر';
    }
    if (norm === 'تم مدني' || norm.includes('تم مدني') || (norm.includes('مدن') && norm.startsWith('تم') && !norm.includes('انتهاء'))) {
      return 'جاري كهربي';
    }
    if (norm === 'جاري العمل' || norm === 'جاري خارجي' || norm === 'جاري العمل مدني') {
      return 'جاري مدني';
    }
    if (norm === 'جاري العمل كهربي') {
      return 'جاري كهربي';
    }
  }

  if (site.company === 'Orange') {
    if (norm.includes('الانتهاء مدني') || norm === 'تم مدني' || norm.includes('تم مدني')) {
      return 'جاري كهربي';
    }
    if (norm.includes('تشغيل') || norm.includes('فايبر') || norm.includes('فيبر') || norm.includes('انتهاء') || norm.includes('تسليم')) {
      return 'تم الانتهاء';
    }
    if (norm === 'جاري العمل كهربي' || norm.includes('كهرب')) {
      return 'جاري كهربي';
    }
    if (norm === 'جاري العمل مدني' || norm === 'جاري العمل') {
      return 'جاري مدني';
    }
    if (norm === 'متعذر' || norm === 'متعذرات' || norm === 'تعذر') {
      return 'متعذرات';
    }
  }

  const groupKey = getClassificationGroupingKey(rawCls);
  return CANONICAL_DISPLAY_BY_KEY[groupKey] || rawCls;
}

/**
 * Builds deduplicated classification options merged by normalized Arabic key with exact site counts.
 */
export function buildClassificationOptionsWithCounts(
  sites: SiteRecord[]
): Array<{ value: string; key: string; count: number }> {
  const buckets = new Map<string, { value: string; key: string; count: number }>();

  for (const s of sites) {
    const resolved = resolveSiteFilterClassificationLabel(s);
    if (!resolved || resolved === 'غير محدد') continue;
    const key = getClassificationGroupingKey(resolved);
    if (!key) continue;

    const existing = buckets.get(key);
    if (existing) {
      existing.value = preferCanonicalDisplayLabel(existing.value, resolved, key);
      existing.count += 1;
    } else {
      buckets.set(key, {
        value: CANONICAL_DISPLAY_BY_KEY[key] || resolved,
        key,
        count: 1,
      });
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.value.localeCompare(b.value, 'ar'));
}

export function buildClassificationOptions(sites: SiteRecord[]): string[] {
  return buildClassificationOptionsWithCounts(sites).map((item) => item.value);
}

/**
 * Matches a site against a selected Classification filter option using unified Arabic normalization,
 * guaranteeing that merged filter counts match filtered rows 1:1.
 */
export function doesSiteMatchClassificationFilter(
  site: SiteRecord,
  selectedOption: string,
  cachedSiteCat?: string
): boolean {
  const targetClean = cleanDisplayClassificationText(selectedOption);
  if (!targetClean) return true;

  const targetKey = getClassificationGroupingKey(targetClean);
  const siteCat = cachedSiteCat ?? getSiteClassification(site);
  const resolved = resolveSiteFilterClassificationLabel(site);
  const resolvedKey = getClassificationGroupingKey(resolved);
  const rawKey = getClassificationGroupingKey(getRawSiteClassificationLabel(site));
  const siteCatKey = getClassificationGroupingKey(siteCat);

  if (targetClean === 'جاري كهربي') {
    if (siteCat === 'جاري العمل' && isElectricalInProgressSite(site)) return true;
    return resolvedKey === targetKey;
  }
  if (targetClean === 'جاري مدني') {
    if (siteCat === 'جاري العمل' && !isElectricalInProgressSite(site)) return true;
    return resolvedKey === targetKey;
  }
  if (targetKey === 'متعذرات' || targetKey === 'متعذر') {
    return (
      siteCat === 'متعذر' ||
      rawKey === 'متعذرات' ||
      rawKey === 'متعذر' ||
      resolvedKey === 'متعذرات' ||
      resolvedKey === 'متعذر'
    );
  }

  return (
    resolvedKey === targetKey ||
    (site.company !== 'Orange' && (rawKey === targetKey || siteCatKey === targetKey))
  );
}

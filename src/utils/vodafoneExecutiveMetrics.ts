// src/utils/vodafoneExecutiveMetrics.ts
// Precision RTL 5-Stage Progress Bar & Hierarchical Classification Engine for Vodafone FTTS
// Exact RTL Segment Order:
//   1. Rightmost: Completed (ما تم الانتهاء) -> #10B981
//   2. Civil in Progress (جاري مدني - includes جاري تصاريح) -> #0EA5E9
//   3. Electrical in Progress (جاري كهربي) -> #F59E0B
//   4. Survey / Inspection (جاري معاينة) -> #F97316
//   5. Leftmost: Obstacles / Blocked (المتعذرات والمعوقات) -> #EF4444

import type { SiteRecord } from '../types/dashboard';
import { getSiteClassification } from '../data/dashboardData';

export type VodafoneStageKey =
  | 'completed'
  | 'civil'
  | 'electrical'
  | 'survey'
  | 'blocked';

export interface VodafoneStageConfig {
  key: VodafoneStageKey;
  labelAr: string;
  labelEn: string;
  hex: string;
  tailwindBg: string;
  hoverBg: string;
  textOnBar: string;
  filterStatus: string;
}

export const VODAFONE_STAGE_ORDER: VodafoneStageConfig[] = [
  {
    key: 'completed',
    labelAr: 'ما تم الانتهاء',
    labelEn: 'Completed',
    hex: '#10B981',
    tailwindBg: 'bg-emerald-500',
    hoverBg: 'hover:bg-emerald-600',
    textOnBar: 'text-white',
    filterStatus: 'تم الانتهاء',
  },
  {
    key: 'civil',
    labelAr: 'جاري مدني',
    labelEn: 'Civil in Progress',
    hex: '#0EA5E9',
    tailwindBg: 'bg-sky-500',
    hoverBg: 'hover:bg-sky-600',
    textOnBar: 'text-white',
    filterStatus: 'جاري مدني',
  },
  {
    key: 'electrical',
    labelAr: 'جاري كهربي',
    labelEn: 'Electrical in Progress',
    hex: '#F59E0B',
    tailwindBg: 'bg-amber-500',
    hoverBg: 'hover:bg-amber-600',
    textOnBar: 'text-slate-950',
    filterStatus: 'جاري كهربي',
  },
  {
    key: 'survey',
    labelAr: 'جاري معاينة',
    labelEn: 'Survey / Inspection',
    hex: '#F97316',
    tailwindBg: 'bg-orange-500',
    hoverBg: 'hover:bg-orange-600',
    textOnBar: 'text-white',
    filterStatus: 'جاري المعاينة',
  },
  {
    key: 'blocked',
    labelAr: 'المتعذرات والمعوقات',
    labelEn: 'Obstacles / Blocked',
    hex: '#EF4444',
    tailwindBg: 'bg-red-500',
    hoverBg: 'hover:bg-red-600',
    textOnBar: 'text-white',
    filterStatus: 'معوقات',
  },
];

export interface VodafoneStageCounts {
  completed: number;
  civil: number;
  electrical: number;
  survey: number;
  blocked: number;
  total: number;
}

export interface VodafoneSegmentMetric {
  key: VodafoneStageKey;
  labelAr: string;
  labelEn: string;
  hex: string;
  tailwindBg: string;
  hoverBg: string;
  textOnBar: string;
  filterStatus: string;
  count: number;
  widthPercent: number;
}

export function normalizeVodafoneArabicText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Classifies a Vodafone SiteRecord deterministically into exactly one of the 5 stages:
 *   - completed: تم الانتهاء / تم التسليم / تم التشغيل فايبر / تم الانتهاء كهربي ...
 *   - civil:     جاري العمل مدني / جاري مدني / جاري العمل / جاري تصاريح (merged per business rule)
 *   - electrical:جاري العمل كهربي / جاري كهربي / تم مدني
 *   - survey:    جاري المعاينة / معاينة / مخطط
 *   - blocked:   معوقات / متعذر / متعذرات / متعثرات / رفض
 */
export function classifyVodafoneStage(site: SiteRecord): VodafoneStageKey {
  const raw = (site?.rawRecord || {}) as Record<string, any>;
  const primaryText = normalizeVodafoneArabicText(
    raw['التصنيف'] || raw['التصنيف (مدني)'] || site?.classification || site?.status || ''
  );
  const canonical = normalizeVodafoneArabicText(getSiteClassification(site));
  const combined = primaryText || canonical;

  const isNegatedOnly =
    combined.startsWith('لم يتم') ||
    combined.startsWith('لم ينته') ||
    combined.startsWith('لم تسلم') ||
    combined.startsWith('غير مسلم') ||
    combined.startsWith('غير منته');

  // 1. Completed (check before blocked so phrases like "تم الانتهاء كهربي ولم يتم التسليم للمنطقه" stay Completed)
  if (
    !isNegatedOnly &&
    (combined.includes('تم الانتهاء') ||
      combined.includes('تم التسليم') ||
      combined.includes('تشغيل فايبر') ||
      combined.includes('تشغيل فيبر') ||
      combined.includes('تم التشغيل') ||
      combined === 'مكتمل' ||
      combined === 'مشغل' ||
      combined.includes('on air'))
  ) {
    return 'completed';
  }

  // 2. Obstacles / Blocked
  if (
    combined.includes('معوق') ||
    combined.includes('متعذر') ||
    combined.includes('تعذر') ||
    combined.includes('متعثر') ||
    combined.includes('مشاكل') ||
    combined.includes('رفض')
  ) {
    return 'blocked';
  }

  // 3. Electrical in Progress (includes retired "تم مدني" awaiting electrical)
  if (
    combined.includes('كهرب') ||
    (!isNegatedOnly && combined === 'تم مدني') ||
    (!isNegatedOnly && combined.includes('تم مدني'))
  ) {
    return 'electrical';
  }

  // 4. Survey / Inspection in Progress
  if (combined.includes('معاين') || combined.includes('مخطط')) {
    return 'survey';
  }

  // 5. Civil in Progress (includes "جاري العمل مدني", "جاري مدني", "جاري العمل", and "جاري تصاريح" / "تصاريح")
  if (
    combined.includes('مدن') ||
    combined.includes('تصريح') ||
    combined.includes('تصاريح') ||
    combined.includes('عمل') ||
    combined.includes('تنفيذ') ||
    combined.includes('جار')
  ) {
    return 'civil';
  }

  // Fallback to canonical classification if primary field was non-standard
  if (canonical.includes('كهرب')) return 'electrical';
  if (canonical.includes('معاين')) return 'survey';
  if (canonical.includes('معوق') || canonical.includes('متعذر')) return 'blocked';
  if (canonical.includes('انتهاء') || canonical.includes('تشغيل')) return 'completed';
  return 'civil';
}

export function computeVodafoneStageCounts(sites: SiteRecord[]): VodafoneStageCounts {
  let completed = 0;
  let civil = 0;
  let electrical = 0;
  let survey = 0;
  let blocked = 0;

  for (const s of sites || []) {
    if (!s) continue;
    const stage = classifyVodafoneStage(s);
    if (stage === 'completed') completed++;
    else if (stage === 'civil') civil++;
    else if (stage === 'electrical') electrical++;
    else if (stage === 'survey') survey++;
    else blocked++;
  }

  return {
    completed,
    civil,
    electrical,
    survey,
    blocked,
    total: completed + civil + electrical + survey + blocked,
  };
}

export function buildVodafoneBarSegments(counts: VodafoneStageCounts): VodafoneSegmentMetric[] {
  const total = counts.total;
  return VODAFONE_STAGE_ORDER.map((cfg) => {
    const count = counts[cfg.key];
    const widthPercent = total > 0 ? Number(((count / total) * 100).toFixed(2)) : 0;
    return {
      ...cfg,
      count,
      widthPercent,
    };
  });
}

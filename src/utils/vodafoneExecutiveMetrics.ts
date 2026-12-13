// src/utils/vodafoneExecutiveMetrics.ts
// Precision RTL 6-Stage Bright Progress Bar & Hierarchical Classification Engine for Vodafone FTTS
// Exact RTL Segment Order (Right -> Left):
//   1. Rightmost: Completed (ما تم الانتهاء) -> #22C55E (Bright Light Green)
//   2. Civil in Progress (جاري مدني - includes جاري تصاريح) -> #38BDF8 (Vibrant Sky Blue)
//   3. Electrical in Progress (جاري كهربي) -> #FACC15 (Bright Golden Yellow)
//   4. Survey / Inspection (جاري معاينة) -> #A855F7 (Vivid Purple)
//   5. Obstacles (المعوقات) -> #F97316 (Bright Vivid Orange)
//   6. Leftmost: Stalled / Unfeasible (المتعذرات) -> #FF2E4C (Vivid Bright Red)

import type { SiteRecord } from '../types/dashboard';
import { getSiteClassification } from '../data/dashboardData';

export type VodafoneStageKey =
  | 'completed'
  | 'civil'
  | 'electrical'
  | 'survey'
  | 'obstacles'
  | 'stalled';

export interface VodafoneStageConfig {
  key: VodafoneStageKey;
  labelAr: string;
  shortLabelAr: string;
  labelEn: string;
  hex: string;
  textOnBar: string;
  boxClasses: string;
  badgeClasses: string;
  filterStatus: string;
}

export const VODAFONE_STAGE_ORDER: VodafoneStageConfig[] = [
  {
    key: 'completed',
    labelAr: 'ما تم الانتهاء',
    shortLabelAr: 'منتهي',
    labelEn: 'Completed',
    hex: '#22C55E',
    textOnBar: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]',
    boxClasses: 'bg-green-50 border-green-400 text-green-700',
    badgeClasses: 'bg-green-500/20 text-green-300 border-green-400/40',
    filterStatus: 'تم الانتهاء',
  },
  {
    key: 'civil',
    labelAr: 'جاري مدني',
    shortLabelAr: 'مدني',
    labelEn: 'Civil in Progress',
    hex: '#38BDF8',
    textOnBar: 'text-slate-950',
    boxClasses: 'bg-sky-50 border-sky-400 text-sky-700',
    badgeClasses: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
    filterStatus: 'جاري مدني',
  },
  {
    key: 'electrical',
    labelAr: 'جاري كهربي',
    shortLabelAr: 'كهربي',
    labelEn: 'Electrical in Progress',
    hex: '#FACC15',
    textOnBar: 'text-slate-950',
    boxClasses: 'bg-yellow-50 border-yellow-400 text-yellow-800',
    badgeClasses: 'bg-yellow-400/20 text-yellow-200 border-yellow-300/40',
    filterStatus: 'جاري كهربي',
  },
  {
    key: 'survey',
    labelAr: 'جاري معاينة',
    shortLabelAr: 'معاينة',
    labelEn: 'Survey / Inspection',
    hex: '#A855F7',
    textOnBar: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]',
    boxClasses: 'bg-purple-50 border-purple-400 text-purple-700',
    badgeClasses: 'bg-purple-500/20 text-purple-300 border-purple-400/40',
    filterStatus: 'جاري المعاينة',
  },
  {
    key: 'obstacles',
    labelAr: 'المعوقات',
    shortLabelAr: 'معوقات',
    labelEn: 'Obstacles',
    hex: '#F97316',
    textOnBar: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]',
    boxClasses: 'bg-orange-50 border-orange-400 text-orange-700',
    badgeClasses: 'bg-orange-500/20 text-orange-300 border-orange-400/40',
    filterStatus: 'معوقات',
  },
  {
    key: 'stalled',
    labelAr: 'المتعذرات',
    shortLabelAr: 'متعذر',
    labelEn: 'Stalled / Unfeasible',
    hex: '#FF2E4C',
    textOnBar: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]',
    boxClasses: 'bg-rose-50 border-rose-400 text-rose-700',
    badgeClasses: 'bg-rose-500/25 text-rose-300 border-rose-400/40',
    filterStatus: 'متعذر',
  },
];

export interface VodafoneStageCounts {
  completed: number;
  civil: number;
  electrical: number;
  survey: number;
  obstacles: number;
  stalled: number;
  total: number;
}

export interface VodafoneSegmentMetric extends VodafoneStageConfig {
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
 * Classifies a Vodafone SiteRecord deterministically into exactly one of the 6 stages:
 *   - completed: تم الانتهاء / تم التسليم / تم التشغيل فايبر / تم الانتهاء كهربي
 *   - civil:     جاري العمل مدني / جاري مدني / جاري العمل / جاري تصاريح
 *   - electrical:جاري العمل كهربي / جاري كهربي / تم مدني
 *   - survey:    جاري المعاينة / معاينة / مخطط
 *   - obstacles: معوقات / معوق / مشاكل / رفض
 *   - stalled:   متعذر / متعذرات / متعثرات / متعثر / تعذر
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

  // 1. Completed (rightmost)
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

  // 2. Stalled / Unfeasible (المتعذرات — leftmost)
  if (
    combined.includes('متعذر') ||
    combined.includes('متعثر') ||
    combined.includes('تعذر')
  ) {
    return 'stalled';
  }

  // 3. Obstacles (المعوقات)
  if (
    combined.includes('معوق') ||
    combined.includes('مشاكل') ||
    combined.includes('رفض')
  ) {
    return 'obstacles';
  }

  // 4. Electrical in Progress (جاري كهربي / تم مدني)
  if (
    combined.includes('كهرب') ||
    (!isNegatedOnly && combined === 'تم مدني') ||
    (!isNegatedOnly && combined.includes('تم مدني'))
  ) {
    return 'electrical';
  }

  // 5. Survey / Inspection (جاري معاينة)
  if (combined.includes('معاين') || combined.includes('مخطط')) {
    return 'survey';
  }

  // 6. Civil in Progress (جاري مدني + جاري تصاريح)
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

  // Secondary fallback via canonical classification
  if (canonical.includes('متعذر') || canonical.includes('تعذر')) return 'stalled';
  if (canonical.includes('معوق')) return 'obstacles';
  if (canonical.includes('كهرب')) return 'electrical';
  if (canonical.includes('معاين')) return 'survey';
  if (canonical.includes('انتهاء') || canonical.includes('تشغيل')) return 'completed';
  return 'civil';
}

export function computeVodafoneStageCounts(sites: SiteRecord[]): VodafoneStageCounts {
  let completed = 0;
  let civil = 0;
  let electrical = 0;
  let survey = 0;
  let obstacles = 0;
  let stalled = 0;

  for (const s of sites || []) {
    if (!s) continue;
    const stage = classifyVodafoneStage(s);
    if (stage === 'completed') completed++;
    else if (stage === 'civil') civil++;
    else if (stage === 'electrical') electrical++;
    else if (stage === 'survey') survey++;
    else if (stage === 'obstacles') obstacles++;
    else stalled++;
  }

  return {
    completed,
    civil,
    electrical,
    survey,
    obstacles,
    stalled,
    total: completed + civil + electrical + survey + obstacles + stalled,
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

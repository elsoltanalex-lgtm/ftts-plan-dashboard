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

export type VodafoneDecemberSectorKey = 'east' | 'west' | 'alex_coast';

export interface VodafoneWeeklyMilestone {
  weekKey: 'W2' | 'W3' | 'W4';
  labelAr: string;
  shortLabel: string;
  target: number;
  achieved: number;
  remaining: number;
  achievementRate: number;
  cumulativeTargetOffset: number;
  checkpointSites: number;
  markerRightPercent: number;
  colorHex: string;
}

export interface VodafoneSectorWeeklyPlan {
  sectorKey: VodafoneDecemberSectorKey;
  sectorLabelAr: string;
  monthLabelAr: string;
  currentCompleted: number;
  totalSites: number;
  totalPlanTarget: number;
  totalPlanAchieved: number;
  totalPlanRate: number;
  weeks: VodafoneWeeklyMilestone[];
}

const VODAFONE_DEC_RAW_TARGETS: Record<
  VodafoneDecemberSectorKey,
  {
    sectorLabelAr: string;
    weeks: { weekKey: 'W2' | 'W3' | 'W4'; labelAr: string; target: number; achieved: number; colorHex: string }[];
  }
> = {
  east: {
    sectorLabelAr: 'قطاع الشرقية',
    weeks: [
      { weekKey: 'W2', labelAr: 'الأسبوع الثاني', target: 9, achieved: 5, colorHex: '#0F766E' },
      { weekKey: 'W3', labelAr: 'الأسبوع الثالث', target: 10, achieved: 0, colorHex: '#4338CA' },
      { weekKey: 'W4', labelAr: 'الأسبوع الرابع', target: 11, achieved: 0, colorHex: '#7E22CE' },
    ],
  },
  west: {
    sectorLabelAr: 'قطاع الغربية',
    weeks: [
      { weekKey: 'W2', labelAr: 'الأسبوع الثاني', target: 8, achieved: 1, colorHex: '#0F766E' },
      { weekKey: 'W3', labelAr: 'الأسبوع الثالث', target: 8, achieved: 0, colorHex: '#4338CA' },
      { weekKey: 'W4', labelAr: 'الأسبوع الرابع', target: 8, achieved: 0, colorHex: '#7E22CE' },
    ],
  },
  alex_coast: {
    sectorLabelAr: 'قطاع إسكندرية والساحل',
    weeks: [
      { weekKey: 'W2', labelAr: 'الأسبوع الثاني', target: 3, achieved: 1, colorHex: '#0F766E' },
      { weekKey: 'W3', labelAr: 'الأسبوع الثالث', target: 3, achieved: 0, colorHex: '#4338CA' },
      { weekKey: 'W4', labelAr: 'الأسبوع الرابع', target: 4, achieved: 0, colorHex: '#7E22CE' },
    ],
  },
};

/**
 * Matches Arabic sector display names (after full Arabic normalization) to the canonical
 * Vodafone December Weekly Plan sector keys.
 */
export function matchVodafoneDecemberSectorKey(sectorName: string): VodafoneDecemberSectorKey | null {
  const norm = normalizeVodafoneArabicText(sectorName);
  if (!norm) return null;
  if (norm.includes('اسكندريه') || norm.includes('ساحل') || norm.includes('مطروح')) {
    return 'alex_coast';
  }
  if (norm.includes('شرق')) {
    return 'east';
  }
  if (norm.includes('غرب')) {
    return 'west';
  }
  return null;
}

/**
 * Computes December weekly targets (W2, W3, W4), achievement percentages, and RTL bar marker
 * positions strictly for Vodafone's "رئاسات القطاعات" level without altering existing site counts.
 */
export function getVodafoneDecemberSectorPlan(
  sectorName: string,
  currentCompleted: number,
  totalSites: number
): VodafoneSectorWeeklyPlan | null {
  const sectorKey = matchVodafoneDecemberSectorKey(sectorName);
  if (!sectorKey) return null;

  const cfg = VODAFONE_DEC_RAW_TARGETS[sectorKey];
  const w2Achieved = cfg.weeks[0]?.achieved ?? 0;
  // W2 achieved sites are already part of currentCompleted, so cumulative weekly target
  // checkpoints sit relative to the pre-W2 baseline along the total-sites RTL axis.
  const preW2Baseline = Math.max(0, currentCompleted - w2Achieved);

  let runningTarget = 0;
  let lastPct = -Infinity;
  const weeks: VodafoneWeeklyMilestone[] = cfg.weeks.map((w) => {
    runningTarget += w.target;
    const checkpointSites = Math.min(totalSites || runningTarget, preW2Baseline + runningTarget);
    const rawPct = totalSites > 0 ? Number(((checkpointSites / totalSites) * 100).toFixed(2)) : 0;
    const clampedPct = Math.min(98.5, Math.max(2, rawPct));
    const markerRightPercent =
      lastPct >= 0 && clampedPct - lastPct < 5.5
        ? Math.min(98.5, Number((lastPct + 5.5).toFixed(2)))
        : clampedPct;
    lastPct = markerRightPercent;

    return {
      weekKey: w.weekKey,
      labelAr: w.labelAr,
      shortLabel: w.weekKey,
      target: w.target,
      achieved: w.achieved,
      remaining: Math.max(0, w.target - w.achieved),
      achievementRate: w.target > 0 ? Number(((w.achieved / w.target) * 100).toFixed(1)) : 0,
      cumulativeTargetOffset: runningTarget,
      checkpointSites,
      markerRightPercent,
      colorHex: w.colorHex,
    };
  });

  const totalPlanTarget = weeks.reduce((sum, w) => sum + w.target, 0);
  const totalPlanAchieved = weeks.reduce((sum, w) => sum + w.achieved, 0);

  return {
    sectorKey,
    sectorLabelAr: cfg.sectorLabelAr,
    monthLabelAr: 'مستهدفات ديسمبر الأسبوعية',
    currentCompleted,
    totalSites,
    totalPlanTarget,
    totalPlanAchieved,
    totalPlanRate: totalPlanTarget > 0 ? Number(((totalPlanAchieved / totalPlanTarget) * 100).toFixed(1)) : 0,
    weeks,
  };
}

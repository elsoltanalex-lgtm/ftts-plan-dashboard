// src/utils/availabilityTimeline.ts
// Pure ISO-week timeline, 3-month SLA commitment, and weekly delivery tracking for Availability (الإتاحة)

import type { SiteRecord } from '../types/dashboard';
import { parseCalendarDateUtcMs } from '../data/operatorWeeklyRolloutData';
import { isEtahaDelivered, normalizeArabicText } from './etahaMetrics';

export interface OverdueBreakdown {
  total: number;
  clientHold: number;
  permits: number;
  motaazer: number;
  obstacles: number;
  externalProgress: number;
  internalStalled: number;
  splicingStalled: number;
  other: number;
  clientHoldSites?: SiteRecord[];
  permitsSites?: SiteRecord[];
  motaazerSites?: SiteRecord[];
  obstaclesSites?: SiteRecord[];
  externalProgressSites?: SiteRecord[];
  internalStalledSites?: SiteRecord[];
  splicingStalledSites?: SiteRecord[];
  otherSites?: SiteRecord[];
}

export interface AvailabilityWeekDataPoint {
  week: number;
  isoYear: number;
  isoWeek: number;
  arabicName: string;
  dateRange: string;
  targetThisWeek: number;
  achievedThisWeek: number;
  overdueThisWeek: number;
  cumTarget: number;
  cumAchieved: number;
  cumOverdue: number;
  deliveredLast5Weeks: number;
  startedUndeliveredCount: number;
  targetSites: SiteRecord[];
  achievedSites: SiteRecord[];
  deliveredLast5WeeksSites: SiteRecord[];
  overdueSites: SiteRecord[];
  startedUndeliveredSites: SiteRecord[];
  inSlaSites: SiteRecord[];
  overdueBreakdown: OverdueBreakdown;
  startedBreakdown: OverdueBreakdown;
}

export interface AvailabilityWeekSlot {
  week: number;
  isoYear: number;
  isoWeek: number;
  startUtcMs: number;
  endUtcMs: number;
  dateRange: string;
}

export interface AvailabilityWeeklyStats {
  totalSites: number;
  totalTarget: number;
  totalAchieved: number;
  totalOverdue: number;
  totalWithinSla: number;
  onTimeRate: number;
  deliveredAllSites: SiteRecord[];
  withinSlaSites: SiteRecord[];
  weeklyPoints: AvailabilityWeekDataPoint[];
}

const DAY_MS = 86_400_000;

const ARABIC_ORDINALS: Record<number, string> = {
  1: 'الأول',
  2: 'الثاني',
  3: 'الثالث',
  4: 'الرابع',
  5: 'الخامس',
  6: 'السادس',
  7: 'السابع',
  8: 'الثامن',
  9: 'التاسع',
  10: 'العاشر',
  11: 'الحادي عشر',
  12: 'الثاني عشر',
  13: 'الثالث عشر',
  14: 'الرابع عشر',
  15: 'الخامس عشر',
  16: 'السادس عشر',
  17: 'السابع عشر',
  18: 'الثامن عشر',
  19: 'التاسع عشر',
  20: 'العشرون',
  21: 'الحادي والعشرون',
  22: 'الثاني والعشرون',
  23: 'الثالث والعشرون',
  24: 'الرابع والعشرون',
  25: 'الخامس والعشرون',
  26: 'السادس والعشرون',
  27: 'السابع والعشرون',
  28: 'الثامن والعشرون',
  29: 'التاسع والعشرون',
  30: 'الثلاثون',
  31: 'الحادي والثلاثون',
  32: 'الثاني والثلاثون',
  33: 'الثالث والثلاثون',
  34: 'الرابع والثلاثون',
  35: 'الخامس والثلاثون',
  36: 'السادس والثلاثون',
  37: 'السابع والثلاثون',
  38: 'الثامن والثلاثون',
  39: 'التاسع والثلاثون',
  40: 'الأربعون',
  41: 'الحادي والأربعون',
  42: 'الثاني والأربعون',
  43: 'الثالث والأربعون',
  44: 'الرابع والأربعون',
  45: 'الخامس والأربعون',
  46: 'السادس والأربعون',
  47: 'السابع والأربعون',
  48: 'الثامن والأربعون',
  49: 'التاسع والأربعون',
  50: 'الخمسون',
  51: 'الحادي والخمسون',
  52: 'الثاني والخمسون',
  53: 'الثالث والخمسون',
};

export function getIsoWeekRangeUtcMs(isoWeek: number, isoYear = 2026): { startMs: number; endMs: number } {
  // Unified Sunday -> Saturday week cycle (Sunday = 0, Saturday = 6)
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4SunOffset = jan4.getUTCDay();
  const week1SundayMs = jan4.getTime() - jan4SunOffset * DAY_MS;
  const startMs = week1SundayMs + (isoWeek - 1) * 7 * DAY_MS;
  const endMs = startMs + 6 * DAY_MS;
  return { startMs, endMs };
}

export function getWeekNumber(d: Date): { year: number; week: number } {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay(); // 0 = Sunday .. 6 = Saturday
  date.setUTCDate(date.getUTCDate() + (3 - dayNum)); // Wednesday of Sunday-Saturday week
  const year = date.getUTCFullYear();
  const week1StartMs = getIsoWeekRangeUtcMs(1, year).startMs;
  const thisWeekStartMs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - dayNum * DAY_MS;
  const weekNo = Math.floor((thisWeekStartMs - week1StartMs) / (7 * DAY_MS)) + 1;
  return { year, week: Math.max(1, Math.min(53, weekNo)) };
}

export function getWeekNumberFromUtcMs(utcMs: number): { year: number; week: number } {
  const date = new Date(utcMs);
  const dayNum = date.getUTCDay(); // 0 = Sunday .. 6 = Saturday
  const wednesday = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + (3 - dayNum))
  );
  const year = wednesday.getUTCFullYear();
  const week1StartMs = getIsoWeekRangeUtcMs(1, year).startMs;
  const thisWeekStartMs =
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - dayNum * DAY_MS;
  const weekNo = Math.floor((thisWeekStartMs - week1StartMs) / (7 * DAY_MS)) + 1;
  return { year, week: Math.max(1, Math.min(53, weekNo)) };
}

function formatUtcIsoDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildAvailabilityWeekSlots(
  asOfDate: Date = new Date(),
  maxWeekOverride?: number
): AvailabilityWeekSlot[] {
  const refUtcMs = Date.UTC(asOfDate.getFullYear(), asOfDate.getMonth(), asOfDate.getDate());
  const { startMs: firstWeekStart } = getIsoWeekRangeUtcMs(1, 2026);
  const slots: AvailabilityWeekSlot[] = [];

  for (let idx = 1; idx <= 260; idx++) {
    const startUtcMs = firstWeekStart + (idx - 1) * 7 * DAY_MS;
    const endUtcMs = startUtcMs + 6 * DAY_MS;
    const { year: isoYear, week: isoWeek } = getWeekNumberFromUtcMs(startUtcMs);

    if (maxWeekOverride !== undefined) {
      if (idx > maxWeekOverride) break;
    } else if (startUtcMs > refUtcMs && idx > 1) {
      break;
    }

    const sDate = new Date(startUtcMs);
    const eDate = new Date(endUtcMs);
    const sMon = sDate.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    const eMon = eDate.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    const dateRange =
      sMon === eMon
        ? `${sMon} ${sDate.getUTCDate()} - ${eDate.getUTCDate()}, ${eDate.getUTCFullYear()}`
        : `${sMon} ${sDate.getUTCDate()} - ${eMon} ${eDate.getUTCDate()}, ${eDate.getUTCFullYear()}`;

    slots.push({
      week: idx,
      isoYear,
      isoWeek,
      startUtcMs,
      endUtcMs,
      dateRange,
    });
  }

  return slots;
}

/**
 * Extracts ONLY the site's actual delivery date (never system entry/updated_at timestamps)
 * for Availability ("المسار الأسبوعي ومتابعة التزام التسليم" / "المسلمة آخر 5 أسابيع").
 */
function resolveAvailabilityActualDeliveryMs(site: SiteRecord): number | null {
  if (!site) return null;
  const raw = (site.rawRecord || {}) as Record<string, any>;
  const candidates = [
    raw['تاريخ التسليم'],
    raw['تاريخ التسليم '],
    raw['تاريخ_التسليم'],
    raw.deliveryDate,
    raw.delivery_date,
    site.deliveryDate,
    (site as any).delivery_date,
    raw['تاريخ التسليم للمنطقة'],
    raw['تاريخ التسليم للمنطقه'],
    raw['التاريخ الفعلى للانتهاء'],
    raw['التاريخ الفعلي للانتهاء'],
    raw['تاريخ الانتهاء الفعلي'],
    raw.actualDeliveryDate,
    raw.actualDate,
    (site as any).actualDate,
  ];
  for (const val of candidates) {
    const ms = parseCalendarDateUtcMs(val);
    if (ms !== null) return ms;
  }
  return null;
}

export function computeAvailabilityWeeklyStats(
  sites: SiteRecord[],
  asOfDate: Date = new Date(),
  maxWeekOverride?: number
): AvailabilityWeeklyStats {
  const refUtcMs = Date.UTC(asOfDate.getFullYear(), asOfDate.getMonth(), asOfDate.getDate());
  const weekSlots = buildAvailabilityWeekSlots(asOfDate, maxWeekOverride);
  const totalWeeks = Math.max(1, weekSlots.length);
  const firstSlotStartMs = weekSlots[0].startUtcMs;
  const lastSlotEndMs = weekSlots[weekSlots.length - 1].endUtcMs;

  const findContinuousWeek = (utcMs: number): number => {
    if (utcMs < firstSlotStartMs) return 1;
    for (const slot of weekSlots) {
      // Treat each week slot as inclusive of the full Saturday [Sun 00:00Z .. Sat 23:59:59.999Z]
      if (utcMs >= slot.startUtcMs && utcMs < slot.endUtcMs + DAY_MS) return slot.week;
    }
    return totalWeeks + 1;
  };

  const processedSites = sites.map((site) => {
    const raw = site.rawRecord || {};
    const pVal =
      site.paymentAndStartDate ||
      raw['تاريخ البدء في العمل'] ||
      raw['تاريخ البدء فى العمل'] ||
      raw['تاريخ السداد والبدء في التنفيذ'] ||
      raw['تاريخ السداد و البدء فى التنفيذ'] ||
      raw['تاريخ السداد والبدء فى التنفيذ'] ||
      raw['تاريخ السداد'] ||
      raw['تاريخ البدء'] ||
      raw.paymentAndStartDate ||
      raw.payment_and_start_date;

    const pUtcMs = parseCalendarDateUtcMs(pVal);
    const createdUtcMs = parseCalendarDateUtcMs(
      site.createdAt || raw._createdAt || raw.created_at
    );
    const delUtcMs = resolveAvailabilityActualDeliveryMs(site);

    // Unified delivery check shared 1:1 with EtahaKpiCards and Dashboard filters
    const isDelivered = isEtahaDelivered(site);

    // Explicit start week strictly for elapsed-work / 3-month SLA tracking
    const startWeek: number | null = pUtcMs !== null ? findContinuousWeek(pUtcMs) : null;

    // Cumulative target week places every project in the current scope into the timeline (clamped
    // at current week for undated/post-week items) so latestPoint.cumTarget === sites.length (388)
    const targetWeek: number =
      pUtcMs !== null
        ? Math.min(findContinuousWeek(pUtcMs), totalWeeks)
        : createdUtcMs !== null
          ? Math.min(findContinuousWeek(createdUtcMs), totalWeeks)
          : totalWeeks;

    // Exact 3-calendar-month SLA expiration date computed in UTC from work/payment start date
    let slaTargetMs: number | null = null;
    if (pUtcMs !== null) {
      const pObj = new Date(pUtcMs);
      slaTargetMs = Date.UTC(
        pObj.getUTCFullYear(),
        pObj.getUTCMonth() + 3,
        pObj.getUTCDate()
      );
    }

    let deliveryWeek: number | null = null;
    if (isDelivered) {
      if (delUtcMs !== null) {
        deliveryWeek =
          delUtcMs >= lastSlotEndMs + DAY_MS ? totalWeeks : Math.min(findContinuousWeek(delUtcMs), totalWeeks);
      } else {
        deliveryWeek =
          startWeek !== null && startWeek <= totalWeeks
            ? startWeek
            : Math.min(totalWeeks, 45);
      }
    }

    const intPath = normalizeArabicText(
      String(site.internalPath || raw['موقف المسار الداخلي'] || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '')
    );
    const extPath = normalizeArabicText(
      String(site.externalPath || raw['موقف المسار الخارجي'] || raw['المسار الخارجي'] || '')
    );
    const splicing = normalizeArabicText(
      String((site as any).splicingStatus || raw['موقف اللحامات'] || raw['اللحامات'] || '')
    );
    const classification = normalizeArabicText(
      String(site.classification || raw['التصنيف النهائي'] || raw['التصنيف'] || '')
    );
    const obstacle = normalizeArabicText(
      String(site.obstacleReason || raw['سبب المعوق او التعذر'] || raw['اسباب التعذر'] || '')
    );

    let category:
      | 'clientHold'
      | 'permits'
      | 'motaazer'
      | 'obstacles'
      | 'externalProgress'
      | 'internalStalled'
      | 'splicingStalled'
      | 'other' = 'other';

    if (classification.includes('عميل')) {
      category = 'clientHold';
    } else if (classification.includes('تصاريح') || extPath.includes('تصاريح')) {
      category = 'permits';
    } else if (classification.includes('تعذر') || classification.includes('متعذر') || classification.includes('متعثر')) {
      category = 'motaazer';
    } else if (classification.includes('معوق') || obstacle.includes('معوق')) {
      category = 'obstacles';
    } else if (classification.includes('جاري خارجي') || (extPath && !extPath.includes('تم'))) {
      category = 'externalProgress';
    } else if (intPath && !intPath.includes('تم')) {
      category = 'internalStalled';
    } else if (splicing && !splicing.includes('تم')) {
      category = 'splicingStalled';
    } else {
      category = 'other';
    }

    return {
      site,
      startWeek,
      targetWeek,
      slaTargetMs,
      delUtcMs,
      isDelivered,
      deliveryWeek,
      category,
    };
  });

  const buildBreakdown = (items: typeof processedSites): OverdueBreakdown => {
    const clientHoldSites = items.filter((s) => s.category === 'clientHold').map((s) => s.site);
    const permitsSites = items.filter((s) => s.category === 'permits').map((s) => s.site);
    const motaazerSites = items.filter((s) => s.category === 'motaazer').map((s) => s.site);
    const obstaclesSites = items.filter((s) => s.category === 'obstacles').map((s) => s.site);
    const externalProgressSites = items.filter((s) => s.category === 'externalProgress').map((s) => s.site);
    const internalStalledSites = items.filter((s) => s.category === 'internalStalled').map((s) => s.site);
    const splicingStalledSites = items.filter((s) => s.category === 'splicingStalled').map((s) => s.site);
    const otherSites = items.filter((s) => s.category === 'other').map((s) => s.site);

    return {
      total: items.length,
      clientHold: clientHoldSites.length,
      permits: permitsSites.length,
      motaazer: motaazerSites.length,
      obstacles: obstaclesSites.length,
      externalProgress: externalProgressSites.length,
      internalStalled: internalStalledSites.length,
      splicingStalled: splicingStalledSites.length,
      other: otherSites.length,
      clientHoldSites,
      permitsSites,
      motaazerSites,
      obstaclesSites,
      externalProgressSites,
      internalStalledSites,
      splicingStalledSites,
      otherSites,
    };
  };

  const weeklyPoints: AvailabilityWeekDataPoint[] = [];

  for (const slot of weekSlots) {
    const w = slot.week;
    // For the active live week, evaluate 3-month SLA against today's actual calendar date (refUtcMs)
    // instead of the future Sunday end-of-week so upcoming SLA dates are never marked overdue early.
    const slotEndInclusiveMs = slot.endUtcMs + DAY_MS - 1;
    const weekCutoffMs =
      w === totalWeeks && maxWeekOverride === undefined
        ? Math.min(refUtcMs, slotEndInclusiveMs)
        : slotEndInclusiveMs;
    const isDeliveredAsOfWeek = (s: (typeof processedSites)[number]) =>
      s.isDelivered &&
      (s.delUtcMs !== null ? s.delUtcMs <= slotEndInclusiveMs : s.deliveryWeek !== null && s.deliveryWeek <= w);

    const targetMatches = processedSites.filter((s) => s.targetWeek <= w);
    const targetSites = targetMatches.map((s) => s.site);
    const targetThisWeek = processedSites.filter((s) => s.targetWeek === w).length;

    const achievedMatches = processedSites.filter(
      (s) => s.isDelivered && s.deliveryWeek !== null && s.deliveryWeek <= w
    );
    const achievedSites = achievedMatches.map((s) => s.site);
    const achievedThisWeek = processedSites.filter(
      (s) => s.isDelivered && s.deliveryWeek === w
    ).length;

    // Rolling 5-week delivery window anchored strictly on actual delivery date (delUtcMs)
    const window5StartMs = weekSlots[Math.max(0, w - 5)].startUtcMs;
    const deliveredLast5WeeksMatches = processedSites.filter(
      (s) =>
        s.isDelivered &&
        s.delUtcMs !== null &&
        s.delUtcMs >= window5StartMs &&
        s.delUtcMs <= slotEndInclusiveMs
    );
    const deliveredLast5WeeksSites = deliveredLast5WeeksMatches.map((s) => s.site);

    const overdueMatches = processedSites.filter(
      (s) =>
        s.slaTargetMs !== null &&
        s.slaTargetMs < weekCutoffMs &&
        !isDeliveredAsOfWeek(s)
    );
    const overdueSites = overdueMatches.map((s) => s.site);
    const overdueThisWeek = processedSites.filter(
      (s) =>
        s.slaTargetMs !== null &&
        s.slaTargetMs < weekCutoffMs &&
        (w === 1 ? true : s.slaTargetMs >= slot.startUtcMs) &&
        !isDeliveredAsOfWeek(s)
    ).length;
    const overdueBreakdown = buildBreakdown(overdueMatches);

    const startedUndeliveredMatches = processedSites.filter(
      (s) => s.startWeek !== null && s.startWeek <= w && !isDeliveredAsOfWeek(s)
    );
    const startedUndeliveredSites = startedUndeliveredMatches.map((s) => s.site);
    const overdueSet = new Set(overdueSites);
    const inSlaSites = startedUndeliveredSites.filter((s) => !overdueSet.has(s));
    const startedBreakdown = buildBreakdown(startedUndeliveredMatches);

    weeklyPoints.push({
      week: w,
      isoYear: slot.isoYear,
      isoWeek: slot.isoWeek,
      arabicName: ARABIC_ORDINALS[w] || `${w}`,
      dateRange: slot.dateRange,
      targetThisWeek,
      achievedThisWeek,
      overdueThisWeek,
      cumTarget: targetSites.length,
      cumAchieved: achievedSites.length,
      cumOverdue: overdueSites.length,
      deliveredLast5Weeks: deliveredLast5WeeksSites.length,
      startedUndeliveredCount: startedUndeliveredSites.length,
      targetSites,
      achievedSites,
      deliveredLast5WeeksSites,
      overdueSites,
      startedUndeliveredSites,
      inSlaSites,
      overdueBreakdown,
      startedBreakdown,
    });
  }

  const latestPoint = weeklyPoints[weeklyPoints.length - 1];
  const deliveredAllSites = processedSites.filter((s) => s.isDelivered).map((s) => s.site);
  const totalDeliveredAll = deliveredAllSites.length;
  // totalTarget matches cumulative target at the current week (=== sites.length = 388) so header badges,
  // Hover Tooltip, Focus Cards, and "مشروعات النطاق المفلتر" stay 100% aligned.
  const latestCumTarget = latestPoint ? latestPoint.cumTarget : sites.length;
  const latestOverdue = latestPoint ? latestPoint.cumOverdue : 0;
  const withinSlaSites = latestPoint ? latestPoint.inSlaSites : [];
  const withinSlaCount = withinSlaSites.length;
  const onTimeRate = latestCumTarget > 0
    ? Math.round((totalDeliveredAll / latestCumTarget) * 100)
    : (sites.length > 0 ? Math.round((totalDeliveredAll / sites.length) * 100) : 100);

  return {
    totalSites: sites.length,
    totalTarget: latestCumTarget,
    totalAchieved: totalDeliveredAll,
    totalOverdue: latestOverdue,
    totalWithinSla: withinSlaCount,
    onTimeRate,
    deliveredAllSites,
    withinSlaSites,
    weeklyPoints,
  };
}

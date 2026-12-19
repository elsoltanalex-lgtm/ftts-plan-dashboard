import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SiteRecord } from '../../types/dashboard';
import { WeeklyPerformanceLineChart } from '../../components/WeeklyPerformanceLineChart';
import {
  getIsoWeekRangeUtcMs,
  getWeekNumber,
  buildAvailabilityWeekSlots,
  computeAvailabilityWeeklyStats,
} from '../availabilityTimeline';
import {
  resolveSiteDeliveryDateInfo,
  parseDeliveryDateMs,
  getOperatorWeeklyRollout,
  computeOperatorDeliveryWindowsForWeek,
  computeOperatorLiveDeliveryWindows,
  isFttsCompletedOrFiberActive,
} from '../../data/operatorWeeklyRolloutData';
import { resolveExpectedDateIso, isExpectedDateOverdue } from '../filterUtils';
import { normalizeToCanonicalClassification } from '../../data/dashboardData';
import { calculateWeSectorMetrics, computeSectorWeeklyHistory } from '../weSectorMetrics';
import { computeEtahaKpis, isEtahaDelivered, normalizeArabicText } from '../etahaMetrics';

function makeFttsSite(
  company: 'WE' | 'Vodafone' | 'Orange',
  siteCode: string,
  classification: string,
  extra: Partial<SiteRecord> = {},
  extraRaw: Record<string, any> = {}
): SiteRecord {
  return {
    id: `${company}-${siteCode}`,
    siteCode,
    siteName: `Site ${siteCode}`,
    company,
    status: classification as any,
    classification,
    linksCount: 1,
    sector: 'قطاع الغربية',
    generalAdmin: 'الإدارة العامة لتنفيذ شبكات غرب الدلتا',
    competentAdmin: 'ادارة التنفيذ',
    central: 'طنطا',
    obstacleReason: '',
    expectedDate: '2026-12-31',
    progressPercent: 100,
    ...extra,
    rawRecord: {
      'التصنيف': classification,
      ...extraRaw,
    },
  };
}

function makeAvailabilitySite(
  code: string,
  paymentAndStartDate: string,
  deliveryStatus: string,
  classification: string,
  deliveryDate = '',
  extraRaw: Record<string, any> = {}
): SiteRecord {
  return {
    id: `ETAH-${code}`,
    siteCode: code,
    siteName: `Client - ${code}`,
    company: 'Availability',
    status: (classification || deliveryStatus || 'جاري تصاريح') as any,
    classification: classification || deliveryStatus,
    deliveryStatus,
    deliveryDate,
    paymentAndStartDate,
    linksCount: 1,
    sector: 'قطاع تنفيذ شبكات الغربية',
    generalAdmin: 'تنفيذ شبكات وسط الدلتا',
    competentAdmin: 'الغربية الأولى',
    central: 'طنطا',
    obstacleReason: '',
    expectedDate: '2026-12-31',
    progressPercent: deliveryStatus === 'تم التسليم' ? 100 : 40,
    rawRecord: {
      Code: code,
      'تاريخ السداد والبدء في التنفيذ': paymentAndStartDate,
      'موقف التسليم': deliveryStatus,
      'التصنيف': classification,
      'تاريخ التسليم': deliveryDate,
      ...extraRaw,
    },
  };
}

describe('Progress, Weekly Track & Commitment Synchronization across Availability & FTTS Operators', () => {
  it('aligns Sunday-Saturday weeks accurately on Dec 13, 2026 (W50 = Sun Dec 13 - Sat Dec 19) and extends seamlessly into 2027', () => {
    const dec13 = new Date(2026, 11, 13, 14, 0, 0);
    const info = getWeekNumber(dec13);
    expect(info).toEqual({ year: 2026, week: 50 });

    const w50Range = getIsoWeekRangeUtcMs(50, 2026);
    expect(w50Range.startMs).toBe(Date.UTC(2026, 11, 13));
    expect(w50Range.endMs).toBe(Date.UTC(2026, 11, 19));

    const slots2026 = buildAvailabilityWeekSlots(dec13);
    expect(slots2026).toHaveLength(50);
    expect(slots2026[slots2026.length - 1].dateRange).toBe('Dec 13 - 19, 2026');

    const jan5_2027 = new Date(2027, 0, 5, 12, 0, 0);
    const slots2027 = buildAvailabilityWeekSlots(jan5_2027);
    expect(slots2027.length).toBeGreaterThan(52);
    expect(slots2027[slots2027.length - 1].isoYear).toBe(2027);
    expect(slots2027[slots2027.length - 1].isoWeek).toBe(1);
  });

  it('parses DD/MM/YYYY Availability dates without MM/DD inversion and keeps 1:1 count/site parity', () => {
    const dec13 = new Date(2026, 11, 13, 14, 0, 0);
    // 05/11/2026 is Nov 5 (Week 45) -> SLA expires Feb 5, 2027 -> must NOT be overdue on Dec 13!
    const recentNovSite = makeAvailabilitySite(
      'ET-NOV-05',
      '05/11/2026',
      'لم يتم',
      'جاري تصاريح'
    );
    // 01/08/2026 is Aug 1 (Week 31) -> SLA expired Nov 1 -> overdue on Dec 13
    const expiredAugSite = makeAvailabilitySite(
      'ET-AUG-01',
      '01/08/2026',
      'لم يتم',
      'معوقات'
    );
    // Delivered via "تم الانتهاء والتسليم" classification when deliveryStatus is completed ("تم الانتهاء")
    const deliveredClsSite = makeAvailabilitySite(
      'ET-DEL-CLS',
      '24/08/2026',
      'تم الانتهاء',
      'تم الانتهاء والتسليم',
      '03/12/2026'
    );
    // Site without paymentAndStartDate (recently added cloud row)
    const missingPaySite = makeAvailabilitySite(
      'ET-NO-PAY',
      '',
      'لم يتم',
      'جاري تصاريح'
    );

    const stats = computeAvailabilityWeeklyStats(
      [recentNovSite, expiredAugSite, deliveredClsSite, missingPaySite],
      dec13
    );

    expect(stats.totalSites).toBe(4);
    expect(stats.totalAchieved).toBe(1);
    expect(stats.deliveredAllSites.map((s) => s.siteCode)).toEqual(['ET-DEL-CLS']);
    expect(stats.totalOverdue).toBe(1);
    expect(stats.weeklyPoints[stats.weeklyPoints.length - 1].overdueSites.map((s) => s.siteCode)).toEqual([
      'ET-AUG-01',
    ]);
    // 05/11/2026 is within SLA (Nov 5 -> Feb 5), ET-NO-PAY has no payment date yet
    expect(stats.totalWithinSla).toBe(stats.withinSlaSites.length);
    expect(stats.withinSlaSites.map((s) => s.siteCode)).toEqual(['ET-NOV-05']);
    // Week 45 target count includes all 3 dated sites, not future dates; Aug+Nov are <= W45
    const w45 = stats.weeklyPoints[44];
    expect(w45.week).toBe(45);
    expect(w45.targetSites.map((s) => s.siteCode)).toContain('ET-NOV-05');
    // W48 (Sun Nov 29 - Sat Dec 5) should contain ET-DEL-CLS delivered on 03/12/2026
    const w48 = stats.weeklyPoints[47];
    expect(w48.achievedThisWeek).toBe(1);
  });

  it('ignores untouched Dec-8 Supabase migration timestamps while honoring post-migration edits across WE, Vodafone, Orange', () => {
    const dec13 = new Date(2026, 11, 13, 14, 0, 0);

    const migratedVdf = makeFttsSite(
      'Vodafone',
      'VDF-MIG-1',
      'تم التسليم',
      { createdAt: '2026-12-08T18:22:05.459Z', updatedAt: '2026-12-08T18:22:05.459Z' },
      { _createdAt: '2026-12-08T18:22:05.459Z', _updatedAt: '2026-12-08T18:22:05.459Z' }
    );
    const liveOrangeDec13 = makeFttsSite(
      'Orange',
      'ORG-LIVE-13',
      'تم الانتهاء',
      { createdAt: '2026-12-08T18:22:05.460Z', updatedAt: '2026-12-13T12:24:36.352Z' },
      {
        'تاكيد التسليم للمنطقه': 'تم التسليم',
        _createdAt: '2026-12-08T18:22:05.460Z',
        _updatedAt: '2026-12-13T12:24:36.352Z',
        _lastModifiedAt: '2026-12-13T12:24:36.352Z',
        _lastModifiedBy: 'محمد اشرف',
      }
    );
    const liveWeDec10 = makeFttsSite(
      'WE',
      'WE-LIVE-10',
      'تم التشغيل فيبر',
      { createdAt: '2026-12-08T18:22:05.451Z', updatedAt: '2026-12-10T13:21:10.614Z' },
      {
        _createdAt: '2026-12-08T18:22:05.451Z',
        _updatedAt: '2026-12-10T13:21:10.614Z',
        _lastModifiedAt: '2026-12-10T13:21:10.614Z',
      }
    );
    const orangeManualDelivery = makeFttsSite(
      'Orange',
      'ORG-MAN-NOV',
      'تم التسليم',
      { deliveryDate: '2026-11-18', updatedAt: '2026-12-13T12:00:00Z' },
      { 'تاريخ التسليم': '2026-11-18' }
    );

    expect(parseDeliveryDateMs(migratedVdf)).toBeNull();
    expect(resolveSiteDeliveryDateInfo(liveOrangeDec13).iso).toBe('2026-12-13');
    expect(resolveSiteDeliveryDateInfo(liveWeDec10).iso).toBe('2026-12-10');
    expect(resolveSiteDeliveryDateInfo(orangeManualDelivery).iso).toBe('2026-11-18');

    const allSites = [migratedVdf, liveOrangeDec13, liveWeDec10, orangeManualDelivery];

    // Window checks work identically for WE, Vodafone, Orange, and All Operators (Sunday -> Saturday)
    // W3-Dec-2026 = Sun Dec 13 - Sat Dec 19 (ORG-LIVE-13), W2-Dec-2026 = Sun Dec 6 - Sat Dec 12 (WE-LIVE-10)
    const w3DecAll = computeOperatorDeliveryWindowsForWeek(allSites, 'W3-Dec-2026', 'All', dec13);
    expect(w3DecAll.thisWeek.count).toBe(1); // ORG-LIVE-13 on Sun Dec 13
    expect(w3DecAll.lastWeek.count).toBe(1); // WE-LIVE-10 on Thu Dec 10
    expect(w3DecAll.last5Weeks.count).toBe(3);

    const w3DecOrange = computeOperatorDeliveryWindowsForWeek(allSites, 'W3-Dec-2026', 'Orange', dec13);
    expect(w3DecOrange.thisWeek.sites.map((s) => s.siteCode)).toEqual(['ORG-LIVE-13']);
    expect(w3DecOrange.last5Weeks.sites.map((s) => s.siteCode)).toEqual([
      'ORG-LIVE-13',
      'ORG-MAN-NOV',
    ]);

    const w2DecAll = computeOperatorDeliveryWindowsForWeek(allSites, 'W2-Dec-2026', 'All', dec13);
    expect(w2DecAll.thisWeek.count).toBe(1); // WE-LIVE-10 only
    expect(w2DecAll.last5Weeks.count).toBe(2);

    const w3NovOrange = computeOperatorDeliveryWindowsForWeek(allSites, 'W3-Nov-2026', 'Orange', dec13);
    expect(w3NovOrange.thisWeek.sites.map((s) => s.siteCode)).toEqual(['ORG-MAN-NOV']);

    const w3DecVdf = computeOperatorDeliveryWindowsForWeek(allSites, 'W3-Dec-2026', 'Vodafone', dec13);
    expect(w3DecVdf.thisWeek.count).toBe(0);

    const liveVdf = computeOperatorLiveDeliveryWindows([migratedVdf], 'Vodafone', dec13);
    expect(liveVdf.thisWeek.count).toBe(0);

    // Filtered empty array returns 0 instead of falling back to 2208 baseline sites
    const emptyRollout = getOperatorWeeklyRollout('All', undefined, [], dec13);
    expect(emptyRollout.latestWeek.totalSites).toBe(0);
    expect(emptyRollout.latestWeek.targetRate).toBe(0);
    expect(emptyRollout.latestWeek.delivered).toBe(0);
  });

  it('guards negated completion statuses and resolves weekly expectedDate tokens across operators', () => {
    expect(normalizeToCanonicalClassification('لم يتم التسليم')).not.toBe('تم الانتهاء');
    expect(normalizeToCanonicalClassification('تم الانتهاء كهربي')).toBe('تم الانتهاء');
    expect(isFttsCompletedOrFiberActive(makeFttsSite('Vodafone', 'V1', 'تم التسليم'))).toBe(true);
    expect(isFttsCompletedOrFiberActive(makeFttsSite('Vodafone', 'V2', 'لم يتم التسليم'))).toBe(false);

    expect(resolveExpectedDateIso({ expectedDate: 'W3. Dec.' })).toBe('2026-12-21');
    expect(resolveExpectedDateIso({ expectedDate: 'W4. Nov.' })).toBe('2026-11-30');
    expect(resolveExpectedDateIso({ expectedDate: '2026/12/01' })).toBe('2026-12-01');
    expect(resolveExpectedDateIso({ expectedDate: 'Waiting 1st. Visit' })).toBe('');
    expect(isExpectedDateOverdue('W4. Nov.')).toBe(true);
  });

  it('computes WE sector weekly metrics dynamically up to elapsed weeks without Dec-8 migration inflation', () => {
    const dec13 = new Date(2026, 11, 13, 14, 0, 0);
    const weSites: SiteRecord[] = [
      makeFttsSite(
        'WE',
        'W-MIG-1',
        'تم الانتهاء',
        { sector: 'قطاع الغربية', createdAt: '2026-12-08T18:22:05Z', updatedAt: '2026-12-08T18:22:05Z' },
        { _createdAt: '2026-12-08T18:22:05Z', _updatedAt: '2026-12-08T18:22:05Z' }
      ),
      makeFttsSite(
        'WE',
        'W-REAL-1',
        'تم التشغيل فايبر',
        { sector: 'قطاع الغربية', deliveryDate: '2026-12-10' },
        { 'تاريخ التسليم': '2026-12-10' }
      ),
    ];

    const metrics = calculateWeSectorMetrics(weSites, { referenceDate: dec13 });
    // Dec 8 untouched migration row should not inflate lastWeekCompleted; only W-REAL-1 qualifies
    expect(metrics.overallLastWeekCompleted).toBe(1);
    expect(metrics.weeksPassed).toBeGreaterThanOrEqual(49);

    const history = computeSectorWeeklyHistory(weSites, metrics.weeksPassed, metrics.currentYear);
    expect(history).toHaveLength(metrics.weeksPassed);
    expect(history[history.length - 1].cumulativeCompleted).toBe(2);
  });

  it('safely handles null/undefined/Date/string/timestamp in parseDeliveryDateMs and renders Digital Transformation (TAHAWOL) WeeklyPerformanceLineChart without errors', () => {
    expect(parseDeliveryDateMs(null)).toBeNull();
    expect(parseDeliveryDateMs(undefined)).toBeNull();
    expect(parseDeliveryDateMs('')).toBeNull();
    expect(parseDeliveryDateMs('not-a-date')).toBeNull();
    expect(parseDeliveryDateMs('2026-12-14')).toBe(Date.UTC(2026, 11, 14));
    expect(parseDeliveryDateMs('14/12/2026')).toBe(Date.UTC(2026, 11, 14));
    expect(parseDeliveryDateMs(new Date(2026, 11, 14, 9, 30, 0))).toBe(Date.UTC(2026, 11, 14));
    expect(parseDeliveryDateMs(Date.UTC(2026, 11, 14, 15, 0, 0))).toBe(Date.UTC(2026, 11, 14));

    const tahawolSites: SiteRecord[] = [
      {
        id: 'DT-001',
        siteCode: '03-20-1650-31',
        siteName: 'وزارة العدل - محكمة',
        company: 'Digital Transformation',
        status: 'تم التنفيذ',
        classification: 'تم الانتهاء خارجي و داخلي',
        linksCount: 1,
        sector: 'قطاع تنفيذ شبكات الغربيه',
        generalAdmin: 'تنفيذ شبكات وسط الدلتا',
        competentAdmin: 'الغربية',
        central: 'طنطا',
        obstacleReason: '',
        expectedDate: '2026-12-31',
        progressPercent: 100,
        deliveryDate: '2026-12-10',
        rawRecord: {
          'الكود': '03-20-1650-31',
          'المسار الخارجي': 'تم التنفيذ',
          'المسار الداخلى': 'تم التنفيذ',
          'تاريخ التسليم': '2026-12-10',
        },
      },
      {
        id: 'DT-002',
        siteCode: '03-20-1650-32',
        siteName: 'وزارة الصحة - وحدة صحية',
        company: 'Digital Transformation',
        status: 'جاري الاستكمال',
        classification: 'جاري مسار خارجي',
        linksCount: 1,
        sector: 'قطاع تنفيذ شبكات الغربيه',
        generalAdmin: 'تنفيذ شبكات وسط الدلتا',
        competentAdmin: 'الغربية',
        central: 'طنطا',
        obstacleReason: '',
        expectedDate: '2026-12-31',
        progressPercent: 30,
        rawRecord: {
          'الكود': '03-20-1650-32',
          'المسار الخارجي': 'جاري اعمال مدني',
          'المسار الداخلى': 'لم يتم الانتهاء من المسار الخارجي',
        },
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(WeeklyPerformanceLineChart, {
        sites: tahawolSites,
        filters: {
          company: 'All',
          sector: 'All',
          generalAdmin: 'All',
          competentAdmin: 'All',
          central: 'All',
          classification: 'All',
          obstacleReason: 'All',
          status: 'All',
          expectedDate: '',
          searchQuery: '',
        },
        activeScope: 'TAHAWOL',
      })
    );

    expect(html).toContain('التحول الرقمي');
    expect(html).not.toContain('parseDeliveryDateMs');
  });

  it('keeps strict 1:1 parity between Availability Top KPIs and Weekly Progress totals while rejecting incomplete paths', () => {
    const dec15 = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));

    // Completed & delivered site (with Arabic hamza/ta-marbuta/diacritic variants)
    const deliveredFull: SiteRecord = {
      ...makeAvailabilitySite('ET-FULL-1', '10/09/2026', 'تم التسليم', 'تم الانتهاء والتسليم', '08/12/2026'),
      internalPath: 'تم الانتهاء',
      externalPath: 'تم الإنتهـاء',
    };

    // Mirrors Supabase anomaly rows (069-1-28 / 066-1-19): deliveryStatus says تم التسليم while internalPath is لم يتم
    const incompleteDeliveredFlag: SiteRecord = {
      ...makeAvailabilitySite('ET-INC-1', '10/09/2026', 'تم التسليم', 'تم التسليم', ''),
      internalPath: 'لم يتم',
      externalPath: 'تم الانتهاء',
    };

    // Sunday non-midnight delivery inside W50 (Dec 7 - 13, 2026) and Nov 23 payment SLA boundary
    const sundayEveningSite: SiteRecord = {
      ...makeAvailabilitySite('ET-SUN-50', '2026-08-23', 'تم التسليم', 'تم الانتهاء والتسليم', '2026-12-13T18:30:00Z'),
      internalPath: 'تَم الانتهاء',
      externalPath: 'تم الانتهاء',
    };

    // Future-started site outside W51 (should count in totalSites, not in cumTarget up to W51)
    const futurePaySite: SiteRecord = {
      ...makeAvailabilitySite('ET-FUT-52', '2026-12-22', 'لم يتم', 'جاري تصاريح'),
      internalPath: 'لم يتم',
      externalPath: 'جاري تصاريح',
    };

    const dataset = [deliveredFull, incompleteDeliveredFlag, sundayEveningSite, futurePaySite];
    const kpis = computeEtahaKpis(dataset);
    const weekly = computeAvailabilityWeeklyStats(dataset, dec15);

    expect(isEtahaDelivered(incompleteDeliveredFlag)).toBe(false);
    expect(isEtahaDelivered(deliveredFull)).toBe(true);
    expect(isEtahaDelivered(sundayEveningSite)).toBe(true);

    // KPI Cards ("تم الانتهاء داخلي" & "الموقف العام") === Weekly Progress ("تم تسليمها واعتمادها" & "المحقق التراكمي")
    expect(kpis.totalSites).toBe(4);
    expect(kpis.internalDone).toBe(2);
    expect(kpis.bothPathsDone).toBe(2);
    expect(kpis.delivered).toBe(kpis.bothPathsDone);
    expect(weekly.totalAchieved).toBe(kpis.bothPathsDone);

    const lastPoint = weekly.weeklyPoints[weekly.weeklyPoints.length - 1];
    const sumWeekly = weekly.weeklyPoints.reduce((acc, p) => acc + p.achievedThisWeek, 0);
    expect(lastPoint.cumAchieved).toBe(kpis.bothPathsDone);
    expect(sumWeekly).toBe(kpis.bothPathsDone);

    // Target badge & cumTarget reflect the complete filtered scope (4 sites === totalSites)
    expect(weekly.totalSites).toBe(4);
    expect(weekly.totalTarget).toBe(4);
    expect(lastPoint.cumTarget).toBe(4);
    expect(lastPoint.targetSites.map((s) => s.siteCode)).toHaveLength(4);

    // Sunday evening (Dec 13 18:30Z) starts W50 (Sun Dec 13 - Sat Dec 19), while Dec 8 maps to W49 (Sun Dec 6 - Sat Dec 12)
    const w49 = weekly.weeklyPoints.find((p) => p.week === 49);
    const w50 = weekly.weeklyPoints.find((p) => p.week === 50);
    expect(w49?.dateRange).toBe('Dec 6 - 12, 2026');
    expect(w49?.achievedThisWeek).toBe(1);
    expect(w50?.dateRange).toBe('Dec 13 - 19, 2026');
    expect(w50?.achievedThisWeek).toBe(1);

    // 2026-08-23 + 3 months = 2026-11-23 (Monday start of W48), no artificial shift to W47
    expect(normalizeArabicText('  تَمَ   الإنتهـاء   بالكامل  ')).toBe('تم الانتهاء بالكامل');
  });

  it('excludes جاري تصاريح from achieved & last-5-weeks lists, includes full scope target, and checks 3-month SLA vs reference date', () => {
    const dec15 = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));

    // Permits in progress on deliveryStatus -> must NEVER enter achievedSites or deliveredLast5WeeksSites even if classification says تم الانتهاء والتسليم
    const permitConflictSite: SiteRecord = {
      ...makeAvailabilitySite('045-1-32', '2026-12-22', 'جاري تصاريح', 'تم الانتهاء والتسليم', '2026-12-08'),
      internalPath: 'تم الانتهاء',
      externalPath: 'تم الانتهاء',
    };

    // Delivered within last 5 weeks (W49: Dec 3, 2026)
    const genuineRecentDel: SiteRecord = {
      ...makeAvailabilitySite('065-1-73', '2026-10-14', 'تم التسليم', 'تم الانتهاء والتسليم', '2026-12-03'),
      internalPath: 'تم الانتهاء',
      externalPath: 'تم الانتهاء',
    };

    // Delivered historically without explicit deliveryDate, even with recent updatedAt -> fallback entry/payment date must NOT put it in last-5-weeks
    const historicalNoDelDate: SiteRecord = {
      ...makeAvailabilitySite('ET-NODEL-DATE', '2026-11-18', 'تم التسليم', 'تم التسليم', '', {
        updatedAt: '2026-12-19T12:00:00Z',
        rawRecord: {
          'موقف التسليم': 'تم التسليم',
          'التصنيف': 'تم التسليم',
          'تاريخ التسليم': '',
          _updatedAt: '2026-12-19T12:00:00Z',
        },
      }),
      internalPath: 'تم الانتهاء',
      externalPath: 'تم الانتهاء',
    };

    // Completed paths + classification = "تم الانتهاء والتسليم" + actual deliveryDate 1 week ago (2026-12-08), default deliveryStatus = "لم يتم" -> MUST be counted in last 5 weeks!
    const actualWeekAgoSite: SiteRecord = {
      ...makeAvailabilitySite('000000', '2026-10-01', 'لم يتم', 'تم الانتهاء والتسليم', '2026-12-08'),
      internalPath: 'تم الانتهاء',
      externalPath: 'تم الانتهاء',
    };

    // Started Sep 17 -> 3-month SLA ends Dec 17 (NOT yet overdue on Dec 15!)
    const notYetOverdueSite = makeAvailabilitySite('048-1-48', '2026-09-17', 'جاري تصاريح', 'جاري تصاريح');

    // Started Sep 14 -> 3-month SLA ended Dec 14 (< Dec 15 -> overdue on Dec 15!)
    const strictlyOverdueSite = makeAvailabilitySite('048-1-44', '2026-09-14', 'جاري تصاريح', 'جاري تصاريح');

    // Site missing start date (should count in totalSites & cumTarget, never in overdueSites)
    const undatedSite = makeAvailabilitySite('069-1-29', '', 'لم يتم', 'تصاريح');

    const sites = [
      permitConflictSite,
      genuineRecentDel,
      historicalNoDelDate,
      actualWeekAgoSite,
      notYetOverdueSite,
      strictlyOverdueSite,
      undatedSite,
    ];

    const stats = computeAvailabilityWeeklyStats(sites, dec15);
    const latest = stats.weeklyPoints[stats.weeklyPoints.length - 1];

    // 1. Cumulative Target matches total filtered scope (7 === 7)
    expect(stats.totalSites).toBe(7);
    expect(stats.totalTarget).toBe(7);
    expect(latest.cumTarget).toBe(7);
    expect(latest.targetSites).toHaveLength(7);

    // 2. Excludes "جاري تصاريح" from cumulative achieved & rolling 5-week lists, while honoring actual delivered site with default "لم يتم"
    expect(isEtahaDelivered(permitConflictSite)).toBe(false);
    expect(isEtahaDelivered(actualWeekAgoSite)).toBe(true);
    expect(latest.cumAchieved).toBe(3);
    expect(latest.achievedSites.map((s) => s.siteCode)).toEqual(['065-1-73', 'ET-NODEL-DATE', '000000']);

    // 3. Rolling 5-week window strictly requires actual deliveryDate inside last 5 Sunday-Saturday weeks (ignores updatedAt on ET-NODEL-DATE)
    expect(latest.deliveredLast5Weeks).toBe(2);
    expect(latest.deliveredLast5WeeksSites.map((s) => s.siteCode)).toEqual(['065-1-73', '000000']);

    // 4. 3-month overdue evaluated accurately against asOfDate (Dec 15) from work start date
    expect(latest.cumOverdue).toBe(1);
    expect(latest.overdueSites.map((s) => s.siteCode)).toEqual(['048-1-44']);
  });
});

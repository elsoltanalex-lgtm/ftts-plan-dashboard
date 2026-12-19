import { describe, it, expect } from 'vitest';
import {
  generateDynamicOperatorWeeks,
  getOperatorWeeklyRollout,
  computeWeDeliveryWindowsForWeek,
  computeWeLiveDeliveryWindows,
  parseCalendarDateUtcMs,
  parseDeliveryDateMs,
  resolveSiteDeliveryDateInfo,
  getWeekStart,
  getWeekEnd,
} from '../operatorWeeklyRolloutData';
import type { SiteRecord } from '../../types/dashboard';

function makeWeSite(siteCode: string, deliveryDate: string): SiteRecord {
  return {
    id: `WE-${siteCode}`,
    siteCode,
    siteName: `Site ${siteCode}`,
    company: 'WE',
    status: 'تم الانتهاء',
    classification: 'تم الانتهاء',
    linksCount: 1,
    sector: 'قطاع الغربية',
    generalAdmin: 'الإدارة العامة لتنفيذ شبكات غرب الدلتا',
    competentAdmin: 'ادارة التنفيذ',
    central: 'طنطا',
    obstacleReason: '',
    expectedDate: '2026-12-31',
    progressPercent: 100,
    deliveryDate,
    rawRecord: {
      'التصنيف': 'تم الانتهاء',
      'التاريخ الفعلى للانتهاء': deliveryDate,
    },
  };
}

describe('Dynamic Weekly Timeline & Delivery Commitment', () => {
  it('auto-extends to W1-Dec-2026 on Dec 2, 2026 without emitting future weeks (Sunday -> Saturday)', () => {
    const dec2 = new Date(2026, 11, 2, 12, 0, 0);
    const weeks = generateDynamicOperatorWeeks(dec2);

    expect(weeks.length).toBe(9);
    expect(weeks[0].key).toBe('W1-Oct-2026');
    expect(weeks[weeks.length - 1].key).toBe('W1-Dec-2026');
    expect(weeks[weeks.length - 1].fullAr).toContain('ديسمبر - الأسبوع الأول');
    expect(weeks[weeks.length - 1].dateRangeAr).toBe('Nov 29 - Dec 5, 2026');
    expect(weeks.some((w) => w.key === 'W2-Dec-2026')).toBe(false);

    // Saturday Dec 19 23:59:59.999 stays W3-Dec-2026; Sunday Dec 20 00:00:00.000 starts W4-Dec-2026
    const satDec19 = new Date(2026, 11, 19, 23, 59, 59, 999);
    const sunDec20 = new Date(2026, 11, 20, 0, 0, 0, 0);
    expect(getWeekStart(satDec19).getDate()).toBe(13);
    expect(getWeekStart(satDec19).getHours()).toBe(0);
    expect(getWeekEnd(satDec19).getDate()).toBe(19);
    expect(getWeekEnd(satDec19).getHours()).toBe(23);
    expect(getWeekEnd(satDec19).getMinutes()).toBe(59);
    expect(getWeekStart(sunDec20).getDate()).toBe(20);

    const wDec19 = generateDynamicOperatorWeeks(satDec19);
    expect(wDec19[wDec19.length - 1].key).toBe('W3-Dec-2026');
    expect(wDec19[wDec19.length - 1].dateRangeAr).toBe('Dec 13 - 19, 2026');
    const wDec20 = generateDynamicOperatorWeeks(sunDec20);
    expect(wDec20[wDec20.length - 1].key).toBe('W4-Dec-2026');
    expect(wDec20[wDec20.length - 1].dateRangeAr).toBe('Dec 20 - 26, 2026');
  });

  it('auto-extends as calendar time advances into mid-December and into 2027', () => {
    const dec10 = new Date(2026, 11, 10, 12, 0, 0);
    const weeksDec10 = generateDynamicOperatorWeeks(dec10);
    expect(weeksDec10[weeksDec10.length - 1].key).toBe('W2-Dec-2026');
    expect(weeksDec10[weeksDec10.length - 1].fullAr).toContain('ديسمبر - الأسبوع الثاني');

    const jan5_2027 = new Date(2027, 0, 5, 12, 0, 0);
    const weeksJan2027 = generateDynamicOperatorWeeks(jan5_2027);
    expect(weeksJan2027[weeksJan2027.length - 1].key).toBe('W1-Jan-2027');
    expect(weeksJan2027[weeksJan2027.length - 1].fullAr).toContain('يناير - الأسبوع الأول');
  });

  it('immediately buckets Nov 29-Dec 5 (Sun-Sat) deliveries into W1-Dec-2026 and computes hovered-week windows accurately', () => {
    const dec2 = new Date(2026, 11, 2, 15, 0, 0);
    const sites: SiteRecord[] = [
      makeWeSite('WE-NOV-1', '2026-11-26'),
      makeWeSite('WE-NOV-2', '2026-11-30'),
      makeWeSite('WE-DEC-1', '2026-12-01'),
      makeWeSite('WE-DEC-2', '2026-12-02'),
    ];

    const rollout = getOperatorWeeklyRollout('WE', undefined, sites, dec2);
    expect(rollout.weeks[rollout.weeks.length - 1].weekKey).toBe('W1-Dec-2026');
    expect(rollout.latestWeek.deliveredThisWeek).toBe(3);
    expect(rollout.latestWeek.delivered).toBe(4);
    expect(rollout.latestWeek.deliveredThisWeekSites?.map((s) => s.siteCode)).toEqual([
      'WE-NOV-2',
      'WE-DEC-1',
      'WE-DEC-2',
    ]);

    // Hovering W1-Dec-2026: thisWeek = Sun Nov 29 - Sat Dec 5 (3), lastWeek = Sun Nov 22 - Sat Nov 28 (1), last5Weeks = 4
    const decHover = computeWeDeliveryWindowsForWeek(sites, 'W1-Dec-2026', dec2);
    expect(decHover.thisWeek.count).toBe(3);
    expect(decHover.lastWeek.count).toBe(1);
    expect(decHover.last5Weeks.count).toBe(4);

    // Hovering W4-Nov-2026: thisWeek = Sun Nov 22 - Sat Nov 28 (1), lastWeek = Sun Nov 15 - Sat Nov 21 (0), last5Weeks = 1
    const nov4Hover = computeWeDeliveryWindowsForWeek(sites, 'W4-Nov-2026', dec2);
    expect(nov4Hover.thisWeek.count).toBe(1);
    expect(nov4Hover.lastWeek.count).toBe(0);
    expect(nov4Hover.last5Weeks.count).toBe(1);
  });

  it('parses YYYY-MM-DD and DD/MM/YYYY dates to identical UTC midnight keys without timezone drift', () => {
    expect(parseCalendarDateUtcMs('2026-12-01')).toBe(Date.UTC(2026, 11, 1));
    expect(parseCalendarDateUtcMs('01/12/2026')).toBe(Date.UTC(2026, 11, 1));
    expect(parseCalendarDateUtcMs('2026-12-02T23:45:00Z')).toBe(Date.UTC(2026, 11, 2));
  });

  it('resolves explicit manual "تاريخ التسليم" first and falls back to system entry/record timestamp when blank', () => {
    const manualSite: SiteRecord = {
      ...makeWeSite('WE-MANUAL-1', '2026-11-18'),
      createdAt: '2026-12-05T10:00:00Z',
      updatedAt: '2026-12-05T10:00:00Z',
      rawRecord: {
        'التصنيف': 'تم الانتهاء',
        'تاريخ التسليم': '2026-11-18',
        _createdAt: '2026-12-05T10:00:00Z',
        _updatedAt: '2026-12-05T10:00:00Z',
      },
    };
    const manualRes = resolveSiteDeliveryDateInfo(manualSite);
    expect(manualRes.source).toBe('manual');
    expect(manualRes.iso).toBe('2026-11-18');
    expect(manualRes.ms).toBe(Date.UTC(2026, 10, 18));

    const entryFallbackSite: SiteRecord = {
      id: 'VF-ENTRY-1',
      siteCode: 'VF-ENTRY-1',
      siteName: 'VF Entry Fallback',
      company: 'Vodafone',
      status: 'تم التسليم',
      classification: 'تم التسليم',
      linksCount: 1,
      sector: 'قطاع الغربية',
      generalAdmin: 'الإدارة العامة لتنفيذ شبكات غرب الدلتا',
      competentAdmin: 'ادارة التنفيذ',
      central: 'طنطا',
      obstacleReason: '',
      expectedDate: '2026-12-31',
      progressPercent: 100,
      deliveryDate: '',
      createdAt: '2026-12-05T23:55:00Z',
      rawRecord: {
        'التصنيف': 'تم التسليم',
        'تاريخ التسليم': '',
        created_at: '2026-12-05T23:55:00Z',
      },
    };
    const entryRes = resolveSiteDeliveryDateInfo(entryFallbackSite);
    expect(entryRes.source).toBe('entry');
    expect(entryRes.iso).toBe('2026-12-05');
    expect(entryRes.ms).toBe(Date.UTC(2026, 11, 5));

    // Vodafone rollout reflects both manual and entry-date fallback sites immediately in W1-Dec-2026
    const dec5 = new Date(2026, 11, 5, 14, 0, 0);
    const vfRollout = getOperatorWeeklyRollout('Vodafone', undefined, [entryFallbackSite], dec5);
    expect(vfRollout.latestWeek.weekKey).toBe('W1-Dec-2026');
    expect(vfRollout.latestWeek.deliveredThisWeek).toBe(1);
    expect(vfRollout.latestWeek.delivered).toBe(1);
  });

  it('preserves untouched Nov-12 baseline seeds for Oct/Nov weights while routing updated blank-date deliveries to current week', () => {
    const untouchedSeed = {
      ...makeWeSite('WE-SEED-1', ''),
      rawRecord: {
        'التصنيف': 'تم الانتهاء',
        _createdBy: 'bulk-excel-import',
        _createdAt: '2026-11-12T12:54:33.688Z',
        _updatedAt: '2026-11-12T12:54:33.688Z',
      },
    };
    expect(parseDeliveryDateMs(untouchedSeed)).toBeNull();

    const updatedTodaySeed = {
      ...makeWeSite('WE-SEED-UPDATED', ''),
      rawRecord: {
        'التصنيف': 'تم الانتهاء',
        _createdBy: 'bulk-excel-import',
        _createdAt: '2026-11-12T12:54:33.688Z',
        _updatedAt: '2026-12-05T11:20:00.000Z',
      },
    };
    const dec5 = new Date(2026, 11, 5, 14, 0, 0);
    expect(parseDeliveryDateMs(updatedTodaySeed)).toBe(Date.UTC(2026, 11, 5));

    const liveWindows = computeWeLiveDeliveryWindows([untouchedSeed, updatedTodaySeed], dec5);
    expect(liveWindows.thisWeek.count).toBe(1);
    expect(liveWindows.thisWeek.sites.map((s) => s.siteCode)).toEqual(['WE-SEED-UPDATED']);

    const hoverW1Dec = computeWeDeliveryWindowsForWeek([untouchedSeed, updatedTodaySeed], 'W1-Dec-2026', dec5);
    expect(hoverW1Dec.thisWeek.count).toBe(1);
    expect(hoverW1Dec.last5Weeks.count).toBe(1);
  });
});

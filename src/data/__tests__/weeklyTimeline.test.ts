import { describe, it, expect } from 'vitest';
import {
  generateDynamicOperatorWeeks,
  getOperatorWeeklyRollout,
  computeWeDeliveryWindowsForWeek,
  parseCalendarDateUtcMs,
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
  it('auto-extends to W1-Dec-2026 on Dec 2, 2026 without emitting future weeks', () => {
    const dec2 = new Date(2026, 11, 2, 12, 0, 0);
    const weeks = generateDynamicOperatorWeeks(dec2);

    expect(weeks.length).toBe(9);
    expect(weeks[0].key).toBe('W1-Oct-2026');
    expect(weeks[weeks.length - 1].key).toBe('W1-Dec-2026');
    expect(weeks[weeks.length - 1].fullAr).toContain('ديسمبر - الأسبوع الأول');
    expect(weeks[weeks.length - 1].dateRangeAr).toBe('Dec 1 - 7, 2026');
    expect(weeks.some((w) => w.key === 'W2-Dec-2026')).toBe(false);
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

  it('immediately buckets Dec 1-2 deliveries into W1-Dec-2026 and computes hovered-week windows accurately', () => {
    const dec2 = new Date(2026, 11, 2, 15, 0, 0);
    const sites: SiteRecord[] = [
      makeWeSite('WE-NOV-1', '2026-11-26'),
      makeWeSite('WE-NOV-2', '2026-11-30'),
      makeWeSite('WE-DEC-1', '2026-12-01'),
      makeWeSite('WE-DEC-2', '2026-12-02'),
    ];

    const rollout = getOperatorWeeklyRollout('WE', undefined, sites, dec2);
    expect(rollout.weeks[rollout.weeks.length - 1].weekKey).toBe('W1-Dec-2026');
    expect(rollout.latestWeek.deliveredThisWeek).toBe(2);
    expect(rollout.latestWeek.delivered).toBe(4);
    expect(rollout.latestWeek.deliveredThisWeekSites?.map((s) => s.siteCode)).toEqual([
      'WE-DEC-1',
      'WE-DEC-2',
    ]);

    // Hovering W1-Dec-2026: thisWeek = Dec 1-7 (2), lastWeek = Nov 22-30 (2), last5Weeks = 4
    const decHover = computeWeDeliveryWindowsForWeek(sites, 'W1-Dec-2026', dec2);
    expect(decHover.thisWeek.count).toBe(2);
    expect(decHover.lastWeek.count).toBe(2);
    expect(decHover.last5Weeks.count).toBe(4);

    // Hovering W4-Nov-2026: thisWeek = Nov 22-30 (2), lastWeek = Nov 15-21 (0), last5Weeks = 2
    const nov4Hover = computeWeDeliveryWindowsForWeek(sites, 'W4-Nov-2026', dec2);
    expect(nov4Hover.thisWeek.count).toBe(2);
    expect(nov4Hover.lastWeek.count).toBe(0);
    expect(nov4Hover.last5Weeks.count).toBe(2);
  });

  it('parses YYYY-MM-DD and DD/MM/YYYY dates to identical UTC midnight keys without timezone drift', () => {
    expect(parseCalendarDateUtcMs('2026-12-01')).toBe(Date.UTC(2026, 11, 1));
    expect(parseCalendarDateUtcMs('01/12/2026')).toBe(Date.UTC(2026, 11, 1));
    expect(parseCalendarDateUtcMs('2026-12-02T23:45:00Z')).toBe(Date.UTC(2026, 11, 2));
  });
});

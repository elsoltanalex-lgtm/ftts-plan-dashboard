import { describe, it, expect } from 'vitest';
import type { SiteRecord } from '../../types/dashboard';
import {
  buildClassificationOptions,
  buildClassificationOptionsWithCounts,
  doesSiteMatchClassificationFilter,
  getClassificationGroupingKey,
  normalizeArabicClassificationText,
} from '../classificationFilter';

function makeSite(id: string, company: SiteRecord['company'], classification: string): SiteRecord {
  return {
    id,
    siteCode: id,
    siteName: `Site ${id}`,
    company,
    status: classification as any,
    linksCount: 1,
    sector: 'اسكندرية والساحل الشمالى',
    generalAdmin: 'الإدارة العامة لتنفيذ شبكات الإسكندرية',
    competentAdmin: 'إدارة التنفيذ',
    central: 'سموحة',
    classification,
    obstacleReason: '',
    expectedDate: '2026-12-31',
    progressPercent: 40,
    civilContractor: 'WE',
    notes: '',
    rawRecord: {
      'التصنيف': classification,
    },
  };
}

describe('Classification filter Arabic normalization, deduplication, and counts', () => {
  it('merges 17 "جاري تصاريح" + 4 spelling/whitespace variants into a single option with count 21 and filters all 21 sites', () => {
    const sites: SiteRecord[] = [
      ...Array.from({ length: 17 }, (_, i) => makeSite(`S-${i + 1}`, 'WE', 'جاري تصاريح')),
      makeSite('V-1', 'WE', 'جارى تصاريح'),
      makeSite('V-2', 'Vodafone', 'جاري  تصاريح'),
      makeSite('V-3', 'Vodafone', 'جاري التصاريح'),
      makeSite('V-4', 'WE', 'جاري\u200B تصاريح '),
      makeSite('OTHER-1', 'WE', 'تم الانتهاء'),
    ];

    const options = buildClassificationOptions(sites);
    expect(options).toEqual(['تم الانتهاء', 'جاري تصاريح']);

    const withCounts = buildClassificationOptionsWithCounts(sites);
    const permitOption = withCounts.find((o) => o.value === 'جاري تصاريح');
    expect(permitOption).toEqual({
      value: 'جاري تصاريح',
      key: 'جاري تصاريح',
      count: 21,
    });

    const filtered = sites.filter((s) => doesSiteMatchClassificationFilter(s, 'جاري تصاريح'));
    expect(filtered).toHaveLength(21);
  });

  it('unifies hamzas (أ/إ/آ), taa marbuta/haa (ة/ه), alef maqsura/yaa (ى/ي), and tatweel cleanly', () => {
    expect(normalizeArabicClassificationText('  مقترح   إلغاء  ')).toBe('مقترح الغاء');
    expect(normalizeArabicClassificationText('جاري المعاينه')).toBe('جاري المعاينه');
    expect(getClassificationGroupingKey('جارى التصاريح')).toBe('جاري تصاريح');

    const sites: SiteRecord[] = [
      makeSite('H-1', 'WE', 'جاري المعاينه'),
      makeSite('H-2', 'WE', 'جاري المعاينة'),
      makeSite('H-3', 'WE', 'جـاري\u0640 المعاينة'),
      makeSite('A-1', 'Vodafone', 'مقترح الغاء'),
      makeSite('A-2', 'Vodafone', 'مقترح إلغاء'),
    ];

    const withCounts = buildClassificationOptionsWithCounts(sites);
    expect(withCounts.find((o) => o.value === 'جاري المعاينة')?.count).toBe(3);

    const cancelBucket = withCounts.find((o) => o.key === 'مقترح الغاء');
    expect(cancelBucket?.count).toBe(2);

    expect(sites.filter((s) => doesSiteMatchClassificationFilter(s, 'جاري المعاينة'))).toHaveLength(3);
    expect(sites.filter((s) => doesSiteMatchClassificationFilter(s, cancelBucket!.value))).toHaveLength(2);
  });

  it('excludes distorted WE fiber spellings ("تم التشغيل فيبر" / "فبر" / missing alif) and keeps only "تم التشغيل فايبر" with full combined count 42', () => {
    const weFiberSites: SiteRecord[] = [
      ...Array.from({ length: 13 }, (_, i) => makeSite(`WE-FA-${i + 1}`, 'WE', 'تم التشغيل فايبر')),
      ...Array.from({ length: 26 }, (_, i) => makeSite(`WE-FI-${i + 1}`, 'WE', 'تم التشغيل فيبر')),
      makeSite('WE-FI-27', 'WE', 'تم تشغيل فيبر'),
      makeSite('WE-FI-28', 'WE', 'تم التشغيل فبر'),
      makeSite('WE-FI-29', 'WE', 'تم التشغيل فائبر'),
      makeSite('WE-OTHER', 'WE', 'معوقات'),
    ];

    const options = buildClassificationOptions(weFiberSites);
    expect(options).toEqual(['تم التشغيل فايبر', 'معوقات']);
    expect(options).not.toContain('تم التشغيل فيبر');
    expect(options).not.toContain('تم التشغيل فبر');

    const withCounts = buildClassificationOptionsWithCounts(weFiberSites);
    const fiberOpt = withCounts.find((o) => o.value === 'تم التشغيل فايبر');
    expect(fiberOpt).toEqual({
      value: 'تم التشغيل فايبر',
      key: 'تم التشغيل فايبر',
      count: 42,
    });

    const filtered = weFiberSites.filter((s) => doesSiteMatchClassificationFilter(s, 'تم التشغيل فايبر'));
    expect(filtered).toHaveLength(42);
  });

  it('preserves Vodafone "متعذر", WE "جاري كهربي"/"جاري مدني", and Orange rollups without splitting counts', () => {
    const sites: SiteRecord[] = [
      makeSite('VDF-1', 'Vodafone', 'متعذر'),
      makeSite('VDF-2', 'Vodafone', 'متعذرات'),
      makeSite('WE-1', 'WE', 'تم مدني'),
      makeSite('WE-2', 'WE', 'جاري العمل كهربي'),
      makeSite('ORG-1', 'Orange', 'تم التشغيل فايبر'),
      makeSite('ORG-2', 'Orange', 'تم الانتهاء'),
    ];

    const counts = buildClassificationOptionsWithCounts(sites);
    expect(counts.find((c) => c.value === 'متعذر')?.count).toBe(2);
    expect(counts.find((c) => c.value === 'جاري كهربي')?.count).toBe(2);
    expect(counts.find((c) => c.value === 'تم الانتهاء')?.count).toBe(2);

    expect(sites.filter((s) => doesSiteMatchClassificationFilter(s, 'متعذر'))).toHaveLength(2);
    expect(sites.filter((s) => doesSiteMatchClassificationFilter(s, 'جاري كهربي'))).toHaveLength(2);
    expect(sites.filter((s) => doesSiteMatchClassificationFilter(s, 'تم الانتهاء'))).toHaveLength(2);
  });
});

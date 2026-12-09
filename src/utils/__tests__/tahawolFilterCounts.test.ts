import { describe, it, expect } from 'vitest';
import { TAHAWOL_RAW_RECORDS } from '../../data/tahawolSites';
import { mapTahawolRecordToSiteRecord } from '../../hooks/useTahawolAPI';
import {
  getFilterSiteSector,
  doesSiteMatchFilterSector,
  normalizeArabicSectorKey,
  inferSectorFromGeneralAdmin,
} from '../sectorPermissions';
import { normalizeArabicText } from '../etahaMetrics';

describe('Digital Transformation (TAHAWOL) Sector & General Admin Filter Counts', () => {
  const mappedSites = TAHAWOL_RAW_RECORDS.map((r, i) => mapTahawolRecordToSiteRecord(r, i));

  it('produces exact non-zero sector counts matching the sum of child General Admin counts (zero (0) sectors)', () => {
    const sectorSeen = new Map<string, string>();
    for (const site of mappedSites) {
      const sec = getFilterSiteSector(site, 'TAHAWOL');
      expect(sec).not.toBe('غير محدد');
      const key = normalizeArabicSectorKey(sec);
      if (!sectorSeen.has(key)) sectorSeen.set(key, sec);
    }

    const sectorOptions = Array.from(sectorSeen.values());
    expect(sectorOptions).toHaveLength(3);

    const sectorCounts: Record<string, number> = {};
    for (const opt of sectorOptions) {
      const cnt = mappedSites.filter((s) => doesSiteMatchFilterSector(s, opt, 'TAHAWOL')).length;
      expect(cnt).toBeGreaterThan(0);
      sectorCounts[opt] = cnt;
    }

    expect(sectorCounts['إسكندرية و الساحل']).toBe(106);
    expect(sectorCounts['قطاع الشرقية']).toBe(219);
    expect(sectorCounts['قطاع الغربية']).toBe(171);

    const totalAcrossSectors = Object.values(sectorCounts).reduce((a, b) => a + b, 0);
    expect(totalAcrossSectors).toBe(mappedSites.length);
    expect(totalAcrossSectors).toBe(496);

    // Sum of child General Admins under Alexandria & North Coast equals 106
    const alexSites = mappedSites.filter((s) =>
      doesSiteMatchFilterSector(s, 'إسكندرية والساحل', 'TAHAWOL')
    );
    expect(alexSites).toHaveLength(106);

    const alexGaCounts: Record<string, number> = {};
    for (const s of alexSites) {
      const ga = String(s.generalAdmin || '').replace(/\s+/g, ' ').trim();
      const normGa = normalizeArabicText(ga);
      alexGaCounts[normGa] = (alexGaCounts[normGa] || 0) + 1;
    }
    expect(alexGaCounts[normalizeArabicText('تنفيذ الساحل الشمالي')]).toBe(54);
    expect(alexGaCounts[normalizeArabicText('تنفيذ اسكندريه')]).toBe(52);
    expect(54 + 52).toBe(106);
  });

  it('normalizes Arabic spacing/Alif/Taa-Marbuta variants and infers parent sector from General Admin', () => {
    const sampleAlex = mappedSites.find((s) =>
      String(s.generalAdmin || '').includes('الساحل')
    )!;
    expect(doesSiteMatchFilterSector(sampleAlex, 'إسكندرية والساحل', 'TAHAWOL')).toBe(true);
    expect(doesSiteMatchFilterSector(sampleAlex, 'إسكندرية و الساحل', 'TAHAWOL')).toBe(true);
    expect(doesSiteMatchFilterSector(sampleAlex, '  اسكندريه   و  الساحل ', 'TAHAWOL')).toBe(true);
    expect(
      doesSiteMatchFilterSector(sampleAlex, 'قطاع تنفيذ شبكات الاسكندريه والساحل الشمالي', 'TAHAWOL')
    ).toBe(true);

    expect(inferSectorFromGeneralAdmin('الإدارة العامة لتنفيذ شبكات الساحل ومطروح')).toBe(
      'إسكندرية و الساحل'
    );
    expect(inferSectorFromGeneralAdmin('تنفيذ اسكندريه')).toBe('إسكندرية و الساحل');
    expect(inferSectorFromGeneralAdmin('تنفيذ شبكات مدن القناة وسيناء')).toBe('قطاع الشرقية');
    expect(inferSectorFromGeneralAdmin('تنفيذ غرب الدلتا')).toBe('قطاع الغربية');

    // Missing direct sector falls back to General Admin's parent sector
    const missingSectorSite = {
      id: 'DT-TEST-NOSEC',
      sector: 'غير محدد',
      generalAdmin: 'تنفيذ الساحل الشمالي',
      rawRecord: { 'الادارة العامة للتنفيذ': 'تنفيذ الساحل الشمالي' },
    };
    expect(getFilterSiteSector(missingSectorSite, 'TAHAWOL')).toBe('إسكندرية و الساحل');
    expect(doesSiteMatchFilterSector(missingSectorSite, 'إسكندرية والساحل', 'TAHAWOL')).toBe(true);
  });
});

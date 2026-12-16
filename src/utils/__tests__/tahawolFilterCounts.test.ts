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
import {
  computeTahawolHierarchyBreakdown,
  computeTahawolKpis,
  isDigitalTransformationOverallDone,
  isTahawolExternalDone,
  isTahawolInternalDone,
  normalizeTahawolAdminKey,
} from '../tahawolMetrics';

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

  it('unifies internal/external/completed Arabic variants and enforces exact 3-tier hierarchy rollup parity across KPI cards', () => {
    // 1. Arabic variants for external, internal, not-required, and completed
    expect(isTahawolExternalDone({ 'المسار الخارجي': 'تم الانتهاء من المسار الخارجي' })).toBe(true);
    expect(isTahawolInternalDone({ 'المسار الداخلى': 'تم الانتهاء من المسار الداخلى' })).toBe(true);
    expect(isTahawolInternalDone({ 'المسار الداخلي': 'تم التنفيذ داخلى' })).toBe(true);
    expect(isTahawolInternalDone({ 'المسار الداخلي': 'غير مطلوب أعمال' })).toBe(true);

    // External-only completed record must NOT be mapped as status='تم الانتهاء'
    const extOnlyMapped = mapTahawolRecordToSiteRecord({
      الكود: 'DT-EXT-ONLY-1',
      'قطاع التنفيذ': 'قطاع تنفيذ شبكات الغربيه',
      'الادارة العامة للتنفيذ': 'تنفيذ غرب الدلتا',
      'اداره التنفيذ المختصة': 'كفرالشيخ',
      'المسار الخارجي': 'تم التنفيذ',
      'المسار الداخلى': 'مسئولية العميل',
      'التصنيف النهائي': 'تم الانتهاء خارجي ومتوقف عميل',
    } as any);
    expect(extOnlyMapped.status).not.toBe('تم الانتهاء');
    expect(isTahawolExternalDone(extOnlyMapped)).toBe(true);
    expect(isTahawolInternalDone(extOnlyMapped)).toBe(false);
    expect(isDigitalTransformationOverallDone(extOnlyMapped)).toBe(false);
    expect(extOnlyMapped.competentAdmin).toBe('كفر الشيخ');

    // 2. Unifies "كفرالشيخ" <-> "كفر الشيخ" and "تنفيذ   الساحل الشمالي" <-> "تنفيذ الساحل الشمالي"
    expect(normalizeTahawolAdminKey('كفرالشيخ')).toBe(normalizeTahawolAdminKey('كفر الشيخ'));
    expect(normalizeTahawolAdminKey('تنفيذ   الساحل الشمالي')).toBe(
      normalizeTahawolAdminKey('تنفيذ الساحل الشمالي')
    );

    const extraSites = [
      ...mappedSites,
      extOnlyMapped,
      mapTahawolRecordToSiteRecord({
        الكود: 'DT-EXTRA-SAHEL',
        'قطاع التنفيذ': 'قطاع تنفيذ شبكات الاسكندريه والساحل الشمالي',
        'الادارة العامة للتنفيذ': 'تنفيذ   الساحل الشمالي',
        'اداره التنفيذ المختصة': 'الساحل الثالثة',
        'المسار الخارجي': 'تم الانتهاء من المسار الخارجي',
        'المسار الداخلى': 'تم الانتهاء من المسار الداخلى',
        'التصنيف النهائي': 'تم الانتهاء خارجي و داخلي',
      } as any),
    ];

    const kpis = computeTahawolKpis(extraSites);
    expect(kpis.completedCount).toBe(kpis.overallDone);

    const hierarchy = computeTahawolHierarchyBreakdown(extraSites);
    expect(hierarchy.totals).toEqual(kpis);

    // Level 1 (Sectors) === KPI Totals
    const sumSecTotal = hierarchy.sectors.reduce((s, sec) => s + sec.kpis.totalSites, 0);
    const sumSecExt = hierarchy.sectors.reduce((s, sec) => s + sec.kpis.externalDone, 0);
    const sumSecInt = hierarchy.sectors.reduce((s, sec) => s + sec.kpis.internalDone, 0);
    const sumSecDone = hierarchy.sectors.reduce((s, sec) => s + sec.kpis.overallDone, 0);
    expect(sumSecTotal).toBe(kpis.totalSites);
    expect(sumSecExt).toBe(kpis.externalDone);
    expect(sumSecInt).toBe(kpis.internalDone);
    expect(sumSecDone).toBe(kpis.overallDone);

    // Level 2 (General Admins in each Sector) === Sector AND Level 3 (Competent Admins in GA) === GA
    for (const sec of hierarchy.sectors) {
      expect(sec.generalAdmins.reduce((s, ga) => s + ga.kpis.totalSites, 0)).toBe(sec.kpis.totalSites);
      expect(sec.generalAdmins.reduce((s, ga) => s + ga.kpis.externalDone, 0)).toBe(sec.kpis.externalDone);
      expect(sec.generalAdmins.reduce((s, ga) => s + ga.kpis.internalDone, 0)).toBe(sec.kpis.internalDone);
      expect(sec.generalAdmins.reduce((s, ga) => s + ga.kpis.overallDone, 0)).toBe(sec.kpis.overallDone);

      for (const ga of sec.generalAdmins) {
        expect(ga.competentAdmins.reduce((s, ca) => s + ca.kpis.totalSites, 0)).toBe(ga.kpis.totalSites);
        expect(ga.competentAdmins.reduce((s, ca) => s + ca.kpis.externalDone, 0)).toBe(ga.kpis.externalDone);
        expect(ga.competentAdmins.reduce((s, ca) => s + ca.kpis.internalDone, 0)).toBe(ga.kpis.internalDone);
        expect(ga.competentAdmins.reduce((s, ca) => s + ca.kpis.overallDone, 0)).toBe(ga.kpis.overallDone);
      }
    }

    // Verify Kafr El Sheikh merged into a single row under غرب الدلتا
    const westSec = hierarchy.sectors.find((s) => s.name === 'قطاع الغربية')!;
    const westDelta = westSec.generalAdmins.find((g) => g.name.includes('غرب الدلتا'))!;
    const kafrRows = westDelta.competentAdmins.filter((c) => c.name.includes('كفر الشيخ'));
    expect(kafrRows).toHaveLength(1);
    expect(kafrRows[0].kpis.totalSites).toBeGreaterThanOrEqual(27);
  });
});

import { describe, it, expect } from 'vitest';
import { mergeWeBaselineAndCloudSites, isElectricalInProgressSite } from '../weSiteMerge';
import { getSiteClassification } from '../../data/dashboardData';
import type { SiteRecord } from '../../types/dashboard';
import type { WeRecord } from '../../config/fieldConfig';

function computeKpiCounts(sites: SiteRecord[]) {
  const totalSites = sites.length;
  const completedSites = sites.filter((s) => getSiteClassification(s) === 'تم الانتهاء').length;
  const fiberActiveSites = sites.filter((s) => getSiteClassification(s) === 'تم التشغيل فايبر').length;
  const inProgressList = sites.filter((s) => getSiteClassification(s) === 'جاري العمل');
  const inProgressElectricalSites = inProgressList.filter(isElectricalInProgressSite).length;
  const inProgressCivilSites = inProgressList.length - inProgressElectricalSites;
  return {
    totalSites,
    completedSites,
    fiberActiveSites,
    inProgressCivilSites,
    inProgressElectricalSites,
  };
}

function mapTestWeRecord(r: WeRecord, idx = 0): SiteRecord {
  const code = String(r['site code'] || r.site_code || `TEST-${idx}`).trim();
  const tasneef = String(r['التصنيف'] || r.classification || 'جاري مدني').trim();
  return {
    id: String(r._id || `WE-${idx}`),
    siteCode: code,
    siteName: `موقع ${code}`,
    company: 'WE',
    status: tasneef as any,
    classification: tasneef,
    linksCount: 1,
    sector: String(r['Exc sector'] || 'إسكندرية و الساحل'),
    generalAdmin: 'تنفيذ شبكات الاسكندريه',
    competentAdmin: 'ادارة تنفيذ اسكندرية الاولى',
    central: 'سموحة',
    obstacleReason: 'لا يوجد تعذر',
    expectedDate: '2026-12-31',
    progressPercent: tasneef === 'تم الانتهاء' || tasneef === 'تم التشغيل فايبر' ? 100 : 60,
    rawRecord: { ...r, 'التصنيف': tasneef, classification: tasneef },
  };
}

describe('WE baseline + cloud merge and summary KPI counting', () => {
  const baseline: SiteRecord[] = [
    {
      id: 'FTTS-WE-1',
      siteCode: 'LALXA100',
      siteName: 'موقع LALXA100',
      company: 'WE',
      status: 'تم الانتهاء',
      classification: 'تم الانتهاء',
      linksCount: 1,
      sector: 'إسكندرية و الساحل',
      generalAdmin: 'تنفيذ شبكات الاسكندريه',
      competentAdmin: 'ادارة تنفيذ اسكندرية الاولى',
      central: 'سموحة',
      obstacleReason: 'لا يوجد تعذر',
      expectedDate: '2026-12-31',
      progressPercent: 100,
      rawRecord: { 'site code': 'LALXA100', 'التصنيف': 'تم الانتهاء' },
    },
    {
      id: 'FTTS-WE-2',
      siteCode: 'LALXA200',
      siteName: 'موقع LALXA200',
      company: 'WE',
      status: 'جاري العمل',
      classification: 'جاري مدني',
      linksCount: 1,
      sector: 'إسكندرية و الساحل',
      generalAdmin: 'تنفيذ شبكات الاسكندريه',
      competentAdmin: 'ادارة تنفيذ اسكندرية الاولى',
      central: 'سموحة',
      obstacleReason: 'لا يوجد تعذر',
      expectedDate: '2026-12-31',
      progressPercent: 60,
      rawRecord: { 'site code': 'LALXA200', 'التصنيف': 'جاري مدني' },
    },
    {
      id: 'FTTS-WE-3',
      siteCode: 'LALXA300',
      siteName: 'موقع LALXA300',
      company: 'WE',
      status: 'تم التشغيل فايبر',
      classification: 'تم التشغيل فايبر',
      linksCount: 1,
      sector: 'إسكندرية و الساحل',
      generalAdmin: 'تنفيذ شبكات الاسكندريه',
      competentAdmin: 'ادارة تنفيذ اسكندرية الاولى',
      central: 'سموحة',
      obstacleReason: 'لا يوجد تعذر',
      expectedDate: '2026-12-31',
      progressPercent: 100,
      rawRecord: { 'site code': 'LALXA300', 'التصنيف': 'تم التشغيل فايبر' },
    },
  ];

  it('increments total and completed/operational/civil-in-progress cards when adding new cloud sites while keeping baseline sites', () => {
    const before = mergeWeBaselineAndCloudSites(baseline, [], new Set(), mapTestWeRecord);
    expect(computeKpiCounts(before)).toEqual({
      totalSites: 3,
      completedSites: 1,
      fiberActiveSites: 1,
      inProgressCivilSites: 1,
      inProgressElectricalSites: 0,
    });

    const cloudAdds: WeRecord[] = [
      { _id: 'uuid-1', 'site code': '0000', 'التصنيف': 'تم الانتهاء' },
      { _id: 'uuid-2', 'site code': '0001', 'التصنيف': 'تم التشغيل فايبر' },
      { _id: 'uuid-3', 'site code': '0002', 'التصنيف': 'جاري مدني' },
    ];
    const after = mergeWeBaselineAndCloudSites(baseline, cloudAdds, new Set(), mapTestWeRecord);
    expect(computeKpiCounts(after)).toEqual({
      totalSites: 6,
      completedSites: 2,
      fiberActiveSites: 2,
      inProgressCivilSites: 2,
      inProgressElectricalSites: 0,
    });
  });

  it('overrides matching baseline site on edit and keeps deleted codes hidden', () => {
    const cloudEdits: WeRecord[] = [
      { _id: 'uuid-edit', 'site code': 'LALXA200', 'التصنيف': 'تم الانتهاء' },
    ];
    const afterEdit = mergeWeBaselineAndCloudSites(baseline, cloudEdits, new Set(), mapTestWeRecord);
    expect(computeKpiCounts(afterEdit)).toEqual({
      totalSites: 3,
      completedSites: 2,
      fiberActiveSites: 1,
      inProgressCivilSites: 0,
      inProgressElectricalSites: 0,
    });

    const afterDelete = mergeWeBaselineAndCloudSites(
      baseline,
      cloudEdits,
      new Set(['LALXA200']),
      mapTestWeRecord
    );
    expect(computeKpiCounts(afterDelete)).toEqual({
      totalSites: 2,
      completedSites: 1,
      fiberActiveSites: 1,
      inProgressCivilSites: 0,
      inProgressElectricalSites: 0,
    });
  });

  it('keeps explicit "جاري مدني" in civil in-progress even when a legacy electrical field is present', () => {
    const civilSite: SiteRecord = {
      id: 'WE-99',
      siteCode: 'CIV99',
      siteName: 'CIV99',
      company: 'WE',
      status: 'جاري العمل',
      classification: 'جاري مدني',
      electricalClassification: 'جاري العمل كهربى',
      linksCount: 1,
      sector: 'إسكندرية و الساحل',
      generalAdmin: 'X',
      competentAdmin: 'Y',
      central: 'Z',
      obstacleReason: 'لا يوجد تعذر',
      expectedDate: '2026-12-31',
      progressPercent: 60,
      rawRecord: { 'التصنيف': 'جاري مدني', 'التصنيف (كهربي)': 'جاري العمل كهربى' },
    };
    expect(isElectricalInProgressSite(civilSite)).toBe(false);
    expect(computeKpiCounts([civilSite]).inProgressCivilSites).toBe(1);
  });
});

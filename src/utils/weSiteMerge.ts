import type { SiteRecord } from '../types/dashboard';
import type { WeRecord } from '../config/fieldConfig';
import { isSystemSyncRecord, normalizeSiteCode } from './deletedSitesSync';

function isDeletedSiteEntry(
  siteCode: string | undefined | null,
  id: string | undefined | null,
  deletedSiteCodes: Set<string>
): boolean {
  if (!deletedSiteCodes || deletedSiteCodes.size === 0) return false;
  const normCode = normalizeSiteCode(siteCode);
  const normId = normalizeSiteCode(id);
  const bareCode = normCode.replace(/^(VDF-|VODAFONE-|ORG-|ORANGE-|ETAH-|WE-)/i, '').trim();
  return Boolean(
    (normCode && deletedSiteCodes.has(normCode)) ||
      (bareCode && deletedSiteCodes.has(bareCode)) ||
      (normId && deletedSiteCodes.has(normId))
  );
}

/**
 * Merges baseline preloaded WE sites with live cloud/local WE records by normalized site code,
 * ensuring adding or updating single WE records never drops the rest of the WE plan while
 * cloud rows always override baseline records and deleted codes stay hidden.
 */
export function mergeWeBaselineAndCloudSites(
  baselineSites: SiteRecord[],
  cloudRecords: WeRecord[],
  deletedSiteCodes: Set<string>,
  mapCloudRecord: (record: WeRecord, index: number) => SiteRecord
): SiteRecord[] {
  const mergedByCode = new Map<string, SiteRecord>();

  baselineSites.forEach((site) => {
    if (!site) return;
    if (isDeletedSiteEntry(site.siteCode, site.id, deletedSiteCodes)) return;
    const key = normalizeSiteCode(site.siteCode || site.id);
    if (!key) return;
    mergedByCode.set(key, site);
  });

  const seenCloudKeys = new Set<string>();
  cloudRecords.forEach((rec, index) => {
    if (!rec || typeof rec !== 'object') return;
    const rawCode = String(
      rec['site code'] || (rec as any).site_code || rec['Site code'] || (rec as any)[' Site code'] || ''
    ).trim();
    const rawId = String(rec._id || (rec as any).id || '').trim();
    if (isSystemSyncRecord(rawCode, rawId)) return;
    if (isDeletedSiteEntry(rawCode, rawId, deletedSiteCodes)) return;

    const mapped = mapCloudRecord(rec, index);
    const key = normalizeSiteCode(mapped.siteCode || rawCode || rawId);
    if (!key || seenCloudKeys.has(key)) return;
    seenCloudKeys.add(key);

    const existingBaseline = mergedByCode.get(key);
    if (existingBaseline) {
      mergedByCode.set(key, {
        ...existingBaseline,
        ...mapped,
        id: mapped.id || existingBaseline.id,
        company: 'WE',
      });
    } else {
      mergedByCode.set(key, { ...mapped, company: 'WE' });
    }
  });

  return Array.from(mergedByCode.values());
}

/**
 * Determines whether an in-progress site ("جاري العمل") belongs to electrical works ("جاري كهربي")
 * rather than civil works ("جاري مدني"). Explicit civil classification takes precedence over
 * legacy electrical sub-columns so newly saved/edited "جاري مدني" sites always increment "جاري مدني".
 */
export function isElectricalInProgressSite(site: SiteRecord): boolean {
  const rawCls = String(site.rawRecord?.['التصنيف'] || site.classification || site.status || '').trim();
  if (rawCls.includes('مدن') && !rawCls.includes('كهرب')) {
    return false;
  }
  const elecCls = String(site.electricalClassification || site.rawRecord?.['التصنيف (كهربي)'] || '').trim();
  return rawCls.includes('كهرب') || elecCls.includes('جاري العمل كهرب') || elecCls.includes('كهرب');
}

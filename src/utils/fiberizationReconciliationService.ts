// src/utils/fiberizationReconciliationService.ts
// Reconciliation Engine, Plus/Minus Variance, Months of Stock Cover,
// Issuance Eligibility Decisions ("مسموح بالصرف" vs "لا يُصرف"),
// and 5-level Hierarchy Rollups for Fiberization & Materials Governance.

import { normalizeSectorName } from './sectorPermissions';
import {
  aggregateFiberizationProjects,
  cleanWriteOffCodeDisplay,
  normalizeWriteOffCode,
  resolveConsumptionRate,
} from './fiberizationExcelService';
import type {
  CompanyStockRecord,
  ConsumptionRateItem,
  FiberizationProjectRow,
  FiberizationProjectSummary,
  FiberizationTechnology,
  IssuanceEligibilityDecision,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
  ProjectAllocationRecord,
  ReconciliationFilterOptions,
  ReconciliationLevel,
  ReconciliationRow,
} from '../types/fiberization';

const round2 = (v: number): number => Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
const round4 = (v: number): number => Math.round((Number.isFinite(v) ? v : 0) * 10000) / 10000;

/**
 * Matches a project's achieved MSAN / Passive counts for a specific activity stage
 * when a ConsumptionRate specifies `stage` (e.g. "Secondary Electrical").
 */
export function resolveProjectStageProgress(
  project: FiberizationProjectSummary,
  stage?: string
): { achievedPassive: number; achievedMsan: number } {
  const cleanStage = (stage || '').trim().toLowerCase();
  if (!cleanStage || cleanStage === 'all' || cleanStage === 'الكل') {
    return {
      achievedPassive: project.achievedPassiveNodes || 0,
      achievedMsan: project.achievedMsan || 0,
    };
  }

  const matchedActivities = project.activities.filter((act) => {
    const a = (act.activity || '').trim().toLowerCase();
    return a === cleanStage || a.includes(cleanStage) || cleanStage.includes(a);
  });

  if (matchedActivities.length === 0) {
    return {
      achievedPassive: project.achievedPassiveNodes || 0,
      achievedMsan: project.achievedMsan || 0,
    };
  }

  return {
    achievedPassive: matchedActivities.reduce((m, a) => Math.max(m, a.achievedPassiveNodes || 0), 0),
    achievedMsan: matchedActivities.reduce((m, a) => Math.max(m, a.achievedMsan || 0), 0),
  };
}

/**
 * Deduplicates company stock records by taking the latest `snapshotDate`
 * per (company × normalizedWriteOffCode).
 */
export function getLatestCompanyStockMap(
  records: CompanyStockRecord[]
): Map<string, CompanyStockRecord> {
  const latest = new Map<string, CompanyStockRecord>();
  for (const rec of records) {
    const code = normalizeWriteOffCode(rec.normalizedWriteOffCode || rec.writeOffCode);
    const company = (rec.company || 'UNKNOWN').trim().toUpperCase();
    if (!code) continue;
    const key = `${company}__${code}`;
    const prev = latest.get(key);
    if (!prev || (rec.snapshotDate || '') >= (prev.snapshotDate || '')) {
      latest.set(key, { ...rec, normalizedWriteOffCode: code });
    }
  }
  return latest;
}

export interface AtomicReconciliationFact {
  key: string;
  projectLongCode: string;
  projectCode: string;
  projectName: string;
  sector: string;
  department: string;
  company: string;
  technology: FiberizationTechnology;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  stage?: string;
  plannedPassive: number;
  achievedPassive: number;
  plannedMsan: number;
  achievedMsan: number;
  ratePerPassive: number;
  ratePerMsan: number;
  quotaAllowedQty: number;
  allocationPlannedQty: number;
  issuedGrossQty: number;
  transferInQty: number;
  transferOutQty: number;
  netIssuedQty: number;
  fieldbookUsedQty: number;
  hasFieldbookBaseline: boolean;
  cabinetExecutedEquivalentQty: number;
  effectiveExecutedQty: number;
  fieldbookVsRateVarianceQty: number;
  requestedQty: number;
  remainingWithCompanyOverride?: number;
  monthlyBurnRateQty: number;
}

export interface ReconciliationDatasetInput {
  projectRows: FiberizationProjectRow[];
  stockRecords: CompanyStockRecord[];
  allocations: ProjectAllocationRecord[];
  rates: ConsumptionRateItem[];
  issuances: MaterialIssuanceRecord[];
  materials: MaterialCatalogItem[];
}

function getMonthKeyFromIssuance(rec: MaterialIssuanceRecord): string {
  const explicit = (rec.monthKey || '').trim();
  if (explicit) return explicit;
  const iso = (rec.issueDate || '').trim();
  if (/^\d{4}-\d{2}/.test(iso)) return iso.slice(0, 7);
  return '';
}

/**
 * Evaluates whether additional material issuance is ALLOWED ("مسموح بالصرف")
 * or HELD ("لا يُصرف") with explicit governance reasoning.
 */
export function evaluateIssuanceEligibility(params: {
  plannedMaterialQty: number;
  quotaAllowedQty: number;
  remainingAllowedQuotaQty: number;
  plusMinusVarianceQty: number;
  netIssuedQty?: number;
  fieldbookUsedQty?: number;
  remainingWithCompanyQty?: number;
  hasFieldbookBaseline?: boolean;
  plannedPassive: number;
  achievedPassive: number;
  plannedMsan: number;
  achievedMsan: number;
  companyStockQty: number;
  monthsOfCover: number | null;
  stockHoldMonthsThreshold?: number;
  unexecutedCustodyHoldPct?: number;
}): IssuanceEligibilityDecision {
  const thresholdMonths = params.stockHoldMonthsThreshold ?? 3;
  const custodyHoldPct = params.unexecutedCustodyHoldPct ?? 25;
  const remainingCabinets =
    Math.max(0, params.plannedPassive - params.achievedPassive) +
    Math.max(0, params.plannedMsan - params.achievedMsan);
  const hasCabinetsPlan = params.plannedPassive + params.plannedMsan > 0;
  const netIssued = params.netIssuedQty ?? 0;
  const fieldbookUsed = params.fieldbookUsedQty ?? 0;
  const custodyQty = params.remainingWithCompanyQty ?? params.plusMinusVarianceQty;
  const custodyPct = netIssued > 0 ? round2((Math.max(0, custodyQty) / netIssued) * 100) : 0;

  if (params.quotaAllowedQty <= 0 && params.plannedMaterialQty <= 0) {
    return {
      status: 'NO_RATE',
      labelAr: 'لا يوجد معدل صرف',
      labelEn: 'No Rate / BOQ',
      reasonAr: 'لا يوجد معدل استهلاك للكابينة أو كمية تخطيط محددة لهذا البند.',
      allowedToDrawQty: 0,
    };
  }

  if (params.remainingAllowedQuotaQty <= 0) {
    const custodyNote =
      custodyQty > 0
        ? ` | المتبقي طرف الشركة: ${round2(custodyQty).toLocaleString()} (${custodyPct}%)`
        : '';
    return {
      status: 'HOLD',
      labelAr: 'يُراجع — تجاوز الحصة',
      labelEn: 'HOLD (Quota Exceeded)',
      reasonAr: `يُراجع — تم استنفاد أو تجاوز الحصة المسموح بها (المتبقي المسموح: ${round2(params.remainingAllowedQuotaQty).toLocaleString()}${custodyNote}).`,
      allowedToDrawQty: 0,
    };
  }

  if (
    custodyQty > 0 &&
    netIssued > 0 &&
    custodyPct >= custodyHoldPct &&
    (params.hasFieldbookBaseline || fieldbookUsed > 0)
  ) {
    return {
      status: 'HOLD',
      labelAr: 'يُراجع — يوجد رصيد غير منفذ بالـ Fieldbook',
      labelEn: `HOLD (${custodyPct}% Unexecuted Custody)`,
      reasonAr: `يُراجع — يوجد رصيد غير منفذ بالـ Fieldbook طرف الشركة بمقدار ${round2(custodyQty).toLocaleString()} (${custodyPct}% من صافي المنصرف ${round2(netIssued).toLocaleString()} مقابل منفذ ${round2(fieldbookUsed).toLocaleString()}).`,
      allowedToDrawQty: 0,
    };
  }

  if (hasCabinetsPlan && remainingCabinets <= 0) {
    return {
      status: 'HOLD',
      labelAr: 'لا يُصرف (اكتمال التنفيذ)',
      labelEn: 'HOLD (100% Executed)',
      reasonAr: 'تم تحقيق 100% من الكبائن المخططة ولا توجد كبائن متبقية تستوجب صرفاً جديداً.',
      allowedToDrawQty: 0,
    };
  }

  if (
    params.plusMinusVarianceQty >= 0 &&
    (params.companyStockQty > 0 || params.plusMinusVarianceQty > 0) &&
    params.monthsOfCover !== null &&
    params.monthsOfCover >= thresholdMonths
  ) {
    return {
      status: 'HOLD',
      labelAr: 'لا يُصرف (رصيد كافٍ)',
      labelEn: `HOLD (≥ ${thresholdMonths}M Cover)`,
      reasonAr: `الرصيد المتاح (${params.companyStockQty > 0 ? 'رصيد الشركة' : 'فائض طرف الشركة غير المنفذ'}) يكفي لمدة ${round2(params.monthsOfCover)} شهراً (أكبر من حد الإيقاف ${thresholdMonths} أشهر).`,
      allowedToDrawQty: 0,
    };
  }

  if (params.plusMinusVarianceQty < 0) {
    return {
      status: 'ALLOWED',
      labelAr: 'مسموح بالصرف (عجز منفذ)',
      labelEn: 'ALLOWED (Earned Deficit)',
      reasonAr: `يوجد استحقاق/عجز فعلي بمقدار ${round2(Math.abs(params.plusMinusVarianceQty)).toLocaleString()} طبقاً للـ Fieldbook/المنفذ، والمتبقي من الحصة ${round2(params.remainingAllowedQuotaQty).toLocaleString()}.`,
      allowedToDrawQty: round4(params.remainingAllowedQuotaQty),
    };
  }

  return {
    status: 'ALLOWED',
    labelAr: 'مسموح بالصرف',
    labelEn: 'ALLOWED',
    reasonAr: `المتبقي المسموح بالصرف ${round2(params.remainingAllowedQuotaQty).toLocaleString()}${custodyQty > 0 ? ` | المتبقي طرف الشركة (Fieldbook): ${round2(custodyQty).toLocaleString()}` : ''}${params.monthsOfCover !== null ? ` (تغطية ${round2(params.monthsOfCover)} شهر)` : ''}.`,
    allowedToDrawQty: round4(params.remainingAllowedQuotaQty),
  };
}

/**
 * Builds normalized atomic Project × Write-Off Code reconciliation facts joining all 4 sources.
 */
export function buildReconciliationFacts(
  input: ReconciliationDatasetInput,
  filters: ReconciliationFilterOptions = {}
): AtomicReconciliationFact[] {
  const summaries = aggregateFiberizationProjects(input.projectRows);
  const summaryByLongCode = new Map<string, FiberizationProjectSummary>();
  const summaryByShortCode = new Map<string, FiberizationProjectSummary>();
  for (const s of summaries) {
    summaryByLongCode.set(s.projectLongCode.trim().toLowerCase(), s);
    for (const c of s.projectCodes) {
      summaryByShortCode.set(c.trim().toLowerCase(), s);
    }
  }

  const catalogByCode = new Map<string, MaterialCatalogItem>();
  for (const m of input.materials) {
    const c = normalizeWriteOffCode(m.normalizedWriteOffCode || m.writeOffCode);
    if (c) catalogByCode.set(c, m);
  }

  // Group issuances by (projectKey, normalizedCode) and also track per-code monthly burn velocity
  const issuancesByProjCode = new Map<string, MaterialIssuanceRecord[]>();
  const itemMonthTotals = new Map<string, Map<string, number>>();
  for (const iss of input.issuances) {
    const code = normalizeWriteOffCode(iss.normalizedWriteOffCode || iss.writeOffCode);
    if (!code) continue;
    const matchedProj =
      summaryByLongCode.get((iss.projectLongCode || '').trim().toLowerCase()) ||
      summaryByShortCode.get((iss.projectCode || iss.projectNumber || iss.projectLongCode || '').trim().toLowerCase());
    const projKey = matchedProj ? matchedProj.projectLongCode.trim() : (iss.projectLongCode || 'UNASSIGNED').trim();
    const mapKey = `${projKey.toLowerCase()}__${code}`;
    const list = issuancesByProjCode.get(mapKey) || [];
    list.push(iss);
    issuancesByProjCode.set(mapKey, list);

    const mKey = getMonthKeyFromIssuance(iss);
    if (mKey) {
      const mMap = itemMonthTotals.get(code) || new Map<string, number>();
      mMap.set(mKey, (mMap.get(mKey) || 0) + (iss.issuedQty || 0));
      itemMonthTotals.set(code, mMap);
    }
  }

  // Group allocations by (projectKey, normalizedCode)
  const allocByProjCode = new Map<string, ProjectAllocationRecord[]>();
  for (const alloc of input.allocations) {
    const code = normalizeWriteOffCode(alloc.normalizedWriteOffCode || alloc.writeOffCode);
    if (!code) continue;
    const matchedProj =
      summaryByLongCode.get((alloc.projectLongCode || '').trim().toLowerCase()) ||
      summaryByShortCode.get((alloc.projectCode || alloc.projectNumber || '').trim().toLowerCase());
    const projKey = matchedProj
      ? matchedProj.projectLongCode.trim()
      : (alloc.projectLongCode || alloc.projectCode || alloc.projectNumber || 'ALLOC').trim();
    const mapKey = `${projKey.toLowerCase()}__${code}`;
    const list = allocByProjCode.get(mapKey) || [];
    list.push(alloc);
    allocByProjCode.set(mapKey, list);
  }

  // Collect unique write-off codes across rates, allocations, issuances
  const allCodesSet = new Set<string>();
  const rateByCodeTech = new Map<string, ConsumptionRateItem>();
  for (const r of input.rates) {
    const c = normalizeWriteOffCode(r.normalizedWriteOffCode || r.writeOffCode);
    if (!c) continue;
    allCodesSet.add(c);
    rateByCodeTech.set(`${c}__${r.technology}`, r);
  }
  for (const a of input.allocations) {
    const c = normalizeWriteOffCode(a.normalizedWriteOffCode || a.writeOffCode);
    if (c) allCodesSet.add(c);
  }
  for (const iss of input.issuances) {
    const c = normalizeWriteOffCode(iss.normalizedWriteOffCode || iss.writeOffCode);
    if (c) allCodesSet.add(c);
  }

  const facts: AtomicReconciliationFact[] = [];
  const coveredKeys = new Set<string>();

  // 1) All Smart Sheet Projects × Active Write-Off Codes
  for (const proj of summaries) {
    const projKeyLower = proj.projectLongCode.trim().toLowerCase();
    for (const code of allCodesSet) {
      const rate = resolveConsumptionRate(input.rates, code, proj.technology);
      const mapKey = `${projKeyLower}__${code}`;
      const matchedAlloc = allocByProjCode.get(mapKey) || [];
      const matchedIss = issuancesByProjCode.get(mapKey) || [];

      const hasRate = Boolean(rate && (rate.ratePerMsan > 0 || rate.ratePerPassiveNode > 0));
      if (!hasRate && matchedAlloc.length === 0 && matchedIss.length === 0) {
        continue;
      }

      coveredKeys.add(mapKey);
      const ratePerPassive = rate?.ratePerPassiveNode || 0;
      const ratePerMsan = rate?.ratePerMsan || 0;
      const quotaAllowedQty = round4(proj.msan * ratePerMsan + proj.passiveNodes * ratePerPassive);

      const stageProgress = resolveProjectStageProgress(proj, rate?.stage);
      const cabinetExecutedEquivalentQty = round4(
        stageProgress.achievedMsan * ratePerMsan + stageProgress.achievedPassive * ratePerPassive
      );

      const allocationPlannedQty = round4(matchedAlloc.reduce((s, a) => s + (a.plannedQty || 0), 0));
      const allocIssuedQty = round4(matchedAlloc.reduce((s, a) => s + (a.issuedQty || 0), 0));
      const transferInQty = round4(matchedAlloc.reduce((s, a) => s + (a.transferInQty || 0), 0));
      const transferOutQty = round4(matchedAlloc.reduce((s, a) => s + (a.transferOutQty || 0), 0));
      const fieldbookUsedQty = round4(matchedAlloc.reduce((s, a) => s + (a.fieldbookUsedQty || 0), 0));
      const requestedQty = round4(matchedAlloc.reduce((s, a) => s + (a.requestedQty || 0), 0));

      const ledgerIssuedQty = round4(matchedIss.reduce((s, x) => s + (x.issuedQty || 0), 0));
      // Prevent double counting between cumulative Allocation issuedQty and transaction ledger
      const issuedGrossQty = allocIssuedQty > 0 ? Math.max(allocIssuedQty, ledgerIssuedQty) : ledgerIssuedQty;
      const netIssuedQty = round4(issuedGrossQty + transferInQty - transferOutQty);

      // Fieldbook executed quantity ("منصرف على اعمال تم تنفيذها طبقا Fieldbook") is the PRIMARY execution baseline
      const hasFieldbookBaseline = matchedAlloc.length > 0 || fieldbookUsedQty > 0;
      const effectiveExecutedQty = hasFieldbookBaseline
        ? fieldbookUsedQty
        : cabinetExecutedEquivalentQty;
      const fieldbookVsRateVarianceQty =
        hasFieldbookBaseline && (ratePerPassive > 0 || ratePerMsan > 0)
          ? round4(fieldbookUsedQty - cabinetExecutedEquivalentQty)
          : 0;

      // Burn rate estimate for this fact
      const distinctMonths = new Set(matchedIss.map(getMonthKeyFromIssuance).filter(Boolean)).size;
      const globalItemMonths = itemMonthTotals.get(code);
      let monthlyBurnRateQty = 0;
      if (distinctMonths > 0 && ledgerIssuedQty > 0) {
        monthlyBurnRateQty = round4(ledgerIssuedQty / distinctMonths);
      } else if (globalItemMonths && globalItemMonths.size > 0 && filters.assumedMonthlyCabinetsPace === undefined) {
        const paceCabinets = 4;
        const unitRate = ratePerPassive > 0 ? ratePerPassive : ratePerMsan;
        monthlyBurnRateQty = unitRate > 0 ? round4(unitRate * paceCabinets) : round4(issuedGrossQty / Math.max(1, globalItemMonths.size));
      } else if (effectiveExecutedQty > 0) {
        monthlyBurnRateQty = round4(effectiveExecutedQty / 3);
      } else if (quotaAllowedQty > 0 || allocationPlannedQty > 0) {
        monthlyBurnRateQty = round4((quotaAllowedQty || allocationPlannedQty) / 6);
      }
      if (filters.assumedMonthlyCabinetsPace && filters.assumedMonthlyCabinetsPace > 0) {
        const paceRate = ratePerPassive > 0 ? ratePerPassive : ratePerMsan;
        if (paceRate > 0) {
          monthlyBurnRateQty = round4(filters.assumedMonthlyCabinetsPace * paceRate);
        }
      }

      const cat = catalogByCode.get(code);
      const displayCode =
        rate?.writeOffCode || matchedAlloc[0]?.writeOffCode || matchedIss[0]?.writeOffCode || cat?.writeOffCode || cleanWriteOffCodeDisplay(code);
      const itemName =
        rate?.itemName || matchedAlloc[0]?.itemName || matchedIss[0]?.itemName || cat?.itemName || displayCode;
      const unit = rate?.unit || matchedAlloc[0]?.unit || matchedIss[0]?.unit || cat?.unit || '( وحدة )';

      facts.push({
        key: mapKey,
        projectLongCode: proj.projectLongCode,
        projectCode: proj.primaryProjectCode,
        projectName: proj.projectName,
        sector: normalizeSectorName(proj.executionSectors || proj.regionalSectors || proj.regionalDirectors) || 'غير محدد',
        department: (proj.executionDepartments || proj.executionGMs || 'غير محدد').trim(),
        company: (proj.company || matchedAlloc[0]?.company || matchedIss[0]?.company || 'غير محدد').trim(),
        technology: proj.technology,
        writeOffCode: displayCode,
        normalizedWriteOffCode: code,
        itemName,
        unit,
        stage: rate?.stage,
        plannedPassive: proj.passiveNodes,
        achievedPassive: stageProgress.achievedPassive,
        plannedMsan: proj.msan,
        achievedMsan: stageProgress.achievedMsan,
        ratePerPassive,
        ratePerMsan,
        quotaAllowedQty,
        allocationPlannedQty,
        issuedGrossQty,
        transferInQty,
        transferOutQty,
        netIssuedQty,
        fieldbookUsedQty,
        hasFieldbookBaseline,
        cabinetExecutedEquivalentQty,
        effectiveExecutedQty,
        fieldbookVsRateVarianceQty,
        requestedQty,
        monthlyBurnRateQty,
      });
    }
  }

  // 2) Orphans: Allocations or Issuances not yet linked to a row in Fiberization Smart Sheet
  const allUnmatchedKeys = new Set<string>([...allocByProjCode.keys(), ...issuancesByProjCode.keys()]);
  for (const mapKey of allUnmatchedKeys) {
    if (coveredKeys.has(mapKey)) continue;
    const matchedAlloc = allocByProjCode.get(mapKey) || [];
    const matchedIss = issuancesByProjCode.get(mapKey) || [];
    const sampleAlloc = matchedAlloc[0];
    const sampleIss = matchedIss[0];
    const code = normalizeWriteOffCode(
      sampleAlloc?.normalizedWriteOffCode || sampleAlloc?.writeOffCode || sampleIss?.normalizedWriteOffCode || sampleIss?.writeOffCode || ''
    );
    if (!code) continue;

    const rate = resolveConsumptionRate(input.rates, code, 'Traditional');
    const ratePerPassive = rate?.ratePerPassiveNode || 0;
    const ratePerMsan = rate?.ratePerMsan || 0;
    const allocationPlannedQty = round4(matchedAlloc.reduce((s, a) => s + (a.plannedQty || 0), 0));
    const allocIssuedQty = round4(matchedAlloc.reduce((s, a) => s + (a.issuedQty || 0), 0));
    const transferInQty = round4(matchedAlloc.reduce((s, a) => s + (a.transferInQty || 0), 0));
    const transferOutQty = round4(matchedAlloc.reduce((s, a) => s + (a.transferOutQty || 0), 0));
    const fieldbookUsedQty = round4(matchedAlloc.reduce((s, a) => s + (a.fieldbookUsedQty || 0), 0));
    const requestedQty = round4(matchedAlloc.reduce((s, a) => s + (a.requestedQty || 0), 0));
    const ledgerIssuedQty = round4(matchedIss.reduce((s, x) => s + (x.issuedQty || 0), 0));

    const issuedGrossQty = allocIssuedQty > 0 ? Math.max(allocIssuedQty, ledgerIssuedQty) : ledgerIssuedQty;
    const netIssuedQty = round4(issuedGrossQty + transferInQty - transferOutQty);
    const hasFieldbookBaseline = matchedAlloc.length > 0 || fieldbookUsedQty > 0;
    const effectiveExecutedQty = fieldbookUsedQty;

    const distinctMonths = new Set(matchedIss.map(getMonthKeyFromIssuance).filter(Boolean)).size;
    let monthlyBurnRateQty =
      distinctMonths > 0 && ledgerIssuedQty > 0
        ? round4(ledgerIssuedQty / distinctMonths)
        : effectiveExecutedQty > 0
          ? round4(effectiveExecutedQty / 3)
          : allocationPlannedQty > 0
            ? round4(allocationPlannedQty / 6)
            : 0;
    if (filters.assumedMonthlyCabinetsPace && filters.assumedMonthlyCabinetsPace > 0) {
      const paceRate = ratePerPassive > 0 ? ratePerPassive : ratePerMsan;
      if (paceRate > 0) monthlyBurnRateQty = round4(filters.assumedMonthlyCabinetsPace * paceRate);
    }

    const cat = catalogByCode.get(code);
    const displayCode =
      sampleAlloc?.writeOffCode || sampleIss?.writeOffCode || rate?.writeOffCode || cat?.writeOffCode || cleanWriteOffCodeDisplay(code);

    facts.push({
      key: mapKey,
      projectLongCode: sampleAlloc?.projectLongCode || sampleIss?.projectLongCode || 'UNASSIGNED',
      projectCode: sampleAlloc?.projectCode || sampleAlloc?.projectNumber || sampleIss?.projectNumber || '',
      projectName: sampleAlloc?.projectName || sampleIss?.projectName || sampleAlloc?.projectLongCode || sampleIss?.projectLongCode || 'بند منصرف/مخصص',
      sector: normalizeSectorName(sampleAlloc?.executionSectors || sampleAlloc?.regionalDirectors || sampleIss?.executionSectors) || 'غير محدد',
      department: (sampleAlloc?.executionDepartments || sampleIss?.executionDepartments || 'غير محدد').trim(),
      company: (sampleAlloc?.company || sampleIss?.company || 'غير محدد').trim(),
      technology: 'Traditional',
      writeOffCode: displayCode,
      normalizedWriteOffCode: code,
      itemName: sampleAlloc?.itemName || sampleIss?.itemName || rate?.itemName || cat?.itemName || displayCode,
      unit: sampleAlloc?.unit || sampleIss?.unit || rate?.unit || cat?.unit || '( وحدة )',
      stage: rate?.stage,
      plannedPassive: 0,
      achievedPassive: 0,
      plannedMsan: 0,
      achievedMsan: 0,
      ratePerPassive,
      ratePerMsan,
      quotaAllowedQty: 0,
      allocationPlannedQty,
      issuedGrossQty,
      transferInQty,
      transferOutQty,
      netIssuedQty,
      fieldbookUsedQty,
      hasFieldbookBaseline,
      cabinetExecutedEquivalentQty: 0,
      effectiveExecutedQty,
      fieldbookVsRateVarianceQty: 0,
      requestedQty,
      monthlyBurnRateQty,
    });
  }

  return facts.filter((f) => {
    if (filters.sector && filters.sector !== 'ALL' && f.sector !== normalizeSectorName(filters.sector)) return false;
    if (filters.department && filters.department !== 'ALL' && f.department !== filters.department) return false;
    if (filters.company && filters.company !== 'ALL' && f.company !== filters.company) return false;
    if (filters.projectLongCode && filters.projectLongCode !== 'ALL' && f.projectLongCode !== filters.projectLongCode) return false;
    if (filters.writeOffCode && filters.writeOffCode !== 'ALL' && f.normalizedWriteOffCode !== normalizeWriteOffCode(filters.writeOffCode)) return false;
    if (filters.technology && filters.technology !== 'ALL' && f.technology !== filters.technology) return false;
    return true;
  });
}

function getGroupingDescriptor(
  fact: AtomicReconciliationFact,
  level: ReconciliationLevel
): { key: string; label: string; subLabel?: string } {
  switch (level) {
    case 'item':
      return {
        key: fact.normalizedWriteOffCode,
        label: fact.itemName,
        subLabel: fact.writeOffCode,
      };
    case 'project':
      return {
        key: fact.projectLongCode.toLowerCase(),
        label: fact.projectName || fact.projectLongCode,
        subLabel: `${fact.projectLongCode}${fact.company ? ` • ${fact.company}` : ''}`,
      };
    case 'department':
      return {
        key: (fact.department || 'غير محدد').toLowerCase(),
        label: fact.department || 'غير محدد',
        subLabel: fact.sector,
      };
    case 'sector':
      return {
        key: (fact.sector || 'غير محدد').toLowerCase(),
        label: fact.sector || 'غير محدد',
        subLabel: 'مستوى القطاع',
      };
    case 'enterprise':
      return {
        key: 'ENTERPRISE_ALL_SECTORS',
        label: 'إجمالي جميع القطاعات (المستوى المؤسسي)',
        subLabel: 'All Sectors Enterprise Rollup',
      };
  }
}

/**
 * Aggregates reconciliation facts across any of the 5 governance hierarchy levels:
 * `item` ("على مستوى كل الآيتمز"), `project` ("على مستوى المشروع"),
 * `department` ("على مستوى الإدارة العامة"), `sector` ("على مستوى القطاع"),
 * or `enterprise` ("على مستوى القطاعات").
 */
export function buildReconciliationRollup(
  input: ReconciliationDatasetInput,
  level: ReconciliationLevel,
  filters: ReconciliationFilterOptions = {}
): ReconciliationRow[] {
  const facts = buildReconciliationFacts(input, filters);
  const latestStockMap = getLatestCompanyStockMap(input.stockRecords);
  const thresholdMonths = filters.stockHoldMonthsThreshold ?? 3;

  // Deduplicate cabinet counts at project level so multi-item rollups never double-count cabinets
  interface GroupAccumulator {
    descriptor: { key: string; label: string; subLabel?: string };
    sectorSet: Set<string>;
    departmentSet: Set<string>;
    companySet: Set<string>;
    projectSet: Set<string>;
    itemSet: Set<string>;
    unit: string;
    stage?: string;
    writeOffCode?: string;
    normalizedWriteOffCode?: string;
    projectLongCode?: string;
    projectCode?: string;
    // Project -> { plannedPassive, achievedPassive, plannedMsan, achievedMsan }
    cabinetsByProject: Map<string, { pp: number; ap: number; pm: number; am: number }>;
    ratePerPassiveSum: number;
    ratePerMsanSum: number;
    rateCount: number;
    plannedMaterialQty: number;
    quotaAllowedQty: number;
    issuedGrossQty: number;
    transferInQty: number;
    transferOutQty: number;
    netIssuedQty: number;
    fieldbookUsedQty: number;
    hasFieldbookBaseline: boolean;
    cabinetExecutedEquivalentQty: number;
    effectiveExecutedQty: number;
    fieldbookVsRateVarianceQty: number;
    requestedQty: number;
    monthlyBurnRateQty: number;
  }

  const groups = new Map<string, GroupAccumulator>();

  for (const f of facts) {
    const desc = getGroupingDescriptor(f, level);
    let acc = groups.get(desc.key);
    if (!acc) {
      acc = {
        descriptor: desc,
        sectorSet: new Set(),
        departmentSet: new Set(),
        companySet: new Set(),
        projectSet: new Set(),
        itemSet: new Set(),
        unit: f.unit,
        stage: f.stage,
        writeOffCode: level === 'item' ? f.writeOffCode : undefined,
        normalizedWriteOffCode: level === 'item' ? f.normalizedWriteOffCode : undefined,
        projectLongCode: level === 'project' ? f.projectLongCode : undefined,
        projectCode: level === 'project' ? f.projectCode : undefined,
        cabinetsByProject: new Map(),
        ratePerPassiveSum: 0,
        ratePerMsanSum: 0,
        rateCount: 0,
        plannedMaterialQty: 0,
        quotaAllowedQty: 0,
        issuedGrossQty: 0,
        transferInQty: 0,
        transferOutQty: 0,
        netIssuedQty: 0,
        fieldbookUsedQty: 0,
        hasFieldbookBaseline: false,
        cabinetExecutedEquivalentQty: 0,
        effectiveExecutedQty: 0,
        fieldbookVsRateVarianceQty: 0,
        requestedQty: 0,
        monthlyBurnRateQty: 0,
      };
      groups.set(desc.key, acc);
    }

    acc.sectorSet.add(f.sector);
    acc.departmentSet.add(f.department);
    acc.companySet.add(f.company);
    acc.projectSet.add(f.projectLongCode);
    acc.itemSet.add(f.normalizedWriteOffCode);

    const pKey = f.projectLongCode.toLowerCase();
    const prevCab = acc.cabinetsByProject.get(pKey);
    if (!prevCab) {
      acc.cabinetsByProject.set(pKey, {
        pp: f.plannedPassive,
        ap: f.achievedPassive,
        pm: f.plannedMsan,
        am: f.achievedMsan,
      });
    } else {
      prevCab.pp = Math.max(prevCab.pp, f.plannedPassive);
      prevCab.ap = Math.max(prevCab.ap, f.achievedPassive);
      prevCab.pm = Math.max(prevCab.pm, f.plannedMsan);
      prevCab.am = Math.max(prevCab.am, f.achievedMsan);
    }

    if (f.ratePerPassive > 0 || f.ratePerMsan > 0) {
      acc.ratePerPassiveSum += f.ratePerPassive;
      acc.ratePerMsanSum += f.ratePerMsan;
      acc.rateCount += 1;
    }

    const rowPlanned = f.quotaAllowedQty > 0 ? f.quotaAllowedQty : f.allocationPlannedQty;
    acc.plannedMaterialQty += rowPlanned;
    acc.quotaAllowedQty += f.quotaAllowedQty;
    acc.issuedGrossQty += f.issuedGrossQty;
    acc.transferInQty += f.transferInQty;
    acc.transferOutQty += f.transferOutQty;
    acc.netIssuedQty += f.netIssuedQty;
    acc.fieldbookUsedQty += f.fieldbookUsedQty;
    if (f.hasFieldbookBaseline) acc.hasFieldbookBaseline = true;
    acc.cabinetExecutedEquivalentQty += f.cabinetExecutedEquivalentQty;
    acc.effectiveExecutedQty += f.effectiveExecutedQty;
    acc.fieldbookVsRateVarianceQty += f.fieldbookVsRateVarianceQty;
    acc.requestedQty += f.requestedQty;
    acc.monthlyBurnRateQty += f.monthlyBurnRateQty;
  }

  // Also include company stock items that have stock entries matching filters even if no project activity exists yet
  if (level === 'item' || level === 'enterprise' || level === 'sector') {
    for (const stk of latestStockMap.values()) {
      const stkSector = normalizeSectorName(stk.executionSectors || '') || 'غير محدد';
      if (filters.sector && filters.sector !== 'ALL' && stkSector !== normalizeSectorName(filters.sector)) continue;
      if (filters.company && filters.company !== 'ALL' && stk.company.trim() !== filters.company.trim()) continue;
      if (
        filters.writeOffCode &&
        filters.writeOffCode !== 'ALL' &&
        stk.normalizedWriteOffCode !== normalizeWriteOffCode(filters.writeOffCode)
      ) {
        continue;
      }

      if (level === 'item' && !groups.has(stk.normalizedWriteOffCode)) {
        groups.set(stk.normalizedWriteOffCode, {
          descriptor: {
            key: stk.normalizedWriteOffCode,
            label: stk.itemName || stk.writeOffCode,
            subLabel: stk.writeOffCode,
          },
          sectorSet: new Set(stkSector ? [stkSector] : []),
          departmentSet: new Set(),
          companySet: new Set([stk.company]),
          projectSet: new Set(),
          itemSet: new Set([stk.normalizedWriteOffCode]),
          unit: stk.unit,
          writeOffCode: stk.writeOffCode,
          normalizedWriteOffCode: stk.normalizedWriteOffCode,
          cabinetsByProject: new Map(),
          ratePerPassiveSum: 0,
          ratePerMsanSum: 0,
          rateCount: 0,
          plannedMaterialQty: 0,
          quotaAllowedQty: 0,
          issuedGrossQty: 0,
          transferInQty: 0,
          transferOutQty: 0,
          netIssuedQty: 0,
          fieldbookUsedQty: 0,
          hasFieldbookBaseline: false,
          cabinetExecutedEquivalentQty: 0,
          effectiveExecutedQty: 0,
          fieldbookVsRateVarianceQty: 0,
          requestedQty: 0,
          monthlyBurnRateQty: 0,
        });
      }
    }
  }

  const rows: ReconciliationRow[] = [];

  for (const acc of groups.values()) {
    let plannedPassive = 0;
    let achievedPassive = 0;
    let plannedMsan = 0;
    let achievedMsan = 0;
    for (const c of acc.cabinetsByProject.values()) {
      plannedPassive += c.pp;
      achievedPassive += c.ap;
      plannedMsan += c.pm;
      achievedMsan += c.am;
    }

    const ratePerPassive = acc.rateCount > 0 ? round4(acc.ratePerPassiveSum / acc.rateCount) : 0;
    const ratePerMsan = acc.rateCount > 0 ? round4(acc.ratePerMsanSum / acc.rateCount) : 0;

    // Resolve non-duplicated company physical stock matching companies & items in this rollup group
    let companyStockQty = 0;
    const companiesInGroupUpper = new Set(Array.from(acc.companySet).map((c) => c.trim().toUpperCase()));
    const itemsInGroup = acc.itemSet;
    for (const stk of latestStockMap.values()) {
      if (filters.company && filters.company !== 'ALL' && stk.company.trim() !== filters.company.trim()) continue;
      if (!itemsInGroup.has(stk.normalizedWriteOffCode)) continue;
      if (
        level !== 'enterprise' &&
        level !== 'item' &&
        companiesInGroupUpper.size > 0 &&
        !companiesInGroupUpper.has(stk.company.trim().toUpperCase())
      ) {
        continue;
      }
      companyStockQty += stk.stockQty || 0;
    }
    companyStockQty = round4(companyStockQty);

    const netIssuedQty = round4(acc.netIssuedQty);
    const effectiveExecutedQty = round4(acc.effectiveExecutedQty);
    const plannedMaterialQty = round4(acc.plannedMaterialQty);
    const quotaAllowedQty = round4(acc.quotaAllowedQty);
    const plusMinusVarianceQty = round4(netIssuedQty - effectiveExecutedQty);
    const remainingAllowedQuotaQty = round4((quotaAllowedQty > 0 ? quotaAllowedQty : plannedMaterialQty) - netIssuedQty);
    const remainingWithCompanyQty = round4(netIssuedQty - effectiveExecutedQty);

    const unitCabRate = ratePerPassive > 0 ? ratePerPassive : ratePerMsan;
    const relevantAchievedCab = ratePerPassive > 0 ? achievedPassive : achievedMsan;
    const equivalentCabinetsCovered =
      level === 'item' && unitCabRate > 0 ? round2(netIssuedQty / unitCabRate) : 0;
    const cabinetsVariance =
      level === 'item' && unitCabRate > 0 ? round2(equivalentCabinetsCovered - relevantAchievedCab) : 0;

    const monthlyBurnRateQty = round4(acc.monthlyBurnRateQty);
    let monthsOfCover: number | null = null;
    let monthsOfCoverBasis: ReconciliationRow['monthsOfCoverBasis'] = 'none';

    if (monthlyBurnRateQty > 0) {
      if (companyStockQty > 0) {
        monthsOfCover = round2(companyStockQty / monthlyBurnRateQty);
        monthsOfCoverBasis = 'company_stock';
      } else if (plusMinusVarianceQty > 0) {
        monthsOfCover = round2(plusMinusVarianceQty / monthlyBurnRateQty);
        monthsOfCoverBasis = 'surplus_on_hand';
      } else if (remainingAllowedQuotaQty > 0) {
        monthsOfCover = round2(remainingAllowedQuotaQty / monthlyBurnRateQty);
        monthsOfCoverBasis = 'remaining_quota';
      } else {
        monthsOfCover = 0;
        monthsOfCoverBasis = 'none';
      }
    }

    const unexecutedCustodyPct =
      netIssuedQty > 0 ? round2((Math.max(0, remainingWithCompanyQty) / netIssuedQty) * 100) : 0;

    const decision = evaluateIssuanceEligibility({
      plannedMaterialQty,
      quotaAllowedQty,
      remainingAllowedQuotaQty,
      plusMinusVarianceQty,
      netIssuedQty,
      fieldbookUsedQty: round4(acc.fieldbookUsedQty),
      remainingWithCompanyQty,
      hasFieldbookBaseline: acc.hasFieldbookBaseline,
      plannedPassive,
      achievedPassive,
      plannedMsan,
      achievedMsan,
      companyStockQty,
      monthsOfCover,
      stockHoldMonthsThreshold: thresholdMonths,
      unexecutedCustodyHoldPct: filters.unexecutedCustodyHoldPct,
    });

    rows.push({
      key: acc.descriptor.key,
      level,
      label: acc.descriptor.label,
      subLabel: acc.descriptor.subLabel,
      sector: acc.sectorSet.size === 1 ? Array.from(acc.sectorSet)[0] : acc.sectorSet.size > 1 ? 'متعدد القطاعات' : undefined,
      department: acc.departmentSet.size === 1 ? Array.from(acc.departmentSet)[0] : acc.departmentSet.size > 1 ? `${acc.departmentSet.size} إدارات` : undefined,
      company: acc.companySet.size === 1 ? Array.from(acc.companySet)[0] : acc.companySet.size > 1 ? `${acc.companySet.size} شركات` : undefined,
      projectLongCode: acc.projectLongCode,
      projectCode: acc.projectCode,
      writeOffCode: acc.writeOffCode,
      normalizedWriteOffCode: acc.normalizedWriteOffCode,
      unit: level === 'item' ? acc.unit : 'متنوع',
      stage: acc.stage,
      plannedPassive,
      achievedPassive,
      remainingPassive: Math.max(0, plannedPassive - achievedPassive),
      plannedMsan,
      achievedMsan,
      remainingMsan: Math.max(0, plannedMsan - achievedMsan),
      ratePerPassive,
      ratePerMsan,
      plannedMaterialQty,
      quotaAllowedQty,
      issuedGrossQty: round4(acc.issuedGrossQty),
      transferInQty: round4(acc.transferInQty),
      transferOutQty: round4(acc.transferOutQty),
      netIssuedQty,
      fieldbookUsedQty: round4(acc.fieldbookUsedQty),
      hasFieldbookBaseline: acc.hasFieldbookBaseline,
      executionBaselineSource: acc.hasFieldbookBaseline ? 'fieldbook' : 'cabinet_rate',
      cabinetExecutedEquivalentQty: round4(acc.cabinetExecutedEquivalentQty),
      effectiveExecutedQty,
      fieldbookVsRateVarianceQty: round4(acc.fieldbookVsRateVarianceQty),
      unexecutedCustodyPct,
      companyStockQty,
      remainingWithCompanyQty,
      plusMinusVarianceQty,
      remainingAllowedQuotaQty,
      equivalentCabinetsCovered,
      cabinetsVariance,
      monthlyBurnRateQty,
      monthsOfCover,
      monthsOfCoverBasis,
      requestedQty: round4(acc.requestedQty),
      eligibilityStatus: decision.status,
      eligibilityLabelAr: decision.labelAr,
      eligibilityReasonAr: decision.reasonAr,
      maxAdditionalIssuableQty: decision.allowedToDrawQty,
      itemCount: acc.itemSet.size,
      projectCount: acc.projectSet.size,
    });
  }

  const query = (filters.searchQuery || '').trim().toLowerCase();
  return rows
    .filter((row) => {
      if (query) {
        const hay = [
          row.label,
          row.subLabel,
          row.writeOffCode,
          row.projectLongCode,
          row.sector,
          row.department,
          row.company,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(query)) return false;
      }
      if (filters.eligibilityFilter && filters.eligibilityFilter !== 'ALL') {
        if (row.eligibilityStatus !== filters.eligibilityFilter) return false;
      }
      if (filters.varianceFilter && filters.varianceFilter !== 'ALL') {
        if (filters.varianceFilter === 'SURPLUS' && row.plusMinusVarianceQty <= 0) return false;
        if (filters.varianceFilter === 'DEFICIT' && row.plusMinusVarianceQty >= 0) return false;
        if (filters.varianceFilter === 'BALANCED' && row.plusMinusVarianceQty !== 0) return false;
      }
      return true;
    })
    .sort((a, b) => Math.abs(b.plusMinusVarianceQty) - Math.abs(a.plusMinusVarianceQty));
}

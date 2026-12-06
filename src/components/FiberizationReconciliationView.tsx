// src/components/FiberizationReconciliationView.tsx
// Executive Material Governance, Plus/Minus Variance, Months of Stock Cover,
// Issuance Eligibility Decisions ("مسموح بالصرف" vs "لا يُصرف"), and 5-level Hierarchy Rollups.

import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CheckCircle2,
  Ban,
  AlertTriangle,
  Search,
  Layers,
  Building2,
  FolderKanban,
  Package,
  Globe,
  Clock,
  Download,
  RotateCcw,
  ArrowDownRight,
} from 'lucide-react';
import {
  buildReconciliationRollup,
  evaluateIssuanceEligibility,
} from '../utils/fiberizationReconciliationService';
import { formatQtyClean, normalizeWriteOffCode } from '../utils/fiberizationExcelService';
import type {
  CompanyStockRecord,
  ConsumptionRateItem,
  FiberizationProjectRow,
  FiberizationTechnology,
  IssuanceEligibilityStatus,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
  ProjectAllocationRecord,
  ReconciliationLevel,
  ReconciliationRow,
} from '../types/fiberization';

interface FiberizationReconciliationViewProps {
  visibleProjectRows: FiberizationProjectRow[];
  stockRecords: CompanyStockRecord[];
  allocations: ProjectAllocationRecord[];
  rates: ConsumptionRateItem[];
  issuances: MaterialIssuanceRecord[];
  materials: MaterialCatalogItem[];
  hasAllSectorsAccess: boolean;
  allowedSectorsList: string[];
}

const LEVEL_OPTIONS: {
  id: ReconciliationLevel;
  titleAr: string;
  titleEn: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'item', titleAr: 'على مستوى كل الآيتمز', titleEn: 'Item / Write-Off Code', icon: Package },
  { id: 'project', titleAr: 'على مستوى المشروع', titleEn: 'Project Level', icon: FolderKanban },
  { id: 'department', titleAr: 'على مستوى الإدارة العامة', titleEn: 'General Department', icon: Building2 },
  { id: 'sector', titleAr: 'على مستوى القطاع', titleEn: 'Sector Level', icon: Layers },
  { id: 'enterprise', titleAr: 'على مستوى القطاعات', titleEn: 'All Sectors (Enterprise)', icon: Globe },
];

export const FiberizationReconciliationView: React.FC<FiberizationReconciliationViewProps> = ({
  visibleProjectRows,
  stockRecords,
  allocations,
  rates,
  issuances,
  materials,
  hasAllSectorsAccess,
  allowedSectorsList,
}) => {
  const [level, setLevel] = useState<ReconciliationLevel>('item');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [deptFilter, setDeptFilter] = useState<string>('ALL');
  const [companyFilter, setCompanyFilter] = useState<string>('ALL');
  const [techFilter, setTechFilter] = useState<FiberizationTechnology | 'ALL'>('ALL');
  const [eligibilityFilter, setEligibilityFilter] = useState<IssuanceEligibilityStatus | 'ALL'>('ALL');
  const [varianceFilter, setVarianceFilter] = useState<'ALL' | 'SURPLUS' | 'DEFICIT' | 'BALANCED'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [holdThresholdMonths, setHoldThresholdMonths] = useState<number>(3);
  const [custodyHoldPct, setCustodyHoldPct] = useState<number>(25);
  const [paceOverride, setPaceOverride] = useState<string>('');

  // Quick request checker inside Reconciliation
  const [checkRowKey, setCheckRowKey] = useState<string>('');
  const [requestedCheckQty, setRequestedCheckQty] = useState<string>('');

  const sectorOptions = useMemo(() => {
    const set = new Set<string>();
    visibleProjectRows.forEach((r) => r.executionSectors && set.add(r.executionSectors.trim()));
    allocations.forEach((a) => a.executionSectors && set.add(a.executionSectors.trim()));
    issuances.forEach((i) => i.executionSectors && set.add(i.executionSectors.trim()));
    if (!hasAllSectorsAccess && allowedSectorsList.length > 0) {
      return Array.from(set).filter((s) => allowedSectorsList.includes(s)).sort();
    }
    return Array.from(set).filter(Boolean).sort();
  }, [visibleProjectRows, allocations, issuances, hasAllSectorsAccess, allowedSectorsList]);

  const deptOptions = useMemo(() => {
    const set = new Set<string>();
    visibleProjectRows.forEach((r) => {
      if (sectorFilter !== 'ALL' && r.executionSectors !== sectorFilter) return;
      if (r.executionDepartments) set.add(r.executionDepartments.trim());
    });
    allocations.forEach((a) => {
      if (sectorFilter !== 'ALL' && a.executionSectors !== sectorFilter) return;
      if (a.executionDepartments) set.add(a.executionDepartments.trim());
    });
    issuances.forEach((i) => {
      if (sectorFilter !== 'ALL' && i.executionSectors !== sectorFilter) return;
      if (i.executionDepartments) set.add(i.executionDepartments.trim());
    });
    return Array.from(set).filter(Boolean).sort();
  }, [visibleProjectRows, allocations, issuances, sectorFilter]);

  const companyOptions = useMemo(() => {
    const set = new Set<string>();
    visibleProjectRows.forEach((r) => r.company && set.add(r.company.trim()));
    allocations.forEach((a) => a.company && set.add(a.company.trim()));
    stockRecords.forEach((s) => s.company && set.add(s.company.trim()));
    issuances.forEach((i) => i.company && set.add(i.company.trim()));
    return Array.from(set).filter(Boolean).sort();
  }, [visibleProjectRows, allocations, stockRecords, issuances]);

  const rows = useMemo(() => {
    const parsedPace = Number(paceOverride);
    return buildReconciliationRollup(
      {
        projectRows: visibleProjectRows,
        stockRecords,
        allocations,
        rates,
        issuances,
        materials,
      },
      level,
      {
        sector: sectorFilter,
        department: deptFilter,
        company: companyFilter,
        technology: techFilter,
        searchQuery,
        eligibilityFilter,
        varianceFilter,
        stockHoldMonthsThreshold: holdThresholdMonths,
        unexecutedCustodyHoldPct: custodyHoldPct,
        assumedMonthlyCabinetsPace: parsedPace > 0 ? parsedPace : undefined,
      }
    );
  }, [
    visibleProjectRows,
    stockRecords,
    allocations,
    rates,
    issuances,
    materials,
    level,
    sectorFilter,
    deptFilter,
    companyFilter,
    techFilter,
    searchQuery,
    eligibilityFilter,
    varianceFilter,
    holdThresholdMonths,
    custodyHoldPct,
    paceOverride,
  ]);

  const summaryStats = useMemo(() => {
    let totalPlanned = 0;
    let totalNetIssued = 0;
    let totalExecutedEq = 0;
    let totalFieldbook = 0;
    let totalCabinetEq = 0;
    let totalCustody = 0;
    let totalPlus = 0;
    let totalMinus = 0;
    let totalCompanyStock = 0;
    let allowedCount = 0;
    let holdCount = 0;
    let monthlyBurnSum = 0;

    for (const r of rows) {
      totalPlanned += r.plannedMaterialQty;
      totalNetIssued += r.netIssuedQty;
      totalExecutedEq += r.effectiveExecutedQty;
      totalFieldbook += r.fieldbookUsedQty;
      totalCabinetEq += r.cabinetExecutedEquivalentQty;
      totalCustody += Math.max(0, r.remainingWithCompanyQty);
      totalCompanyStock += r.companyStockQty;
      monthlyBurnSum += r.monthlyBurnRateQty;
      if (r.plusMinusVarianceQty > 0) totalPlus += r.plusMinusVarianceQty;
      if (r.plusMinusVarianceQty < 0) totalMinus += Math.abs(r.plusMinusVarianceQty);
      if (r.eligibilityStatus === 'ALLOWED') allowedCount++;
      if (r.eligibilityStatus === 'HOLD') holdCount++;
    }

    return {
      totalPlanned,
      totalNetIssued,
      totalExecutedEq,
      totalFieldbook,
      totalCabinetEq,
      totalCustody,
      netVariance: totalNetIssued - totalExecutedEq,
      totalPlus,
      totalMinus,
      totalCompanyStock,
      allowedCount,
      holdCount,
      avgMonthsCover:
        monthlyBurnSum > 0 && totalCompanyStock > 0 ? totalCompanyStock / monthlyBurnSum : null,
    };
  }, [rows]);

  const selectedCheckRow: ReconciliationRow | undefined = useMemo(
    () => rows.find((r) => r.key === checkRowKey) || rows[0],
    [rows, checkRowKey]
  );

  const simulatedRequestVerdict = useMemo(() => {
    if (!selectedCheckRow) return null;
    const req = Math.max(0, Number(requestedCheckQty) || 0);
    const remainingAfterReq = selectedCheckRow.remainingAllowedQuotaQty - req;
    const baseDecision = evaluateIssuanceEligibility({
      plannedMaterialQty: selectedCheckRow.plannedMaterialQty,
      quotaAllowedQty: selectedCheckRow.quotaAllowedQty,
      remainingAllowedQuotaQty: remainingAfterReq,
      plusMinusVarianceQty: selectedCheckRow.plusMinusVarianceQty,
      netIssuedQty: selectedCheckRow.netIssuedQty,
      fieldbookUsedQty: selectedCheckRow.fieldbookUsedQty,
      remainingWithCompanyQty: selectedCheckRow.remainingWithCompanyQty,
      hasFieldbookBaseline: selectedCheckRow.hasFieldbookBaseline,
      plannedPassive: selectedCheckRow.plannedPassive,
      achievedPassive: selectedCheckRow.achievedPassive,
      plannedMsan: selectedCheckRow.plannedMsan,
      achievedMsan: selectedCheckRow.achievedMsan,
      companyStockQty: selectedCheckRow.companyStockQty,
      monthsOfCover: selectedCheckRow.monthsOfCover,
      stockHoldMonthsThreshold: holdThresholdMonths,
      unexecutedCustodyHoldPct: custodyHoldPct,
    });
    return { req, remainingAfterReq, ...baseDecision };
  }, [selectedCheckRow, requestedCheckQty, holdThresholdMonths, custodyHoldPct]);

  const handleDrillDown = (row: ReconciliationRow) => {
    if (level === 'enterprise') {
      setLevel('sector');
      return;
    }
    if (level === 'sector') {
      setSectorFilter(row.label);
      setDeptFilter('ALL');
      setLevel('department');
      return;
    }
    if (level === 'department') {
      setDeptFilter(row.label);
      setLevel('project');
      return;
    }
    if (level === 'project') {
      if (row.projectLongCode) {
        setSearchQuery(row.projectLongCode);
      }
      setLevel('item');
    }
  };

  const resetAllFilters = () => {
    setSectorFilter('ALL');
    setDeptFilter('ALL');
    setCompanyFilter('ALL');
    setTechFilter('ALL');
    setEligibilityFilter('ALL');
    setVarianceFilter('ALL');
    setSearchQuery('');
  };

  const handleExportReconciliation = () => {
    if (rows.length === 0) return;
    const exportRows = rows.map((r) => ({
      المستوى: level,
      البيان: r.label,
      'رقم الشطب / الكود': r.subLabel || r.writeOffCode || '',
      القطاع: r.sector || '',
      'الإدارة العامة': r.department || '',
      الشركة: r.company || '',
      'كبائن Passive المخططة': r.plannedPassive,
      'كبائن Passive المحققة': r.achievedPassive,
      'المخطط / الحصة المسموحة': r.plannedMaterialQty,
      'صافي المنصرف (بعد المناقلات)': r.netIssuedQty,
      'المنفذ فعلياً (Fieldbook)': r.fieldbookUsedQty,
      'المكافئ المتوقع (كبائن × معدل)': r.cabinetExecutedEquivalentQty,
      'أساس الاحتساب المعتمد': r.executionBaselineSource === 'fieldbook' ? 'Fieldbook' : 'Cabinet Rate',
      'المتبقي طرف الشركة (عهدة غير منفذة)': r.remainingWithCompanyQty,
      'نسبة غير المنفذ (%)': r.unexecutedCustodyPct,
      'فرق Fieldbook مقابل المعدل (+ / -)': r.fieldbookVsRateVarianceQty,
      'الفرق الصافي (+ فائض / - عجز)': r.plusMinusVarianceQty,
      'المتبقي من الحصة المسموحة': r.remainingAllowedQuotaQty,
      'رصيد الشركة (جرد)': r.companyStockQty,
      'يكفي كام كابينة': r.equivalentCabinetsCovered,
      'معدل الاستهلاك الشهري': r.monthlyBurnRateQty,
      'تكفي كام شهر قدام': r.monthsOfCover ?? '',
      'حالة الصرف': r.eligibilityLabelAr,
      'سبب القرار': r.eligibilityReasonAr,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows), `Reconciliation_${level}`);
    XLSX.writeFile(wb, `Fiberization_Reconciliation_${level}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const isCleanEmpty =
    visibleProjectRows.length === 0 &&
    stockRecords.length === 0 &&
    allocations.length === 0 &&
    issuances.length === 0;

  return (
    <div className="space-y-4" dir="rtl">
      {/* 1. 5-Level Hierarchy Rollup Switcher */}
      <div className="pbi-card p-3.5 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-900">
              محرك المطابقة والرقابة على المهمات (Reconciliation Engine & Rollups)
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              مقارنة المنصرف الفعلي والمناقلات مع المكافئ المحقق على الأرض (Achieved Passive × معدل الكابينة) لحساب العجز/الفائض (+ / -) وفترة التغطية وقرار الصرف
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetAllFilters}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ضبط الفلاتر</span>
            </button>
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={handleExportReconciliation}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير Excel</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {LEVEL_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = level === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLevel(opt.id)}
                className={`p-2.5 rounded-xl border text-right transition cursor-pointer flex items-center gap-2.5 ${
                  active
                    ? 'bg-gradient-to-l from-violet-700 to-indigo-700 text-white border-violet-700 shadow-sm'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-violet-700 border border-slate-200'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black truncate">{opt.titleAr}</div>
                  <div className={`text-[10px] truncate ${active ? 'text-violet-100' : 'text-slate-400'}`}>
                    {opt.titleEn}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Multi-Filters Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2 pt-1">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث برقم الشطب / الصنف / المشروع / الشركة..."
              className="w-full pr-9 pl-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
            />
          </div>

          <select
            value={sectorFilter}
            onChange={(e) => {
              setSectorFilter(e.target.value);
              setDeptFilter('ALL');
            }}
            className="px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
          >
            <option value="ALL">كل القطاعات ({sectorOptions.length})</option>
            {sectorOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
          >
            <option value="ALL">كل الإدارات العامة ({deptOptions.length})</option>
            {deptOptions.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <select
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
          >
            <option value="ALL">كل الشركات ({companyOptions.length})</option>
            {companyOptions.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={eligibilityFilter}
            onChange={(e) => setEligibilityFilter(e.target.value as IssuanceEligibilityStatus | 'ALL')}
            className="px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
          >
            <option value="ALL">كل حالات الصرف</option>
            <option value="ALLOWED">مسموح بالصرف فقط</option>
            <option value="HOLD">لا يُصرف / إيقاف فقط</option>
            <option value="NO_RATE">بدون معدل صرف</option>
          </select>

          <select
            value={varianceFilter}
            onChange={(e) => setVarianceFilter(e.target.value as 'ALL' | 'SURPLUS' | 'DEFICIT' | 'BALANCED')}
            className="px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
          >
            <option value="ALL">الرصيد (+ / -)</option>
            <option value="SURPLUS">+ فائض طرف الشركة</option>
            <option value="DEFICIT">- عجز / مستحق صرف</option>
            <option value="BALANCED">متوازن (0)</option>
          </select>
        </div>

        {/* Governance Threshold Controls */}
        <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-600 border-t border-slate-100">
          <label className="inline-flex items-center gap-2 font-bold">
            <span>التقنية:</span>
            <select
              value={techFilter}
              onChange={(e) => setTechFilter(e.target.value as FiberizationTechnology | 'ALL')}
              className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs"
            >
              <option value="ALL">الكل</option>
              <option value="Traditional">Traditional</option>
              <option value="ODN">ODN</option>
            </select>
          </label>

          <label className="inline-flex items-center gap-2 font-bold">
            <Clock className="w-3.5 h-3.5 text-amber-600" />
            <span>حد إيقاف الصرف عند كفاية الرصيد (أشهر):</span>
            <input
              type="number"
              min="1"
              max="24"
              value={holdThresholdMonths}
              onChange={(e) => setHoldThresholdMonths(Math.max(1, Number(e.target.value) || 3))}
              className="w-16 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-mono text-center font-bold"
            />
          </label>

          <label className="inline-flex items-center gap-2 font-bold">
            <span>حد المراجعة للعهدة غير المنفذة بالـ Fieldbook (%):</span>
            <input
              type="number"
              min="5"
              max="100"
              value={custodyHoldPct}
              onChange={(e) => setCustodyHoldPct(Math.max(5, Math.min(100, Number(e.target.value) || 25)))}
              className="w-16 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-mono text-center font-bold"
            />
          </label>

          <label className="inline-flex items-center gap-2 font-bold">
            <span>معدل تنفيذ شهري افتراضي (كابينة/شهر عند غياب السجل):</span>
            <input
              type="number"
              min="0"
              step="any"
              placeholder="تلقائي"
              value={paceOverride}
              onChange={(e) => setPaceOverride(e.target.value)}
              className="w-24 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-mono text-center font-bold"
            />
          </label>
        </div>
      </div>

      {/* 2. Executive KPI Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="pbi-card p-3 bg-white rounded-2xl border border-slate-200 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">المخطط / الحصة التخطيطية</div>
          <div className="text-lg font-black font-mono text-slate-900 mt-0.5">
            {formatQtyClean(summaryStats.totalPlanned)}
          </div>
          <div className="text-[10px] text-slate-400">Planned / BOQ Quota</div>
        </div>

        <div className="pbi-card p-3 bg-white rounded-2xl border border-blue-200 shadow-xs">
          <div className="text-[11px] font-bold text-blue-700">صافي المنصرف (بعد المناقلات)</div>
          <div className="text-lg font-black font-mono text-blue-900 mt-0.5">
            {formatQtyClean(summaryStats.totalNetIssued)}
          </div>
          <div className="text-[10px] text-blue-500">Issued + TransferIn - Out</div>
        </div>

        <div className="pbi-card p-3 bg-white rounded-2xl border border-indigo-200 shadow-xs">
          <div className="text-[11px] font-bold text-indigo-700">المنفذ (Fieldbook أولاً)</div>
          <div className="text-lg font-black font-mono text-indigo-900 mt-0.5">
            {formatQtyClean(summaryStats.totalExecutedEq)}
          </div>
          <div className="text-[10px] text-indigo-600">
            Fieldbook: {formatQtyClean(summaryStats.totalFieldbook)} | معدل الكابينة: {formatQtyClean(summaryStats.totalCabinetEq)}
          </div>
        </div>

        <div
          className={`pbi-card p-3 rounded-2xl border shadow-xs ${
            summaryStats.netVariance >= 0
              ? 'bg-emerald-50/70 border-emerald-200'
              : 'bg-rose-50/70 border-rose-200'
          }`}
        >
          <div className="text-[11px] font-bold text-slate-700">المتبقي طرف الشركة / الفرق (+ / -)</div>
          <div
            className={`text-lg font-black font-mono mt-0.5 ${
              summaryStats.netVariance >= 0 ? 'text-emerald-800' : 'text-rose-800'
            }`}
          >
            {summaryStats.netVariance > 0 ? `+${formatQtyClean(summaryStats.netVariance)}` : formatQtyClean(summaryStats.netVariance)}
          </div>
          <div className="text-[10px] text-slate-500">
            عهدة غير منفذة {formatQtyClean(summaryStats.totalCustody)} | عجز -{formatQtyClean(summaryStats.totalMinus)}
          </div>
        </div>

        <div className="pbi-card p-3 bg-white rounded-2xl border border-amber-200 shadow-xs">
          <div className="text-[11px] font-bold text-amber-800">رصيد الشركة (جرد)</div>
          <div className="text-lg font-black font-mono text-amber-900 mt-0.5">
            {formatQtyClean(summaryStats.totalCompanyStock)}
          </div>
          <div className="text-[10px] text-amber-600">
            {summaryStats.avgMonthsCover !== null
              ? `يكفي ~ ${summaryStats.avgMonthsCover.toFixed(1)} شهر`
              : 'مخزون فعلي طرف الشركات'}
          </div>
        </div>

        <div className="pbi-card p-3 bg-white rounded-2xl border border-slate-200 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">حالة أهلية الصرف</div>
          <div className="flex items-center gap-2 mt-1">
            <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-black font-mono">
              {summaryStats.allowedCount} مسموح
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-800 text-xs font-black font-mono">
              {summaryStats.holdCount} إيقاف
            </span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">قرار الحوكمة الفوري</div>
        </div>
      </div>

      {/* 3. Quick Issuance Eligibility Checker */}
      {rows.length > 0 && (
        <div className="pbi-card p-3.5 bg-gradient-to-l from-slate-900 to-indigo-950 text-white rounded-2xl shadow-sm">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
            <div className="lg:col-span-3">
              <div className="text-xs font-black text-amber-300">فحص طلب صرف إضافي فوري</div>
              <div className="text-[11px] text-slate-300">
                اختر الصنف أو الكيان وأدخل الكمية المطلوب صرفها للتحقق من القرار التلقائي
              </div>
            </div>

            <div className="lg:col-span-4">
              <select
                value={selectedCheckRow?.key || ''}
                onChange={(e) => setCheckRowKey(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs font-bold text-white"
              >
                {rows.slice(0, 150).map((r) => (
                  <option key={r.key} value={r.key} className="text-slate-900">
                    {r.label} {r.subLabel ? `(${r.subLabel})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2">
              <input
                type="number"
                min="0"
                step="any"
                value={requestedCheckQty}
                onChange={(e) => setRequestedCheckQty(e.target.value)}
                placeholder="الكمية المطلوبة..."
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs font-mono font-bold text-white placeholder:text-slate-300"
              />
            </div>

            <div className="lg:col-span-3">
              {simulatedRequestVerdict && (
                <div
                  className={`px-3 py-2 rounded-xl border text-xs font-extrabold flex items-center gap-2 ${
                    simulatedRequestVerdict.status === 'ALLOWED'
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : simulatedRequestVerdict.status === 'NO_RATE'
                        ? 'bg-slate-500/30 border-slate-400 text-slate-200'
                        : 'bg-rose-500/25 border-rose-400 text-rose-200'
                  }`}
                >
                  {simulatedRequestVerdict.status === 'ALLOWED' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <Ban className="w-4 h-4 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate">{simulatedRequestVerdict.labelAr}</div>
                    <div className="text-[10px] font-normal text-white/80 truncate" title={simulatedRequestVerdict.reasonAr}>
                      {simulatedRequestVerdict.reasonAr}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 4. Multi-Level Reconciliation Table or Clean Empty State */}
      {isCleanEmpty ? (
        <div className="pbi-card p-10 bg-white border border-dashed border-slate-300 rounded-2xl text-center space-y-2">
          <Package className="w-12 h-12 text-violet-500 mx-auto" />
          <h4 className="text-sm font-black text-slate-800">
            تم تصفير قسم Fiberization & Materials بنجاح — لا توجد بيانات قديمة أو تجريبية
          </h4>
          <p className="text-xs text-slate-500 max-w-xl mx-auto">
            ابدأ برفع ملفات الإكسيل الأربعة من تبويب <strong>"4 مصادر البيانات والاستيراد"</strong> (رصيد الشركة، شيت التخصيص، بيان المهمات المنصرفة، وملف Fiberization Smart Sheet) وضبط <strong>"معدل الكابينة"</strong> ليقوم النظام بالمطابقة التلقائية فوراً.
          </p>
        </div>
      ) : rows.length === 0 ? (
        <div className="pbi-card p-8 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-500 space-y-1">
          <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
          <div className="font-bold text-slate-700">لا توجد نتائج مطابقة للفلاتر المحددة</div>
          <div>تأكد من ضبط معدلات الكابينة (Consumption Rates) لأرقام الشطب أو تخفيف الفلاتر الحالية.</div>
        </div>
      ) : (
        <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-black text-slate-800">
              جدول المطابقة — {LEVEL_OPTIONS.find((o) => o.id === level)?.titleAr} ({rows.length})
            </h4>
            {level !== 'item' && (
              <span className="text-[11px] text-violet-700 font-bold">
                اضغط على أي صف للنزول للمستوى الأعمق (Drill-Down)
              </span>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-xs text-right border-collapse">
              <thead className="bg-slate-800 text-white whitespace-nowrap">
                <tr>
                  <th className="p-2.5">البيان / الصنف</th>
                  <th className="p-2.5">رقم الشطب / الكود</th>
                  <th className="p-2.5">النطاق</th>
                  <th className="p-2.5 text-left">كبائن Passive (مخطط / محقق)</th>
                  <th className="p-2.5 text-left">المخطط (BOQ)</th>
                  <th className="p-2.5 text-left">صافي المنصرف</th>
                  <th className="p-2.5 text-left">منفذ Fieldbook</th>
                  <th className="p-2.5 text-left">المكافئ بالمعدل</th>
                  <th className="p-2.5 text-left">المتبقي طرف الشركة</th>
                  <th className="p-2.5 text-left">الفرق (+ / -)</th>
                  <th className="p-2.5 text-left">المتبقي المسموح</th>
                  <th className="p-2.5 text-left">رصيد الشركة</th>
                  {level === 'item' && <th className="p-2.5 text-left">يكفي كام كابينة</th>}
                  <th className="p-2.5 text-left">تكفي لكام شهر</th>
                  <th className="p-2.5 text-center">قرار الصرف</th>
                  {level !== 'item' && <th className="p-2.5 text-center">تفاصيل</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, 250).map((row) => {
                  const isSurplus = row.plusMinusVarianceQty > 0;
                  const isDeficit = row.plusMinusVarianceQty < 0;
                  return (
                    <tr
                      key={row.key}
                      onClick={() => level !== 'item' && handleDrillDown(row)}
                      className={`${
                        level !== 'item' ? 'cursor-pointer hover:bg-violet-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="p-2.5 font-bold text-slate-900 max-w-[230px]">
                        <div className="truncate" title={row.label}>{row.label}</div>
                        {row.stage && (
                          <span className="inline-block text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold mt-0.5">
                            {row.stage}
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 font-mono font-bold text-blue-800 whitespace-nowrap">
                        {normalizeWriteOffCode(row.writeOffCode) ? row.writeOffCode : row.subLabel || '—'}
                      </td>
                      <td className="p-2.5 text-[11px] text-slate-600 whitespace-nowrap">
                        <div>{row.sector || '—'}</div>
                        {(row.department || row.company) && (
                          <div className="text-[10px] text-slate-400">
                            {[row.department, row.company].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 text-left font-mono whitespace-nowrap text-slate-700">
                        <span className="font-bold">{row.achievedPassive.toLocaleString()}</span>
                        <span className="text-slate-400"> / {row.plannedPassive.toLocaleString()}</span>
                      </td>
                      <td className="p-2.5 text-left font-mono font-bold text-slate-800 whitespace-nowrap">
                        {formatQtyClean(row.plannedMaterialQty)}
                      </td>
                      <td className="p-2.5 text-left font-mono font-bold text-blue-700 whitespace-nowrap">
                        <div>{formatQtyClean(row.netIssuedQty)}</div>
                        {(row.transferInQty > 0 || row.transferOutQty > 0) && (
                          <div className="text-[10px] text-slate-400">
                            +{formatQtyClean(row.transferInQty)} / -{formatQtyClean(row.transferOutQty)}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 text-left font-mono font-bold text-indigo-800 whitespace-nowrap">
                        <div>{formatQtyClean(row.executionBaselineSource === 'fieldbook' ? row.fieldbookUsedQty : row.effectiveExecutedQty)}</div>
                        <div className="text-[10px] text-slate-400">
                          {row.executionBaselineSource === 'fieldbook' ? 'Fieldbook' : 'تقدير بالمعدل'}
                        </div>
                      </td>
                      <td className="p-2.5 text-left font-mono font-semibold text-slate-600 whitespace-nowrap">
                        {formatQtyClean(row.cabinetExecutedEquivalentQty)}
                      </td>
                      <td
                        className={`p-2.5 text-left font-mono font-extrabold whitespace-nowrap ${
                          row.remainingWithCompanyQty > 0 && row.unexecutedCustodyPct >= custodyHoldPct
                            ? 'text-amber-800 bg-amber-50/70'
                            : row.remainingWithCompanyQty < 0
                              ? 'text-rose-700'
                              : 'text-slate-800'
                        }`}
                      >
                        <div>{formatQtyClean(row.remainingWithCompanyQty)}</div>
                        {row.remainingWithCompanyQty > 0 && row.netIssuedQty > 0 && (
                          <div className="text-[10px] text-slate-500">
                            {row.unexecutedCustodyPct}% عهدة
                          </div>
                        )}
                      </td>
                      <td
                        className={`p-2.5 text-left font-mono font-black whitespace-nowrap ${
                          isSurplus
                            ? 'text-emerald-700 bg-emerald-50/50'
                            : isDeficit
                              ? 'text-rose-700 bg-rose-50/60'
                              : 'text-slate-600'
                        }`}
                      >
                        <div>
                          {isSurplus
                            ? `+${formatQtyClean(row.plusMinusVarianceQty)}`
                            : formatQtyClean(row.plusMinusVarianceQty)}
                        </div>
                        {row.fieldbookVsRateVarianceQty !== 0 && (
                          <div
                            className={`text-[10px] font-bold ${
                              row.fieldbookVsRateVarianceQty > 0 ? 'text-indigo-700' : 'text-amber-700'
                            }`}
                            title="فرق Fieldbook مقابل المكافئ المتوقع (كبائن × معدل)"
                          >
                            معدل: {row.fieldbookVsRateVarianceQty > 0 ? `+${formatQtyClean(row.fieldbookVsRateVarianceQty)}` : formatQtyClean(row.fieldbookVsRateVarianceQty)}
                          </div>
                        )}
                      </td>
                      <td
                        className={`p-2.5 text-left font-mono font-extrabold whitespace-nowrap ${
                          row.remainingAllowedQuotaQty <= 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatQtyClean(row.remainingAllowedQuotaQty)}
                      </td>
                      <td className="p-2.5 text-left font-mono font-bold text-amber-800 whitespace-nowrap">
                        {formatQtyClean(row.companyStockQty)}
                      </td>
                      {level === 'item' && (
                        <td className="p-2.5 text-left font-mono font-bold text-slate-700 whitespace-nowrap">
                          {row.ratePerPassive > 0 || row.ratePerMsan > 0
                            ? `${formatQtyClean(row.equivalentCabinetsCovered)} ك`
                            : '—'}
                        </td>
                      )}
                      <td className="p-2.5 text-left font-mono whitespace-nowrap">
                        {row.monthsOfCover !== null ? (
                          <div>
                            <span
                              className={`font-black ${
                                row.monthsOfCover >= holdThresholdMonths
                                  ? 'text-amber-700'
                                  : row.monthsOfCover < 1
                                    ? 'text-rose-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {row.monthsOfCover.toFixed(1)} شهر
                            </span>
                            <div className="text-[9px] text-slate-400">
                              {row.monthsOfCoverBasis === 'company_stock'
                                ? 'رصيد الشركة'
                                : row.monthsOfCoverBasis === 'surplus_on_hand'
                                  ? 'فائض الموقع'
                                  : row.monthsOfCoverBasis === 'remaining_quota'
                                    ? 'متبقي الحصة'
                                    : ''}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="p-2.5 text-center whitespace-nowrap" title={row.eligibilityReasonAr}>
                        {row.eligibilityStatus === 'ALLOWED' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">
                            <CheckCircle2 className="w-3 h-3" />
                            {row.eligibilityLabelAr}
                          </span>
                        ) : row.eligibilityStatus === 'HOLD' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300">
                            <Ban className="w-3 h-3" />
                            {row.eligibilityLabelAr}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            {row.eligibilityLabelAr}
                          </span>
                        )}
                      </td>
                      {level !== 'item' && (
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDrillDown(row);
                            }}
                            className="p-1 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 cursor-pointer"
                            title="Drill down"
                          >
                            <ArrowDownRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

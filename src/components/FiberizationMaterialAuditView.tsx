// src/components/FiberizationMaterialAuditView.tsx
// Redesigned 3-Step Cascading Material Tracking & Audit Workflow:
// Sector ("القطاع") -> Company ("اسم الشركة") -> Project ("المشروع")
// Displays Cabinet Summary (MSAN & Passive Nodes Target/Achieved/Remaining),
// Materials Audit Table (Allowed, Used/Issued, Available to Request),
// and inline Quick Request Check ("مسموح بالصرف" vs "تجاوز المتاح — لا يُصرف").

import React, { useEffect, useMemo, useState } from 'react';
import {
  MapPin,
  Building2,
  FolderKanban,
  Search,
  CheckCircle2,
  Ban,
  AlertTriangle,
  Sliders,
  Layers,
  ChevronDown,
  ChevronUp,
  Trash2,
  RotateCcw,
  Lock,
} from 'lucide-react';
import type {
  ConsumptionRateItem,
  FiberizationProjectRow,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
} from '../types/fiberization';
import {
  buildCompanyProjectMaterialAudit,
  buildProjectCompanyBreakdown,
  formatQtyClean,
  getCascadingCompanyOptions,
  getCascadingProjectOptions,
  getCascadingSectorOptions,
  normalizeWriteOffCode,
} from '../utils/fiberizationExcelService';

interface FiberizationMaterialAuditViewProps {
  visibleProjectRows: FiberizationProjectRow[];
  rates: ConsumptionRateItem[];
  issuances: MaterialIssuanceRecord[];
  catalog: MaterialCatalogItem[];
  canMutate: boolean;
  canMutateGlobal: boolean;
  canDelete: boolean;
  hasAllSectorsAccess: boolean;
  onAddIssuance: (record: MaterialIssuanceRecord) => Promise<{ success: boolean; warning?: string }>;
  onDeleteIssuance: (issuanceId: string) => void;
  onNavigateToRates: () => void;
  onShowFeedback: (type: 'success' | 'error' | 'warning', text: string) => void;
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const FiberizationMaterialAuditView: React.FC<FiberizationMaterialAuditViewProps> = ({
  visibleProjectRows,
  rates,
  issuances,
  catalog,
  canMutate,
  canMutateGlobal,
  canDelete,
  hasAllSectorsAccess,
  onAddIssuance,
  onDeleteIssuance,
  onNavigateToRates,
  onShowFeedback,
}) => {
  const sectorOptions = useMemo(
    () => getCascadingSectorOptions(visibleProjectRows),
    [visibleProjectRows]
  );

  const [selectedSector, setSelectedSector] = useState<string>('');
  const [selectedCompany, setSelectedCompany] = useState<string>('');
  const [selectedProjectLongCode, setSelectedProjectLongCode] = useState<string>('');
  const [materialSearch, setMaterialSearch] = useState<string>('');
  const [showAllCatalog, setShowAllCatalog] = useState<boolean>(false);
  const [showActivities, setShowActivities] = useState<boolean>(false);
  const [inlineQuantities, setInlineQuantities] = useState<Record<string, string>>({});
  const [issueNotes, setIssueNotes] = useState<string>('');
  const [submittingCode, setSubmittingCode] = useState<string | null>(null);

  // Auto-select sector if user only has 1 allowed sector (e.g. scoped user h.* on Alexandria & Coast)
  useEffect(() => {
    if (sectorOptions.length === 1 && selectedSector !== sectorOptions[0]) {
      setSelectedSector(sectorOptions[0]);
      setSelectedCompany('');
      setSelectedProjectLongCode('');
    } else if (selectedSector && !sectorOptions.includes(selectedSector)) {
      setSelectedSector(sectorOptions.length === 1 ? sectorOptions[0] : '');
      setSelectedCompany('');
      setSelectedProjectLongCode('');
    }
  }, [sectorOptions, selectedSector]);

  const companyOptions = useMemo(
    () => getCascadingCompanyOptions(visibleProjectRows, selectedSector),
    [visibleProjectRows, selectedSector]
  );

  useEffect(() => {
    if (selectedCompany && !companyOptions.includes(selectedCompany)) {
      setSelectedCompany('');
      setSelectedProjectLongCode('');
    }
  }, [companyOptions, selectedCompany]);

  const projectOptions = useMemo(
    () => getCascadingProjectOptions(visibleProjectRows, selectedSector, selectedCompany),
    [visibleProjectRows, selectedSector, selectedCompany]
  );

  useEffect(() => {
    if (
      selectedProjectLongCode &&
      !projectOptions.some((p) => p.projectLongCode === selectedProjectLongCode)
    ) {
      setSelectedProjectLongCode('');
    }
  }, [projectOptions, selectedProjectLongCode]);

  const auditSummary = useMemo(
    () =>
      buildCompanyProjectMaterialAudit({
        rows: visibleProjectRows,
        selectedSector,
        selectedCompany,
        selectedProjectLongCode,
        rates,
        issuances,
        catalog,
        includeUnconfiguredCatalog: showAllCatalog,
      }),
    [
      visibleProjectRows,
      selectedSector,
      selectedCompany,
      selectedProjectLongCode,
      rates,
      issuances,
      catalog,
      showAllCatalog,
    ]
  );

  const activityBreakdown = useMemo(() => {
    if (!auditSummary) return [];
    return buildProjectCompanyBreakdown(auditSummary.project, rates, issuances, catalog);
  }, [auditSummary, rates, issuances, catalog]);

  const filteredMaterialRows = useMemo(() => {
    if (!auditSummary) return [];
    const q = materialSearch.trim().toLowerCase();
    const normQ = normalizeWriteOffCode(materialSearch).toLowerCase();
    if (!q) return auditSummary.materialRows;
    return auditSummary.materialRows.filter(
      (r) =>
        r.writeOffCode.toLowerCase().includes(q) ||
        r.normalizedWriteOffCode.toLowerCase().includes(normQ) ||
        r.itemName.toLowerCase().includes(q)
    );
  }, [auditSummary, materialSearch]);

  const handleSectorChange = (nextSector: string) => {
    setSelectedSector(nextSector);
    setSelectedCompany('');
    setSelectedProjectLongCode('');
    setInlineQuantities({});
  };

  const handleCompanyChange = (nextCompany: string) => {
    setSelectedCompany(nextCompany);
    setSelectedProjectLongCode('');
    setInlineQuantities({});
  };

  const handleProjectChange = (nextProjectLongCode: string) => {
    setSelectedProjectLongCode(nextProjectLongCode);
    setInlineQuantities({});
    setShowActivities(false);
  };

  const handleResetCascading = () => {
    setSelectedSector(sectorOptions.length === 1 ? sectorOptions[0] : '');
    setSelectedCompany('');
    setSelectedProjectLongCode('');
    setMaterialSearch('');
    setInlineQuantities({});
  };

  const handleQuickIssue = async (row: NonNullable<typeof auditSummary>['materialRows'][number]) => {
    if (!canMutate || !auditSummary) return;
    const rawQty = inlineQuantities[row.normalizedWriteOffCode] || '';
    const qty = Number(rawQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      onShowFeedback('error', 'يرجى إدخال كمية أكبر من صفر.');
      return;
    }
    if (!row.hasConfiguredRate) {
      onShowFeedback('error', `لا يوجد معدل استهلاك محدد للصنف (${row.writeOffCode}).`);
      return;
    }
    if (qty > row.availableToRequest + 1e-9) {
      const excess = Math.round((qty - row.availableToRequest) * 10000) / 10000;
      onShowFeedback(
        'error',
        `تجاوز المتاح — لا يُصرف: الكمية المطلوبة (${formatQtyClean(qty)}) تتجاوز المتاح (${formatQtyClean(Math.max(0, row.availableToRequest))}) بمقدار ${formatQtyClean(excess)}.`
      );
      return;
    }

    setSubmittingCode(row.normalizedWriteOffCode);
    try {
      const res = await onAddIssuance({
        id: generateId('iss'),
        projectLongCode: auditSummary.project.projectLongCode,
        projectCode: auditSummary.project.primaryProjectCode,
        projectName: auditSummary.project.projectName,
        company: auditSummary.company,
        executionSectors: auditSummary.project.executionSectors || auditSummary.sector,
        writeOffCode: row.writeOffCode,
        normalizedWriteOffCode: row.normalizedWriteOffCode,
        itemName: row.itemName,
        unit: row.unit,
        issuedQty: qty,
        issueDate: new Date().toISOString().slice(0, 10),
        notes: issueNotes.trim() || `صرف لشركة ${auditSummary.company}`,
      });

      setInlineQuantities((prev) => ({ ...prev, [row.normalizedWriteOffCode]: '' }));
      onShowFeedback(
        res.warning ? 'warning' : 'success',
        `تم صرف (${formatQtyClean(qty)} ${row.unit}) من ${row.writeOffCode} لشركة "${auditSummary.company}" بمشروع ${auditSummary.project.projectName}.${res.warning ? ` (${res.warning})` : ''}`
      );
    } finally {
      setSubmittingCode(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. 3-Step Cascading Filter Bar (Sector -> Company -> Project) */}
      <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3" dir="rtl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-800">
              مراجعة وتتبع مهمات المقاولين بالمشروعات (القطاع ← اسم الشركة ← المشروع)
            </h3>
            <p className="text-[11px] text-slate-500">
              اختر القطاع ثم الشركة ثم المشروع لعرض كبائن المقاول والمسموح والمصروف والمتاح طلبه وفحص أي طلب صرف جديد فوراً.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!canMutate && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200">
                <Lock className="w-3 h-3" />
                وضع القراءة فقط (Viewer)
              </span>
            )}
            <button
              type="button"
              onClick={handleResetCascading}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ضبط</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Step 1: Sector */}
          <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200 space-y-1.5">
            <label className="text-xs font-extrabold text-slate-700 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-violet-700 text-white text-[11px] flex items-center justify-center font-black">
                  1
                </span>
                <MapPin className="w-3.5 h-3.5 text-violet-700" />
                <span>القطاع (Sector)</span>
              </span>
              <span className="text-[10px] font-bold text-slate-400">
                {sectorOptions.length} متاح
              </span>
            </label>
            <select
              id="cascade-filter-sector"
              value={selectedSector}
              disabled={!hasAllSectorsAccess && sectorOptions.length === 1}
              onChange={(e) => handleSectorChange(e.target.value)}
              className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30 disabled:bg-violet-50 disabled:text-violet-900 disabled:border-violet-200"
            >
              <option value="">-- اختر القطاع الجغرافي --</option>
              {sectorOptions.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>

          {/* Step 2: Company */}
          <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200 space-y-1.5">
            <label className="text-xs font-extrabold text-slate-700 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-blue-700 text-white text-[11px] flex items-center justify-center font-black">
                  2
                </span>
                <Building2 className="w-3.5 h-3.5 text-blue-700" />
                <span>اسم الشركة (Company)</span>
              </span>
              <span className="text-[10px] font-bold text-slate-400">
                {selectedSector ? `${companyOptions.length} شركة` : 'اختر القطاع أولاً'}
              </span>
            </label>
            <select
              id="cascade-filter-company"
              value={selectedCompany}
              disabled={!selectedSector || companyOptions.length === 0}
              onChange={(e) => handleCompanyChange(e.target.value)}
              className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-50"
            >
              <option value="">
                {selectedSector
                  ? `-- اختر الشركة (${companyOptions.length}) --`
                  : '-- بانتظار اختيار القطاع --'}
              </option>
              {companyOptions.map((co) => (
                <option key={co} value={co}>
                  {co}
                </option>
              ))}
            </select>
          </div>

          {/* Step 3: Project */}
          <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200 space-y-1.5">
            <label className="text-xs font-extrabold text-slate-700 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-emerald-700 text-white text-[11px] flex items-center justify-center font-black">
                  3
                </span>
                <FolderKanban className="w-3.5 h-3.5 text-emerald-700" />
                <span>المشروع (Project)</span>
              </span>
              <span className="text-[10px] font-bold text-slate-400">
                {selectedCompany ? `${projectOptions.length} مشروع` : 'اختر الشركة أولاً'}
              </span>
            </label>
            <select
              id="cascade-filter-project"
              value={selectedProjectLongCode}
              disabled={!selectedCompany || projectOptions.length === 0}
              onChange={(e) => handleProjectChange(e.target.value)}
              className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:opacity-50"
            >
              <option value="">
                {selectedCompany
                  ? `-- اختر المشروع (${projectOptions.length}) --`
                  : '-- بانتظار اختيار الشركة --'}
              </option>
              {projectOptions.map((proj) => (
                <option key={proj.projectLongCode} value={proj.projectLongCode}>
                  {proj.projectName} ({proj.projectLongCode} • {proj.primaryProjectCode})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 2. Prompt when 3 selections are not completed yet */}
      {!auditSummary ? (
        <div
          className="pbi-card p-10 bg-white border border-dashed border-slate-300 rounded-2xl text-center space-y-2"
          dir="rtl"
        >
          <FolderKanban className="w-11 h-11 text-violet-500 mx-auto" />
          <h4 className="text-sm font-black text-slate-800">
            {!selectedSector
              ? 'الخطوة 1: اختر القطاع الجغرافي لعرض الشركات العاملة به'
              : !selectedCompany
                ? `الخطوة 2: اختر اسم الشركة في (${selectedSector}) لعرض مشروعاتها`
                : `الخطوة 3: اختر المشروع المسند لشركة (${selectedCompany}) لعرض حصص المهمات`}
          </h4>
          <p className="text-xs text-slate-500 max-w-lg mx-auto">
            فور اختيار المشروع ستظهر تفاصيل كبائن MSAN و Passive Nodes (المستهدف والمنفذ والمتبقي) وجدول المهمات المسموح والمصروف والمتاح طلبه مع فحص فوري لأي طلب جديد.
          </p>
        </div>
      ) : (
        <>
          {/* 3A. Cabinet Summary Card */}
          <div
            className="pbi-card p-4 bg-gradient-to-br from-slate-900 via-indigo-950 to-violet-950 text-white rounded-2xl shadow-md border border-slate-800 space-y-3"
            dir="rtl"
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-violet-500/25 border border-violet-400/40 text-violet-200">
                    {auditSummary.sector}
                  </span>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200">
                    الشركة: {auditSummary.company}
                  </span>
                  <span className="font-mono text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white/10 text-slate-200" dir="ltr">
                    {auditSummary.project.projectLongCode} • {auditSummary.project.primaryProjectCode}
                  </span>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                      auditSummary.project.technology === 'ODN'
                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                        : 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                    }`}
                  >
                    {auditSummary.project.technology}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-black text-white">
                  {auditSummary.project.projectName}
                </h2>
                <p className="text-xs text-slate-300">
                  السنترال: <strong>{auditSummary.project.exchange || '—'}</strong> • سنة الخطة:{' '}
                  <strong className="font-mono">{auditSummary.project.plannedYear || '—'}</strong> •
                  تاريخ أمر الإسناد (PO):{' '}
                  <strong className="font-mono" dir="ltr">{auditSummary.project.poDate || '—'}</strong>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 shrink-0">
                <div className="bg-white/10 border border-white/15 rounded-xl p-3 min-w-[165px]">
                  <span className="text-[11px] font-bold text-slate-300 block">كبائن MSAN</span>
                  <div className="font-mono text-xl font-black text-white mt-0.5">
                    {formatQtyClean(auditSummary.msanTarget)}{' '}
                    <span className="text-[11px] font-normal text-slate-300">مستهدف</span>
                  </div>
                  <div className="text-[11px] font-mono mt-1 flex items-center justify-between gap-2">
                    <span className="text-emerald-300">منفذ: {formatQtyClean(auditSummary.msanAchieved)}</span>
                    <span className="text-amber-300">متبقي: {formatQtyClean(auditSummary.msanRemaining)}</span>
                  </div>
                </div>

                <div className="bg-white/10 border border-white/15 rounded-xl p-3 min-w-[165px]">
                  <span className="text-[11px] font-bold text-slate-300 block">كبائن Passive Nodes</span>
                  <div className="font-mono text-xl font-black text-white mt-0.5">
                    {formatQtyClean(auditSummary.passiveTarget)}{' '}
                    <span className="text-[11px] font-normal text-slate-300">مستهدف</span>
                  </div>
                  <div className="text-[11px] font-mono mt-1 flex items-center justify-between gap-2">
                    <span className="text-sky-300">منفذ: {formatQtyClean(auditSummary.passiveAchieved)}</span>
                    <span className="text-amber-300">متبقي: {formatQtyClean(auditSummary.passiveRemaining)}</span>
                  </div>
                </div>

                <div className="bg-white/10 border border-white/15 rounded-xl p-3 min-w-[155px] flex flex-col justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-slate-300 block">موقف البنود والأنشطة</span>
                    <div className="font-mono text-sm font-black text-emerald-200 mt-1">
                      {auditSummary.materialRows.filter((r) => r.hasConfiguredRate).length} بند بمعدل صرف
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowActivities((v) => !v)}
                    className="mt-2 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-bold text-white flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>الأنشطة ({auditSummary.project.activityCount})</span>
                    {showActivities ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            {showActivities && activityBreakdown[0] && (
              <div className="mt-2 bg-white text-slate-800 rounded-xl overflow-x-auto border border-slate-200" dir="ltr">
                <table className="w-full text-[11px] text-left border-collapse">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="p-2">Activity</th>
                      <th className="p-2">Project Code</th>
                      <th className="p-2 text-right">MSAN (T / A / R)</th>
                      <th className="p-2 text-right">Passive (T / A / R)</th>
                      <th className="p-2 text-center">Progress</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activityBreakdown[0].activities.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="p-2 font-bold">{a.activity}</td>
                        <td className="p-2 font-mono">{a.projectCode}</td>
                        <td className="p-2 text-right font-mono">
                          {formatQtyClean(a.msanTarget)} / <span className="text-emerald-700">{formatQtyClean(a.msanAchieved)}</span> /{' '}
                          <span className="text-amber-700">{formatQtyClean(a.msanRemaining)}</span>
                        </td>
                        <td className="p-2 text-right font-mono">
                          {formatQtyClean(a.passiveTarget)} / <span className="text-emerald-700">{formatQtyClean(a.passiveAchieved)}</span> /{' '}
                          <span className="text-amber-700">{formatQtyClean(a.passiveRemaining)}</span>
                        </td>
                        <td className="p-2 text-center font-mono font-bold">
                          {a.passiveTarget > 0 ? a.passiveCompletionPct : a.msanCompletionPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3B. Materials & Write-Off Codes Audit Table + Inline Quick Request Check */}
          <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3" dir="rtl">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-2.5 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-black text-slate-800">
                  بيان المهمات بأرقام الشطب — ({auditSummary.company} / {auditSummary.project.projectName})
                </h3>
                <p className="text-[11px] text-slate-500">
                  أدخل الكمية في عمود «فحص طلب جديد» للتحقق الفوري هل هي مسموحة أم تتجاوز المتاح للمشروع.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={materialSearch}
                    onChange={(e) => setMaterialSearch(e.target.value)}
                    placeholder="بحث برقم الشطب أو اسم الصنف..."
                    className="w-full pr-8 pl-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>

                {canMutate && (
                  <input
                    type="text"
                    value={issueNotes}
                    onChange={(e) => setIssueNotes(e.target.value)}
                    placeholder="مرجع إذن الصرف (اختياري)..."
                    className="w-48 px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
                  />
                )}

                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showAllCatalog}
                    onChange={(e) => setShowAllCatalog(e.target.checked)}
                    className="rounded text-violet-700"
                  />
                  <span>إظهار كل أصناف الدليل ({catalog.length})</span>
                </label>

                {canMutateGlobal && (
                  <button
                    type="button"
                    onClick={onNavigateToRates}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>تعديل معدلات الكبائن</span>
                  </button>
                )}
              </div>
            </div>

            {filteredMaterialRows.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                لا توجد أصناف مطابقة لبحثك أو معدلات استهلاك مفعّلة لتقنية ({auditSummary.project.technology}).
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs text-right border-collapse">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="p-2.5">رقم الشطب</th>
                      <th className="p-2.5">اسم الصنف</th>
                      <th className="p-2.5">الوحدة</th>
                      <th className="p-2.5 text-center">المعدل (M / P)</th>
                      <th className="p-2.5 text-center">المسموح للمشروع</th>
                      <th className="p-2.5 text-center">المهمات المستخدمة / المصروفة</th>
                      <th className="p-2.5 text-center">المتاح طلبه بعد كده</th>
                      <th className="p-2.5 min-w-[270px]">فحص طلب جديد (الكمية والنتيجة)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMaterialRows.slice(0, 150).map((row) => {
                      const rawReq = inlineQuantities[row.normalizedWriteOffCode] || '';
                      const reqNum = Number(rawReq);
                      const hasReq = rawReq.trim() !== '' && Number.isFinite(reqNum) && reqNum > 0;
                      const exceedsAvailable =
                        hasReq && (!row.hasConfiguredRate || reqNum > row.availableToRequest + 1e-9);
                      const excessAmount =
                        hasReq && row.hasConfiguredRate
                          ? Math.round(Math.max(0, reqNum - row.availableToRequest) * 10000) / 10000
                          : 0;
                      const remainingAfterReq =
                        hasReq && row.hasConfiguredRate
                          ? Math.round((row.availableToRequest - reqNum) * 10000) / 10000
                          : row.availableToRequest;

                      return (
                        <tr
                          key={row.normalizedWriteOffCode}
                          className={
                            row.exceedsQuota || exceedsAvailable ? 'bg-rose-50/70' : 'hover:bg-slate-50/90'
                          }
                        >
                          <td className="p-2.5 font-mono font-bold text-blue-800 whitespace-nowrap" dir="ltr">
                            {row.writeOffCode}
                          </td>
                          <td className="p-2.5 font-semibold text-slate-800">{row.itemName}</td>
                          <td className="p-2.5 text-slate-600 whitespace-nowrap">{row.unit}</td>
                          <td className="p-2.5 text-center font-mono text-slate-500 whitespace-nowrap" dir="ltr">
                            {row.hasConfiguredRate ? `${row.ratePerMsan} / ${row.ratePerPassiveNode}` : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono font-black text-slate-900">
                            {formatQtyClean(row.totalAllowed)}
                          </td>
                          <td className="p-2.5 text-center font-mono font-bold text-blue-700">
                            {formatQtyClean(row.usedIssued)}
                          </td>
                          <td className="p-2.5 text-center">
                            <span
                              className={`inline-block font-mono font-black px-2.5 py-0.5 rounded-full border ${
                                row.availableToRequest > 0
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : row.availableToRequest === 0
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-rose-100 text-rose-800 border-rose-300'
                              }`}
                            >
                              {formatQtyClean(row.availableToRequest)}
                            </span>
                          </td>
                          <td className="p-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={rawReq}
                                onChange={(e) =>
                                  setInlineQuantities((prev) => ({
                                    ...prev,
                                    [row.normalizedWriteOffCode]: e.target.value,
                                  }))
                                }
                                placeholder="الكمية..."
                                className="w-20 px-2 py-1 text-xs font-mono font-bold rounded-lg border border-slate-300 bg-white"
                              />

                              {hasReq && (
                                <>
                                  {!row.hasConfiguredRate ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300">
                                      <AlertTriangle className="w-3 h-3" />
                                      بدون معدل صرف
                                    </span>
                                  ) : exceedsAvailable ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-1 rounded-lg bg-rose-100 text-rose-800 border border-rose-300">
                                      <Ban className="w-3 h-3" />
                                      تجاوز المتاح — لا يُصرف (+{formatQtyClean(excessAmount)})
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-1 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-300">
                                      <CheckCircle2 className="w-3 h-3" />
                                      مسموح بالصرف (يتبقى {formatQtyClean(remainingAfterReq)})
                                    </span>
                                  )}

                                  {canMutate && row.hasConfiguredRate && !exceedsAvailable && (
                                    <button
                                      type="button"
                                      disabled={submittingCode === row.normalizedWriteOffCode}
                                      onClick={() => void handleQuickIssue(row)}
                                      className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer disabled:opacity-50"
                                    >
                                      {submittingCode === row.normalizedWriteOffCode ? 'جاري...' : 'صرف'}
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3C. Company-in-Project Issuance History */}
          <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3" dir="rtl">
            <h3 className="text-sm font-black text-slate-800">
              سجل المهمات المنصرفة لشركة «{auditSummary.company}» على مشروع «{auditSummary.project.projectName}» (
              {auditSummary.projectCompanyIssuances.length})
            </h3>
            {auditSummary.projectCompanyIssuances.length === 0 ? (
              <p className="text-xs text-slate-500">لم يتم تسجيل حركات صرف لهذه الشركة على هذا المشروع حتى الآن.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs text-right border-collapse">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-2.5">التاريخ</th>
                      <th className="p-2.5">رقم الشطب</th>
                      <th className="p-2.5">اسم الصنف</th>
                      <th className="p-2.5 text-center">الكمية المصروفة</th>
                      <th className="p-2.5">الوحدة</th>
                      <th className="p-2.5">ملاحظات</th>
                      <th className="p-2.5">بواسطة</th>
                      {canDelete && <th className="p-2.5 text-center">إجراء</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditSummary.projectCompanyIssuances.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50">
                        <td className="p-2.5 font-mono text-slate-600" dir="ltr">{rec.issueDate}</td>
                        <td className="p-2.5 font-mono font-bold text-blue-800" dir="ltr">{rec.writeOffCode}</td>
                        <td className="p-2.5 font-semibold text-slate-800">{rec.itemName}</td>
                        <td className="p-2.5 text-center font-mono font-black text-slate-900">
                          {formatQtyClean(rec.issuedQty)}
                        </td>
                        <td className="p-2.5 text-slate-600">{rec.unit}</td>
                        <td className="p-2.5 text-slate-500">{rec.notes || '—'}</td>
                        <td className="p-2.5 text-slate-500">{rec.createdBy || 'user'}</td>
                        {canDelete && (
                          <td className="p-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => onDeleteIssuance(rec.id)}
                              className="p-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                              title="حذف حركة الصرف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

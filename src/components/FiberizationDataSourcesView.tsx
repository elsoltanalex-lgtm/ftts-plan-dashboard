// src/components/FiberizationDataSourcesView.tsx
// Unified 4-Source Governance Import & Inspection Panel + Clean Fiberization Purge

import React, { useRef, useState } from 'react';
import {
  Upload,
  Download,
  Warehouse,
  ClipboardList,
  Receipt,
  Layers,
  Trash2,
  Package,
  Sliders,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  downloadFiberizationTemplate,
  parseAllocationSheetExcel,
  parseCompanyStockExcel,
  parseConsumptionRatesExcel,
  parseFiberizationProjectsExcel,
  parseIssuedMaterialsExcel,
  parseMaterialsCatalogExcel,
} from '../utils/fiberizationExcelService';
import type {
  CompanyStockRecord,
  ConsumptionRateItem,
  FiberizationProjectRow,
  FiberizationSubTab,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
  ProjectAllocationRecord,
} from '../types/fiberization';

interface SyncResult {
  success: boolean;
  cloudSynced?: boolean;
  warning?: string;
}

interface FiberizationDataSourcesViewProps {
  projects: FiberizationProjectRow[];
  stockRecords: CompanyStockRecord[];
  allocations: ProjectAllocationRecord[];
  issuances: MaterialIssuanceRecord[];
  materials: MaterialCatalogItem[];
  rates: ConsumptionRateItem[];
  canMutateGlobal: boolean;
  canDelete: boolean;
  onImportProjects: (rows: FiberizationProjectRow[], mode: 'replace' | 'merge') => Promise<SyncResult>;
  onImportStock: (rows: CompanyStockRecord[], mode: 'replace' | 'merge') => Promise<SyncResult>;
  onImportAllocations: (rows: ProjectAllocationRecord[], mode: 'replace' | 'merge') => Promise<SyncResult>;
  onImportIssuances: (rows: MaterialIssuanceRecord[], mode: 'replace' | 'merge') => Promise<SyncResult>;
  onImportMaterials: (rows: MaterialCatalogItem[], mode: 'replace' | 'merge') => Promise<SyncResult>;
  onImportRates: (rows: ConsumptionRateItem[], mode: 'replace' | 'merge') => Promise<SyncResult>;
  onPurgeAll: () => Promise<SyncResult>;
  onShowFeedback: (type: 'success' | 'warning' | 'error', text: string) => void;
  onNavigateSubTab: (tab: FiberizationSubTab) => void;
}

type PreviewSourceKey = 'stock' | 'allocation' | 'issuances' | 'projects';

export const FiberizationDataSourcesView: React.FC<FiberizationDataSourcesViewProps> = ({
  projects,
  stockRecords,
  allocations,
  issuances,
  materials,
  rates,
  canMutateGlobal,
  canDelete,
  onImportProjects,
  onImportStock,
  onImportAllocations,
  onImportIssuances,
  onImportMaterials,
  onImportRates,
  onPurgeAll,
  onShowFeedback,
  onNavigateSubTab,
}) => {
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [fiberizationOnlyFilter, setFiberizationOnlyFilter] = useState<boolean>(true);
  const [defaultCompanyInput, setDefaultCompanyInput] = useState<string>('');
  const [previewTab, setPreviewTab] = useState<PreviewSourceKey>('stock');
  const [confirmPurgeArmed, setConfirmPurgeArmed] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);

  const stockInputRef = useRef<HTMLInputElement>(null);
  const allocInputRef = useRef<HTMLInputElement>(null);
  const issInputRef = useRef<HTMLInputElement>(null);
  const projInputRef = useRef<HTMLInputElement>(null);
  const matInputRef = useRef<HTMLInputElement>(null);
  const rateInputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (
    kind: 'stock' | 'allocation' | 'issuances' | 'projects' | 'materials' | 'rates',
    file: File | undefined
  ) => {
    if (!file) return;
    if (!canMutateGlobal) {
      onShowFeedback('error', '⛔ صلاحية استيراد أو استبدال الشيتات متاحة للمحررين العالميين والمسؤولين فقط.');
      return;
    }

    setIsBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      let res: SyncResult = { success: true };
      let msg = '';

      let hasDiagnosticWarning = false;

      if (kind === 'stock') {
        const parsed = parseCompanyStockExcel(buffer, {
          defaultCompany: defaultCompanyInput.trim() || undefined,
        });
        res = await onImportStock(parsed.records, importMode);
        msg = `✅ تم استيراد ${parsed.records.length} سجل لرصيد الشركة من شيت "${parsed.sheetName}"${parsed.skippedRows > 0 ? ` (تم تخطي ${parsed.skippedRows} صف بدون رقم شطب)` : ''}.`;
        setPreviewTab('stock');
      } else if (kind === 'allocation') {
        const parsed = parseAllocationSheetExcel(buffer, {
          defaultCompany: defaultCompanyInput.trim() || undefined,
        });
        res = await onImportAllocations(parsed.records, importMode);
        if (parsed.usedZeroBaselineFallback || parsed.diagnosticMessage) {
          hasDiagnosticWarning = Boolean(parsed.usedZeroBaselineFallback);
          msg = `${parsed.usedZeroBaselineFallback ? '⚠️' : '✅'} ${parsed.diagnosticMessage}`;
        } else {
          msg = `✅ تم استيراد ${parsed.records.length} سجل تخصيص من شيت "${parsed.sheetName}".`;
        }
        setPreviewTab('allocation');
      } else if (kind === 'issuances') {
        const parsed = parseIssuedMaterialsExcel(buffer, {
          disbursementFilter: fiberizationOnlyFilter ? 'FIBERIZATION_ONLY' : 'ALL',
        });
        if (parsed.issuances.length === 0) {
          throw new Error(
            `لم يتم العثور على حركات مطابقة في "${parsed.sheetName}" (إجمالي المفحوص: ${parsed.totalScanned}، الأنواع المكتشفة: ${parsed.detectedDisbursementTypes.join(' / ') || 'غير محدد'}). جرّب إلغاء خيار "Fiberization فقط" إذا كانت الحركات مسجلة بنوع آخر.`
          );
        }
        res = await onImportIssuances(parsed.issuances, importMode);
        msg = `✅ تم استيراد ${parsed.issuances.length} حركة صرف من "${parsed.sheetName}"${parsed.filteredOutCount > 0 ? ` (تم تصفية ${parsed.filteredOutCount} حركة غير Fiberization)` : ''}.`;
        setPreviewTab('issuances');
      } else if (kind === 'projects') {
        const parsed = parseFiberizationProjectsExcel(buffer);
        res = await onImportProjects(parsed.rows, importMode);
        msg = `✅ تم استيراد ${parsed.rows.length} صف أنشطة من Fiberization Smart Sheet ("${parsed.sheetName}").`;
        setPreviewTab('projects');
      } else if (kind === 'materials') {
        const parsed = parseMaterialsCatalogExcel(buffer);
        res = await onImportMaterials(parsed.items, importMode);
        msg = `✅ تم استيراد ${parsed.items.length} صنف لكتالوج أرقام الشطب.`;
      } else if (kind === 'rates') {
        const parsed = parseConsumptionRatesExcel(buffer);
        res = await onImportRates(parsed.rates, importMode);
        msg = `✅ تم استيراد ${parsed.rates.length} معدل استهلاك كابينة من "${parsed.sheetName}".`;
      }

      if (res.warning) {
        onShowFeedback('warning', `${msg} (حُفظ محلياً؛ تحذير سحابي: ${res.warning})`);
      } else {
        onShowFeedback(hasDiagnosticWarning ? 'warning' : 'success', msg);
      }
    } catch (err: any) {
      onShowFeedback('error', `⛔ تعذر استيراد الملف: ${err?.message || 'خطأ غير معروف'}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmPurge = async () => {
    setIsBusy(true);
    try {
      const res = await onPurgeAll();
      setConfirmPurgeArmed(false);
      if (res.warning) {
        onShowFeedback('warning', `تم مسح كافة البيانات المحلية لـ Fiberization. ملاحظة Supabase: ${res.warning}`);
      } else {
        onShowFeedback('success', '✅ تم تصفير ومسح جميع بيانات قسم Fiberization & Materials بالكامل مع الحفاظ على FTTS Plan و Availability.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-4" dir="rtl">
      {/* Hidden File Inputs */}
      <input ref={stockInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void handleUpload('stock', f); }} />
      <input ref={allocInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void handleUpload('allocation', f); }} />
      <input ref={issInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void handleUpload('issuances', f); }} />
      <input ref={projInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void handleUpload('projects', f); }} />
      <input ref={matInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void handleUpload('materials', f); }} />
      <input ref={rateInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void handleUpload('rates', f); }} />

      {/* Top Controls & Import Options */}
      <div className="pbi-card p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-900">
              إدارة المصادر الأربعة لبيانات حوكمة المهمات (4 Core Data Pillars)
            </h3>
            <p className="text-[11px] text-slate-500">
              قم باستيراد وتحديث كل مصدر على حدة ليتم دمجها تلقائياً داخل محرك المطابقة (+ / -) وحساب أهلية الصرف
            </p>
          </div>

          {canMutateGlobal && canDelete && (
            <div>
              {!confirmPurgeArmed ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmPurgeArmed(true)}
                  className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>تصفير بيانات Fiberization فقط</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-2 bg-rose-50 p-1.5 rounded-xl border border-rose-300">
                  <span className="text-[11px] font-bold text-rose-800 px-1">تأكيد مسح قسم Fiberization بالكامل؟</span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleConfirmPurge()}
                    className="px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-extrabold cursor-pointer"
                  >
                    نعم، امسح الآن
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPurgeArmed(false)}
                    className="px-2.5 py-1 rounded-lg bg-white text-slate-700 border border-slate-200 text-xs font-bold cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100 text-xs">
          <div className="inline-flex items-center gap-2">
            <span className="font-bold text-slate-600">وضع الاستيراد:</span>
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
              <button
                type="button"
                onClick={() => setImportMode('replace')}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  importMode === 'replace' ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                استبدال كامل
              </button>
              <button
                type="button"
                onClick={() => setImportMode('merge')}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  importMode === 'merge' ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                دمج مع الحالي
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={fiberizationOnlyFilter}
              onChange={(e) => setFiberizationOnlyFilter(e.target.checked)}
              className="rounded text-violet-700"
            />
            <span>عند رفع "يوميات الصرف": استيراد نوع صرف Fiberization فقط</span>
          </label>

          <label className="inline-flex items-center gap-2 font-bold text-slate-700">
            <span>اسم شركة افتراضي (عند غيابه في الشيت):</span>
            <input
              type="text"
              value={defaultCompanyInput}
              onChange={(e) => setDefaultCompanyInput(e.target.value)}
              placeholder="مثال: تحالف الكابلات"
              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs"
            />
          </label>
        </div>
      </div>

      {/* 4 Core Source Cards Grid + Supporting Catalog/Rates */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* Source 1: Company Stock */}
        <div className="pbi-card p-4 bg-white border border-amber-200/90 rounded-2xl shadow-xs flex flex-col justify-between space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-black text-amber-800">
                <Warehouse className="w-4 h-4" />
                1. رصيد الشركة (الجرد)
              </span>
              <span className="font-mono text-xs font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                {stockRecords.length} سجل
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              شيت رصيد الشركة الدوري لكل شركة ورقم شطب والكمية وتاريخ الجرد
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canMutateGlobal && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => stockInputRef.current?.click()}
                className="flex-1 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-amber-600 hover:bg-amber-700 text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>رفع شيت الرصيد</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadFiberizationTemplate('stock')}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              title="تحميل نموذج"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Source 2: Allocation Sheet */}
        <div className="pbi-card p-4 bg-white border border-emerald-200/90 rounded-2xl shadow-xs flex flex-col justify-between space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-black text-emerald-800">
                <ClipboardList className="w-4 h-4" />
                2. شيت التخصيص والمناقلات
              </span>
              <span className="font-mono text-xs font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">
                {allocations.length} سجل
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              التخطيط، إجمالي المنصرف، مناقلات وارد/صادر، المنفذ Fieldbook، والمتبقي طرف الشركة
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canMutateGlobal && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => allocInputRef.current?.click()}
                className="flex-1 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>رفع شيت التخصيص</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadFiberizationTemplate('allocation')}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              title="تحميل نموذج"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Source 3: Issued Materials */}
        <div className="pbi-card p-4 bg-white border border-blue-200/90 rounded-2xl shadow-xs flex flex-col justify-between space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-black text-blue-800">
                <Receipt className="w-4 h-4" />
                3. بيان المهمات المنصرفة
              </span>
              <span className="font-mono text-xs font-black px-2 py-0.5 rounded-full bg-blue-100 text-blue-900">
                {issuances.length} حركة
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              حركات الصرف اليومية/الشهرية (يوميات الصرف) لحساب المنصرف ومعدل السحب الشهري
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canMutateGlobal && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => issInputRef.current?.click()}
                className="flex-1 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-blue-700 hover:bg-blue-800 text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>رفع بيان المنصرف</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadFiberizationTemplate('issuances')}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              title="تحميل نموذج"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Source 4: Fiberization Smart Sheet */}
        <div className="pbi-card p-4 bg-white border border-violet-200/90 rounded-2xl shadow-xs flex flex-col justify-between space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-black text-violet-800">
                <Layers className="w-4 h-4" />
                4. الفايبرزيشن سمارت شيت
              </span>
              <span className="font-mono text-xs font-black px-2 py-0.5 rounded-full bg-violet-100 text-violet-900">
                {projects.length} صف
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              الموقف التنفيذي الفعلي (Achieved Passive Nodes / MSAN) والتسلسل الإداري والقطاعات
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canMutateGlobal && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => projInputRef.current?.click()}
                className="flex-1 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-violet-700 hover:bg-violet-800 text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>رفع Smart Sheet</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadFiberizationTemplate('projects')}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              title="تحميل نموذج"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Supporting Master Tables: Cabinet Rates + Materials Catalog */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="pbi-card p-3.5 bg-white border border-slate-200 rounded-2xl flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
              <Sliders className="w-4 h-4 text-violet-700" />
              <span>معدل الكابينة ("معدل كل كابينه" / MSAN & Passive Rates)</span>
            </div>
            <div className="text-[11px] text-slate-500">
              {rates.length} معدل نشط — يدعم استيراد شيت "المعدل vs الصرف" مباشرة
            </div>
          </div>
          <div className="flex items-center gap-2">
            {canMutateGlobal && (
              <button
                type="button"
                onClick={() => rateInputRef.current?.click()}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-violet-700 hover:bg-violet-800 text-white cursor-pointer"
              >
                استيراد المعدلات
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateSubTab('rates')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              تعديل ({rates.length})
            </button>
          </div>
        </div>

        <div className="pbi-card p-3.5 bg-white border border-slate-200 rounded-2xl flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-blue-700" />
              <span>كتالوج أرقام الشطب ("بيان المهمات بأرقام الشطب")</span>
            </div>
            <div className="text-[11px] text-slate-500">
              {materials.length} صنف معرف للربط المرجعي للأسماء والوحدات
            </div>
          </div>
          <div className="flex items-center gap-2">
            {canMutateGlobal && (
              <button
                type="button"
                onClick={() => matInputRef.current?.click()}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-700 hover:bg-blue-800 text-white cursor-pointer"
              >
                استيراد الأصناف
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateSubTab('materials')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              عرض ({materials.length})
            </button>
          </div>
        </div>
      </div>

      {/* Data Readiness Checklist */}
      {rates.length === 0 && (stockRecords.length > 0 || allocations.length > 0 || projects.length > 0) && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>ملاحظة: لم يتم تعريف معدلات الكابينة (Consumption Rates) بعد — استورد شيت "المعدل vs الصرف" أو أضف المعدلات لتحويل الكبائن المحققة إلى كميات مهمات تلقائياً.</span>
        </div>
      )}

      {/* Preview Tabs for Imported Source Tables */}
      <div className="pbi-card p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1 gap-1 border border-slate-200">
            {(
              [
                { id: 'stock', label: `1. رصيد الشركة (${stockRecords.length})` },
                { id: 'allocation', label: `2. شيت التخصيص (${allocations.length})` },
                { id: 'issuances', label: `3. بيان المنصرف (${issuances.length})` },
                { id: 'projects', label: `4. Smart Sheet (${projects.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPreviewTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                  previewTab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            معاينة أول 100 سجل
          </span>
        </div>

        {previewTab === 'stock' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            {stockRecords.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد سجلات في رصيد الشركة حالياً.</div>
            ) : (
              <table className="w-full text-xs text-right border-collapse">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="p-2.5">اسم الشركة</th>
                    <th className="p-2.5">القطاع</th>
                    <th className="p-2.5">رقم الشطب</th>
                    <th className="p-2.5">اسم الصنف</th>
                    <th className="p-2.5">الوحدة</th>
                    <th className="p-2.5 text-left">رصيد الشركة</th>
                    <th className="p-2.5">تاريخ الجرد</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockRecords.slice(0, 100).map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-bold">{s.company}</td>
                      <td className="p-2.5 text-slate-600">{s.executionSectors || '—'}</td>
                      <td className="p-2.5 font-mono font-bold text-blue-800">{s.writeOffCode}</td>
                      <td className="p-2.5 font-semibold">{s.itemName}</td>
                      <td className="p-2.5 text-slate-500">{s.unit}</td>
                      <td className="p-2.5 text-left font-mono font-extrabold text-amber-800">{s.stockQty.toLocaleString()}</td>
                      <td className="p-2.5 font-mono text-slate-600">{s.snapshotDate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {previewTab === 'allocation' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            {allocations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد سجلات في شيت التخصيص حالياً.</div>
            ) : (
              <table className="w-full text-xs text-right border-collapse">
                <thead className="bg-slate-800 text-white whitespace-nowrap">
                  <tr>
                    <th className="p-2.5">المشروع</th>
                    <th className="p-2.5">الشركة</th>
                    <th className="p-2.5">القطاع</th>
                    <th className="p-2.5">رقم الشطب</th>
                    <th className="p-2.5">الصنف</th>
                    <th className="p-2.5 text-left">التخطيط</th>
                    <th className="p-2.5 text-left">المنصرف</th>
                    <th className="p-2.5 text-left">وارد</th>
                    <th className="p-2.5 text-left">صادر</th>
                    <th className="p-2.5 text-left">Fieldbook</th>
                    <th className="p-2.5 text-left">صافي البند</th>
                    <th className="p-2.5 text-left">المتبقي طرف الشركة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allocations.slice(0, 100).map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold text-violet-800">{a.projectLongCode}</td>
                      <td className="p-2.5 font-bold">{a.company}</td>
                      <td className="p-2.5 text-slate-600">{a.executionSectors || '—'}</td>
                      <td className="p-2.5 font-mono font-bold text-blue-800">{a.writeOffCode}</td>
                      <td className="p-2.5 font-semibold">{a.itemName}</td>
                      <td className="p-2.5 text-left font-mono">{a.plannedQty.toLocaleString()}</td>
                      <td className="p-2.5 text-left font-mono text-blue-700">{a.issuedQty.toLocaleString()}</td>
                      <td className="p-2.5 text-left font-mono text-emerald-700">{a.transferInQty.toLocaleString()}</td>
                      <td className="p-2.5 text-left font-mono text-rose-700">{a.transferOutQty.toLocaleString()}</td>
                      <td className="p-2.5 text-left font-mono text-indigo-700">{a.fieldbookUsedQty.toLocaleString()}</td>
                      <td className="p-2.5 text-left font-mono font-bold">{a.netBalance.toLocaleString()}</td>
                      <td className="p-2.5 text-left font-mono font-extrabold">{a.remainingWithCompany.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {previewTab === 'issuances' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            {issuances.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد حركات صرف مسجلة حالياً.</div>
            ) : (
              <table className="w-full text-xs text-right border-collapse">
                <thead className="bg-slate-800 text-white whitespace-nowrap">
                  <tr>
                    <th className="p-2.5">التاريخ</th>
                    <th className="p-2.5">القطاع</th>
                    <th className="p-2.5">الإدارة العامة</th>
                    <th className="p-2.5">نوع الصرف</th>
                    <th className="p-2.5">المشروع</th>
                    <th className="p-2.5">رقم الشطب</th>
                    <th className="p-2.5">الصنف</th>
                    <th className="p-2.5 text-left">الكمية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {issuances.slice(0, 100).map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono text-slate-600">{rec.issueDate}</td>
                      <td className="p-2.5 text-slate-600">{rec.executionSectors || '—'}</td>
                      <td className="p-2.5 text-slate-600">{rec.executionDepartments || '—'}</td>
                      <td className="p-2.5">{rec.disbursementType || 'Fiberization'}</td>
                      <td className="p-2.5 font-mono font-bold text-violet-800">{rec.projectLongCode}</td>
                      <td className="p-2.5 font-mono font-bold text-blue-800">{rec.writeOffCode}</td>
                      <td className="p-2.5 font-semibold">{rec.itemName}</td>
                      <td className="p-2.5 text-left font-mono font-extrabold text-blue-800">{rec.issuedQty.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {previewTab === 'projects' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            {projects.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد صفوف في Fiberization Smart Sheet حالياً.</div>
            ) : (
              <table className="w-full text-xs text-right border-collapse">
                <thead className="bg-slate-800 text-white whitespace-nowrap">
                  <tr>
                    <th className="p-2.5">Project Long Code</th>
                    <th className="p-2.5">القطاع</th>
                    <th className="p-2.5">الإدارة العامة</th>
                    <th className="p-2.5">الشركة</th>
                    <th className="p-2.5">النشاط</th>
                    <th className="p-2.5 text-left">Passive (محقق/مخطط)</th>
                    <th className="p-2.5 text-left">MSAN (محقق/مخطط)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {projects.slice(0, 100).map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold text-violet-800">{p.projectLongCode}</td>
                      <td className="p-2.5">{p.executionSectors}</td>
                      <td className="p-2.5">{p.executionDepartments}</td>
                      <td className="p-2.5 font-bold">{p.company}</td>
                      <td className="p-2.5">{p.activity}</td>
                      <td className="p-2.5 text-left font-mono">{p.achievedPassiveNodes} / {p.passiveNodes}</td>
                      <td className="p-2.5 text-left font-mono">{p.achievedMsan} / {p.msan}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

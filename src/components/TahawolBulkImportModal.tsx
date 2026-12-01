// src/components/TahawolBulkImportModal.tsx
// Bulk Excel template download, preview, validation, and batch append modal for Digital Transformation (التحول الرقمي)

import React, { useState, useRef } from 'react';
import type { SiteRecord } from '../types/dashboard';
import type { TahawolRecord } from '../data/tahawolSites';
import {
  generateTahawolBulkImportTemplate,
  parseAndValidateTahawolBulkExcel,
  type TahawolBulkValidationReport,
} from '../utils/tahawolBulkExcelService';
import {
  UploadCloud,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ArrowRight,
  X,
  FileCheck,
  Landmark,
} from 'lucide-react';

export interface TahawolBulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingSites: SiteRecord[];
  onImportBulk: (records: TahawolRecord[]) => Promise<{ success: boolean; insertedCount?: number; error?: string }>;
  onSwitchToManual?: () => void;
}

export const TahawolBulkImportModal: React.FC<TahawolBulkImportModalProps> = ({
  isOpen,
  onClose,
  existingSites,
  onImportBulk,
  onSwitchToManual,
}) => {
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [report, setReport] = useState<TahawolBulkValidationReport | null>(null);
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const [generalError, setGeneralError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleReset = () => {
    setReport(null);
    setFileName('');
    setGeneralError('');
    setSuccessMsg('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    handleReset();
    onClose();
  };

  const handleDownloadTemplate = () => {
    try {
      setDownloading(true);
      setGeneralError('');
      const buffer = generateTahawolBulkImportTemplate();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Digital_Transformation_Template_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setGeneralError(`فشل تحميل قالب الإكسيل: ${err?.message || 'خطأ غير متوقع'}`);
    } finally {
      setDownloading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploading(true);
      setGeneralError('');
      setSuccessMsg('');
      setReport(null);
      setFileName(file.name);

      const arrayBuffer = await file.arrayBuffer();
      const valReport = parseAndValidateTahawolBulkExcel(arrayBuffer, existingSites);
      setReport(valReport);
    } catch (err: any) {
      setGeneralError(`فشل قراءة ملف الإكسيل: ${err?.message || 'تأكد من اختيار ملف .xlsx أو .xls صالح'}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!report || report.validRecords.length === 0) return;
    try {
      setImporting(true);
      setGeneralError('');
      const res = await onImportBulk(report.validRecords);
      if (res.success) {
        setSuccessMsg(`تمت إضافة ${res.insertedCount ?? report.validRecords.length} موقع تحول رقمي بنجاح إلى قاعدة البيانات السحابية!`);
        setTimeout(() => {
          handleClose();
        }, 1200);
      } else {
        setGeneralError(res.error || 'فشل حفظ المواقع الجديدة في قاعدة البيانات.');
      }
    } catch (err: any) {
      setGeneralError(err?.message || 'حدث خطأ أثناء الإضافة الجماعية.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-xs overflow-y-auto"
      onClick={handleClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-amber-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white flex items-center justify-between shrink-0 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-xl">
              <FileSpreadsheet className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight flex items-center gap-2">
                <span>إضافة مواقع متعددة عبر إكسيل — التحول الرقمي</span>
              </h2>
              <p className="text-xs text-amber-100 mt-0.5 font-medium">
                تحميل قالب إكسيل معتمد • رفع ومعاينة الصفوف • إضافة جماعية (Append Only) بدون حذف أو تعديل المواقع الحالية
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onSwitchToManual && (
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onSwitchToManual();
                }}
                className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 cursor-pointer border border-white/25"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>إضافة موقع واحد يدوياً</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="p-2 hover:bg-white/20 rounded-xl transition cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 bg-slate-50/60">
          {generalError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-bold flex items-center gap-2">
              <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{generalError}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Step 1 & Step 2 Action Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Step 1: Download Template */}
            <div className="p-4 bg-white border border-amber-200/90 rounded-2xl shadow-2xs flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-amber-100 text-amber-800 font-black text-xs flex items-center justify-center">
                    1
                  </span>
                  <h3 className="text-sm font-black text-slate-800">تحميل قالب الإكسيل المعتمد</h3>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  قم بتحميل القالب الجاهز المتضمن كافة أعمدة <strong>التحول الرقمي</strong> (الكود، القطاع، المحافظة، المسار الخارجي والداخلي، التصنيف النهائي، Special Target، الملاحظات) وصف توضيحي.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                disabled={downloading}
                className="w-full py-2.5 px-4 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                <span>{downloading ? 'جاري تجهيز القالب...' : 'تحميل قالب إكسيل (Digital_Transformation_Template.xlsx)'}</span>
              </button>
            </div>

            {/* Step 2: Upload Filled Excel */}
            <div className="p-4 bg-white border border-emerald-200/90 rounded-2xl shadow-2xs flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 font-black text-xs flex items-center justify-center">
                    2
                  </span>
                  <h3 className="text-sm font-black text-slate-800">رفع ومعاينة ملف الإكسيل المعبأ</h3>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  اختر ملف <span className="font-mono">.xlsx</span> أو <span className="font-mono">.xls</span> بعد تعبئته. سيتم فحص الأكواد المكررة والحقول الإلزامية قبل الحفظ في قاعدة البيانات.
                </p>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || importing}
                className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60"
              >
                <UploadCloud className="w-4 h-4" />
                <span>{uploading ? 'جاري قراءة وفحص الملف...' : fileName ? `تغيير الملف (${fileName})` : 'رفع ملف إكسيل للمعاينة'}</span>
              </button>
            </div>
          </div>

          {/* Step 3: Validation Report & Preview */}
          {report && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-white border border-slate-200 rounded-xl text-center">
                  <div className="text-[11px] font-bold text-slate-500">إجمالي الصفوف المقروءة</div>
                  <div className="text-xl font-black text-slate-800 font-mono mt-0.5">{report.totalRows}</div>
                </div>
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center">
                  <div className="text-[11px] font-bold text-emerald-700">مواقع جديدة جاهزة للإضافة</div>
                  <div className="text-xl font-black text-emerald-700 font-mono mt-0.5">{report.validCount}</div>
                </div>
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-center">
                  <div className="text-[11px] font-bold text-amber-800">أكواد مكررة (سيتم تخطيها)</div>
                  <div className="text-xl font-black text-amber-700 font-mono mt-0.5">{report.duplicateCount}</div>
                </div>
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-center">
                  <div className="text-[11px] font-bold text-rose-700">صفوف بها أخطاء</div>
                  <div className="text-xl font-black text-rose-700 font-mono mt-0.5">{report.errorCount}</div>
                </div>
              </div>

              {/* Errors & Duplicates Warning List */}
              {(report.errors.length > 0 || report.duplicates.length > 0) && (
                <div className="p-3.5 bg-amber-50/90 border border-amber-200 rounded-xl space-y-2 max-h-40 overflow-y-auto">
                  <div className="flex items-center gap-1.5 text-xs font-black text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>ملاحظات الفحص (لن يتم استبدال أي موقع حالي):</span>
                  </div>
                  <ul className="space-y-1 text-[11px] text-slate-700">
                    {report.errors.slice(0, 15).map((err, i) => (
                      <li key={`err-${i}`} className="text-rose-700 font-semibold">
                        • صف {err.rowNum} ({err.code}): {err.reason}
                      </li>
                    ))}
                    {report.duplicates.slice(0, 15).map((dup, i) => (
                      <li key={`dup-${i}`} className="text-amber-800 font-semibold">
                        • صف {dup.rowNum} ({dup.code}): {dup.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Preview Table of Valid Sites */}
              {report.validRecords.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                  <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-xs font-black text-slate-700">
                    <span className="flex items-center gap-1.5">
                      <FileCheck className="w-4 h-4 text-emerald-600" />
                      <span>معاينة المواقع الجديدة الجاهزة للإضافة ({report.validRecords.length} موقع)</span>
                    </span>
                    <span className="text-[11px] text-slate-500 font-semibold">
                      عرض أول {Math.min(25, report.validRecords.length)} صف
                    </span>
                  </div>
                  <div className="overflow-x-auto max-h-60 overflow-y-auto">
                    <table className="w-full text-right text-[11px]">
                      <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-3">#</th>
                          <th className="py-2 px-3">الكود</th>
                          <th className="py-2 px-3">المبنى / الموقع</th>
                          <th className="py-2 px-3">قطاع التنفيذ</th>
                          <th className="py-2 px-3">المسار الخارجي</th>
                          <th className="py-2 px-3">المسار الداخلي</th>
                          <th className="py-2 px-3">التصنيف النهائي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.validRecords.slice(0, 25).map((rec, i) => (
                          <tr key={rec['الكود']} className="hover:bg-amber-50/40">
                            <td className="py-2 px-3 font-mono text-slate-400">{i + 1}</td>
                            <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                              {rec.specialTarget && (
                                <span className="text-amber-500 ml-1" title="Special Target">★</span>
                              )}
                              {rec['الكود']}
                            </td>
                            <td className="py-2 px-3 text-slate-700 max-w-[180px] truncate" title={rec['المبنى']}>
                              {rec['المبنى']}
                            </td>
                            <td className="py-2 px-3 text-slate-600 max-w-[160px] truncate" title={rec['قطاع التنفيذ']}>
                              {rec['قطاع التنفيذ']}
                            </td>
                            <td className="py-2 px-3 text-cyan-700 font-semibold">{rec['المسار الخارجي']}</td>
                            <td className="py-2 px-3 text-emerald-700 font-semibold">{rec['المسار الداخلى']}</td>
                            <td className="py-2 px-3 text-indigo-700 font-bold">{rec['التصنيف النهائي']}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 font-semibold">
            <Landmark className="w-4 h-4 text-amber-600" />
            <span>إجمالي المواقع الحالية في التحول الرقمي: <strong className="text-slate-800 font-mono">{existingSites.length}</strong> موقع</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={!report || report.validRecords.length === 0 || importing}
              className="px-5 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {importing
                  ? 'جاري الحفظ في Supabase...'
                  : `تأكيد الإضافة الجماعية (${report?.validCount || 0} موقع)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

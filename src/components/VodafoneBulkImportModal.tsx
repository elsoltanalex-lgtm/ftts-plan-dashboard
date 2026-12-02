// src/components/VodafoneBulkImportModal.tsx
// Multi-Site Bulk Excel Import modal for Vodafone FTTS (unlocked template download + guided upload & preview)

import React, { useState, useRef } from 'react';
import type { SiteRecord } from '../types/dashboard';
import type { VodafoneRecord } from '../types/vodafone';
import { useAuth } from '../context/AuthContext';
import {
  generateVodafoneBulkImportTemplate,
  parseAndValidateVodafoneBulkExcel,
  type VodafoneValidationReport,
} from '../utils/vodafoneBulkExcelService';
import {
  UploadCloud,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  XCircle,
  Lock,
  ArrowRight,
  X,
  FileCheck,
  RefreshCw,
} from 'lucide-react';

export interface VodafoneBulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  baselineSites: SiteRecord[];
  onSuccess: (savedRecords: VodafoneRecord[]) => Promise<any> | void;
  onSwitchToManual?: () => void;
}

export const VodafoneBulkImportModal: React.FC<VodafoneBulkImportModalProps> = ({
  isOpen,
  onClose,
  baselineSites,
  onSuccess,
  onSwitchToManual,
}) => {
  const { user } = useAuth();
  const canEdit = Boolean(user && user.role !== 'viewer');
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [report, setReport] = useState<VodafoneValidationReport | null>(null);
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const [generalError, setGeneralError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  // Handle Download Unlocked Formatted Template
  const handleDownloadTemplate = async () => {
    if (!canEdit) return;
    try {
      setDownloading(true);
      setGeneralError('');
      const buffer = await generateVodafoneBulkImportTemplate(baselineSites);
      const blob = new Blob([buffer as any], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `FTTS_Vodafone_Template_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setGeneralError(`فشل تنزيل النموذج: ${err?.message || 'خطأ غير متوقع'}`);
    } finally {
      setDownloading(false);
    }
  };

  // Handle File Upload & Validation
  const processFile = async (file: File) => {
    if (!canEdit) return;
    try {
      setUploading(true);
      setGeneralError('');
      setReport(null);
      setFileName(file.name);

      const arrayBuffer = await file.arrayBuffer();
      const valReport = parseAndValidateVodafoneBulkExcel(arrayBuffer, baselineSites, true);
      setReport(valReport);
    } catch (err: any) {
      setGeneralError(`فشل تحليل الملف: ${err?.message || 'تأكد من اختيار ملف إكسيل صحيح'}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) await processFile(file);
  };

  // Execute Import
  const handleConfirmImport = async () => {
    if (!canEdit || !report || report.recordsToImport.length === 0) return;

    try {
      setImporting(true);
      setGeneralError('');
      await onSuccess(report.recordsToImport);
      onClose();
    } catch (err: any) {
      setGeneralError(`فشل إتمام الحفظ: ${err?.message || 'حدث خطأ غير متوقع'}`);
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-sm animate-fadeIn"
      dir="rtl"
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-rose-700 via-red-700 to-rose-800 text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-white shadow-sm">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black">
                  إضافة مواقع متعددة عبر الإكسيل — فودافون (Vodafone Bulk Import)
                </h2>
                <span className="text-[10px] bg-white/20 text-white font-bold px-2 py-0.5 rounded-full border border-white/25">
                  شيت مفتوح للتعديل الكامل ✏️
                </span>
              </div>
              <p className="text-xs text-rose-100 mt-0.5">
                تحميل نموذج الإكسيل الاسترشادي، تعبئة بيانات المواقع الجديدة أو المحدثة، ورفع الملف مباشرة إلى قاعدة البيانات
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-rose-100 hover:text-white rounded-lg hover:bg-white/15 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Top Switcher Bar (Single Site vs. Multi-Site Bulk Excel Import) */}
        {onSwitchToManual && (
          <div className="bg-slate-100/90 border-b border-slate-200 px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onSwitchToManual}
                className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
              >
                <span>✍️ إضافة / تعديل موقع واحد (يدوي)</span>
              </button>
              <button
                type="button"
                className="px-3.5 py-1.5 rounded-xl text-xs font-black text-white bg-gradient-to-r from-rose-600 to-red-700 border border-rose-600 shadow-sm cursor-default flex items-center gap-1.5"
              >
                <span>📤 إضافة مواقع متعددة (إكسيل / Bulk Import)</span>
              </button>
            </div>
            <span className="text-[11px] text-slate-500 font-medium hidden md:inline">
              جميع الأعمدة مفتوحة بدون أقفال ✏️
            </span>
          </div>
        )}

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1 bg-slate-50/50">
          {!canEdit ? (
            <div className="max-w-lg mx-auto my-8 p-6 bg-white border border-rose-200 rounded-2xl shadow-sm text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <h4 className="font-black text-base text-slate-900">
                صلاحية المشاهد (Viewer) للعرض فقط
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                الرفع الجماعي وإضافة مواقع فودافون متاح حصرياً لحسابات <strong>المحرر (Editor)</strong> و<strong>المدير (Admin)</strong>.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer transition"
              >
                إغلاق
              </button>
            </div>
          ) : (
            <>
              {generalError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-start gap-2.5">
                  <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <span className="font-bold">{generalError}</span>
                </div>
              )}

              {/* Step 1: Download Formatted Unlocked Template */}
              <div className="p-4 sm:p-5 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-slate-800">
                    <span className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[11px]">
                      1
                    </span>
                    <span>تحميل نموذج الإكسيل الاسترشادي لمواقع فودافون (Download Template)</span>
                  </div>
                  <span className="text-[11px] text-emerald-700 font-bold bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    شيت مفتوح 100% بدون أقفال ✏️
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  حمّل نموذج إكسيل فودافون المنسق الذي يحتوي على جميع أعمدة وخصائص المواقع (24 عموداً) مع صف استرشادي وقائمة منسدلة لحالات التنفيذ المعتمدة. جميع الخلايا مفتوحة بالكامل لتعديل أي خانة بما في ذلك كود الموقع وإضافة أو حذف الصفوف بحرية:
                </p>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  disabled={downloading}
                  className="w-full p-3.5 rounded-xl border-2 border-rose-400/70 bg-rose-50/80 hover:bg-rose-100/80 text-rose-950 flex items-center justify-between gap-3 text-right transition cursor-pointer shadow-2xs disabled:opacity-50"
                >
                  <div>
                    <span className="font-black text-sm block text-rose-900">
                      {downloading ? 'جارِ تجهيز وتنزيل النموذج...' : 'تحميل نموذج الإكسيل الاسترشادي لمواقع فودافون (.xlsx)'}
                    </span>
                    <span className="text-[11px] text-rose-700 block mt-0.5">
                      جميع الأعمدة مفتوحة وقابلة للتعديل — يدعم إضافة مواقع جديدة وتحديث المواقع الحالية
                    </span>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <Download className="w-4 h-4" />
                  </div>
                </button>
              </div>

              {/* Step 2: Prominent Upload Filled Excel File */}
              <div className="p-4 sm:p-5 bg-white border-2 border-indigo-200/90 rounded-2xl shadow-sm space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2 border-b border-indigo-100 pb-2">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-indigo-950">
                    <span className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[11px]">
                      2
                    </span>
                    <span>رفع ملف الإكسيل بعد تعبئة المواقع (Upload / أبلود)</span>
                  </div>
                  <span className="text-[11px] text-indigo-700 font-bold bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200">
                    معاينة وفحص قبل الحفظ المباشر
                  </span>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition flex flex-col items-center justify-center gap-2 ${
                    isDragging
                      ? 'border-indigo-500 bg-indigo-50/80 scale-[0.99]'
                      : 'border-indigo-300 hover:border-indigo-500 bg-indigo-50/35 hover:bg-indigo-50/60'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx, .xls, .csv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <div className="w-12 h-12 rounded-2xl bg-indigo-100 border border-indigo-200 flex items-center justify-center text-indigo-700">
                    <UploadCloud className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-black text-slate-900">
                    {uploading ? 'جارِ قراءة وفحص الملف...' : 'اسحب وأفلت ملف الإكسيل هنا، أو اضغط على زر الرفع بالأسفل'}
                  </div>
                  <p className="text-[11px] text-slate-500">يدعم الصيغ: .xlsx, .xls, .csv</p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    className="mt-2 px-5 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-700 hover:from-indigo-700 hover:to-blue-800 text-white text-xs font-black flex items-center gap-2 shadow-sm cursor-pointer transition"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>اختيار ورفع ملف الإكسيل (Upload Excel)</span>
                  </button>
                  {fileName && (
                    <div className="mt-2 text-xs font-mono font-bold text-indigo-800 bg-indigo-50 px-3 py-1 rounded-lg border border-indigo-200">
                      📁 {fileName}
                    </div>
                  )}
                </div>
              </div>

              {/* Step 3: Validation Report & Row Preview */}
              {report && (
                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3 flex-wrap gap-2">
                    <div className="flex items-center gap-2 text-xs font-black text-slate-800">
                      <FileCheck className="w-4 h-4 text-emerald-600" />
                      <span>معاينة ونتيجة فحص الملف (Validation Summary)</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold border border-emerald-200 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        مواقع جديدة: {report.newCount}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-700 font-bold border border-sky-200 flex items-center gap-1">
                        <RefreshCw className="w-3 h-3" />
                        تحديث حالي: {report.updateCount}
                      </span>
                      {report.invalidRows > 0 && (
                        <span className="px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 font-bold border border-red-200">
                          أخطاء: {report.invalidRows}
                        </span>
                      )}
                    </div>
                  </div>

                  {report.errors.length > 0 && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs space-y-1">
                      <div className="font-bold">صفوف تحتوي على أخطاء (سيتم تخطيها):</div>
                      <ul className="list-disc list-inside text-[11px] space-y-0.5">
                        {report.errors.slice(0, 6).map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Row Preview Table */}
                  <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-60">
                    <table className="w-full text-right text-[11px]">
                      <thead className="bg-slate-100 text-slate-700 font-bold sticky top-0">
                        <tr>
                          <th className="py-2 px-2.5">الصف</th>
                          <th className="py-2 px-2.5">العملية</th>
                          <th className="py-2 px-2.5">كود الموقع</th>
                          <th className="py-2 px-2.5">القطاع</th>
                          <th className="py-2 px-2.5">السنترال</th>
                          <th className="py-2 px-2.5">التصنيف (الموقف)</th>
                          <th className="py-2 px-2.5">الحالة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.rows.slice(0, 50).map((r) => (
                          <tr key={r.rowNumber} className={r.validationErrors.length > 0 ? 'bg-rose-50/50' : 'hover:bg-slate-50'}>
                            <td className="py-1.5 px-2.5 font-mono text-slate-500">{r.rowNumber}</td>
                            <td className="py-1.5 px-2.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  r.rowAction === 'INSERT'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-sky-100 text-sky-800'
                                }`}
                              >
                                {r.rowAction === 'INSERT' ? 'إضافة جديد' : 'تحديث'}
                              </span>
                            </td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-slate-800">{r.siteCode || '—'}</td>
                            <td className="py-1.5 px-2.5 text-slate-600">{r.sector || '—'}</td>
                            <td className="py-1.5 px-2.5 text-slate-600">{r.central || '—'}</td>
                            <td className="py-1.5 px-2.5 font-bold text-slate-800">{r.classification}</td>
                            <td className="py-1.5 px-2.5">
                              {r.validationErrors.length > 0 ? (
                                <span className="text-rose-700 font-bold">{r.validationErrors[0]}</span>
                              ) : (
                                <span className="text-emerald-700 font-bold">جاهز ✅</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
          >
            إلغاء
          </button>

          {canEdit && report && report.recordsToImport.length > 0 && (
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={importing}
              className="px-5 py-2.5 bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-700 hover:to-red-800 text-white rounded-xl text-xs font-black flex items-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {importing
                  ? 'جارِ الحفظ في قاعدة البيانات...'
                  : `تأكيد وحفظ ${report.recordsToImport.length} موقع في فودافون (${report.newCount} جديد / ${report.updateCount} تحديث)`}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

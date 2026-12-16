// src/components/StalledPermitProofSection.tsx
// Reusable conditional attachment field for permit-stalled sites ("متعذر تصاريح" / "متعذر تصاريح دخول")

import React, { useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  STALLED_PROOF_FILE_ACCEPT,
  STALLED_PROOF_SECTION_TITLE,
} from '../utils/stalledProofValidation';
import { getSiteStalledProofDocument, openProofDocumentInNewTab } from '../utils/proofDocument';

export interface StalledPermitProofSectionProps {
  fileName?: string;
  fileUrl?: string;
  record?: any;
  uploading?: boolean;
  disabled?: boolean;
  error?: string;
  title?: string;
  badgeText?: string;
  onFileSelect: (file: File) => void;
  onRemove: () => void;
}

export const StalledPermitProofSection: React.FC<StalledPermitProofSectionProps> = ({
  fileName,
  fileUrl,
  record,
  uploading = false,
  disabled = false,
  error,
  title,
  badgeText,
  onFileSelect,
  onRemove,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resolvedDoc =
    fileUrl || record
      ? getSiteStalledProofDocument({
          ...(record && typeof record === 'object' ? record : {}),
          ...(fileUrl ? { stalledProofUrl: fileUrl, documentUrl: fileUrl } : {}),
          ...(fileName ? { stalledProofName: fileName, المستند: fileName } : {}),
        })
      : null;

  const displayName = String(fileName || resolvedDoc?.name || '').trim();
  const hasAttachment = Boolean(displayName || resolvedDoc?.url);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onFileSelect(file);
    e.target.value = '';
  };

  return (
    <div
      data-testid="stalled-permit-proof-section"
      className={`rounded-2xl border-2 p-4 sm:p-5 transition-all space-y-3 ${
        error
          ? 'bg-rose-50/90 border-rose-500 ring-2 ring-rose-200'
          : hasAttachment
            ? 'bg-emerald-50/75 border-emerald-300'
            : 'bg-amber-50/70 border-amber-300'
      }`}
    >
      <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-rose-200/70">
        <div className="flex items-center gap-2 min-w-0">
          <FileCheck2 className="w-4 h-4 text-rose-700 shrink-0" />
          <label className="text-xs sm:text-sm font-extrabold text-slate-900">
            {title || STALLED_PROOF_SECTION_TITLE}
          </label>
        </div>
        <span className="text-[11px] font-extrabold bg-rose-100 text-rose-800 px-2.5 py-0.5 rounded-full border border-rose-300 shrink-0">
          {badgeText || 'إلزامي (Required)'}
        </span>
      </div>

      <p className="text-xs text-slate-600 leading-relaxed">
        لتوثيق وتأكيد حالة <strong className="text-rose-800">متعذر تصاريح / متعذر تصاريح دخول</strong>، يجب إرفاق الجواب أو المستند الرسمي بصيغة PDF أو صورة واضحة (يُرفع مباشرة إلى Google Drive ويُربط ببيانات الموقع).
      </p>

      <input
        ref={inputRef}
        type="file"
        accept={STALLED_PROOF_FILE_ACCEPT}
        onChange={handleChange}
        disabled={disabled}
        className="hidden"
      />

      {hasAttachment ? (
        <div className="p-3 bg-white border border-emerald-300 rounded-xl flex items-center justify-between gap-2.5 flex-wrap shadow-2xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800 truncate max-w-[260px] sm:max-w-sm">
                {displayName || 'مستند إثبات التعذر'}
              </p>
              <p className="text-[11px] font-semibold text-emerald-700">
                {uploading
                  ? 'جاري الرفع إلى Google Drive...'
                  : resolvedDoc?.url
                    ? 'تم الإرفاق بنجاح ✅'
                    : 'جاهز للرفع والحفظ'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {resolvedDoc && (
              <button
                type="button"
                onClick={() => openProofDocumentInNewTab(resolvedDoc)}
                className="inline-flex items-center gap-1 text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 font-bold px-2.5 py-1 rounded-lg text-xs transition cursor-pointer"
                title="معاينة مستند إثبات التعذر"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>معاينة / فتح</span>
              </button>
            )}
            {!disabled && (
              <>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="px-2.5 py-1 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition cursor-pointer"
                >
                  تغيير
                </button>
                <button
                  type="button"
                  onClick={onRemove}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-700 hover:bg-rose-50 rounded-lg font-bold transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div
          onClick={() => !disabled && inputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-4 sm:p-5 text-center transition bg-white/85 ${
            disabled
              ? 'opacity-50 cursor-not-allowed border-slate-300'
              : 'cursor-pointer border-rose-300 hover:border-rose-500 group'
          }`}
        >
          <UploadCloud className="w-7 h-7 mx-auto text-rose-600 group-hover:scale-110 transition mb-1.5" />
          <p className="text-xs font-bold text-slate-800">
            انقر هنا لاختيار ورفع إثبات موقف التعذر (PDF أو صورة)
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            يدعم ملفات PDF والصور (PNG, JPG, JPEG, WEBP) حتى 15 ميجابايت
          </p>
        </div>
      )}

      {error && (
        <div className="p-2.5 bg-rose-100/90 border border-rose-400 rounded-xl text-xs font-bold text-rose-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};

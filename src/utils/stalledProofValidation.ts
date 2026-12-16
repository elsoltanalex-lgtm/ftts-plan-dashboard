// src/utils/stalledProofValidation.ts
// Conditional permit-stalled proof control & validation helper across Add/Edit Site Modals & Details views.
// Enforces mandatory proof document (PDF / Image) when Classification = "متعذر" and Reason = "متعذر تصاريح" or "متعذر تصاريح دخول".

export const STALLED_PERMIT_REASON_OPTIONS = [
  'متعذر تصاريح',
  'متعذر تصاريح دخول',
] as const;

export const STALLED_PROOF_SECTION_TITLE =
  'إثبات موقف التعذر (جواب / مستند تصاريح أو تصاريح دخول) *';

export const STALLED_PROOF_REQUIRED_ERROR =
  'يجب إرفاق مستند إثبات (PDF أو صورة) لتأكيد حالة متعذر تصاريح / تصاريح دخول قبل الحفظ';

export const STALLED_PROOF_FILE_ACCEPT = '.pdf,application/pdf,image/*';
export const MAX_STALLED_PROOF_FILE_BYTES = 15 * 1024 * 1024;

export interface StalledProofFileValidationResult {
  valid: boolean;
  kind?: 'pdf' | 'image';
  error?: string;
}

/**
 * Normalizes Arabic text consistently for hamzas, alef variants, yaa/alef maqsura,
 * taa marbuta, diacritics, tatweel, and extraneous whitespace.
 */
export function normalizeStalledArabicText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Checks whether the site classification/status represents a "متعذر" (stalled) state.
 */
export function isStalledClassificationValue(classification: unknown): boolean {
  const norm = normalizeStalledArabicText(classification);
  if (!norm) return false;
  if (norm.startsWith('تم الانتهاء')) return false;
  return (
    norm === 'متعذر' ||
    norm === 'متعذرات' ||
    norm === 'تعذر' ||
    norm === 'متعثر' ||
    norm === 'متعثرات' ||
    norm.startsWith('متعذر') ||
    norm.includes('متعذر')
  );
}

/**
 * Checks whether the stalled reason represents "متعذر تصاريح" or "متعذر تصاريح دخول"
 * after Arabic hamza/aleef/space normalization.
 */
export function isPermitStalledReasonValue(reason: unknown): boolean {
  const norm = normalizeStalledArabicText(reason);
  if (!norm) return false;
  return (
    norm === 'متعذر تصاريح' ||
    norm === 'متعذر تصاريح دخول' ||
    norm === 'متعذر تصاريح الدخول' ||
    norm === 'متعذر للتصاريح' ||
    norm === 'متعذرات تصاريح' ||
    norm === 'متعذرات تصاريح دخول'
  );
}

/**
 * Extracts the stalled reason text from any WE / Vodafone / Orange / Etaha record shape.
 */
export function extractStalledReasonFromRecord(record: any): string {
  if (!record || typeof record !== 'object') return '';
  const raw = record.rawRecord && typeof record.rawRecord === 'object' ? record.rawRecord : {};
  const data = record.data && typeof record.data === 'object' ? record.data : {};
  const sources = [record, raw, data];
  const keys = [
    'اسباب التعذر',
    'اسباب التعّذر',
    'أسباب التعذر',
    'نوع التعذر',
    'نوع المعوق المدني',
    'سبب المعوق او التعذر',
    'تصنيف سبب المسار الخارجي',
    'external_reason_category',
    'obstacleReason',
    'obstacleType',
  ];
  for (const src of sources) {
    for (const key of keys) {
      const val = String(src?.[key] ?? '').trim();
      if (val && val !== '0' && val !== '-' && val !== 'لا يوجد تعذر' && val !== 'لا يوجد') {
        return val;
      }
    }
  }
  return '';
}

/**
 * True when the site is in Classification = "متعذر" AND Reason = "متعذر تصاريح" or "متعذر تصاريح دخول".
 */
export function requiresStalledPermitProof(
  classification: unknown,
  stalledReason?: unknown,
  record?: any
): boolean {
  const effectiveCls =
    classification ??
    record?.['التصنيف'] ??
    record?.['التصنيف (مدني)'] ??
    record?.classification ??
    record?.status;

  if (!isStalledClassificationValue(effectiveCls)) {
    return false;
  }

  const effectiveReason = stalledReason !== undefined && stalledReason !== null && String(stalledReason).trim()
    ? stalledReason
    : extractStalledReasonFromRecord(record);

  return isPermitStalledReasonValue(effectiveReason);
}

function isUsableUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (s.length < 8) return false;
  return (
    s.startsWith('https://') ||
    s.startsWith('http://') ||
    s.startsWith('data:') ||
    s.startsWith('blob:')
  );
}

/**
 * Resolves the stored stalled-proof URL (dedicated column/field first, then approved attachment fields).
 */
export function resolveStalledProofUrl(
  record: any,
  options?: { allowLegacyDocumentFallback?: boolean }
): string {
  if (!record || typeof record !== 'object') return '';
  const allowLegacy = options?.allowLegacyDocumentFallback !== false;
  const sources = [
    record,
    record.rawRecord && typeof record.rawRecord === 'object' ? record.rawRecord : null,
    record.data && typeof record.data === 'object' ? record.data : null,
  ].filter(Boolean);

  const urlKeys = allowLegacy
    ? [
        'stalledProofUrl',
        'stalled_proof_url',
        'documentUrl',
        'attachmentUrl',
        'attachment_url',
        'document_url',
        'proofUrl',
        'proof_url',
        'fileUrl',
        'file_url',
      ]
    : [
        'stalledProofUrl',
        'stalled_proof_url',
        'proofUrl',
        'proof_url',
      ];

  for (const src of sources) {
    for (const key of urlKeys) {
      const val = src[key];
      if (isUsableUrl(val)) return val.trim();
      if (val && typeof val === 'object' && isUsableUrl(val.url)) {
        return String(val.url).trim();
      }
    }
  }
  return '';
}

/**
 * Resolves the display filename of the stored stalled-proof document.
 */
export function resolveStalledProofName(
  record: any,
  options?: { allowLegacyDocumentFallback?: boolean }
): string {
  if (!record || typeof record !== 'object') return '';
  const allowLegacy = options?.allowLegacyDocumentFallback !== false;
  const sources = [
    record,
    record.rawRecord && typeof record.rawRecord === 'object' ? record.rawRecord : null,
    record.data && typeof record.data === 'object' ? record.data : null,
  ].filter(Boolean);

  const nameKeys = allowLegacy
    ? [
        'stalledProofName',
        'stalled_proof_name',
        'المستند',
        'documentName',
        'fileName',
        'file_name',
        'attachmentName',
        'attachment_name',
      ]
    : [
        'stalledProofName',
        'stalled_proof_name',
      ];

  for (const src of sources) {
    for (const key of nameKeys) {
      const val = src[key];
      if (typeof val === 'string') {
        const cleaned = val.trim();
        if (cleaned && !isUsableUrl(cleaned)) return cleaned;
      }
    }
  }
  return '';
}

/**
 * Checks whether a record or current form state satisfies the mandatory stalled-permit proof rule
 * (either an already uploaded URL exists on the record OR a new file is selected without upload failure).
 */
export function hasValidStalledProofAttachment(
  record: any,
  options?: {
    pendingFile?: File | null;
    uploading?: boolean;
    uploadFailed?: boolean;
    allowLegacyDocumentFallback?: boolean;
  }
): boolean {
  if (options?.uploadFailed) return false;
  if (options?.pendingFile) return true;
  if (options?.uploading) return true;
  const existingUrl = resolveStalledProofUrl(record, {
    allowLegacyDocumentFallback: options?.allowLegacyDocumentFallback,
  });
  return Boolean(existingUrl);
}

/**
 * Validates that an uploaded stalled-permit proof file is a PDF or image within 15 MB.
 */
export function validateStalledProofFile(file: {
  name: string;
  type?: string;
  size?: number;
}): StalledProofFileValidationResult {
  if (!file || !file.name) {
    return { valid: false, error: 'لم يتم اختيار ملف صالح.' };
  }
  const mime = String(file.type || '').trim().toLowerCase();
  const name = String(file.name || '').trim();
  const size = typeof file.size === 'number' ? file.size : 0;

  const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(name);
  const isImage =
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|svg|heic|heif|tif|tiff)$/i.test(name);

  if (!isPdf && !isImage) {
    return {
      valid: false,
      error: STALLED_PROOF_REQUIRED_ERROR,
    };
  }

  if (size > MAX_STALLED_PROOF_FILE_BYTES) {
    return {
      valid: false,
      error: `حجم الملف (${(size / (1024 * 1024)).toFixed(1)} MB) يتجاوز الحد الأقصى المسموح به (15 MB).`,
    };
  }

  return {
    valid: true,
    kind: isPdf ? 'pdf' : 'image',
  };
}

/**
 * Merges "متعذر تصاريح" and "متعذر تصاريح دخول" into any stalled-reasons dropdown option list
 * without losing existing options or creating normalized duplicates.
 */
export function mergeStalledReasonOptions(existingOptions: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushUnique = (opt: string) => {
    const cleaned = String(opt ?? '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const norm = normalizeStalledArabicText(cleaned);
    if (!seen.has(norm)) {
      seen.add(norm);
      result.push(cleaned);
    }
  };

  existingOptions.forEach(pushUnique);
  STALLED_PERMIT_REASON_OPTIONS.forEach(pushUnique);
  return result;
}

// src/utils/proofDocument.ts
// Unified proof/status document detection & safe open/download helper across all FTTS, Availability & Digital Transformation modules

export interface ProofDocumentInfo {
  url: string;
  name: string;
  mimeType: string;
  isImage: boolean;
  isPdf: boolean;
  isDataUrl: boolean;
  isGoogleDrive?: boolean;
  fileId?: string;
  previewUrl?: string;
  downloadUrl?: string;
}

export function extractGoogleDriveFileId(url: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  const pathMatch = trimmed.match(/(?:drive|docs)\.google\.com\/(?:file\/d\/|document\/d\/|spreadsheets\/d\/|presentation\/d\/)([a-zA-Z0-9_-]+)/i);
  if (pathMatch && pathMatch[1]) return pathMatch[1];
  try {
    const u = new URL(trimmed);
    if (
      u.hostname.includes('drive.google.com') ||
      u.hostname.includes('docs.google.com') ||
      u.hostname.includes('drive.usercontent.google.com')
    ) {
      const qId = u.searchParams.get('id');
      if (qId && /^[a-zA-Z0-9_-]+$/.test(qId)) return qId;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

const URL_FIELD_CANDIDATES = [
  'stalledProofUrl',
  'stalled_proof_url',
  'documentUrl',
  'attachmentUrl',
  'attachment_url',
  'document_url',
  'webViewLink',
  'web_view_link',
  'viewUrl',
  'view_url',
  'previewUrl',
  'preview_url',
  'downloadUrl',
  'download_url',
  'pdfUrl',
  'pdf_url',
  'proof_url',
  'proofUrl',
  'file_url',
  'fileUrl',
  'file_data',
  'fileData',
  'attachment_base64',
  'document_base64',
  'attachment',
  'document',
  'مستند الموقف',
  'رابط المستند',
  'رابط المرفق',
  'المرفق',
  'مرفق',
  'المستند',
  'مستند',
  'url',
  'link',
];

const NAME_FIELD_CANDIDATES = [
  'stalledProofName',
  'stalled_proof_name',
  'documentName',
  'file_name',
  'fileName',
  'attachmentName',
  'attachment_name',
  'المستند',
  'مستند الموقف',
  'اسم المستند',
  'اسم المرفق',
];

function isValidDocumentUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  if (s.length < 8) return false;
  return (
    s.startsWith('https://') ||
    s.startsWith('http://') ||
    s.startsWith('data:') ||
    s.startsWith('blob:')
  );
}

function inferMimeType(url: string, name: string): string {
  if (url.startsWith('data:')) {
    const match = url.match(/^data:([^;,]+)/i);
    if (match && match[1]) return match[1].toLowerCase();
  }
  const combined = `${name} ${url}`.toLowerCase();
  if (combined.includes('.pdf') || combined.includes('application/pdf')) return 'application/pdf';
  if (combined.includes('.png')) return 'image/png';
  if (combined.includes('.jpg') || combined.includes('.jpeg')) return 'image/jpeg';
  if (combined.includes('.webp')) return 'image/webp';
  if (combined.includes('.gif')) return 'image/gif';
  if (combined.includes('.bmp')) return 'image/bmp';
  if (combined.includes('.svg')) return 'image/svg+xml';
  if (combined.includes('.doc') || combined.includes('.docx')) return 'application/msword';
  if (combined.includes('.xls') || combined.includes('.xlsx')) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

function extractNameFromUrl(url: string, fallbackCode?: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) {
    try {
      const u = new URL(url);
      const last = u.pathname.split('/').pop();
      if (last && last.length > 2) return decodeURIComponent(last);
    } catch {
      // ignore
    }
  }
  return fallbackCode ? `مستند-${fallbackCode}` : 'مستند إثبات الموقف';
}

/**
 * Inspects a SiteRecord or raw record across WE, Vodafone, Orange, الإتاحة, and التحول الرقمي
 * and returns normalized ProofDocumentInfo if an attached proof document exists, or null otherwise.
 */
export function getSiteProofDocument(record: any): ProofDocumentInfo | null {
  if (!record || typeof record !== 'object') return null;

  const sources: Record<string, any>[] = [record];
  if (record.rawRecord && typeof record.rawRecord === 'object') {
    sources.push(record.rawRecord);
    if (record.rawRecord.data && typeof record.rawRecord.data === 'object') {
      sources.push(record.rawRecord.data);
    }
  }
  if (record.data && typeof record.data === 'object') {
    sources.push(record.data);
  }

  let foundFileId = '';
  for (const src of sources) {
    const candidateId =
      src.stalledProofDriveFileId ||
      src.stalled_proof_drive_file_id ||
      src.driveFileId ||
      src.drive_file_id ||
      src.fileId ||
      src.file_id ||
      src.attachmentMeta?.fileId;
    if (typeof candidateId === 'string' && candidateId.trim()) {
      foundFileId = candidateId.trim();
      break;
    }
  }

  let foundUrl = '';
  for (const src of sources) {
    for (const key of URL_FIELD_CANDIDATES) {
      const val = src[key];
      if (isValidDocumentUrl(val)) {
        foundUrl = val.trim();
        break;
      }
      // Handle nested object attachment `{ url, webViewLink, viewUrl, fileId, name }`
      if (val && typeof val === 'object') {
        const nestedCandidate = val.url || val.webViewLink || val.viewUrl || val.previewUrl || val.downloadUrl;
        if (isValidDocumentUrl(nestedCandidate)) {
          foundUrl = String(nestedCandidate).trim();
          if (!foundFileId && typeof val.fileId === 'string' && val.fileId.trim()) {
            foundFileId = val.fileId.trim();
          }
          break;
        }
      }
    }
    if (foundUrl) break;
  }

  // Reconstruct canonical Google Drive URL when only driveFileId / fileId was saved
  if (!foundUrl && foundFileId && /^[a-zA-Z0-9_-]{12,}$/.test(foundFileId)) {
    foundUrl = `https://drive.google.com/file/d/${foundFileId}/view?usp=drivesdk`;
  }

  if (!foundUrl) return null;

  const siteCode = String(
    record.siteCode ||
      record['site code'] ||
      record['Site code'] ||
      record.site_code ||
      record.Code ||
      record['الكود'] ||
      ''
  ).trim();

  let foundName = '';
  for (const src of sources) {
    for (const key of NAME_FIELD_CANDIDATES) {
      const val = src[key];
      if (typeof val === 'string') {
        const cleaned = val.trim();
        if (cleaned && !isValidDocumentUrl(cleaned)) {
          foundName = cleaned;
          break;
        }
      }
    }
    if (foundName) break;
  }

  const extractedDriveId = extractGoogleDriveFileId(foundUrl);
  const fileId = extractedDriveId || foundFileId || undefined;
  const isGoogleDrive = Boolean(
    fileId &&
      (extractedDriveId ||
        foundUrl.includes('drive.google.com') ||
        foundUrl.includes('docs.google.com') ||
        foundUrl.includes('drive.usercontent.google.com'))
  );

  // Normalize Google Drive links (e.g. uc?export=download&id=...) to a direct viewable URL
  const canonicalUrl =
    isGoogleDrive && fileId
      ? `https://drive.google.com/file/d/${fileId}/view?usp=drivesdk`
      : foundUrl;

  const name =
    foundName ||
    (isGoogleDrive
      ? `${siteCode ? `مستند-${siteCode}` : 'مستند'}.pdf`
      : extractNameFromUrl(canonicalUrl, siteCode));
  const mimeType = inferMimeType(foundUrl, name);
  const isImage = mimeType.startsWith('image/');
  const isPdf =
    mimeType === 'application/pdf' ||
    (isGoogleDrive && !isImage && !/\.(docx?|xlsx?|csv|zip|rar)$/i.test(name));
  const isDataUrl = canonicalUrl.startsWith('data:');

  const previewUrl =
    isGoogleDrive && fileId
      ? isImage
        ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`
        : `https://drive.google.com/file/d/${fileId}/preview`
      : undefined;
  const downloadUrl =
    isGoogleDrive && fileId
      ? `https://drive.google.com/uc?export=download&id=${fileId}`
      : undefined;

  return {
    url: canonicalUrl,
    name,
    mimeType: isPdf && mimeType === 'application/octet-stream' ? 'application/pdf' : mimeType,
    isImage,
    isPdf,
    isDataUrl,
    isGoogleDrive,
    fileId,
    previewUrl,
    downloadUrl,
  };
}

/**
 * Returns the recorded document filename when a site has attachment metadata recorded
 * (e.g., from an earlier upload before Storage/5MB persistence was enabled) but no stored URL/binary yet.
 * Returns null if the site genuinely has no attachment.
 */
export function getSiteDocumentMetadataOnly(record: any): { name: string } | null {
  if (!record || typeof record !== 'object') return null;
  if (getSiteProofDocument(record)) return null;

  const sources: Record<string, any>[] = [record];
  if (record.rawRecord && typeof record.rawRecord === 'object') {
    sources.push(record.rawRecord);
    if (record.rawRecord.data && typeof record.rawRecord.data === 'object') {
      sources.push(record.rawRecord.data);
    }
  }
  if (record.data && typeof record.data === 'object') {
    sources.push(record.data);
  }

  for (const src of sources) {
    for (const key of NAME_FIELD_CANDIDATES) {
      const val = src[key];
      if (typeof val === 'string') {
        const cleaned = val.trim();
        if (
          cleaned &&
          cleaned !== '-' &&
          cleaned !== '0' &&
          cleaned !== 'لم يتم الارفاق' &&
          cleaned !== 'بدون مستند' &&
          !cleaned.startsWith('Doc-Orange-') &&
          !isValidDocumentUrl(cleaned)
        ) {
          return { name: cleaned };
        }
      }
    }
  }
  return null;
}

/**
 * Converts a Base64 Data URL to a Blob so large PDFs/images open cleanly without browser blocks
 */
export function dataUrlToBlobUrl(dataUrl: string): string | null {
  try {
    const parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    const header = parts[0];
    const base64 = parts[1];
    const mimeMatch = header.match(/data:([^;]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export function openProofDocumentInNewTab(doc: ProofDocumentInfo): void {
  if (doc.isDataUrl) {
    const blobUrl = dataUrlToBlobUrl(doc.url);
    if (blobUrl) {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      return;
    }
  }
  window.open(doc.url, '_blank', 'noopener,noreferrer');
}

export function downloadProofDocument(doc: ProofDocumentInfo): void {
  let href = doc.downloadUrl || doc.url;
  let revokeLater = false;
  if (doc.isDataUrl) {
    const blobUrl = dataUrlToBlobUrl(doc.url);
    if (blobUrl) {
      href = blobUrl;
      revokeLater = true;
    }
  }
  const link = document.createElement('a');
  link.href = href;
  link.download = doc.name || 'proof-document';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (revokeLater) {
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }
}

export const AVAILABILITY_FILE_ACCEPT = '.pdf,application/pdf,image/*';
export const MAX_AVAILABILITY_FILE_BYTES = 15 * 1024 * 1024;

/**
 * Resolves the permit-stalled proof document for a site record (prefers dedicated stalledProofUrl/Name,
 * falling back to standard proof fields).
 */
export function getSiteStalledProofDocument(record: any): ProofDocumentInfo | null {
  return getSiteProofDocument(record);
}

export interface AvailabilityFileValidationResult {
  valid: boolean;
  kind?: 'pdf' | 'image';
  error?: string;
}

/**
 * Validates that an uploaded Availability (الإتاحة) attachment is a PDF (`application/pdf` / `.pdf`)
 * or an image (`image/*` such as PNG, JPG/JPEG, WEBP, GIF, BMP, SVG, HEIC/HEIF) within 15 MB.
 */
export function validateAvailabilityAttachmentFile(file: {
  name: string;
  type?: string;
  size?: number;
}): AvailabilityFileValidationResult {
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
      error: `صيغة الملف (${file.name}) غير مدعومة في الإتاحة. يُسمح فقط بملفات PDF والصور (PNG, JPG, WEBP).`,
    };
  }

  if (size > MAX_AVAILABILITY_FILE_BYTES) {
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

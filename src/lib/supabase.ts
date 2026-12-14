import { createClient } from '@supabase/supabase-js';
import { validateStalledProofFile } from '../utils/stalledProofValidation';

export const DEFAULT_SUPABASE_TIMEOUT_MS = 12_000;

/**
 * Fetch wrapper enforcing a strict AbortController timeout so hanging network/Supabase
 * sockets fail fast instead of leaving UI spinners stuck indefinitely.
 */
export function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_SUPABASE_TIMEOUT_MS
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  });
}

const PRIMARY_SUPABASE_URL = 'https://srqkxzgaijcagseesvej.supabase.co';
const PRIMARY_SUPABASE_KEY = 'sb_publishable_BgNVMPzPLryjyIC6lQD13Q_gZrB3VS-';
const isRetiredHost = (u: string) => u.includes('fzdmdvg') || u.includes('ljwflhb');

// Sanitize URL in case /rest/v1 or trailing slashes are appended; guard against stale retired-project Vercel env overrides
const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').toString().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '').trim();
const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').toString().trim();
export const supabaseUrl = envUrl && !isRetiredHost(envUrl) ? envUrl : PRIMARY_SUPABASE_URL;
export const supabaseAnonKey = envUrl && !isRetiredHost(envUrl) && envKey ? envKey : PRIMARY_SUPABASE_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: (input, init) => fetchWithTimeout(input, init) },
});

// Unified active client exports (exclusive connection to srqkxzgaijcagseesvej)
export const FALLBACK_SUPABASE_URL = supabaseUrl;
export const FALLBACK_SUPABASE_KEY = supabaseAnonKey;
export const supabaseFallback = supabase;
export const supabaseClients = [supabase];

/**
 * Validates whether a string is a valid UUID
 */
export function isUUID(str?: string | null): boolean {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(str).trim());
}

/**
 * Supabase Storage Buckets
 */
export const STORAGE_BUCKETS = {
  ATTACHMENTS: 'site-attachments',
  DATASETS: 'excel-uploads',
} as const;

// Short-lived per-client storage availability cache to prevent redundant failing bucket uploads
const storageProbeCache = new WeakMap<object, { checkedAt: number; restrictedMsg?: string; emptyBuckets?: boolean }>();
const STORAGE_PROBE_TTL_MS = 60_000;

// Short-lived missing-table & quota caches to avoid hammering non-existent tables or restricted projects
const missingTableCache = new WeakMap<object, Map<string, number>>();
const MISSING_TABLE_TTL_MS = 10 * 60_000;
const clientQuotaCache = new WeakMap<object, { restrictedAt: number; message: string }>();
const QUOTA_CACHE_TTL_MS = 20_000;

export function markTableMissing(client: object, table: string): void {
  let map = missingTableCache.get(client);
  if (!map) {
    map = new Map();
    missingTableCache.set(client, map);
  }
  map.set(table, Date.now());
}

export function isTableKnownMissing(client: object, table: string): boolean {
  const map = missingTableCache.get(client);
  if (!map) return false;
  const ts = map.get(table);
  if (!ts) return false;
  if (Date.now() - ts > MISSING_TABLE_TTL_MS) {
    map.delete(table);
    return false;
  }
  return true;
}

export function isQuotaError(error: any): boolean {
  const msg = String(error?.message || error?.details || error || '').toLowerCase();
  return msg.includes('exceed_egress_quota') || msg.includes('spend caps') || msg.includes('project is restricted');
}

export function markClientQuotaRestricted(client: object, error: any): void {
  if (!isQuotaError(error)) return;
  clientQuotaCache.set(client, {
    restrictedAt: Date.now(),
    message: String(error?.message || error || 'exceed_egress_quota'),
  });
}

export function getClientQuotaRestriction(client: object): string | null {
  const entry = clientQuotaCache.get(client);
  if (!entry) return null;
  if (Date.now() - entry.restrictedAt > QUOTA_CACHE_TTL_MS) {
    clientQuotaCache.delete(client);
    return null;
  }
  return entry.message;
}

// Max raw size (bytes) for direct Base64 Data URL persistence in Supabase JSONB when Storage bucket is unavailable
// Raised to 5 MB so real scanned PDFs (e.g. 450 KB – 4.5 MB) persist cleanly in live Supabase and survive reloads
const MAX_INLINE_DATA_URL_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Compress an image File client-side before Storage/JSONB upload to minimize Storage and Egress consumption.
 */
async function compressImageForUpload(
  file: File,
  maxDim = 1280,
  quality = 0.78
): Promise<{ uploadTarget: File | Blob; contentType: string; dataUrl: string | null }> {
  if (typeof document === 'undefined' || !file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    return { uploadTarget: file, contentType: file.type || 'application/octet-stream', dataUrl: null };
  }
  try {
    const rawUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = rawUrl;
    });
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { uploadTarget: file, contentType: file.type, dataUrl: null };
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    if (blob && blob.size > 0 && blob.size < file.size) {
      return { uploadTarget: blob, contentType: 'image/jpeg', dataUrl };
    }
    return { uploadTarget: file, contentType: file.type, dataUrl };
  } catch {
    return { uploadTarget: file, contentType: file.type || 'application/octet-stream', dataUrl: null };
  }
}

async function compressImageToDataUrl(file: File, maxDim = 1280, quality = 0.72): Promise<string | null> {
  const res = await compressImageForUpload(file, maxDim, quality);
  return res.dataUrl && res.dataUrl.length <= MAX_INLINE_DATA_URL_BYTES * 1.45 ? res.dataUrl : null;
}

export interface UploadAttachmentResult {
  success: boolean;
  url?: string;
  path?: string;
  fileId?: string;
  previewUrl?: string;
  downloadUrl?: string;
  storageProvider?: 'google-drive' | 'supabase' | 'inline-data';
  fileName?: string;
  fileSize?: number;
  fileType?: string;
  metadataOnly?: boolean;
  error?: string;
}

/**
 * Waits up to `graceMs` for an in-flight upload promise without blocking site persistence.
 * Returns `null` if the upload is still in progress after `graceMs`.
 */
export async function awaitUploadWithGrace(
  promise: Promise<UploadAttachmentResult> | null | undefined,
  graceMs = 1500
): Promise<UploadAttachmentResult | null> {
  if (!promise) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch((err: any) => ({
        success: false,
        error: err?.message || 'تعذر رفع ملف المرفق.',
      })),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), graceMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      resolve(dataUrl.replace(/^data:[^;]*;base64,/, ''));
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

const MAX_JSON_UPLOAD_BYTES = 3.2 * 1024 * 1024;

export async function uploadDocumentToGoogleDrive(
  file: File,
  folder = 'documents',
  endpoint = '/api/drive/upload'
): Promise<UploadAttachmentResult> {
  try {
    let uploadTarget: Blob = file;
    let effectiveMime = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : 'application/octet-stream');

    // Keep oversized camera photos safely under Vercel & Apps Script JSON payload limits
    if (effectiveMime.startsWith('image/') && file.size > MAX_JSON_UPLOAD_BYTES) {
      const compressed = await compressImageForUpload(file, 1600, 0.82);
      if (compressed.uploadTarget && compressed.uploadTarget.size < file.size) {
        uploadTarget = compressed.uploadTarget;
        effectiveMime = compressed.contentType || effectiveMime;
      }
    }

    const useJsonEnvelope = uploadTarget.size <= MAX_JSON_UPLOAD_BYTES;
    const headers: Record<string, string> = {
      'X-File-Name': encodeURIComponent(file.name),
      'X-Mime-Type': effectiveMime,
      'X-Drive-Folder-Label': folder,
    };
    let body: BodyInit;
    if (useJsonEnvelope) {
      headers['Content-Type'] = 'application/json';
      const base64 = await blobToBase64(uploadTarget);
      body = JSON.stringify({
        fileName: file.name,
        mimeType: effectiveMime,
        base64,
      });
    } else {
      headers['Content-Type'] = effectiveMime;
      body = uploadTarget;
    }

    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers,
        body,
      },
      30_000
    );

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success || !payload?.fileId) {
      return {
        success: false,
        fileName: file.name,
        fileSize: file.size,
        fileType: effectiveMime,
        error:
          payload?.error ||
          `تعذر رفع الملف (${file.name}) إلى Google Drive (HTTP ${response.status}).`,
      };
    }

    const webViewLink =
      payload.webViewLink || `https://drive.google.com/file/d/${payload.fileId}/view?usp=drivesdk`;

    return {
      success: true,
      url: webViewLink,
      path: String(payload.fileId),
      fileId: String(payload.fileId),
      previewUrl:
        payload.previewUrl || `https://drive.google.com/file/d/${payload.fileId}/preview`,
      downloadUrl:
        payload.downloadUrl || `https://drive.google.com/uc?export=download&id=${payload.fileId}`,
      storageProvider: 'google-drive',
      fileName: file.name,
      fileSize: uploadTarget.size,
      fileType: payload.mimeType || effectiveMime,
    };
  } catch (err: any) {
    return {
      success: false,
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type || 'application/octet-stream',
      error: err?.message || `تعذر الاتصال بخدمة رفع Google Drive للملف (${file.name}).`,
    };
  }
}

export async function uploadPdfToGoogleDrive(
  file: File,
  folder = 'documents',
  endpoint = '/api/drive/upload'
): Promise<UploadAttachmentResult> {
  return uploadDocumentToGoogleDrive(file, folder, endpoint);
}

/**
 * Validates and uploads a mandatory permit-stalled proof file (PDF or Image) directly
 * through /api/drive/upload (Google Apps Script Web App bridge).
 */
export async function uploadStalledProofAttachment(
  file: File,
  folder = 'documents',
  endpoint = '/api/drive/upload'
): Promise<UploadAttachmentResult> {
  const validation = validateStalledProofFile(file);
  if (!validation.valid) {
    return {
      success: false,
      fileName: file?.name,
      fileSize: file?.size,
      fileType: file?.type,
      error: validation.error,
    };
  }
  return uploadDocumentToGoogleDrive(file, folder, endpoint);
}

/**
 * Upload a document or image:
 * - PDFs upload directly to Google Drive (/api/drive/upload) with link-reader permissions,
 *   returning `webViewLink` & `fileId` to save in Supabase (never storing the PDF binary in Supabase Storage).
 * - Other attachments (e.g. images) upload to Supabase Storage with client-side image compression
 *   and resilient size-safe fallback.
 */
export async function uploadAttachment(
  file: File,
  folder = 'documents',
  bucket: string = STORAGE_BUCKETS.ATTACHMENTS
): Promise<{
  success: boolean;
  url?: string;
  path?: string;
  fileId?: string;
  previewUrl?: string;
  downloadUrl?: string;
  storageProvider?: 'google-drive' | 'supabase' | 'inline-data';
  fileName?: string;
  fileSize?: number;
  fileType?: string;
  metadataOnly?: boolean;
  error?: string;
}> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    return uploadPdfToGoogleDrive(file, folder);
  }
  // Compress images client-side BEFORE Storage upload to preserve free Storage/Egress quota
  const prepared = await compressImageForUpload(file, 1280, 0.78);
  const effectiveSize = prepared.uploadTarget.size || file.size;
  const effectiveType = prepared.contentType || file.type;
  const timestamp = Date.now();
  const baseSanitized = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const sanitizedName =
    effectiveType === 'image/jpeg' && !/\.jpe?g$/i.test(baseSanitized)
      ? `${baseSanitized.replace(/\.[^.]+$/, '')}.jpg`
      : baseSanitized;
  const filePath = `${folder}/${timestamp}_${sanitizedName}`;

  // 1. Attempt upload to Supabase Storage across deduplicated candidate buckets
  const candidateBuckets = Array.from(new Set([bucket, 'site-attachments', 'documents', 'attachments', 'public']));
  let lastStorageError = '';
  for (const client of supabaseClients) {
    const cached = storageProbeCache.get(client);
    const now = Date.now();
    if (cached && now - cached.checkedAt < STORAGE_PROBE_TTL_MS) {
      if (cached.restrictedMsg) {
        if (!lastStorageError) lastStorageError = cached.restrictedMsg;
        continue;
      }
      if (cached.emptyBuckets) {
        if (!lastStorageError) lastStorageError = 'Bucket not found';
        continue;
      }
    }

    for (const b of candidateBuckets) {
      try {
        const uploadPromise = client.storage
          .from(b)
          .upload(filePath, prepared.uploadTarget, {
            contentType: effectiveType,
            cacheControl: '31536000',
            upsert: true,
          });
        const timeoutPromise = new Promise<{ data: null; error: Error }>((resolve) =>
          setTimeout(() => resolve({ data: null, error: new Error('storage upload timeout') }), 4000)
        );
        const { data, error } = await Promise.race([uploadPromise, timeoutPromise]);

        if (!error && data) {
          storageProbeCache.delete(client);
          const { data: publicData } = client.storage.from(b).getPublicUrl(data.path);
          return {
            success: true,
            url: publicData?.publicUrl || '',
            path: data.path,
            fileName: file.name,
            fileSize: effectiveSize,
            fileType: effectiveType,
          };
        }
        if (error) {
          const errMsg = error.message || String(error);
          if (!lastStorageError || errMsg.toLowerCase().includes('exceed_egress_quota')) {
            lastStorageError = errMsg;
          }
          const lowerErr = errMsg.toLowerCase();
          if (lowerErr.includes('exceed_egress_quota') || lowerErr.includes('restricted') || lowerErr.includes('spend caps')) {
            storageProbeCache.set(client, { checkedAt: Date.now(), restrictedMsg: errMsg });
            break;
          }
          if (lowerErr.includes('bucket not found')) {
            // Probe listBuckets once; if empty, avoid trying remaining missing buckets
            try {
              const { data: buckets, error: listErr } = await client.storage.listBuckets();
              if (!listErr && Array.isArray(buckets) && buckets.length === 0) {
                storageProbeCache.set(client, { checkedAt: Date.now(), emptyBuckets: true });
                break;
              }
            } catch {
              // continue to next bucket
            }
          }
        }
      } catch (err: any) {
        lastStorageError = err?.message || String(err);
      }
    }
  }

  // 2. Durable Supabase JSONB Data-URL Fallback when Storage buckets are not yet created:
  //    - Images: compress via canvas so JSONB payload persists reliably across sessions/users
  //    - Small/medium files (<= 5 MB): inline Base64 Data URL stored cleanly in `documentUrl`
  //    - Larger files (> 5 MB) when Storage is unavailable: return explicit failure (never pretend saved)
  try {
    if (file.type.startsWith('image/')) {
      const compressed =
        (await compressImageToDataUrl(file, 1280, 0.72)) ||
        (await compressImageToDataUrl(file, 960, 0.52));
      if (compressed) {
        return {
          success: true,
          url: compressed,
          path: filePath,
          fileName: file.name,
          fileSize: file.size,
          fileType: 'image/jpeg',
        };
      }
    }

    if (file.size <= MAX_INLINE_DATA_URL_BYTES) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      return {
        success: true,
        url: dataUrl,
        path: filePath,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type,
      };
    }

    return {
      success: false,
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type,
      error: `تعذر رفع الملف (${file.name} — ${(file.size / (1024 * 1024)).toFixed(1)} MB): الحجم يتجاوز حد الحفظ المباشر (5 MB) ولا توجد حاوية Supabase Storage مفعلة${lastStorageError ? ` (${lastStorageError})` : ''}.`,
    };
  } catch (err: any) {
    return {
      success: false,
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type,
      error: err?.message || 'تعذر قراءة أو رفع ملف المرفق.',
    };
  }
}

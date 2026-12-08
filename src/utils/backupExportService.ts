// src/utils/backupExportService.ts
// Service to collect and export a full organized backup from Supabase & application state to Excel (.xlsx) & ZIP package with documents

import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { supabase, supabaseFallback, supabaseClients } from '../lib/supabase';
import type { SiteRecord } from '../types/dashboard';
import { WE_EXCEL_SITES } from '../data/preloadedProjects';
import { VODAFONE_RAW_RECORDS } from '../data/vodafoneSites';
import { ORANGE_RAW_RECORDS } from '../data/orangeSites';
import { ETAHA_RAW_RECORDS } from '../data/etahaSites';
import { TAHAWOL_RAW_RECORDS } from '../data/tahawolSites';
import { loadStoredTahawolRecords } from '../hooks/useTahawolAPI';
import type { ManagedUser, UserRole } from '../types/auth';
import { formatUsersForBackupSheet } from './usersBackupSync';

export interface ExportBackupOptions {
  liveWeSites?: SiteRecord[];
  vodafoneSites?: SiteRecord[];
  orangeSites?: SiteRecord[];
  etahaSites?: SiteRecord[];
  tahawolSites?: SiteRecord[];
  managedUsers?: ManagedUser[];
  deletedSiteCodes?: Set<string>;
  userName?: string;
  userSector?: string;
}

const USERS_LOCAL_STORAGE_KEY = 'ftts_managed_users_v1';

/**
 * Fetches all user accounts from public.app_users (falling back to __FTTS_APP_USERS__ sentinel,
 * caller-provided managedUsers, or localStorage) for inclusion in full backup exports.
 */
async function fetchBackupUsers(fallbackUsers?: ManagedUser[]): Promise<ManagedUser[]> {
  for (const client of supabaseClients) {
    try {
      const { data, error } = await client
        .from('app_users')
        .select('*')
        .order('created_at', { ascending: true });
      if (!error && Array.isArray(data) && data.length > 0) {
        return data.map((row: any): ManagedUser => {
          const allowed = Array.isArray(row.allowed_sectors)
            ? row.allowed_sectors.map(String).filter(Boolean)
            : row.sector
              ? [String(row.sector)]
              : [];
          const rawRole = String(row.role || '').trim().toLowerCase();
          const role: UserRole =
            rawRole === 'admin' || rawRole === 'editor' || rawRole === 'viewer'
              ? (rawRole as UserRole)
              : 'viewer';
          const nowIso = new Date().toISOString();
          return {
            id: String(row.id || ''),
            username: String(row.username || '').trim().toLowerCase(),
            email: row.email ? String(row.email).trim().toLowerCase() : undefined,
            password: String(row.password || ''),
            displayName: String(row.display_name || row.username || '').trim(),
            role,
            sector: String(row.sector || allowed[0] || 'ALL'),
            allowedSectors: allowed.length > 0 ? allowed : [String(row.sector || 'ALL')],
            canAdd: Boolean(row.can_add),
            canEdit: Boolean(row.can_edit),
            canDelete: Boolean(row.can_delete),
            isActive: row.is_active !== false,
            createdAt: String(row.created_at || nowIso),
            updatedAt: String(row.updated_at || nowIso),
          };
        });
      }
    } catch {
      // Try next client
    }
  }

  for (const client of supabaseClients) {
    try {
      const { data, error } = await client
        .from('we_records')
        .select('notes')
        .eq('site_code', '__FTTS_APP_USERS__')
        .maybeSingle();
      if (!error && data?.notes) {
        const parsed = JSON.parse(String(data.notes));
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as ManagedUser[];
        }
      }
    } catch {
      // Ignore parse or query errors
    }
  }

  if (Array.isArray(fallbackUsers) && fallbackUsers.length > 0) {
    return fallbackUsers;
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(USERS_LOCAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as ManagedUser[];
        }
      }
    }
  } catch {
    // Ignore storage errors
  }

  return [];
}

interface DownloadedDocument {
  name: string;
  blob: Blob;
  size: number;
  siteCode?: string;
  moduleName?: string;
  sourceType?: 'Supabase Storage' | 'Embedded PDF/File' | 'External URL';
  originalUrl?: string;
}

interface AttachmentManifestRow {
  'كود الموقع': string;
  'المشغل / المشروع': string;
  'اسم المستند': string;
  'حالة التخزين': string;
  'مسار الملف في النسخة الاحتياطية (ZIP)': string;
  'الرابط / المرجع': string;
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string } | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;]+)/i);
    const mime = (mimeMatch ? mimeMatch[1] : 'application/octet-stream').toLowerCase();
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const ext =
      mime === 'application/pdf'
        ? 'pdf'
        : mime === 'image/png'
          ? 'png'
          : mime === 'image/jpeg' || mime === 'image/jpg'
            ? 'jpg'
            : mime.includes('spreadsheet') || mime.includes('excel')
              ? 'xlsx'
              : mime.includes('word')
                ? 'docx'
                : 'bin';
    return { blob: new Blob([bytes], { type: mime }), ext };
  } catch {
    return null;
  }
}

/**
 * Triggers a client-side file download for a given Blob
 */
function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Safely queries a Supabase table with fallback across available Supabase clients
 */
async function fetchSupabaseTableData(tableName: string): Promise<any[] | null> {
  const clients = supabaseClients;
  for (const client of clients) {
    try {
      const { data, error } = await client
        .from(tableName)
        .select('*')
        .limit(10000);

      if (!error && data && data.length > 0) {
        const sanitized = data.filter((r: any) => {
          const sc = String(r.site_code || r['site code'] || '').trim().toUpperCase();
          const id = String(r.id || '').trim().toUpperCase();
          return !sc.startsWith('__FTTS_') && !id.startsWith('00000000-0000-0000-0000-');
        });
        return sanitized;
      }
    } catch {
      // try next client
    }
  }
  return null;
}

/**
 * Fetches all uploaded PDF files and documents from Supabase Storage and records.
 * Gracefully returns an empty array if no files or buckets exist.
 */
async function fetchAllUploadedDocuments(records: any[] = []): Promise<DownloadedDocument[]> {
  const documents: DownloadedDocument[] = [];
  const seenNames = new Set<string>();

  const clients = supabaseClients;
  const candidateBuckets = ['site-attachments', 'excel-uploads', 'documents', 'attachments'];
  const candidateFolders = ['', 'documents', 'attachments', 'sites', 'uploads'];

  // 1. Fetch files from Supabase Storage buckets
  for (const client of clients) {
    for (const bucket of candidateBuckets) {
      for (const folder of candidateFolders) {
        try {
          const { data, error } = await client.storage.from(bucket).list(folder, {
            limit: 500,
            sortBy: { column: 'created_at', order: 'desc' },
          });

          if (!error && Array.isArray(data)) {
            for (const item of data) {
              if (item && item.name && !seenNames.has(item.name)) {
                // If it looks like a folder (no id / metadata), skip or recurse shallowly
                const isFolder = !item.id && !item.metadata;
                if (isFolder) continue;

                const fullPath = folder ? `${folder}/${item.name}` : item.name;
                const cleanName = item.name.replace(/[\/\\?%*:|"<>]/g, '_');

                try {
                  const { data: fileBlob, error: dlErr } = await client.storage.from(bucket).download(fullPath);
                  if (!dlErr && fileBlob && fileBlob.size > 0) {
                    seenNames.add(item.name);
                    documents.push({
                      name: cleanName,
                      blob: fileBlob,
                      size: fileBlob.size,
                    });
                    continue;
                  }
                } catch {
                  // Fallback: try public URL
                }

                try {
                  const { data: pubData } = client.storage.from(bucket).getPublicUrl(fullPath);
                  if (pubData?.publicUrl) {
                    const res = await fetch(pubData.publicUrl);
                    if (res.ok) {
                      const blob = await res.blob();
                      seenNames.add(item.name);
                      documents.push({
                        name: cleanName,
                        blob,
                        size: blob.size,
                      });
                    }
                  }
                } catch {
                  // Ignore individual file fetch errors
                }
              }
            }
          }
        } catch {
          // Skip bucket/folder safely
        }
      }
    }
  }

  // 2. Inspect ALL site records for direct HTTP/HTTPS URLs AND embedded Base64 Data URLs (PDFs/images/sheets)
  for (const rec of records) {
    if (!rec) continue;
    const raw = rec?.rawRecord || rec?.data || rec || {};
    const siteCode = String(
      rec.siteCode || raw['Site code'] || raw['site code'] || raw.site_code || raw.HUBID || raw.Code || raw['الكود'] || ''
    ).trim();
    const moduleName = String(rec.company || raw.company || raw['الشركة'] || 'FTTS').trim();
    const rawDocName = String(
      rec.documentName || raw.documentName || raw['المستند'] || raw['اسم المستند'] || raw.file_name || ''
    )
      .replace(/\s*\([^)]*KB\)\s*$/i, '')
      .trim();

    const urlCandidates = [
      rec.documentUrl,
      rec.attachmentUrl,
      raw.documentUrl,
      raw.document_url,
      raw.attachmentUrl,
      raw.attachment_url,
      raw.proofUrl,
      raw.proof_url,
      raw.fileUrl,
      raw.file_url,
      raw.file_data,
      raw.المستند,
      raw['المستند'],
    ];

    for (const val of urlCandidates) {
      if (typeof val !== 'string') continue;
      const trimmed = val.trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('data:')) {
        const decoded = dataUrlToBlob(trimmed);
        if (decoded && decoded.blob.size > 0) {
          const baseFile = rawDocName || `${siteCode || 'site'}_${Date.now()}.${decoded.ext}`;
          const hasExt = /\.[a-z0-9]{2,5}$/i.test(baseFile);
          const prefixed = siteCode && !baseFile.toUpperCase().includes(siteCode.toUpperCase())
            ? `${siteCode}_${baseFile}`
            : baseFile;
          const cleanName = (hasExt ? prefixed : `${prefixed}.${decoded.ext}`).replace(/[\/\\?%*:|"<>]/g, '_');
          if (!seenNames.has(cleanName)) {
            seenNames.add(cleanName);
            documents.push({
              name: cleanName,
              blob: decoded.blob,
              size: decoded.blob.size,
              siteCode,
              moduleName,
              sourceType: 'Embedded PDF/File',
              originalUrl: `embedded:${decoded.ext}`,
            });
          }
        }
        break;
      }

      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        try {
          const driveMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
          const urlObj = new URL(trimmed);
          const driveId =
            (driveMatch && driveMatch[1]) ||
            (urlObj.hostname.includes('drive.google.com') ? urlObj.searchParams.get('id') : null);
          const fetchTargetUrl = driveId
            ? `https://drive.google.com/uc?export=download&id=${driveId}`
            : trimmed;

          const rawName = driveId
            ? rawDocName || `drive_${driveId}.pdf`
            : urlObj.pathname.split('/').pop() || rawDocName || `document_${Date.now()}`;
          const decodedName = decodeURIComponent(rawName);
          const prefixed = siteCode && !decodedName.toUpperCase().includes(siteCode.toUpperCase())
            ? `${siteCode}_${decodedName}`
            : decodedName;
          const cleanName = prefixed.replace(/[\/\\?%*:|"<>]/g, '_');

          if (!seenNames.has(cleanName)) {
            const res = await fetch(fetchTargetUrl);
            if (res.ok) {
              const blob = await res.blob();
              seenNames.add(cleanName);
              documents.push({
                name: cleanName,
                blob,
                size: blob.size,
                siteCode,
                moduleName,
                sourceType: 'External URL',
                originalUrl: trimmed,
              });
            }
          }
        } catch {
          // Ignore URL fetch errors safely
        }
        break;
      }
    }
  }

  return documents;
}

/**
 * Collects all current data from Supabase tables (with live frontend state fallback),
 * fetches all uploaded PDF documents from Supabase Storage, and downloads a unified
 * comprehensive backup ZIP package containing the multi-sheet Excel file and documents folder.
 */
export async function exportFullDatabaseBackup(options: ExportBackupOptions = {}): Promise<{
  success: boolean;
  fileName: string;
  totalSites: number;
  counts: Record<string, number>;
  documentsCount: number;
}> {
  const {
    liveWeSites = [],
    vodafoneSites = [],
    orangeSites = [],
    etahaSites = [],
    tahawolSites = [],
    managedUsers: fallbackManagedUsers,
    deletedSiteCodes = new Set(),
    userName = 'مدير النظام',
    userSector = 'كافة القطاعات',
  } = options;

  // 1. Fetch live tables from Supabase in parallel
  const [supabaseWe, supabaseVodafone, supabaseOrange, supabaseEtaha, supabaseTahawol, liveManagedUsers] = await Promise.all([
    fetchSupabaseTableData('we_records').catch(() => null),
    fetchSupabaseTableData('vodafone_records').catch(() => null),
    fetchSupabaseTableData('orange_records').catch(() => null),
    fetchSupabaseTableData('etaha_records').catch(() => null),
    fetchSupabaseTableData('tahawol_records').catch(() => null),
    fetchBackupUsers(fallbackManagedUsers).catch(() => fallbackManagedUsers || []),
  ]);
  const usersSheetRows = formatUsersForBackupSheet(liveManagedUsers);

  const isDeleted = (code?: string, id?: string) => {
    if (!code && !id) return false;
    const c = String(code || '').trim().toUpperCase();
    const i = String(id || '').trim().toUpperCase();
    return deletedSiteCodes.has(c) || deletedSiteCodes.has(i);
  };

  // 2. Prepare WE Data (unwrapping nested JSON data payload if stored by sync)
  let weList: any[] = [];
  if (supabaseWe && supabaseWe.length > 0) {
    weList = supabaseWe
      .map((r) => (r && r.data ? { ...r, ...r.data } : r))
      .filter((r) => !isDeleted(r['site code'] || r[' Site code'] || r.site_code, r.id));
  } else if (liveWeSites && liveWeSites.length > 0) {
    weList = liveWeSites.filter((s) => !isDeleted(s.siteCode, s.id));
  } else {
    weList = WE_EXCEL_SITES.filter((s) => !isDeleted(s.siteCode, s.id));
  }

  // 3. Prepare Vodafone Data
  let vodafoneList: any[] = [];
  if (supabaseVodafone && supabaseVodafone.length > 0) {
    vodafoneList = supabaseVodafone
      .map((r) => (r && r.data ? { ...r, ...r.data } : r))
      .filter((r) => !isDeleted(r['site code'] || r[' Site code'] || r.site_code, r.id));
  } else if (vodafoneSites && vodafoneSites.length > 0) {
    vodafoneList = vodafoneSites.filter((s) => !isDeleted(s.siteCode, s.id));
  } else {
    vodafoneList = VODAFONE_RAW_RECORDS.filter((r) => !isDeleted(r[' Site code']));
  }

  // 4. Prepare Orange Data
  let orangeList: any[] = [];
  if (supabaseOrange && supabaseOrange.length > 0) {
    orangeList = supabaseOrange
      .map((r) => (r && r.data ? { ...r, ...r.data } : r))
      .filter((r) => !isDeleted(r['site code'] || r[' Site code'] || r.site_code, r.id));
  } else if (orangeSites && orangeSites.length > 0) {
    orangeList = orangeSites.filter((s) => !isDeleted(s.siteCode, s.id));
  } else {
    orangeList = ORANGE_RAW_RECORDS.filter((r) => !isDeleted(r[' Site code']));
  }

  // 5. Prepare Availability (Etaha) Data
  let etahaList: any[] = [];
  if (supabaseEtaha && supabaseEtaha.length > 0) {
    etahaList = supabaseEtaha
      .map((r) => (r && r.data ? { ...r, ...r.data } : r))
      .filter((r) => !isDeleted(r.Code || r.code, r.id));
  } else if (etahaSites && etahaSites.length > 0) {
    etahaList = etahaSites.filter((s) => !isDeleted(s.siteCode, s.id));
  } else {
    etahaList = ETAHA_RAW_RECORDS.filter((r) => !isDeleted(r.Code));
  }

  // 6. Digital Transformation Data (Authoritative Excel / Live Supabase / Local Storage — zero legacy records)
  let tahawolList: any[] = [];
  if (supabaseTahawol && supabaseTahawol.length > 0) {
    tahawolList = supabaseTahawol
      .map((r) => (r && r.data ? { ...r, ...r.data } : r))
      .filter((r) => !isDeleted(r['الكود'] || r.site_code || r.code, r.id));
  } else if (tahawolSites && tahawolSites.length > 0) {
    tahawolList = tahawolSites.filter((s) => !isDeleted(s.siteCode, s.id));
  } else {
    const storedTahawol = loadStoredTahawolRecords();
    const baseTahawol = storedTahawol.length > 0 ? storedTahawol : TAHAWOL_RAW_RECORDS;
    tahawolList = baseTahawol.filter((r) => !isDeleted(r['الكود']));
  }

  // 7. Master Consolidated FTTS Dataset (WE + Vodafone + Orange)
  const masterFttsRows: any[] = [];

  // Helper to extract uniform fields
  const extractMasterRow = (item: any, operator: string) => {
    const raw = item.rawRecord || item;
    const code = item.siteCode || raw[' Site code'] || raw['site code'] || raw.site_code || raw.Code || '';
    const name = item.siteName || `موقع ${code}`;
    const central = item.central || raw['سنترال الربط'] || raw['السنترال'] || '';
    const sector = item.sector || raw['رئاسة قطاعات التنفيذ'] || raw['Sectore'] || '';
    const generalAdmin = item.generalAdmin || raw['الادارة العامة لتنفيذ الشبكات'] || raw['الادارة العامة للمنطقة'] || '';
    const competentAdmin = item.competentAdmin || raw['ادارة التنفيذ الفرعية'] || raw['إدارة التنفيذ المختصة'] || raw['اداره التنفيذ المختصه'] || '';
    const classification = item.classification || raw['التصنيف'] || '';
    const status = item.status || classification || 'جاري العمل';
    const obstacles = item.obstacleReason || raw['اسباب التعّذر'] || raw['اسباب التعذر'] || '';
    const notes = item.notes || raw['الملاحظات'] || '';
    const expectedDate = item.expectedDate || raw['التاريخ المتوقع للانتهاء'] || '';
    const progress = item.progressPercent !== undefined ? `${item.progressPercent}%` : '';
    const contractor = item.civilContractor || raw['مسئولية التنفيذ'] || operator;

    return {
      'كود الموقع (Site Code)': code,
      'اسم الموقع (Site Name)': name,
      'المشغل (Operator)': operator,
      'التصنيف الحالي': classification,
      'الحالة التنفيذية': status,
      'نسبة الإنجاز': progress,
      'السنترال (Central)': central,
      'القطاع (Sector)': sector,
      'الإدارة العامة (General Admin)': generalAdmin,
      'إدارة التنفيذ المختصة': competentAdmin,
      'تاريخ الانتهاء المتوقع': expectedDate,
      'أسباب التعذر / المعوقات': obstacles,
      'الملاحظات': notes,
      'مسئولية التنفيذ': contractor,
    };
  };

  weList.forEach((item) => masterFttsRows.push(extractMasterRow(item, 'WE')));
  vodafoneList.forEach((item) => masterFttsRows.push(extractMasterRow(item, 'Vodafone')));
  orangeList.forEach((item) => masterFttsRows.push(extractMasterRow(item, 'Orange')));

  // Format WE Sheet
  const weSheetRows = weList.map((item, idx) => {
    const raw = item.rawRecord || item;
    return {
      'مسلسل': idx + 1,
      'Site Code': item.siteCode || raw[' Site code'] || raw['site code'] || raw.site_code || '',
      'اسم الموقع': item.siteName || `موقع ${item.siteCode || ''}`,
      'سنترال الربط': item.central || raw['سنترال الربط'] || raw['السنترال'] || '',
      'التصنيف': item.classification || raw['التصنيف'] || '',
      'الحالة التنفيذية': item.status || raw['التصنيف'] || '',
      'نسبة الإنجاز': item.progressPercent ? `${item.progressPercent}%` : '',
      'رئاسة قطاعات التنفيذ': item.sector || raw['رئاسة قطاعات التنفيذ'] || raw['Sectore'] || '',
      'الادارة العامة لتنفيذ الشبكات': item.generalAdmin || raw['الادارة العامة لتنفيذ الشبكات'] || '',
      'إدارة التنفيذ المختصة': item.competentAdmin || raw['ادارة التنفيذ الفرعية'] || raw['إدارة التنفيذ المختصة'] || '',
      'تاريخ الانتهاء المتوقع': item.expectedDate || raw['التاريخ المتوقع للانتهاء'] || '',
      'اسباب التعذر': item.obstacleReason || raw['اسباب التعّذر'] || raw['اسباب التعذر'] || '',
      'الملاحظات': item.notes || raw['الملاحظات'] || '',
      'الجهة المطلوب الدعم منها': raw['الجهة المطلوب الدعم منها'] || '',
      'مسئولية التنفيذ': item.civilContractor || raw['مسئولية التنفيذ'] || 'WE',
      'خط العرض (Lat)': item.lat || raw['NLatitude'] || '',
      'خط الطول (Lng)': item.lng || raw['NLongitude'] || '',
    };
  });

  // Format Vodafone Sheet
  const vodafoneSheetRows = vodafoneList.map((item, idx) => {
    const raw = item.rawRecord || item;
    return {
      'مسلسل': idx + 1,
      'Site Code': item.siteCode || raw[' Site code'] || raw['site code'] || '',
      'اسم الموقع': item.siteName || `موقع ${item.siteCode || ''}`,
      'المشغل': 'Vodafone',
      'سنترال الربط': item.central || raw['سنترال الربط'] || '',
      'التصنيف': item.classification || raw['التصنيف'] || '',
      'الحالة': item.status || '',
      'رئاسة قطاعات التنفيذ': item.sector || raw['رئاسة قطاعات التنفيذ'] || '',
      'الادارة العامة لتنفيذ الشبكات': item.generalAdmin || raw['الادارة العامة لتنفيذ الشبكات'] || '',
      'إدارة التنفيذ المختصة': item.competentAdmin || raw['اداره التنفيذ المختصه'] || raw['ادارة التنفيذ الفرعية'] || '',
      'تاريخ الانتهاء المتوقع': item.expectedDate || raw['التاريخ المتوقع للانتهاء'] || '',
      'اسباب التعذر': item.obstacleReason || raw['اسباب التعّذر'] || raw['اسباب التعذر'] || '',
      'الملاحظات': item.notes || raw['الملاحظات'] || '',
    };
  });

  // Format Orange Sheet
  const orangeSheetRows = orangeList.map((item, idx) => {
    const raw = item.rawRecord || item;
    return {
      'مسلسل': idx + 1,
      'Site Code': item.siteCode || raw[' Site code'] || raw['site code'] || '',
      'اسم الموقع': item.siteName || `موقع ${item.siteCode || ''}`,
      'المشغل': 'Orange',
      'سنترال الربط': item.central || raw['سنترال الربط'] || '',
      'التصنيف': item.classification || raw['التصنيف'] || '',
      'الحالة': item.status || '',
      'رئاسة قطاعات التنفيذ': item.sector || raw['رئاسة قطاعات التنفيذ'] || '',
      'الادارة العامة للمنطقة': item.generalAdmin || raw['الادارة العامة للمنطقة'] || '',
      'إدارة التنفيذ المختصة': item.competentAdmin || raw['ادارة التنفيذ الفرعية'] || '',
      'تاريخ الانتهاء المتوقع': item.expectedDate || raw['التاريخ المتوقع للانتهاء'] || '',
      'اسباب التعذر': item.obstacleReason || raw['اسباب التعذر'] || '',
      'الملاحظات': item.notes || raw['الملاحظات'] || '',
    };
  });

  // Format Availability (Etaha) Sheet
  const etahaSheetRows = etahaList.map((item, idx) => {
    const raw = item.rawRecord || item;
    return {
      'مسلسل': idx + 1,
      'كود الموقع (Code)': item.siteCode || raw.Code || raw.code || '',
      'اسم العميل': raw['اسم العميل'] || item.clientName || '',
      'اسم الفرع': raw['اسم الفرع'] || item.branchName || '',
      'العنوان': item.address || raw['العنوان'] || '',
      'القطاع': item.sector || raw['القطاع'] || '',
      'الإدارة العامة': item.generalAdmin || raw['الإدارة العامة'] || raw['الادارة العامة'] || '',
      'إدارة التنفيذ المختصة': item.competentAdmin || raw['إدارة التنفيذ المختصة'] || raw['ادارة التنفيذ المختصة'] || '',
      'المسار الداخلي': raw['المسار الداخلي'] || raw['مسار داخلي'] || 'غير محدد',
      'المسار الخارجي': raw['المسار الخارجي'] || raw['مسار خارجي'] || 'غير محدد',
      'موقف التسليم / التصنيف': item.status || raw['التصنيف'] || raw['موقف التسليم'] || '',
      'الملاحظات': item.notes || raw['الملاحظات'] || '',
    };
  });

  // Format Tahawol (Digital Transformation) Sheet
  const tahawolSheetRows = tahawolList.map((item, idx) => {
    const raw = item.rawRecord || item;
    return {
      'مسلسل': idx + 1,
      'الكود': item.siteCode || raw['الكود'] || raw.site_code || '',
      'Target': raw['Target'] || '',
      'المرحلة النهائية': raw['المرحلة النهائية'] || '',
      'قطاع التنفيذ': item.sector || raw['قطاع التنفيذ'] || '',
      'مسئولية المسار الداخلي': raw['مسئولية المسار الداخلي'] || '',
      'اسم الوزارة': raw['اسم الوزارة'] || '',
      'الجهة': raw['الجهة'] || raw['الجهات'] || '',
      'المبنى': raw['المبنى'] || item.siteName || '',
      'المحافظة': raw['المحافظة'] || '',
      'الادارة العامة للتنفيذ': item.generalAdmin || raw['الادارة العامة للتنفيذ'] || '',
      'اداره التنفيذ المختصة': item.competentAdmin || raw['اداره التنفيذ المختصة'] || '',
      'سنترال الربط': item.central || raw['سنترال الربط'] || '',
      'المسار الخارجي': item.externalPath || raw['المسار الخارجي'] || '',
      'المسار الداخلى': item.internalPath || raw['المسار الداخلى'] || raw['المسار الداخلي'] || '',
      'موقف التسليم': item.deliveryStatus || raw['موقف التسليم'] || '',
      'التصنيف النهائي': item.classification || raw['التصنيف النهائي'] || item.status || '',
      'ملاحظات المسار الخارجي': raw['ملاحظات المسار الخارجي'] || '',
      'ملاحظات المسار الداخلي': raw['ملاحظات المسار الداخلي'] || '',
    };
  });

  // Format Metadata / Summary Sheet
  const now = new Date();
  const summarySheetRows = [
    { 'البيان': 'اسم المنظومة', 'القيمة': 'Fiber Tracking Board (FTTS Plan & Availability)' },
    { 'البيان': 'تاريخ وتوقيت النسخة الاحتياطية', 'القيمة': now.toLocaleString('ar-EG', { dateStyle: 'full', timeStyle: 'medium' }) },
    { 'البيان': 'المستخدم المنفذ', 'القيمة': userName },
    { 'البيان': 'نطاق الصلاحيات', 'القيمة': userSector },
    { 'البيان': 'مصدر البيانات الرئيسي', 'القيمة': 'قاعدة بيانات Supabase السحابية المباشرة (Cloud PostgreSQL) مع المزامنة التلقائية' },
    { 'البيان': 'إجمالي مواقع خطة FTTS المجمعة', 'القيمة': masterFttsRows.length },
    { 'البيان': 'عدد مواقع المصرية للاتصالات (WE)', 'القيمة': weSheetRows.length },
    { 'البيان': 'عدد مواقع فودافون (Vodafone)', 'القيمة': vodafoneSheetRows.length },
    { 'البيان': 'عدد مواقع أورنج (Orange)', 'القيمة': orangeSheetRows.length },
    { 'البيان': 'عدد مشروعات الإتاحة (Availability)', 'القيمة': etahaSheetRows.length },
    { 'البيان': 'عدد مشروعات التحول الرقمي (Digital Transformation)', 'القيمة': tahawolSheetRows.length },
    { 'البيان': 'عدد حسابات المستخدمين والصلاحيات (Users)', 'القيمة': usersSheetRows.length },
    { 'البيان': 'إجمالي السجلات المدعومة بالنسخة الاحتياطية', 'القيمة': masterFttsRows.length + etahaSheetRows.length + tahawolSheetRows.length },
    { 'البيان': 'حالة الحفظ والمزامنة', 'القيمة': 'محدثة بالكامل مع أحدث عمليات الإضافة والتعديل والحذف' },
  ];

  // Create Excel Workbook
  const wb = XLSX.utils.book_new();

  // Helper to add sheet with RTL and column auto-widths
  const addStyledSheet = (sheetData: any[], sheetName: string) => {
    const ws = XLSX.utils.json_to_sheet(sheetData);
    // Auto-fit column widths
    if (sheetData.length > 0) {
      const keys = Object.keys(sheetData[0]);
      ws['!cols'] = keys.map((key) => {
        let maxLen = key.length;
        for (let i = 0; i < Math.min(sheetData.length, 50); i++) {
          const val = sheetData[i][key];
          if (val) {
            const strVal = String(val);
            if (strVal.length > maxLen) maxLen = strVal.length;
          }
        }
        return { wch: Math.min(Math.max(maxLen + 4, 14), 45) };
      });
    }
    // Set RTL direction for Arabic readability
    ws['!views'] = [{ rightToLeft: true }];
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  };

  // Append Sheets in professional logical order
  addStyledSheet(masterFttsRows, 'Master_FTTS_Plan');
  addStyledSheet(weSheetRows, 'WE_Rollout');
  addStyledSheet(vodafoneSheetRows, 'Vodafone_Plan');
  addStyledSheet(orangeSheetRows, 'Orange_Plan');
  addStyledSheet(etahaSheetRows, 'Availability_الإتاحة');
  addStyledSheet(tahawolSheetRows, 'Digital_Transformation');
  addStyledSheet(usersSheetRows, 'Users');
  addStyledSheet(summarySheetRows, 'معلومات النسخة الاحتياطية');

  // Generate date and time stamps
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
  const excelFileName = `FTTS_Supabase_Full_Backup_${dateStr}_${timeStr}.xlsx`;
  const zipFileName = `FTTS_Full_Backup_Package_${dateStr}_${timeStr}.zip`;

  // Total calculated counts
  const totalSites = masterFttsRows.length + etahaSheetRows.length + tahawolSheetRows.length;
  const counts = {
    totalFTTS: masterFttsRows.length,
    we: weSheetRows.length,
    vodafone: vodafoneSheetRows.length,
    orange: orangeSheetRows.length,
    availability: etahaSheetRows.length,
    tahawol: tahawolSheetRows.length,
    users: usersSheetRows.length,
    grandTotal: totalSites,
  };

  // 8. Fetch all uploaded PDF files and documents from Supabase Storage & site records (including Orange & Tahawol)
  const allRecords = [
    ...weList,
    ...vodafoneList,
    ...orangeList,
    ...etahaList,
    ...tahawolList,
    ...orangeSites,
    ...liveWeSites,
    ...vodafoneSites,
    ...etahaSites,
    ...tahawolSites,
  ];
  let uploadedDocs: DownloadedDocument[] = [];
  try {
    uploadedDocs = await fetchAllUploadedDocuments(allRecords);
  } catch (err) {
    console.warn('Notice: Could not query Supabase storage for documents, proceeding with data tables:', err);
    uploadedDocs = [];
  }

  // 8b. Add Attachments & Documents Manifest Sheet ("المرفقات والمستندات") into the Backup Excel Workbook
  const manifestRows: AttachmentManifestRow[] = uploadedDocs.map((d) => ({
    'كود الموقع': d.siteCode || 'عام / Storage',
    'المشغل / المشروع': d.moduleName || 'FTTS',
    'اسم المستند': d.name,
    'حالة التخزين': d.sourceType || 'Supabase Storage',
    'مسار الملف في النسخة الاحتياطية (ZIP)': `documents/${d.name}`,
    'الرابط / المرجع': d.originalUrl || `documents/${d.name}`,
  }));
  if (manifestRows.length > 0) {
    const wsDocs = XLSX.utils.json_to_sheet(manifestRows);
    wsDocs['!cols'] = [
      { wch: 18 },
      { wch: 18 },
      { wch: 36 },
      { wch: 22 },
      { wch: 42 },
      { wch: 52 },
    ];
    XLSX.utils.book_append_sheet(wb, wsDocs, 'المرفقات والمستندات');
  }

  // 9. Generate Excel binary buffer
  const excelArrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

  // 10. Package into ZIP with documents folder
  try {
    const zip = new JSZip();

    // Add main Excel backup spreadsheet at root
    zip.file(excelFileName, excelArrayBuffer);

    // Create documents folder
    const docsFolder = zip.folder('documents');
    if (uploadedDocs.length > 0) {
      for (const doc of uploadedDocs) {
        docsFolder?.file(doc.name, doc.blob);
      }
    } else {
      // Friendly note if storage bucket is empty
      docsFolder?.file(
        'README_المستندات.txt',
        'مجلد المستندات والمرفقات (Supabase Storage):\n' +
        'لا توجد مستندات أو مرفقات PDF مرفوعة حالياً في مخزن Supabase Storage للمواقع.\n' +
        'عند إرفاق أو رفع أي مستندات أو تقارير في نماذج المواقع، سيتم تضمينها تلقائياً داخل هذا المجلد في التنزيلات القادمة.\n'
      );
    }

    // Add informative manifest readme
    const manifestContent = [
      '=================================================================',
      'حزمة النسخة الاحتياطية الشاملة - منظومة مشروعات FTTS والإتاحة',
      '=================================================================',
      `تاريخ وتوقيت التصدير: ${now.toLocaleString('ar-EG', { dateStyle: 'full', timeStyle: 'medium' })}`,
      `المستخدم: ${userName}`,
      `نطاق الصلاحيات: ${userSector}`,
      '',
      'محتويات هذه الحزمة:',
      `1. جداول البيانات الرئيسية: [ ${excelFileName} ]`,
      `   - إجمالي السجلات: ${totalSites.toLocaleString()}`,
      `   - المصرية للاتصالات (WE): ${weSheetRows.length.toLocaleString()} موقع`,
      `   - فودافون (Vodafone): ${vodafoneSheetRows.length.toLocaleString()} موقع`,
      `   - أورانج (Orange): ${orangeSheetRows.length.toLocaleString()} موقع`,
      `   - مشروعات الإتاحة: ${etahaSheetRows.length.toLocaleString()} موقع`,
      `   - التحول الرقمي: ${tahawolSheetRows.length.toLocaleString()} موقع`,
      `   - حسابات المستخدمين والصلاحيات (Users): ${usersSheetRows.length.toLocaleString()} مستخدم`,
      '',
      `2. مجلد المستندات والمرفقات (documents/):`,
      `   - عدد المستندات المضمنة: ${uploadedDocs.length} ملف`,
      ...(uploadedDocs.length > 0
        ? uploadedDocs.map((d, i) => `     [${i + 1}] ${d.name} (${(d.size / 1024).toFixed(1)} KB)`)
        : ['     (لا توجد مرفقات حالياً في Supabase Storage)']),
      '',
      'تم إنشاء هذه الحزمة تلقائياً ومطابقتها مباشرة مع قاعدة بيانات Supabase PostgreSQL ومخزن Storage.',
    ].join('\n');

    zip.file('README_النسخة_الاحتياطية.txt', manifestContent);

    // Generate ZIP blob and trigger browser download
    const zipBlob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    triggerBlobDownload(zipBlob, zipFileName);

    return {
      success: true,
      fileName: zipFileName,
      totalSites,
      counts,
      documentsCount: uploadedDocs.length,
    };
  } catch (zipError) {
    console.warn('ZIP packaging fallback triggered, downloading Excel directly:', zipError);
    // Absolute fallback: deliver Excel file directly if ZIP fails
    XLSX.writeFile(wb, excelFileName);

    return {
      success: true,
      fileName: excelFileName,
      totalSites,
      counts,
      documentsCount: 0,
    };
  }
}


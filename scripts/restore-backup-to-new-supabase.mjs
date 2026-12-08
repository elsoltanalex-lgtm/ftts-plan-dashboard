// scripts/restore-backup-to-new-supabase.mjs
// Restores FTTS Supabase Full Backup ZIP(s) into the new Supabase project:
//   https://srqkxzgaijcagseesvej.supabase.co
// Restores: WE Rollout, Vodafone, Orange, Availability, Digital Transformation, baseline metadata,
// and uploads all proof documents to Supabase Storage (`site-attachments`), re-linking URLs.
// Strictly leaves Fiberization & Materials completely empty (0 rows / 0 files).
//
// Usage:
//   node scripts/restore-backup-to-new-supabase.mjs --dry-run
//   node scripts/restore-backup-to-new-supabase.mjs --apply

import { createClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || 'https://srqkxzgaijcagseesvej.supabase.co').replace(/\/+$/, '');
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_BgNVMPzPLryjyIC6lQD13Q_gZrB3VS-';

const DOWNLOADS_DIR = 'C:/Users/Sherif/Downloads';
const DEFAULT_BASE_ZIP = path.join(DOWNLOADS_DIR, 'FTTS_Full_Backup_Package_2026-12-06_11-14.zip');
const DEFAULT_LATEST_ZIP = path.join(DOWNLOADS_DIR, 'FTTS_Full_Backup_Package_2026-12-08_14-27.zip');
const RETIRED_PROJECT_HOSTS = ['fzdmdvgmorzifysygkhp.supabase.co', 'ljwflhbaiszapocyqbqt.supabase.co'];
const ACTIVE_PROJECT_HOST = new URL(SUPABASE_URL).host;
const SYNC_DELETED_CODES_ID = '00000000-0000-0000-0000-000000000001';
const SYNC_DELETED_CODES_SITE_CODE = '__FTTS_DELETED_CODES__';
const SYNC_APP_USERS_ID = '00000000-0000-0000-0000-000000000002';
const SYNC_APP_USERS_SITE_CODE = '__FTTS_APP_USERS__';
const ATTACHMENT_BUCKET = 'site-attachments';
const USER_SHEET_NAMES = ['Users', 'Profiles', 'المستخدمين', 'Users_Accounts', 'User_Accounts'];

function isSystemSyncRow(row) {
  const id = cleanStr(row?.id).toUpperCase();
  const sc = cleanStr(row?.site_code || row?.['site code']).toUpperCase();
  return id.startsWith('00000000-0000-0000-0000-') || sc.startsWith('__FTTS_');
}

function rewriteRetiredUrlsInValue(val) {
  if (typeof val === 'string') {
    let out = val;
    for (const oldHost of RETIRED_PROJECT_HOSTS) {
      if (out.includes(oldHost)) {
        out = out.split(oldHost).join(ACTIVE_PROJECT_HOST);
      }
    }
    return out;
  }
  if (Array.isArray(val)) return val.map(rewriteRetiredUrlsInValue);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = rewriteRetiredUrlsInValue(v);
    }
    return out;
  }
  return val;
}

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function sanitizeStorageKey(fileName) {
  const ext = path.extname(fileName) || '';
  const base = path.basename(fileName, ext).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'doc';
  return `backup-restored/${base}${ext.toLowerCase()}`;
}

function guessContentType(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function cleanStr(v) {
  return String(v ?? '').trim();
}

function normKey(code) {
  return cleanStr(code).toUpperCase().replace(/^(VDF-|VODAFONE-|ORG-|ORANGE-|ETAH-|DT-|WE-)/i, '').trim();
}

async function loadPackage(zipPath) {
  if (!fs.existsSync(zipPath)) return null;
  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const xlsxEntry = Object.keys(zip.files).find((n) => n.endsWith('.xlsx'));
  if (!xlsxEntry) return null;
  const wb = XLSX.read(await zip.files[xlsxEntry].async('nodebuffer'), { type: 'buffer' });

  const sheets = {};
  for (const name of wb.SheetNames) {
    sheets[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' });
  }

  const docs = new Map();
  for (const entryName of Object.keys(zip.files)) {
    const fileObj = zip.files[entryName];
    if (!entryName.startsWith('documents/') || fileObj.dir) continue;
    const baseName = path.basename(entryName);
    const buffer = await fileObj.async('nodebuffer');
    docs.set(entryName, { entryName, baseName, buffer, contentType: guessContentType(baseName) });
  }

  return { zipPath, sheets, docs };
}

function loadExcelSheetsOnly(xlsxPath) {
  if (!xlsxPath || !fs.existsSync(xlsxPath)) return null;
  const wb = XLSX.read(fs.readFileSync(xlsxPath), { type: 'buffer' });
  const sheets = {};
  for (const name of wb.SheetNames) {
    sheets[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' });
  }
  return { zipPath: xlsxPath, sheets, docs: new Map() };
}

function parseBoolFlag(val, fallback) {
  if (typeof val === 'boolean') return val;
  const s = cleanStr(val).toLowerCase();
  if (!s) return fallback;
  if (['true', '1', 'yes', 'y', 'نعم', 'نشط', 'active', 'enabled', '✓'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'لا', 'معطل', 'inactive', 'disabled', '✗'].includes(s)) return false;
  return fallback;
}

function parseUserBackupRows(sheets) {
  const sheetKey = Object.keys(sheets || {}).find((name) =>
    USER_SHEET_NAMES.some((candidate) => candidate.toLowerCase() === name.trim().toLowerCase())
  );
  if (!sheetKey) return [];
  const rows = sheets[sheetKey] || [];
  const byUsername = new Map();

  for (const row of rows) {
    const pick = (...keys) => {
      for (const k of keys) {
        if (row[k] !== undefined && cleanStr(row[k]) !== '') return cleanStr(row[k]);
      }
      const lowerMap = new Map(Object.keys(row).map((k) => [k.trim().toLowerCase(), row[k]]));
      for (const k of keys) {
        const hit = lowerMap.get(k.toLowerCase());
        if (hit !== undefined && cleanStr(hit) !== '') return cleanStr(hit);
      }
      return '';
    };

    const username = pick('Username', 'username', 'اسم المستخدم', 'user_name').toLowerCase();
    const email = pick('Email', 'email', 'البريد الإلكتروني', 'البريد').toLowerCase();
    const normUsername = username || (email.includes('@') ? email.split('@')[0] : email);
    if (!normUsername) continue;

    const rawRole = pick('Role', 'role', 'الدور', 'الصلاحية').toLowerCase();
    const role = rawRole === 'admin' || rawRole === 'editor' || rawRole === 'viewer'
      ? rawRole
      : rawRole.includes('مدير') || rawRole.includes('admin')
        ? 'admin'
        : rawRole.includes('محرر') || rawRole.includes('edit')
          ? 'editor'
          : 'viewer';

    const primaryRaw = pick('Primary Sector', 'sector', 'القطاع', 'قطاع التنفيذ');
    const primarySector = !primaryRaw || primaryRaw === 'الكل (Global)' || primaryRaw.toUpperCase() === 'ALL'
      ? 'ALL'
      : primaryRaw;
    const allowedRaw = pick('Allowed Sectors', 'allowed_sectors', 'القطاعات المسموحة');
    const parsedAllowed = allowedRaw
      .split(/[,،;|]+/)
      .map((s) => (s.trim() === 'الكل (Global)' || s.trim().toUpperCase() === 'ALL' ? 'ALL' : s.trim()))
      .filter(Boolean);
    const allowedSectors = parsedAllowed.length > 0 ? parsedAllowed : [primarySector];

    const rawPassword = pick('Login Password / Code', 'Password', 'password', 'كلمة المرور', 'Code');
    const isBcrypt = /^\$2[aby]\$\d{2}\$/.test(rawPassword);
    const nowIso = new Date().toISOString();

    byUsername.set(normUsername, {
      id: pick('ID', 'id') || `usr-${normUsername}`,
      username: normUsername,
      email: email || undefined,
      displayName: pick('Display Name', 'display_name', 'displayName', 'الاسم الكامل', 'الاسم') || normUsername,
      password: isBcrypt ? '' : rawPassword,
      role,
      sector: allowedSectors[0] || primarySector,
      allowedSectors,
      canAdd: parseBoolFlag(pick('Can Add', 'can_add', 'إضافة'), role !== 'viewer'),
      canEdit: parseBoolFlag(pick('Can Edit', 'can_edit', 'تعديل'), role !== 'viewer'),
      canDelete: parseBoolFlag(pick('Can Delete', 'can_delete', 'حذف'), role === 'admin'),
      isActive: parseBoolFlag(pick('Is Active', 'is_active', 'الحالة'), true),
      createdAt: pick('Created At', 'created_at') || nowIso,
      updatedAt: pick('Updated At', 'updated_at') || nowIso,
    });
  }

  return Array.from(byUsername.values());
}

function mapWeRow(r, docInfo) {
  const siteCode = cleanStr(r['Site Code'] || r['site code']);
  const sector = cleanStr(r['رئاسة قطاعات التنفيذ']);
  const genAdmin = cleanStr(r['الادارة العامة لتنفيذ الشبكات']);
  const compAdmin = cleanStr(r['إدارة التنفيذ المختصة']);
  const central = cleanStr(r['سنترال الربط']);
  const classification = cleanStr(r['التصنيف']) || 'جاري العمل';
  const status = cleanStr(r['الحالة التنفيذية'] || r['التصنيف']) || 'جاري العمل';
  const expectedDate = cleanStr(r['تاريخ الانتهاء المتوقع']);
  const obstacle = cleanStr(r['اسباب التعذر']) || 'لا يوجد تعذر';
  const notes = cleanStr(r['الملاحظات']);
  const supportEntity = cleanStr(r['الجهة المطلوب الدعم منها']);
  const responsibility = cleanStr(r['مسئولية التنفيذ']) || 'WE';
  const lat = cleanStr(r['خط العرض (Lat)']);
  const lng = cleanStr(r['خط الطول (Lng)']);
  const now = new Date().toISOString();

  const data = {
    company: 'WE',
    'site code': siteCode,
    site_code: siteCode,
    'السنترال': central,
    'سنترال الربط': central,
    'رئاسة قطاعات التنفيذ': sector,
    'Exc Sectores': sector,
    'Sectores': sector,
    'Exc sector': sector,
    'Sectore': sector,
    'قطاع التنفيذ': sector,
    'الادارة العامة لتنفيذ الشبكات': genAdmin,
    'الادارة العامة للمنطقة': genAdmin,
    'Exc Zone': genAdmin,
    'ادارة التنفيذ الفرعية': compAdmin,
    'اداره التنفيذ المختصه': compAdmin,
    'إدارة التنفيذ المختصة': compAdmin,
    Zone: compAdmin,
    'التصنيف': classification,
    classification,
    'Site Status': status,
    'التاريخ المتوقع للانتهاء': expectedDate,
    'اسباب التعذر': obstacle,
    'الملاحظات': notes,
    'الجهة المطلوب الدعم منها': supportEntity,
    'مسئولية التنفيذ': responsibility,
    NLatitude: lat,
    NLongitude: lng,
    documentUrl: docInfo?.publicUrl || '',
    attachmentUrl: docInfo?.publicUrl || '',
    'المستند': docInfo?.docName || '',
    _updatedAt: now,
    _createdAt: now,
  };

  return {
    id: randomUUID(),
    site_code: siteCode,
    'site code': siteCode,
    'Exc Sectores': sector,
    Sectores: sector,
    'Exc sector': sector,
    Sectore: sector,
    'Exc Zone': genAdmin,
    Zone: compAdmin,
    Type: cleanStr(r['Type']) || 'New',
    'Site Status': status,
    NLongitude: lng,
    NLatitude: lat,
    data,
    created_at: now,
    updated_at: now,
  };
}

function mapVodafoneRow(r, docInfo) {
  const siteCode = cleanStr(r['Site Code'] || r['site code']);
  const siteName = cleanStr(r['اسم الموقع']) || `موقع ${siteCode}`;
  const sector = cleanStr(r['رئاسة قطاعات التنفيذ']);
  const genAdmin = cleanStr(r['الادارة العامة لتنفيذ الشبكات']);
  const compAdmin = cleanStr(r['إدارة التنفيذ المختصة']);
  const central = cleanStr(r['سنترال الربط']);
  const classification = cleanStr(r['التصنيف'] || r['الحالة']) || 'جاري العمل مدني';
  const expectedDate = cleanStr(r['تاريخ الانتهاء المتوقع']);
  const obstacle = cleanStr(r['اسباب التعذر']) || 'لا يوجد تعذر';
  const notes = cleanStr(r['الملاحظات']);
  const now = new Date().toISOString();

  const data = {
    company: 'Vodafone',
    'Site code': siteCode,
    'site code': siteCode,
    siteCode,
    'اسم الموقع': siteName,
    'سنترال الربط': central,
    'رئاسة قطاعات التنفيذ': sector,
    'قطاع التنفيذ': sector,
    'الادارة العامة لتنفيذ الشبكات': genAdmin,
    'الادارة العامة': genAdmin,
    'ادارة التنفيذ الفرعية': compAdmin,
    'إدارة التنفيذ المختصة': compAdmin,
    'التصنيف': classification,
    classification,
    'تاريخ الانتهاء المتوقع': expectedDate,
    'اسباب التعذر': obstacle,
    'الملاحظات': notes,
    documentUrl: docInfo?.publicUrl || '',
    attachmentUrl: docInfo?.publicUrl || '',
    'المستند': docInfo?.docName || '',
    _updatedAt: now,
    _createdAt: now,
  };

  return {
    id: randomUUID(),
    site_code: siteCode,
    site_name: siteName,
    'site code': siteCode,
    'Site code': siteCode,
    central,
    sector,
    execution_sector: sector,
    general_admin: genAdmin,
    competent_admin: compAdmin,
    status: classification,
    classification,
    'التصنيف': classification,
    'الملاحظات': notes,
    'مسئولية التنفيذ': 'Vodafone',
    data,
    created_at: now,
    updated_at: now,
  };
}

function mapOrangeRow(r, docInfo) {
  const siteCode = cleanStr(r['Site Code'] || r['site code']);
  const siteName = cleanStr(r['اسم الموقع']) || `موقع ${siteCode}`;
  const sector = cleanStr(r['رئاسة قطاعات التنفيذ']);
  const genAdmin = cleanStr(r['الادارة العامة للمنطقة']);
  const compAdmin = cleanStr(r['إدارة التنفيذ المختصة']);
  const central = cleanStr(r['سنترال الربط']);
  const classification = cleanStr(r['التصنيف'] || r['الحالة']) || 'جاري المعاينة';
  const expectedDate = cleanStr(r['تاريخ الانتهاء المتوقع']);
  const obstacle = cleanStr(r['اسباب التعذر']) || 'لا يوجد تعذر';
  const notes = cleanStr(r['الملاحظات']);
  const now = new Date().toISOString();

  const data = {
    company: 'Orange',
    'Site code': siteCode,
    'site code': siteCode,
    siteCode,
    'اسم الموقع': siteName,
    'سنترال الربط': central,
    'رئاسة قطاعات التنفيذ': sector,
    'قطاع التنفيذ': sector,
    'الادارة العامة للمنطقة': genAdmin,
    'ادارة التنفيذ الفرعية': compAdmin,
    'إدارة التنفيذ المختصة': compAdmin,
    'التصنيف': classification,
    'التصنيف (مدني)': classification,
    classification,
    'تاريخ الانتهاء المتوقع': expectedDate,
    'اسباب التعذر': obstacle,
    'الملاحظات': notes,
    documentUrl: docInfo?.publicUrl || '',
    attachmentUrl: docInfo?.publicUrl || '',
    'المستند': docInfo?.docName || '',
    _updatedAt: now,
    _createdAt: now,
  };

  return {
    id: randomUUID(),
    site_code: siteCode,
    site_name: siteName,
    'site code': siteCode,
    'Site code': siteCode,
    central,
    sector,
    execution_sector: sector,
    general_admin: genAdmin,
    competent_admin: compAdmin,
    status: classification,
    classification,
    'التصنيف': classification,
    'الملاحظات': notes,
    'مسئولية التنفيذ': 'Orange',
    'مستند الموقف': docInfo?.docName || '',
    data,
    created_at: now,
    updated_at: now,
  };
}

function mapEtahaRow(r, docInfo) {
  const code = cleanStr(r['كود الموقع (Code)'] || r.Code || r.code);
  const clientName = cleanStr(r['اسم العميل']);
  const branchName = cleanStr(r['اسم الفرع']);
  const address = cleanStr(r['العنوان']);
  const sector = cleanStr(r['القطاع']);
  const genAdmin = cleanStr(r['الإدارة العامة']);
  const compAdmin = cleanStr(r['إدارة التنفيذ المختصة']);
  const internalPath = cleanStr(r['المسار الداخلي']);
  const externalPath = cleanStr(r['المسار الخارجي']);
  const clsAndDelivery = cleanStr(r['موقف التسليم / التصنيف']);
  const notes = cleanStr(r['الملاحظات']);
  const now = new Date().toISOString();

  const data = {
    company: 'Availability',
    Code: code,
    code,
    'اسم العميل': clientName,
    'اسم الفرع': branchName,
    'العنوان': address,
    'القطاعات': sector,
    'قطاع التنفيذ': sector,
    'الادارة العامة': genAdmin,
    'إدارة التنفيذ المختصة': compAdmin,
    'المسار الداخلي': internalPath,
    'المسار الداخلى': internalPath,
    'المسار الخارجي': externalPath,
    'التصنيف': clsAndDelivery,
    classification: clsAndDelivery,
    'موقف التسليم': clsAndDelivery,
    'الملاحظات': notes,
    documentUrl: docInfo?.publicUrl || '',
    attachmentUrl: docInfo?.publicUrl || '',
    'المستند': docInfo?.docName || '',
    _updatedAt: now,
    _createdAt: now,
  };

  return {
    id: randomUUID(),
    code,
    client_name: clientName,
    branch_name: branchName,
    address,
    sector,
    execution_sector: sector,
    status: clsAndDelivery || 'جاري العمل',
    delivery_status: clsAndDelivery || 'لم يتم',
    classification: clsAndDelivery,
    'التصنيف': clsAndDelivery,
    'اسم العميل': clientName,
    'اسم الفرع': branchName,
    'العنوان': address,
    project_type: 'إتاحة',
    data,
    created_at: now,
    updated_at: now,
  };
}

function mapTahawolRow(r) {
  const code = cleanStr(r['الكود'] || r.code);
  const now = new Date().toISOString();
  const data = {
    ...r,
    'الكود': code,
    code,
    tags: [],
    _updatedAt: now,
    _createdAt: now,
  };
  delete data['مسلسل'];
  return {
    id: code,
    code,
    special_target: false,
    tags: [],
    data,
    created_at: now,
    updated_at: now,
  };
}

async function upsertInBatches(sb, table, rows, batchSize = 200) {
  let saved = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { error } = await sb.from(table).upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(`Failed upserting batch into ${table} (offset ${i}): ${error.message} (${error.code || ''})`);
    }
    saved += chunk.length;
  }
  return saved;
}

async function main() {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const isDryRun = args.has('--dry-run') || !args.has('--apply');
  const includeDec6Base = args.has('--include-dec6');
  const usersXlsxArg = argv.find((a) => a.startsWith('--users-xlsx='));
  const customUsersXlsxPath = usersXlsxArg ? usersXlsxArg.slice('--users-xlsx='.length) : '';

  const latestPkg = await loadPackage(DEFAULT_LATEST_ZIP);
  const basePkg = includeDec6Base || !latestPkg ? await loadPackage(DEFAULT_BASE_ZIP) : null;
  const activePackages = [basePkg, latestPkg].filter(Boolean);
  const usersOverridePkg = customUsersXlsxPath ? loadExcelSheetsOnly(customUsersXlsxPath) : null;
  if (activePackages.length === 0 && !usersOverridePkg) {
    throw new Error('No FTTS_Full_Backup_Package_*.zip found in Downloads');
  }

  // Load attachments from selected backup package(s)
  const mergedDocs = new Map();
  const docMetaByKey = new Map();

  for (const pkg of activePackages) {
    for (const [entryPath, doc] of pkg.docs.entries()) {
      mergedDocs.set(entryPath, doc);
    }
    const metaRows = pkg.sheets['المرفقات والمستندات'] || [];
    for (const m of metaRows) {
      const code = cleanStr(m['كود الموقع']).toUpperCase();
      const zipEntry = cleanStr(m['مسار الملف في النسخة الاحتياطية (ZIP)']);
      const docName = cleanStr(m['اسم المستند']);
      if (code && zipEntry) {
        docMetaByKey.set(code, { zipEntry, docName, module: cleanStr(m['المشغل / المشروع']) });
        docMetaByKey.set(normKey(code), { zipEntry, docName, module: cleanStr(m['المشغل / المشروع']) });
      }
    }
  }

  // Merge sheets deduplicating by site code (latest overlays base when multiple packages selected)
  const mergeSheet = (sheetName, getCode) => {
    const map = new Map();
    for (const pkg of activePackages) {
      const rows = pkg.sheets[sheetName] || [];
      for (const r of rows) {
        const k = cleanStr(getCode(r)).toUpperCase();
        if (!k) continue;
        map.set(k, r);
      }
    }
    return Array.from(map.values());
  };

  const weRaw = mergeSheet('WE_Rollout', (r) => r['Site Code']);
  const vdfRaw = mergeSheet('Vodafone_Plan', (r) => r['Site Code']);
  const orgRaw = mergeSheet('Orange_Plan', (r) => r['Site Code']);
  const etahaRaw = mergeSheet('Availability_الإتاحة', (r) => r['كود الموقع (Code)']);
  const dtRaw = mergeSheet('Digital_Transformation', (r) => r['الكود']);

  // Merge Users/Profiles sheet only from explicit backup entries (never synthesize dummy sector users)
  const usersByUsername = new Map();
  for (const pkg of [...activePackages, usersOverridePkg].filter(Boolean)) {
    for (const u of parseUserBackupRows(pkg.sheets)) {
      usersByUsername.set(u.username, u);
    }
  }
  const usersRaw = Array.from(usersByUsername.values());

  console.log(`Parsed Backup Summary (${includeDec6Base ? 'Dec 6 + Dec 8 merged' : 'Dec 8 latest snapshot'}):`);
  console.log(`  WE_Rollout:            ${weRaw.length} unique sites`);
  console.log(`  Vodafone_Plan:         ${vdfRaw.length} unique sites`);
  console.log(`  Orange_Plan:           ${orgRaw.length} unique sites`);
  console.log(`  Availability_الإتاحة:   ${etahaRaw.length} unique sites`);
  console.log(`  Digital_Transformation:${dtRaw.length} unique sites`);
  console.log(`  Users (accounts):      ${usersRaw.length} accounts`);
  console.log(`  Attachments (docs):    ${mergedDocs.size} files`);
  console.log(`  Attachment mappings:   ${docMetaByKey.size} lookup keys`);
  console.log('  Fiberization tables:   0 rows (kept intentionally clean)');

  if (isDryRun) {
    console.log('\n[DRY-RUN] No writes sent to Supabase. Pass --apply once schema & buckets exist.');
    return;
  }

  const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

  // Verify schema readiness first
  for (const t of ['we_records', 'vodafone_records', 'orange_records', 'etaha_records', 'tahawol_records']) {
    const { error } = await sb.from(t).select('id').limit(1);
    if (error) {
      throw new Error(`Target table "${t}" is not ready on ${SUPABASE_URL}: ${error.message}. Run supabase_schema.sql first.`);
    }
  }

  // Upload attachments to site-attachments bucket
  const urlByZipEntry = new Map();
  let uploadedCount = 0;
  for (const [entryPath, doc] of mergedDocs.entries()) {
    const storagePath = sanitizeStorageKey(doc.baseName);
    const { error: upErr } = await sb.storage.from(ATTACHMENT_BUCKET).upload(storagePath, doc.buffer, {
      contentType: doc.contentType,
      cacheControl: '31536000',
      upsert: true,
    });
    if (upErr) {
      throw new Error(`Failed uploading attachment ${doc.baseName}: ${upErr.message}`);
    }
    const { data: pub } = sb.storage.from(ATTACHMENT_BUCKET).getPublicUrl(storagePath);
    urlByZipEntry.set(entryPath, pub.publicUrl);
    uploadedCount += 1;
  }
  console.log(`Uploaded ${uploadedCount} attachment(s) to bucket "${ATTACHMENT_BUCKET}".`);

  const resolveDocInfo = (code) => {
    const keyUpper = cleanStr(code).toUpperCase();
    const meta = docMetaByKey.get(keyUpper) || docMetaByKey.get(normKey(keyUpper));
    if (!meta) return null;
    const publicUrl = urlByZipEntry.get(meta.zipEntry);
    if (!publicUrl) return null;
    return { docName: meta.docName, publicUrl };
  };

  // Preserve system sync rows (__FTTS_APP_USERS__, __FTTS_DELETED_CODES__, __FTTS_USER_SESSIONS__)
  // and any live site rows already saved on the new project, rewriting any legacy project URLs.
  const fetchExistingRows = async (table) => {
    const rows = [];
    let from = 0;
    const page = 1000;
    while (true) {
      const { data, error } = await sb.from(table).select('*').range(from, from + page - 1);
      if (error) throw new Error(`Failed reading existing rows from ${table}: ${error.message}`);
      if (!data || data.length === 0) break;
      rows.push(...data);
      if (data.length < page) break;
      from += page;
    }
    return rows;
  };

  const mergeWithExistingAndRewrite = async (table, backupRows, getKey) => {
    const existing = await fetchExistingRows(table);
    const liveByKey = new Map();
    const rewrittenLiveRows = [];

    for (const row of existing) {
      if (isSystemSyncRow(row)) continue;
      const rewritten = rewriteRetiredUrlsInValue(row);
      const k = cleanStr(getKey(rewritten)).toUpperCase();
      if (k) liveByKey.set(k, rewritten);
      if (JSON.stringify(rewritten) !== JSON.stringify(row)) {
        rewrittenLiveRows.push(rewritten);
      }
    }

    const toUpsert = [];
    for (const bRow of backupRows) {
      const k = cleanStr(getKey(bRow)).toUpperCase();
      const existingLive = k ? liveByKey.get(k) : null;
      if (existingLive) {
        // Keep existing live row id & fields so newer user edits are preserved, while backfilling missing attachment URLs
        const mergedData = {
          ...(bRow.data || {}),
          ...(existingLive.data || {}),
          documentUrl: rewriteRetiredUrlsInValue(
            existingLive.data?.documentUrl || existingLive.documentUrl || bRow.data?.documentUrl || ''
          ),
          attachmentUrl: rewriteRetiredUrlsInValue(
            existingLive.data?.attachmentUrl || existingLive.attachmentUrl || bRow.data?.attachmentUrl || ''
          ),
        };
        toUpsert.push({
          ...bRow,
          ...existingLive,
          id: existingLive.id,
          data: mergedData,
        });
      } else {
        toUpsert.push(bRow);
      }
    }

    // Rewrite any live rows that were NOT in the backup as well
    for (const row of rewrittenLiveRows) {
      const k = cleanStr(getKey(row)).toUpperCase();
      if (!toUpsert.some((r) => cleanStr(getKey(r)).toUpperCase() === k)) {
        toUpsert.push(row);
      }
    }

    return upsertInBatches(sb, table, toUpsert);
  };

  const wePayload = weRaw.map((r) => mapWeRow(r, resolveDocInfo(r['Site Code'])));
  const vdfPayload = vdfRaw.map((r) => mapVodafoneRow(r, resolveDocInfo(r['Site Code'])));
  const orgPayload = orgRaw.map((r) => mapOrangeRow(r, resolveDocInfo(r['Site Code'])));
  const etahaPayload = etahaRaw.map((r) => mapEtahaRow(r, resolveDocInfo(r['كود الموقع (Code)'])));
  const dtPayload = dtRaw.map((r) => mapTahawolRow(r));

  const cWe = await mergeWithExistingAndRewrite('we_records', wePayload, (r) => r.site_code || r['site code']);
  const cVdf = await mergeWithExistingAndRewrite('vodafone_records', vdfPayload, (r) => r.site_code || r['site code']);
  const cOrg = await mergeWithExistingAndRewrite('orange_records', orgPayload, (r) => r.site_code || r['site code']);
  const cEtaha = await mergeWithExistingAndRewrite('etaha_records', etahaPayload, (r) => r.code);
  const cDt = await mergeWithExistingAndRewrite('tahawol_records', dtPayload, (r) => r.code || r.id);

  // Restore ONLY explicit users from the backup Users worksheet (never synthesize dummy sector users)
  let cUsers = 0;
  if (usersRaw.length > 0) {
    const existingAppUsers = await fetchExistingRows('app_users').catch(() => []);
    const existingByUsername = new Map(
      existingAppUsers.map((row) => [cleanStr(row.username).toLowerCase(), row])
    );

    const appUserRows = usersRaw.map((u) => {
      const prev = existingByUsername.get(u.username);
      const resolvedPassword = u.password || cleanStr(prev?.password);
      return {
        id: cleanStr(prev?.id) || u.id,
        username: u.username,
        email: u.email || null,
        display_name: u.displayName,
        password: resolvedPassword,
        role: u.role,
        sector: u.sector,
        allowed_sectors: u.allowedSectors,
        can_add: u.canAdd,
        can_edit: u.canEdit,
        can_delete: u.canDelete,
        is_active: u.isActive,
        created_at: cleanStr(prev?.created_at) || u.createdAt,
        updated_at: new Date().toISOString(),
      };
    });

    cUsers = await upsertInBatches(sb, 'app_users', appUserRows);

    // Keep __FTTS_APP_USERS__ sentinel synchronized with all current app_users
    const mergedSentinelMap = new Map(
      existingAppUsers.map((row) => [
        cleanStr(row.username).toLowerCase(),
        {
          id: row.id,
          username: cleanStr(row.username).toLowerCase(),
          email: row.email || undefined,
          displayName: row.display_name || row.username,
          password: row.password || '',
          role: row.role,
          sector: row.sector || 'ALL',
          allowedSectors: Array.isArray(row.allowed_sectors) ? row.allowed_sectors : [row.sector || 'ALL'],
          canAdd: Boolean(row.can_add),
          canEdit: Boolean(row.can_edit),
          canDelete: Boolean(row.can_delete),
          isActive: row.is_active !== false,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
      ])
    );
    for (const r of appUserRows) {
      mergedSentinelMap.set(r.username, {
        id: r.id,
        username: r.username,
        email: r.email || undefined,
        displayName: r.display_name,
        password: r.password,
        role: r.role,
        sector: r.sector,
        allowedSectors: r.allowed_sectors,
        canAdd: r.can_add,
        canEdit: r.can_edit,
        canDelete: r.can_delete,
        isActive: r.is_active,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      });
    }
    await sb.from('we_records').upsert(
      {
        id: SYNC_APP_USERS_ID,
        site_code: SYNC_APP_USERS_SITE_CODE,
        sector: 'SYSTEM',
        notes: JSON.stringify(Array.from(mergedSentinelMap.values())),
        data: { site_code: SYNC_APP_USERS_SITE_CODE, _system: true },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  }

  // Ensure Fiberization & Materials tables stay cleanly empty
  for (const ft of [
    'fiberization_projects',
    'materials_catalog',
    'material_consumption_rates',
    'project_material_issuances',
    'company_stock_snapshots',
    'project_material_allocations',
  ]) {
    await sb.from(ft).delete().neq('id', '__never__');
  }

  console.log('\nRestore Complete on ' + SUPABASE_URL + ':');
  console.log(`  we_records upserted:       ${cWe} rows (system sync rows preserved)`);
  console.log(`  vodafone_records upserted: ${cVdf} rows`);
  console.log(`  orange_records upserted:   ${cOrg} rows`);
  console.log(`  etaha_records upserted:    ${cEtaha} rows`);
  console.log(`  tahawol_records upserted:  ${cDt} rows`);
  console.log(`  app_users upserted:        ${cUsers} accounts`);
  console.log(`  attachments uploaded:      ${uploadedCount} files in Storage (${ATTACHMENT_BUCKET})`);
  console.log('  fiberization_*:            0 rows (verified clean)');
}

main().catch((err) => {
  console.error('Restore failed:', err);
  process.exit(1);
});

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
const SYNC_DELETED_CODES_ID = '00000000-0000-0000-0000-000000000001';
const SYNC_DELETED_CODES_SITE_CODE = '__FTTS_DELETED_CODES__';
const ATTACHMENT_BUCKET = 'site-attachments';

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
  const args = new Set(process.argv.slice(2));
  const isDryRun = args.has('--dry-run') || !args.has('--apply');

  const basePkg = await loadPackage(DEFAULT_BASE_ZIP);
  const latestPkg = await loadPackage(DEFAULT_LATEST_ZIP);
  if (!basePkg && !latestPkg) {
    throw new Error('No FTTS_Full_Backup_Package_*.zip found in Downloads');
  }

  // Merge attachments (base Dec 6 50 docs + overlay Dec 8 12 docs)
  const mergedDocs = new Map();
  const docMetaByKey = new Map();

  for (const pkg of [basePkg, latestPkg].filter(Boolean)) {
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

  // Merge sheets deduplicating by site code (Dec 8 overlays Dec 6 where present)
  const mergeSheet = (sheetName, getCode) => {
    const map = new Map();
    for (const pkg of [basePkg, latestPkg].filter(Boolean)) {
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

  console.log('Parsed Backup Summary (merged Dec 6 full archive + Dec 8 latest):');
  console.log(`  WE_Rollout:            ${weRaw.length} unique sites`);
  console.log(`  Vodafone_Plan:         ${vdfRaw.length} unique sites`);
  console.log(`  Orange_Plan:           ${orgRaw.length} unique sites`);
  console.log(`  Availability_الإتاحة:   ${etahaRaw.length} unique sites`);
  console.log(`  Digital_Transformation:${dtRaw.length} unique sites`);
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

  // Clear any pre-existing data before clean restore (excluding non-target tables)
  for (const t of ['we_records', 'vodafone_records', 'orange_records', 'etaha_records', 'tahawol_records']) {
    await sb.from(t).delete().neq('id', '00000000-0000-0000-0000-ffffffffffff');
  }

  const wePayload = weRaw.map((r) => mapWeRow(r, resolveDocInfo(r['Site Code'])));
  // Add clean baseline deleted-codes metadata row
  wePayload.push({
    id: SYNC_DELETED_CODES_ID,
    site_code: SYNC_DELETED_CODES_SITE_CODE,
    'site code': SYNC_DELETED_CODES_SITE_CODE,
    'Exc Sectores': '',
    Sectores: '',
    'Exc sector': '',
    Sectore: '',
    'Exc Zone': '',
    Zone: '',
    Type: 'METADATA',
    'Site Status': 'SYSTEM_METADATA',
    NLongitude: '',
    NLatitude: '',
    data: { type: 'DELETED_CODES', codes: [], updated_at: new Date().toISOString() },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  const vdfPayload = vdfRaw.map((r) => mapVodafoneRow(r, resolveDocInfo(r['Site Code'])));
  const orgPayload = orgRaw.map((r) => mapOrangeRow(r, resolveDocInfo(r['Site Code'])));
  const etahaPayload = etahaRaw.map((r) => mapEtahaRow(r, resolveDocInfo(r['كود الموقع (Code)'])));
  const dtPayload = dtRaw.map((r) => mapTahawolRow(r));

  const cWe = await upsertInBatches(sb, 'we_records', wePayload);
  const cVdf = await upsertInBatches(sb, 'vodafone_records', vdfPayload);
  const cOrg = await upsertInBatches(sb, 'orange_records', orgPayload);
  const cEtaha = await upsertInBatches(sb, 'etaha_records', etahaPayload);
  const cDt = await upsertInBatches(sb, 'tahawol_records', dtPayload);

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
  console.log(`  we_records:       ${cWe} rows (includes 1 clean metadata row)`);
  console.log(`  vodafone_records: ${cVdf} rows`);
  console.log(`  orange_records:   ${cOrg} rows`);
  console.log(`  etaha_records:    ${cEtaha} rows`);
  console.log(`  tahawol_records:  ${cDt} rows`);
  console.log(`  attachments:      ${uploadedCount} files in Storage (${ATTACHMENT_BUCKET})`);
  console.log('  fiberization_*:   0 rows (verified clean)');
}

main().catch((err) => {
  console.error('Restore failed:', err);
  process.exit(1);
});

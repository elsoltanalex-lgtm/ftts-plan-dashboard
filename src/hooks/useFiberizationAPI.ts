// src/hooks/useFiberizationAPI.ts
// Supabase-backed + IndexedDB/localStorage + Preloaded Baseline persistence hook for Fiberization & Materials

import { useState, useEffect, useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import {
  supabaseClients,
  supabaseFallback,
  isTableKnownMissing,
  markTableMissing,
  isQuotaError,
  markClientQuotaRestricted,
  getClientQuotaRestriction,
} from '../lib/supabase';
import { formatSupabaseSaveError } from '../utils/siteValidation';
import type {
  CompanyStockRecord,
  ConsumptionRateItem,
  FiberizationProjectRow,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
  ProjectAllocationRecord,
} from '../types/fiberization';
import {
  cleanWriteOffCodeDisplay,
  convertExcelDateToISO,
  normalizeTechnology,
  normalizeWriteOffCode,
} from '../utils/fiberizationExcelService';
import {
  deleteLegacyFiberizationDatabases,
  idbClearAllDatasets,
  idbGetDataset,
  idbSetDataset,
} from '../utils/fiberizationStorage';
import { getActiveActor, logActivity } from '../utils/auditService';

const LEGACY_KEYS = [
  'ftts_fiberization_projects_v1',
  'ftts_materials_catalog_v1',
  'ftts_consumption_rates_v1',
  'ftts_material_issuances_v1',
  'ftts_fiberization_projects_v2',
  'ftts_materials_catalog_v2',
  'ftts_consumption_rates_v2',
  'ftts_material_issuances_v2',
  'ftts_fiberization_projects_v3',
  'ftts_materials_catalog_v3',
  'ftts_consumption_rates_v3',
  'ftts_material_issuances_v3',
  'ftts_company_stock_v3',
  'ftts_project_allocations_v3',
] as const;

export const FIBERIZATION_CLEAN_LOCAL_FLAG = 'ftts_fiberization_clean_20261207_r2_local_done';
export const FIBERIZATION_CLEAN_CLOUD_FLAG = 'ftts_fiberization_clean_20261207_r2_cloud_done';
const LEGACY_PURGE_FLAGS = [
  'ftts_fiberization_clean_v3_done',
  'ftts_fiberization_clean_20261207_local_done',
  'ftts_fiberization_clean_20261207_cloud_done',
] as const;

export const FIBERIZATION_LS_KEYS = {
  PROJECTS: 'ftts_fiberization_projects_v4',
  MATERIALS: 'ftts_materials_catalog_v4',
  RATES: 'ftts_consumption_rates_v4',
  ISSUANCES: 'ftts_material_issuances_v4',
  STOCK: 'ftts_company_stock_v4',
  ALLOCATIONS: 'ftts_project_allocations_v4',
} as const;
const LS_KEYS = FIBERIZATION_LS_KEYS;

let pendingIdbClearPromise: Promise<boolean> | null = null;

function wipeFiberizationLocalStorageKeys(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToDelete = new Set<string>([
      ...Object.values(LS_KEYS),
      ...LEGACY_KEYS,
      ...LEGACY_PURGE_FLAGS,
    ]);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith('ftts_fiberization_') ||
          k.startsWith('ftts_material') ||
          k.startsWith('ftts_company_stock') ||
          k.startsWith('ftts_project_allocations')) &&
        k !== FIBERIZATION_CLEAN_LOCAL_FLAG &&
        k !== FIBERIZATION_CLEAN_CLOUD_FLAG
      ) {
        keysToDelete.add(k);
      }
    }
    keysToDelete.forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore storage quota/security errors
      }
    });
  } catch {
    // ignore storage access issues
  }
}

export function ensureLocalFiberizationPurgeOnce(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (localStorage.getItem(FIBERIZATION_CLEAN_LOCAL_FLAG) === '1') return;
    wipeFiberizationLocalStorageKeys();
    if (typeof indexedDB === 'undefined') {
      localStorage.setItem(FIBERIZATION_CLEAN_LOCAL_FLAG, '1');
      return;
    }
    // Defer setting FIBERIZATION_CLEAN_LOCAL_FLAG until legacy v1 DB & v2 store are actually wiped
    pendingIdbClearPromise = (async () => {
      await Promise.all([deleteLegacyFiberizationDatabases(), idbClearAllDatasets()]);
      return true;
    })().catch(() => false);
  } catch {
    // ignore storage access issues
  }
}

async function ensureFiberizationIdbReady(): Promise<void> {
  if (pendingIdbClearPromise) {
    try {
      const cleared = await pendingIdbClearPromise;
      if (cleared && typeof localStorage !== 'undefined') {
        localStorage.setItem(FIBERIZATION_CLEAN_LOCAL_FLAG, '1');
      }
    } finally {
      pendingIdbClearPromise = null;
    }
  }
}

function markFiberizationCleanCompleted(localDone: boolean, cloudDone: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (localDone) localStorage.setItem(FIBERIZATION_CLEAN_LOCAL_FLAG, '1');
    if (cloudDone) localStorage.setItem(FIBERIZATION_CLEAN_CLOUD_FLAG, '1');
  } catch {
    // ignore
  }
}

export async function purgeCloudFiberizationOnly(): Promise<{
  ok: boolean;
  errors: string[];
}> {
  const purgeErrors: string[] = [];

  for (const table of Object.values(TABLES)) {
    if (getClientQuotaRestriction(supabaseFallback)) {
      purgeErrors.push(`${table}: ${formatSupabaseSaveError(getClientQuotaRestriction(supabaseFallback))}`);
      break;
    }
    if (isTableKnownMissing(supabaseFallback, table)) continue;
    const { error } = await supabaseFallback.from(table).delete().neq('id', '__never__');
    if (error) {
      const diag = diagnoseSupabaseError(table, error);
      if (diag.kind === 'missing_table') {
        markTableMissing(supabaseFallback, table);
      } else {
        if (isQuotaError(error)) markClientQuotaRestricted(supabaseFallback, error);
        purgeErrors.push(`${table}: ${diag.friendlyMessage}`);
        if (isQuotaError(error)) break;
      }
    }
  }

  if (!getClientQuotaRestriction(supabaseFallback)) {
    const { error: wePurgeErr } = await supabaseFallback
      .from('we_records')
      .delete()
      .ilike('site_code', '__FTTS_FIBER_%');
    if (wePurgeErr) {
      if (isQuotaError(wePurgeErr)) markClientQuotaRestricted(supabaseFallback, wePurgeErr);
      purgeErrors.push(`we_records sync purge: ${formatSupabaseSaveError(wePurgeErr)}`);
    }

    // Clear any uploaded Fiberization files inside Storage buckets (never throws on empty/missing buckets)
    for (const bucket of ['excel-uploads', 'site-attachments']) {
      try {
        const { data: files, error: listErr } = await supabaseFallback.storage
          .from(bucket)
          .list('fiberization', { limit: 500 });
        if (!listErr && Array.isArray(files) && files.length > 0) {
          const paths = files.map((f) => `fiberization/${f.name}`);
          await supabaseFallback.storage.from(bucket).remove(paths);
        }
      } catch {
        // ignore missing buckets or empty folders
      }
    }
  }

  return { ok: purgeErrors.length === 0, errors: purgeErrors };
}

const TABLES = {
  PROJECTS: 'fiberization_projects',
  MATERIALS: 'materials_catalog',
  RATES: 'material_consumption_rates',
  ISSUANCES: 'project_material_issuances',
  STOCK: 'company_stock_snapshots',
  ALLOCATIONS: 'project_material_allocations',
} as const;

const FIBER_WE_SYNC_META = {
  PROJECTS: { tag: 'PROJECTS', idPrefix: '11' },
  MATERIALS: { tag: 'MATERIALS', idPrefix: '12' },
  RATES: { tag: 'RATES', idPrefix: '13' },
  ISSUANCES: { tag: 'ISSUANCES', idPrefix: '14' },
  STOCK: { tag: 'STOCK', idPrefix: '15' },
  ALLOCATIONS: { tag: 'ALLOCATIONS', idPrefix: '16' },
} as const;

function makeFiberSyncUuid(idPrefix: string, chunkIdx: number): string {
  const tail = `${idPrefix}${String(chunkIdx).padStart(2, '0')}`.padStart(12, '0');
  return `00000000-0000-0000-0000-${tail}`;
}

async function loadAllFiberDatasetsFromWeRecords(): Promise<Record<string, any[]> | null> {
  if (getClientQuotaRestriction(supabaseFallback)) return null;
  try {
    const { data, error } = await supabaseFallback
      .from('we_records')
      .select('id, site_code, data')
      .ilike('site_code', '__FTTS_FIBER_%')
      .limit(1000);

    if (error) {
      if (isQuotaError(error)) markClientQuotaRestricted(supabaseFallback, error);
      return null;
    }
    if (!Array.isArray(data)) return {};

    const grouped = new Map<string, any[]>();
    for (const row of data) {
      const tag = String(row.data?.datasetTag || '').trim();
      if (!tag) continue;
      const list = grouped.get(tag) || [];
      list.push(row);
      grouped.set(tag, list);
    }

    const result: Record<string, any[]> = {};
    for (const [tag, rows] of grouped.entries()) {
      rows.sort((a, b) => Number(a.data?.chunkIndex ?? 0) - Number(b.data?.chunkIndex ?? 0));
      const merged: any[] = [];
      for (const r of rows) {
        if (Array.isArray(r.data?.items)) merged.push(...r.data.items);
      }
      result[tag] = merged;
    }
    return result;
  } catch {
    return null;
  }
}

async function saveDatasetToWeRecords<T>(
  datasetTag: string,
  idPrefix: string,
  items: T[]
): Promise<{ ok: boolean; error?: string }> {
  try {
    const chunkSize = 200;
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += chunkSize) {
      chunks.push(items.slice(i, i + chunkSize));
    }
    if (chunks.length === 0) chunks.push([]);

    const now = new Date().toISOString();
    const activeIds: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const id = makeFiberSyncUuid(idPrefix, i);
      activeIds.push(id);
      const siteCode = `__FTTS_FIBER_${datasetTag}_${i}__`;
      const payload = {
        id,
        site_code: siteCode,
        'site code': siteCode,
        'Site Status': '__SYSTEM_FIBERIZATION__',
        data: {
          __system: true,
          company: 'System',
          module: 'FiberizationSync',
          datasetTag,
          chunkIndex: i,
          totalChunks: chunks.length,
          items: chunks[i],
          updatedAt: now,
        },
        updated_at: now,
      };
      const { error } = await supabaseFallback.from('we_records').upsert(payload, { onConflict: 'id' });
      if (error) {
        if (isQuotaError(error)) markClientQuotaRestricted(supabaseFallback, error);
        return { ok: false, error: formatSupabaseSaveError(error) };
      }
    }

    // Remove any leftover stale chunk rows from larger previous uploads
    const { data: existingRows } = await supabaseFallback
      .from('we_records')
      .select('id')
      .ilike('site_code', `__FTTS_FIBER_${datasetTag}_%`);
    if (Array.isArray(existingRows)) {
      const staleIds = existingRows.map((r) => r.id).filter((id) => !activeIds.includes(id));
      if (staleIds.length > 0) {
        await supabaseFallback.from('we_records').delete().in('id', staleIds);
      }
    }

    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: formatSupabaseSaveError(err) || 'خطأ أثناء المزامنة السحابية' };
  }
}

export const DEFAULT_CONSUMPTION_RATES: ConsumptionRateItem[] = [];

function loadLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as unknown as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveLS<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

async function persistLocalDataset<T>(key: string, value: T): Promise<boolean> {
  const idbOk = await idbSetDataset(key, value);
  const lsOk = saveLS(key, value);
  return idbOk || lsOk;
}

export interface SupabaseErrorDiagnosis {
  kind: 'missing_table' | 'missing_column' | 'rls_blocked' | 'other';
  table: string;
  code: string;
  rawMessage: string;
  friendlyMessage: string;
}

export function diagnoseSupabaseError(table: string, error: any): SupabaseErrorDiagnosis {
  const code = String(error?.code || error?.status || '');
  const rawMessage = String(error?.message || error?.details || error?.hint || 'Unknown Supabase error');
  const combined = `${code} ${rawMessage}`.toLowerCase();

  if (
    combined.includes('42p01') ||
    combined.includes('pgrst205') ||
    combined.includes('does not exist') && combined.includes('relation') ||
    combined.includes('could not find the table')
  ) {
    return {
      kind: 'missing_table',
      table,
      code,
      rawMessage,
      friendlyMessage: `الجدول (${table}) غير موجود في Supabase. يرجى تشغيل سكربت SQL لإنشاء جداول Fiberization & Materials.`,
    };
  }

  if (
    combined.includes('42703') ||
    combined.includes('pgrst204') ||
    combined.includes('could not find the') && combined.includes('column') ||
    (combined.includes('column') && combined.includes('does not exist'))
  ) {
    return {
      kind: 'missing_column',
      table,
      code,
      rawMessage,
      friendlyMessage: `يوجد عمود مفقود في جدول (${table}): ${rawMessage}. يرجى تحديث هيكل الجدول من سكربت SQL.`,
    };
  }

  if (
    combined.includes('42501') ||
    combined.includes('row-level security') ||
    combined.includes('permission denied') ||
    combined.includes('unauthorized') ||
    code === '401' ||
    code === '403'
  ) {
    return {
      kind: 'rls_blocked',
      table,
      code,
      rawMessage,
      friendlyMessage: `سياسات الأمان (RLS) تمنع القراءة أو الكتابة في جدول (${table}): ${rawMessage}. تأكد من تفعيل سياسات SELECT/INSERT/UPDATE/DELETE في Supabase.`,
    };
  }

  if (isQuotaError(error)) {
    return {
      kind: 'other',
      table,
      code,
      rawMessage,
      friendlyMessage: formatSupabaseSaveError(error),
    };
  }

  return {
    kind: 'other',
    table,
    code,
    rawMessage,
    friendlyMessage: `خطأ Supabase في (${table}): ${rawMessage}`,
  };
}

function mapDbProjectRow(row: Record<string, any>): FiberizationProjectRow {
  return {
    id: String(row.id || ''),
    projectCode: String(row.project_code || ''),
    projectLongCode: String(row.project_long_code || row.project_code || ''),
    regionalDirectors: String(row.regional_directors || ''),
    regionalSectors: String(row.regional_sectors || ''),
    executionSectors: String(row.execution_sectors || ''),
    executionGMs: String(row.execution_gms || ''),
    executionDepartments: String(row.execution_departments || ''),
    regionalGMs: String(row.regional_gms || ''),
    projectName: String(row.project_name || ''),
    exchange: String(row.exchange || ''),
    plannedYear: String(row.planned_year || ''),
    msan: Number(row.msan) || 0,
    customers: Number(row.customers) || 0,
    homePassed: Number(row.home_passed) || 0,
    passiveNodes: Number(row.passive_nodes) || 0,
    technology: normalizeTechnology(row.technology),
    poDate: convertExcelDateToISO(row.po_date),
    company: String(row.company || ''),
    activity: String(row.activity || ''),
    achievedPassiveNodes: Number(row.achieved_passive_nodes) || 0,
    achievedMsan: Number(row.achieved_msan) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toDbProjectRow(item: FiberizationProjectRow, actor: string): Record<string, any> {
  return {
    id: item.id,
    project_code: item.projectCode,
    project_long_code: item.projectLongCode,
    regional_directors: item.regionalDirectors,
    regional_sectors: item.regionalSectors,
    execution_sectors: item.executionSectors,
    execution_gms: item.executionGMs,
    execution_departments: item.executionDepartments,
    regional_gms: item.regionalGMs,
    project_name: item.projectName,
    exchange: item.exchange,
    planned_year: item.plannedYear,
    msan: item.msan,
    customers: item.customers,
    home_passed: item.homePassed,
    passive_nodes: item.passiveNodes,
    technology: item.technology,
    po_date: item.poDate,
    company: item.company,
    activity: item.activity,
    achieved_passive_nodes: item.achievedPassiveNodes,
    achieved_msan: item.achievedMsan,
    updated_at: new Date().toISOString(),
    created_by: actor,
  };
}

function mapDbMaterialRow(row: Record<string, any>): MaterialCatalogItem {
  const code = cleanWriteOffCodeDisplay(row.write_off_code);
  return {
    id: String(row.id || ''),
    writeOffCode: code,
    normalizedWriteOffCode: String(row.normalized_write_off_code || normalizeWriteOffCode(code)),
    itemName: String(row.item_name || ''),
    itemNameAlt: row.item_name_alt ? String(row.item_name_alt) : undefined,
    unit: String(row.unit || '( وحدة )'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDbRateRow(row: Record<string, any>): ConsumptionRateItem {
  const code = cleanWriteOffCodeDisplay(row.write_off_code);
  const rawTech = String(row.technology || 'ALL');
  const tech = rawTech === 'ODN' ? 'ODN' : rawTech === 'Traditional' ? 'Traditional' : 'ALL';
  return {
    id: String(row.id || ''),
    writeOffCode: code,
    normalizedWriteOffCode: String(row.normalized_write_off_code || normalizeWriteOffCode(code)),
    itemName: String(row.item_name || ''),
    unit: String(row.unit || '( وحدة )'),
    technology: tech,
    stage: row.stage ? String(row.stage) : undefined,
    ratePerMsan: Number(row.rate_per_msan) || 0,
    ratePerPassiveNode: Number(row.rate_per_passive_node) || 0,
    notes: row.notes ? String(row.notes) : undefined,
    updatedBy: row.updated_by ? String(row.updated_by) : undefined,
    updatedAt: row.updated_at,
  };
}

function mapDbIssuanceRow(row: Record<string, any>): MaterialIssuanceRecord {
  const code = cleanWriteOffCodeDisplay(row.write_off_code);
  return {
    id: String(row.id || ''),
    projectLongCode: String(row.project_long_code || ''),
    projectCode: row.project_code ? String(row.project_code) : undefined,
    projectNumber: row.project_number ? String(row.project_number) : undefined,
    projectName: row.project_name ? String(row.project_name) : undefined,
    company: row.company ? String(row.company) : undefined,
    executionSectors: row.execution_sectors ? String(row.execution_sectors) : undefined,
    executionDepartments: row.execution_departments ? String(row.execution_departments) : undefined,
    disbursementType: row.disbursement_type ? String(row.disbursement_type) : undefined,
    monthKey: row.month_key ? String(row.month_key) : undefined,
    writeOffCode: code,
    normalizedWriteOffCode: String(row.normalized_write_off_code || normalizeWriteOffCode(code)),
    itemName: String(row.item_name || ''),
    unit: String(row.unit || '( وحدة )'),
    issuedQty: Number(row.issued_qty) || 0,
    issueDate: String(row.issue_date || ''),
    sourceType: row.source_type === 'yomiat_import' || row.source_type === 'rate_sheet_import' ? row.source_type : 'manual',
    notes: row.notes ? String(row.notes) : undefined,
    createdBy: row.created_by ? String(row.created_by) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDbStockRow(row: Record<string, any>): CompanyStockRecord {
  const code = cleanWriteOffCodeDisplay(row.write_off_code);
  return {
    id: String(row.id || ''),
    company: String(row.company || ''),
    executionSectors: row.execution_sectors ? String(row.execution_sectors) : undefined,
    writeOffCode: code,
    normalizedWriteOffCode: String(row.normalized_write_off_code || normalizeWriteOffCode(code)),
    itemName: String(row.item_name || ''),
    unit: String(row.unit || '( وحدة )'),
    stockQty: Number(row.stock_qty) || 0,
    snapshotDate: String(row.snapshot_date || ''),
    notes: row.notes ? String(row.notes) : undefined,
    createdBy: row.created_by ? String(row.created_by) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDbAllocationRow(row: Record<string, any>): ProjectAllocationRecord {
  const code = cleanWriteOffCodeDisplay(row.write_off_code);
  return {
    id: String(row.id || ''),
    projectCode: String(row.project_code || ''),
    projectLongCode: String(row.project_long_code || ''),
    projectNumber: String(row.project_number || ''),
    projectName: row.project_name ? String(row.project_name) : undefined,
    company: String(row.company || ''),
    regionalDirectors: String(row.regional_directors || ''),
    executionSectors: String(row.execution_sectors || ''),
    executionDepartments: row.execution_departments ? String(row.execution_departments) : undefined,
    executionYear: String(row.execution_year || ''),
    contract1: String(row.contract_1 || ''),
    contract2: String(row.contract_2 || ''),
    contract3: String(row.contract_3 || ''),
    writeOffCode: code,
    normalizedWriteOffCode: String(row.normalized_write_off_code || normalizeWriteOffCode(code)),
    itemName: String(row.item_name || ''),
    unit: String(row.unit || '( وحدة )'),
    plannedQty: Number(row.planned_qty) || 0,
    issuedQty: Number(row.issued_qty) || 0,
    transferInQty: Number(row.transfer_in_qty) || 0,
    transferOutQty: Number(row.transfer_out_qty) || 0,
    fieldbookUsedQty: Number(row.fieldbook_used_qty) || 0,
    netBalance: Number(row.net_balance) || 0,
    remainingWithCompany: Number(row.remaining_with_company) || 0,
    requestedQty: Number(row.requested_qty) || 0,
    notes: row.notes ? String(row.notes) : undefined,
    createdBy: row.created_by ? String(row.created_by) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const FIBERIZATION_TABLE_COLUMNS: Record<string, string> = {
  [TABLES.PROJECTS]:
    'id, project_code, project_long_code, regional_directors, regional_sectors, execution_sectors, execution_gms, execution_departments, regional_gms, project_name, exchange, planned_year, msan, customers, home_passed, passive_nodes, technology, po_date, company, activity, achieved_passive_nodes, achieved_msan, created_at, updated_at',
  [TABLES.MATERIALS]:
    'id, write_off_code, normalized_write_off_code, item_name, item_name_alt, unit, created_at, updated_at',
  [TABLES.RATES]:
    'id, write_off_code, normalized_write_off_code, item_name, unit, technology, stage, rate_per_msan, rate_per_passive_node, notes, updated_by, updated_at',
  [TABLES.ISSUANCES]:
    'id, project_long_code, project_code, project_number, project_name, company, execution_sectors, execution_departments, disbursement_type, month_key, write_off_code, normalized_write_off_code, item_name, unit, issued_qty, issue_date, source_type, notes, created_by, created_at, updated_at',
  [TABLES.STOCK]:
    'id, company, execution_sectors, write_off_code, normalized_write_off_code, item_name, unit, stock_qty, snapshot_date, notes, created_by, created_at, updated_at',
  [TABLES.ALLOCATIONS]:
    'id, project_code, project_long_code, project_number, project_name, company, regional_directors, execution_sectors, execution_departments, execution_year, contract_1, contract_2, contract_3, write_off_code, normalized_write_off_code, item_name, unit, planned_qty, issued_qty, transfer_in_qty, transfer_out_qty, fieldbook_used_qty, net_balance, remaining_with_company, requested_qty, notes, created_by, created_at, updated_at',
};

async function fetchAllPaginated(table: string): Promise<{
  rows: any[] | null;
  diagnosis?: SupabaseErrorDiagnosis;
}> {
  const selectCols = FIBERIZATION_TABLE_COLUMNS[table] || 'id';
  let lastDiagnosis: SupabaseErrorDiagnosis | undefined;
  for (const client of [supabaseFallback, ...supabaseClients.filter((c) => c !== supabaseFallback)]) {
    if (getClientQuotaRestriction(client)) {
      lastDiagnosis = diagnoseSupabaseError(table, new Error(getClientQuotaRestriction(client) || 'exceed_egress_quota'));
      break;
    }
    if (isTableKnownMissing(client, table)) {
      lastDiagnosis = diagnoseSupabaseError(table, { code: 'PGRST205', message: `Could not find the table 'public.${table}'` });
      continue;
    }
    try {
      const pageSize = 1000;
      let allRows: any[] = [];
      let from = 0;

      while (true) {
        const { data, error } = await client
          .from(table)
          .select(selectCols)
          .range(from, from + pageSize - 1);

        if (error) {
          lastDiagnosis = diagnoseSupabaseError(table, error);
          if (lastDiagnosis.kind === 'missing_table') {
            markTableMissing(client, table);
            return { rows: null, diagnosis: lastDiagnosis };
          }
          if (isQuotaError(error)) {
            markClientQuotaRestricted(client, error);
            return { rows: null, diagnosis: lastDiagnosis };
          }
          if (lastDiagnosis.kind === 'missing_column' || lastDiagnosis.kind === 'rls_blocked') {
            return { rows: null, diagnosis: lastDiagnosis };
          }
          break;
        }

        if (!Array.isArray(data) || data.length === 0) {
          return { rows: allRows };
        }
        allRows = allRows.concat(data);
        if (data.length < pageSize) {
          return { rows: allRows };
        }
        from += pageSize;
      }
    } catch (err: any) {
      lastDiagnosis = diagnoseSupabaseError(table, err);
    }
  }
  return { rows: null, diagnosis: lastDiagnosis };
}

async function replaceOrUpsertInBatches(
  table: string,
  records: Record<string, any>[],
  mode: 'replace' | 'merge',
  conflictCol = 'id'
): Promise<{ ok: boolean; diagnosis?: SupabaseErrorDiagnosis }> {
  if (mode === 'replace') {
    const { error: delErr } = await supabaseFallback.from(table).delete().neq('id', '__never__');
    if (delErr) {
      return { ok: false, diagnosis: diagnoseSupabaseError(table, delErr) };
    }
  }

  if (records.length === 0) return { ok: true };
  const batchSize = 250;
  for (let i = 0; i < records.length; i += batchSize) {
    const chunk = records.slice(i, i + batchSize);
    const { error } = await supabaseFallback.from(table).upsert(chunk, { onConflict: conflictCol });
    if (error) {
      return { ok: false, diagnosis: diagnoseSupabaseError(table, error) };
    }
  }
  return { ok: true };
}

export function useFiberizationAPI(autoFetchCloud = true) {
  const [projects, setProjects] = useState<FiberizationProjectRow[]>(() => {
    ensureLocalFiberizationPurgeOnce();
    return loadLS<FiberizationProjectRow[]>(LS_KEYS.PROJECTS, []);
  });
  const [materials, setMaterials] = useState<MaterialCatalogItem[]>(() =>
    loadLS<MaterialCatalogItem[]>(LS_KEYS.MATERIALS, [])
  );
  const [rates, setRates] = useState<ConsumptionRateItem[]>(() =>
    loadLS<ConsumptionRateItem[]>(LS_KEYS.RATES, [])
  );
  const [issuances, setIssuances] = useState<MaterialIssuanceRecord[]>(() =>
    loadLS<MaterialIssuanceRecord[]>(LS_KEYS.ISSUANCES, [])
  );
  const [companyStock, setCompanyStock] = useState<CompanyStockRecord[]>(() =>
    loadLS<CompanyStockRecord[]>(LS_KEYS.STOCK, [])
  );
  const [allocations, setAllocations] = useState<ProjectAllocationRecord[]>(() =>
    loadLS<ProjectAllocationRecord[]>(LS_KEYS.ALLOCATIONS, [])
  );

  const [isLoading, setIsLoading] = useState(false);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [missingCloudTables, setMissingCloudTables] = useState<string[]>([]);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [dataSourceLabel, setDataSourceLabel] = useState<'clean' | 'indexeddb' | 'supabase'>('clean');

  // Hydrate larger uploaded Excel datasets from IndexedDB first, then sync with Supabase
  const fetchAll = useCallback(async () => {
    setIsLoading(true);
    try {
      ensureLocalFiberizationPurgeOnce();
      await ensureFiberizationIdbReady();

      const cloudResetAlreadyDone =
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(FIBERIZATION_CLEAN_CLOUD_FLAG) === '1';

      if (!cloudResetAlreadyDone) {
        const cloudPurgeRes = await purgeCloudFiberizationOnly();
        if (cloudPurgeRes.ok) {
          markFiberizationCleanCompleted(true, true);
        } else {
          // Keep clean empty UI state so yesterday's cloud rows cannot resurrect before cloud purge completes
          setProjects([]);
          setMaterials([]);
          setRates([]);
          setIssuances([]);
          setCompanyStock([]);
          setAllocations([]);
          setDataSourceLabel('clean');
          setCloudSynced(false);
          if (cloudPurgeRes.errors.length > 0) {
            setCloudError(cloudPurgeRes.errors[0]);
          }
          return;
        }
      }

      const [idbProj, idbMat, idbRates, idbIss, idbStock, idbAlloc] = await Promise.all([
        idbGetDataset<FiberizationProjectRow[]>(LS_KEYS.PROJECTS),
        idbGetDataset<MaterialCatalogItem[]>(LS_KEYS.MATERIALS),
        idbGetDataset<ConsumptionRateItem[]>(LS_KEYS.RATES),
        idbGetDataset<MaterialIssuanceRecord[]>(LS_KEYS.ISSUANCES),
        idbGetDataset<CompanyStockRecord[]>(LS_KEYS.STOCK),
        idbGetDataset<ProjectAllocationRecord[]>(LS_KEYS.ALLOCATIONS),
      ]);

      if (Array.isArray(idbProj) && idbProj.length > 0) {
        setProjects(idbProj);
        setDataSourceLabel('indexeddb');
      }
      if (Array.isArray(idbMat) && idbMat.length > 0) setMaterials(idbMat);
      if (Array.isArray(idbRates) && idbRates.length > 0) setRates(idbRates);
      if (Array.isArray(idbIss) && idbIss.length > 0) setIssuances(idbIss);
      if (Array.isArray(idbStock) && idbStock.length > 0) setCompanyStock(idbStock);
      if (Array.isArray(idbAlloc) && idbAlloc.length > 0) setAllocations(idbAlloc);

      const [projRes, matRes, rateRes, issRes, stkRes, allocRes] = await Promise.all([
        fetchAllPaginated(TABLES.PROJECTS),
        fetchAllPaginated(TABLES.MATERIALS),
        fetchAllPaginated(TABLES.RATES),
        fetchAllPaginated(TABLES.ISSUANCES),
        fetchAllPaginated(TABLES.STOCK),
        fetchAllPaginated(TABLES.ALLOCATIONS),
      ]);

      const diagnoses = [
        projRes.diagnosis,
        matRes.diagnosis,
        rateRes.diagnosis,
        issRes.diagnosis,
        stkRes.diagnosis,
        allocRes.diagnosis,
      ].filter(Boolean) as SupabaseErrorDiagnosis[];

      const missing = diagnoses
        .filter((d) => d.kind === 'missing_table')
        .map((d) => d.table);
      setMissingCloudTables(missing);

      const nonMissingErr = diagnoses.find((d) => d.kind !== 'missing_table');
      // Missing Supabase tables are handled gracefully via IndexedDB local persistence without showing UI error banners.
      setCloudError(nonMissingErr ? nonMissingErr.friendlyMessage : null);

      let anyCloudSynced = false;
      const anyMissingTable = diagnoses.some((d) => d.kind === 'missing_table');
      const weFiberDatasets =
        anyMissingTable && !nonMissingErr ? await loadAllFiberDatasetsFromWeRecords() : null;

      const resolveTableOrWeFallback = async <T>(
        tableRes: { rows: any[] | null; diagnosis?: SupabaseErrorDiagnosis },
        mapper: (r: Record<string, any>) => T,
        syncMeta: { tag: string },
        setter: Dispatch<SetStateAction<T[]>>,
        lsKey: string,
        isPrimaryDataset = false
      ) => {
        if (tableRes.rows !== null) {
          anyCloudSynced = true;
          const mapped = tableRes.rows.map(mapper);
          setter(mapped);
          void persistLocalDataset(lsKey, mapped);
          if (isPrimaryDataset && mapped.length > 0) setDataSourceLabel('supabase');
          return;
        }
        if (tableRes.diagnosis?.kind === 'missing_table' && weFiberDatasets !== null) {
          const fallbackItems = (weFiberDatasets[syncMeta.tag] || []) as T[];
          anyCloudSynced = true;
          if (fallbackItems.length > 0) {
            setter(fallbackItems);
            void persistLocalDataset(lsKey, fallbackItems);
            if (isPrimaryDataset) setDataSourceLabel('supabase');
          }
        }
      };

      await Promise.all([
        resolveTableOrWeFallback(projRes, mapDbProjectRow, FIBER_WE_SYNC_META.PROJECTS, setProjects, LS_KEYS.PROJECTS, true),
        resolveTableOrWeFallback(matRes, mapDbMaterialRow, FIBER_WE_SYNC_META.MATERIALS, setMaterials, LS_KEYS.MATERIALS),
        resolveTableOrWeFallback(rateRes, mapDbRateRow, FIBER_WE_SYNC_META.RATES, setRates, LS_KEYS.RATES),
        resolveTableOrWeFallback(issRes, mapDbIssuanceRow, FIBER_WE_SYNC_META.ISSUANCES, setIssuances, LS_KEYS.ISSUANCES),
        resolveTableOrWeFallback(stkRes, mapDbStockRow, FIBER_WE_SYNC_META.STOCK, setCompanyStock, LS_KEYS.STOCK),
        resolveTableOrWeFallback(allocRes, mapDbAllocationRow, FIBER_WE_SYNC_META.ALLOCATIONS, setAllocations, LS_KEYS.ALLOCATIONS),
      ]);

      setCloudSynced(anyCloudSynced && !nonMissingErr);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const hasLoadedSessionRef = useRef(false);
  useEffect(() => {
    if (!autoFetchCloud || hasLoadedSessionRef.current) return;
    hasLoadedSessionRef.current = true;
    void fetchAll();
  }, [autoFetchCloud, fetchAll]);

  const toCloudWarning = (diagnosis?: SupabaseErrorDiagnosis): string | undefined =>
    diagnosis && diagnosis.kind !== 'missing_table' ? diagnosis.friendlyMessage : undefined;

  const applyCloudWriteDiagnostics = useCallback((table: string, diagnosis?: SupabaseErrorDiagnosis) => {
    if (!diagnosis) {
      setCloudError(null);
      setMissingCloudTables((prev) => prev.filter((t) => t !== table));
      setCloudSynced(true);
      return;
    }
    setCloudSynced(false);
    if (diagnosis.kind === 'missing_table') {
      setCloudError(null);
      setMissingCloudTables((prev) => (prev.includes(table) ? prev : [...prev, table]));
      return;
    }
    setCloudError(diagnosis.friendlyMessage);
  }, []);

  const syncDatasetWithFallback = useCallback(
    async <T>(params: {
      table: string;
      dbPayload: Record<string, any>[];
      mode: 'replace' | 'merge';
      conflictCol?: string;
      syncMeta: { tag: string; idPrefix: string };
      fullItems: T[];
    }): Promise<{ ok: boolean; warning?: string }> => {
      markFiberizationCleanCompleted(true, true);
      const res = await replaceOrUpsertInBatches(
        params.table,
        params.dbPayload,
        params.mode,
        params.conflictCol || 'id'
      );
      if (res.ok) {
        applyCloudWriteDiagnostics(params.table, undefined);
        setDataSourceLabel('supabase');
        return { ok: true };
      }
      if (res.diagnosis?.kind === 'missing_table') {
        const fb = await saveDatasetToWeRecords(params.syncMeta.tag, params.syncMeta.idPrefix, params.fullItems);
        if (fb.ok) {
          setCloudError(null);
          setCloudSynced(true);
          setDataSourceLabel('supabase');
          return { ok: true };
        }
        setCloudSynced(false);
        setCloudError(fb.error || 'تعذر الحفظ السحابي في Supabase.');
        return { ok: false, warning: fb.error || 'تعذر الحفظ السحابي في Supabase.' };
      }
      applyCloudWriteDiagnostics(params.table, res.diagnosis);
      return { ok: false, warning: toCloudWarning(res.diagnosis) };
    },
    [applyCloudWriteDiagnostics]
  );

  const importProjects = useCallback(
    async (newRows: FiberizationProjectRow[], mode: 'replace' | 'merge' = 'replace') => {
      const actor = getActiveActor().username || 'user';
      const nextRows =
        mode === 'replace'
          ? newRows
          : (() => {
              const map = new Map<string, FiberizationProjectRow>();
              projects.forEach((p) =>
                map.set(`${p.projectLongCode}__${p.projectCode}__${p.activity}`, p)
              );
              newRows.forEach((p) =>
                map.set(`${p.projectLongCode}__${p.projectCode}__${p.activity}`, p)
              );
              return Array.from(map.values());
            })();

      setProjects(nextRows);
      setDataSourceLabel('indexeddb');
      await persistLocalDataset(LS_KEYS.PROJECTS, nextRows);

      const dbPayload = nextRows.map((r) => toDbProjectRow(r, actor));
      const sync = await syncDatasetWithFallback({
        table: TABLES.PROJECTS,
        dbPayload,
        mode,
        syncMeta: FIBER_WE_SYNC_META.PROJECTS,
        fullItems: nextRows,
      });

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `FIBER-${newRows.length}`,
        details: `استيراد ${newRows.length} صف أنشطة Fiberization (${mode === 'replace' ? 'استبدال كامل' : 'دمج'})`,
      });

      return {
        success: true,
        cloudSynced: sync.ok,
        warning: sync.warning,
      };
    },
    [projects, syncDatasetWithFallback]
  );

  const importMaterials = useCallback(
    async (newItems: MaterialCatalogItem[], mode: 'replace' | 'merge' = 'merge') => {
      const nextItems =
        mode === 'replace'
          ? newItems
          : (() => {
              const map = new Map<string, MaterialCatalogItem>();
              materials.forEach((m) => map.set(m.normalizedWriteOffCode, m));
              newItems.forEach((m) => map.set(m.normalizedWriteOffCode, m));
              return Array.from(map.values());
            })();

      setMaterials(nextItems);
      await persistLocalDataset(LS_KEYS.MATERIALS, nextItems);

      const dbPayload = nextItems.map((m) => ({
        id: m.id,
        write_off_code: m.writeOffCode,
        normalized_write_off_code: m.normalizedWriteOffCode,
        item_name: m.itemName,
        item_name_alt: m.itemNameAlt || '',
        unit: m.unit,
        updated_at: new Date().toISOString(),
      }));
      const sync = await syncDatasetWithFallback({
        table: TABLES.MATERIALS,
        dbPayload,
        mode,
        conflictCol: 'normalized_write_off_code',
        syncMeta: FIBER_WE_SYNC_META.MATERIALS,
        fullItems: nextItems,
      });

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `MAT-${newItems.length}`,
        details: `استيراد ${newItems.length} صنف مهمة بأرقام الشطب`,
      });

      return {
        success: true,
        cloudSynced: sync.ok,
        warning: sync.warning,
      };
    },
    [materials, syncDatasetWithFallback]
  );

  const saveRate = useCallback(
    async (rate: ConsumptionRateItem) => {
      const actor = getActiveActor().username || 'user';
      const cleaned: ConsumptionRateItem = {
        ...rate,
        writeOffCode: cleanWriteOffCodeDisplay(rate.writeOffCode),
        normalizedWriteOffCode: normalizeWriteOffCode(rate.writeOffCode),
        ratePerMsan: Math.max(0, Number(rate.ratePerMsan) || 0),
        ratePerPassiveNode: Math.max(0, Number(rate.ratePerPassiveNode) || 0),
        updatedBy: actor,
        updatedAt: new Date().toISOString(),
      };

      const exists = rates.some((r) => r.id === cleaned.id);
      const nextRates = exists ? rates.map((r) => (r.id === cleaned.id ? cleaned : r)) : [cleaned, ...rates];
      setRates(nextRates);
      await persistLocalDataset(LS_KEYS.RATES, nextRates);

      const singleRow = {
        id: cleaned.id,
        write_off_code: cleaned.writeOffCode,
        normalized_write_off_code: cleaned.normalizedWriteOffCode,
        item_name: cleaned.itemName,
        unit: cleaned.unit,
        technology: cleaned.technology,
        stage: cleaned.stage || 'ALL',
        rate_per_msan: cleaned.ratePerMsan,
        rate_per_passive_node: cleaned.ratePerPassiveNode,
        notes: cleaned.notes || '',
        updated_by: actor,
        updated_at: cleaned.updatedAt,
      };
      const sync = await syncDatasetWithFallback({
        table: TABLES.RATES,
        dbPayload: [singleRow],
        mode: 'merge',
        syncMeta: FIBER_WE_SYNC_META.RATES,
        fullItems: nextRates,
      });

      void logActivity({
        action_type: 'تعديل موقع',
        module: 'Fiberization & Materials',
        site_code: cleaned.writeOffCode,
        details: `تحديث معدل استهلاك الصنف (${cleaned.itemName}) [${cleaned.technology}]: MSAN=${cleaned.ratePerMsan}, Passive=${cleaned.ratePerPassiveNode}`,
      });

      return { success: true, cloudSynced: sync.ok, warning: sync.warning };
    },
    [rates, syncDatasetWithFallback]
  );

  const importRates = useCallback(
    async (newRates: ConsumptionRateItem[], mode: 'replace' | 'merge' = 'merge') => {
      const actor = getActiveActor().username || 'user';
      const nextRates =
        mode === 'replace'
          ? newRates
          : (() => {
              const map = new Map<string, ConsumptionRateItem>();
              rates.forEach((r) => map.set(`${r.normalizedWriteOffCode}__${r.technology}`, r));
              newRates.forEach((r) => map.set(`${r.normalizedWriteOffCode}__${r.technology}`, r));
              return Array.from(map.values());
            })();

      setRates(nextRates);
      await persistLocalDataset(LS_KEYS.RATES, nextRates);

      const dbPayload = nextRates.map((r) => ({
        id: r.id,
        write_off_code: cleanWriteOffCodeDisplay(r.writeOffCode),
        normalized_write_off_code: normalizeWriteOffCode(r.writeOffCode),
        item_name: r.itemName,
        unit: r.unit,
        technology: r.technology,
        stage: r.stage || 'ALL',
        rate_per_msan: r.ratePerMsan,
        rate_per_passive_node: r.ratePerPassiveNode,
        notes: r.notes || '',
        updated_by: actor,
        updated_at: new Date().toISOString(),
      }));
      const sync = await syncDatasetWithFallback({
        table: TABLES.RATES,
        dbPayload,
        mode,
        syncMeta: FIBER_WE_SYNC_META.RATES,
        fullItems: nextRates,
      });
      return { success: true, cloudSynced: sync.ok, warning: sync.warning };
    },
    [rates, syncDatasetWithFallback]
  );

  const deleteRate = useCallback(
    async (rateId: string) => {
      const nextRates = rates.filter((r) => r.id !== rateId);
      setRates(nextRates);
      await persistLocalDataset(LS_KEYS.RATES, nextRates);

      const { error } = await supabaseFallback.from(TABLES.RATES).delete().eq('id', rateId);
      if (!error) {
        applyCloudWriteDiagnostics(TABLES.RATES, undefined);
        return { success: true, cloudSynced: true };
      }
      const diagnosis = diagnoseSupabaseError(TABLES.RATES, error);
      if (diagnosis.kind === 'missing_table') {
        const fb = await saveDatasetToWeRecords(FIBER_WE_SYNC_META.RATES.tag, FIBER_WE_SYNC_META.RATES.idPrefix, nextRates);
        if (fb.ok) setCloudSynced(true);
        return { success: true, cloudSynced: fb.ok, warning: fb.error };
      }
      applyCloudWriteDiagnostics(TABLES.RATES, diagnosis);
      return { success: true, cloudSynced: false, warning: toCloudWarning(diagnosis) };
    },
    [rates, applyCloudWriteDiagnostics]
  );

  const addIssuance = useCallback(
    async (record: MaterialIssuanceRecord) => {
      const actor = getActiveActor().username || 'user';
      const now = new Date().toISOString();
      const cleaned: MaterialIssuanceRecord = {
        ...record,
        writeOffCode: cleanWriteOffCodeDisplay(record.writeOffCode),
        normalizedWriteOffCode: normalizeWriteOffCode(record.writeOffCode),
        issuedQty: Math.max(0, Number(record.issuedQty) || 0),
        createdBy: actor,
        createdAt: record.createdAt || now,
        updatedAt: now,
      };

      const nextIssuances = [cleaned, ...issuances];
      setIssuances(nextIssuances);
      await persistLocalDataset(LS_KEYS.ISSUANCES, nextIssuances);

      const singleRow = {
        id: cleaned.id,
        project_long_code: cleaned.projectLongCode,
        project_code: cleaned.projectCode || '',
        project_number: cleaned.projectNumber || '',
        project_name: cleaned.projectName || '',
        company: cleaned.company || '',
        execution_sectors: cleaned.executionSectors || '',
        execution_departments: cleaned.executionDepartments || '',
        disbursement_type: cleaned.disbursementType || 'Fiberization',
        month_key: cleaned.monthKey || '',
        write_off_code: cleaned.writeOffCode,
        normalized_write_off_code: cleaned.normalizedWriteOffCode,
        item_name: cleaned.itemName,
        unit: cleaned.unit,
        issued_qty: cleaned.issuedQty,
        issue_date: cleaned.issueDate,
        source_type: cleaned.sourceType || 'manual',
        notes: cleaned.notes || '',
        created_by: actor,
        created_at: cleaned.createdAt,
        updated_at: cleaned.updatedAt,
      };
      const sync = await syncDatasetWithFallback({
        table: TABLES.ISSUANCES,
        dbPayload: [singleRow],
        mode: 'merge',
        syncMeta: FIBER_WE_SYNC_META.ISSUANCES,
        fullItems: nextIssuances,
      });

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `${cleaned.projectLongCode} | ${cleaned.writeOffCode}`,
        details: `صرف كمية ${cleaned.issuedQty} ${cleaned.unit} من (${cleaned.itemName}) لمشروع ${cleaned.projectLongCode}`,
      });

      return { success: true, cloudSynced: sync.ok, warning: sync.warning };
    },
    [issuances, syncDatasetWithFallback]
  );

  const deleteIssuance = useCallback(
    async (issuanceId: string) => {
      const nextIssuances = issuances.filter((i) => i.id !== issuanceId);
      setIssuances(nextIssuances);
      await persistLocalDataset(LS_KEYS.ISSUANCES, nextIssuances);

      const { error } = await supabaseFallback.from(TABLES.ISSUANCES).delete().eq('id', issuanceId);
      if (!error) {
        applyCloudWriteDiagnostics(TABLES.ISSUANCES, undefined);
        return { success: true, cloudSynced: true };
      }
      const diagnosis = diagnoseSupabaseError(TABLES.ISSUANCES, error);
      if (diagnosis.kind === 'missing_table') {
        const fb = await saveDatasetToWeRecords(FIBER_WE_SYNC_META.ISSUANCES.tag, FIBER_WE_SYNC_META.ISSUANCES.idPrefix, nextIssuances);
        if (fb.ok) setCloudSynced(true);
        return { success: true, cloudSynced: fb.ok, warning: fb.error };
      }
      applyCloudWriteDiagnostics(TABLES.ISSUANCES, diagnosis);
      return { success: true, cloudSynced: false, warning: toCloudWarning(diagnosis) };
    },
    [issuances, applyCloudWriteDiagnostics]
  );

  const importIssuances = useCallback(
    async (newRows: MaterialIssuanceRecord[], mode: 'replace' | 'merge' = 'replace') => {
      const actor = getActiveActor().username || 'user';
      const nextRows =
        mode === 'replace'
          ? newRows
          : (() => {
              const map = new Map<string, MaterialIssuanceRecord>();
              issuances.forEach((r) => map.set(r.id, r));
              newRows.forEach((r) => map.set(r.id, r));
              return Array.from(map.values());
            })();

      setIssuances(nextRows);
      await persistLocalDataset(LS_KEYS.ISSUANCES, nextRows);

      const dbPayload = nextRows.map((rec) => ({
        id: rec.id,
        project_long_code: rec.projectLongCode,
        project_code: rec.projectCode || '',
        project_number: rec.projectNumber || '',
        project_name: rec.projectName || '',
        company: rec.company || '',
        execution_sectors: rec.executionSectors || '',
        execution_departments: rec.executionDepartments || '',
        disbursement_type: rec.disbursementType || 'Fiberization',
        month_key: rec.monthKey || '',
        write_off_code: cleanWriteOffCodeDisplay(rec.writeOffCode),
        normalized_write_off_code: normalizeWriteOffCode(rec.writeOffCode),
        item_name: rec.itemName,
        unit: rec.unit,
        issued_qty: rec.issuedQty,
        issue_date: rec.issueDate,
        source_type: rec.sourceType || 'yomiat_import',
        notes: rec.notes || '',
        created_by: actor,
        created_at: rec.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }));
      const sync = await syncDatasetWithFallback({
        table: TABLES.ISSUANCES,
        dbPayload,
        mode,
        syncMeta: FIBER_WE_SYNC_META.ISSUANCES,
        fullItems: nextRows,
      });

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `ISS-${newRows.length}`,
        details: `استيراد ${newRows.length} حركة صرف من بيان المهمات المنصرفة (${mode === 'replace' ? 'استبدال' : 'دمج'})`,
      });

      return { success: true, cloudSynced: sync.ok, warning: sync.warning };
    },
    [issuances, syncDatasetWithFallback]
  );

  const importCompanyStock = useCallback(
    async (newRecords: CompanyStockRecord[], mode: 'replace' | 'merge' = 'replace') => {
      const actor = getActiveActor().username || 'user';
      const nextRecords =
        mode === 'replace'
          ? newRecords
          : (() => {
              const map = new Map<string, CompanyStockRecord>();
              companyStock.forEach((s) =>
                map.set(`${s.company.toUpperCase()}__${s.normalizedWriteOffCode}__${s.snapshotDate}`, s)
              );
              newRecords.forEach((s) =>
                map.set(`${s.company.toUpperCase()}__${s.normalizedWriteOffCode}__${s.snapshotDate}`, s)
              );
              return Array.from(map.values());
            })();

      setCompanyStock(nextRecords);
      await persistLocalDataset(LS_KEYS.STOCK, nextRecords);

      const dbPayload = nextRecords.map((s) => ({
        id: s.id,
        company: s.company,
        execution_sectors: s.executionSectors || '',
        write_off_code: cleanWriteOffCodeDisplay(s.writeOffCode),
        normalized_write_off_code: normalizeWriteOffCode(s.writeOffCode),
        item_name: s.itemName,
        unit: s.unit,
        stock_qty: s.stockQty,
        snapshot_date: s.snapshotDate,
        notes: s.notes || '',
        created_by: actor,
        created_at: s.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }));
      const sync = await syncDatasetWithFallback({
        table: TABLES.STOCK,
        dbPayload,
        mode,
        syncMeta: FIBER_WE_SYNC_META.STOCK,
        fullItems: nextRecords,
      });

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `STK-${newRecords.length}`,
        details: `استيراد ${newRecords.length} سجل رصيد الشركة (${mode === 'replace' ? 'استبدال' : 'دمج'})`,
      });

      return { success: true, cloudSynced: sync.ok, warning: sync.warning };
    },
    [companyStock, syncDatasetWithFallback]
  );

  const importAllocations = useCallback(
    async (newRecords: ProjectAllocationRecord[], mode: 'replace' | 'merge' = 'replace') => {
      const actor = getActiveActor().username || 'user';
      const nextRecords =
        mode === 'replace'
          ? newRecords
          : (() => {
              const map = new Map<string, ProjectAllocationRecord>();
              allocations.forEach((a) =>
                map.set(`${a.projectLongCode}__${a.company}__${a.normalizedWriteOffCode}`, a)
              );
              newRecords.forEach((a) =>
                map.set(`${a.projectLongCode}__${a.company}__${a.normalizedWriteOffCode}`, a)
              );
              return Array.from(map.values());
            })();

      setAllocations(nextRecords);
      await persistLocalDataset(LS_KEYS.ALLOCATIONS, nextRecords);

      const dbPayload = nextRecords.map((a) => ({
        id: a.id,
        project_code: a.projectCode,
        project_long_code: a.projectLongCode,
        project_number: a.projectNumber,
        project_name: a.projectName || '',
        company: a.company,
        regional_directors: a.regionalDirectors,
        execution_sectors: a.executionSectors,
        execution_departments: a.executionDepartments || '',
        execution_year: a.executionYear,
        contract_1: a.contract1,
        contract_2: a.contract2,
        contract_3: a.contract3,
        write_off_code: cleanWriteOffCodeDisplay(a.writeOffCode),
        normalized_write_off_code: normalizeWriteOffCode(a.writeOffCode),
        item_name: a.itemName,
        unit: a.unit,
        planned_qty: a.plannedQty,
        issued_qty: a.issuedQty,
        transfer_in_qty: a.transferInQty,
        transfer_out_qty: a.transferOutQty,
        fieldbook_used_qty: a.fieldbookUsedQty,
        net_balance: a.netBalance,
        remaining_with_company: a.remainingWithCompany,
        requested_qty: a.requestedQty,
        notes: a.notes || '',
        created_by: actor,
        created_at: a.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }));
      const sync = await syncDatasetWithFallback({
        table: TABLES.ALLOCATIONS,
        dbPayload,
        mode,
        syncMeta: FIBER_WE_SYNC_META.ALLOCATIONS,
        fullItems: nextRecords,
      });

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `ALLOC-${newRecords.length}`,
        details: `استيراد ${newRecords.length} سجل تخصيص من شيت التخصيص (${mode === 'replace' ? 'استبدال' : 'دمج'})`,
      });

      return { success: true, cloudSynced: sync.ok, warning: sync.warning };
    },
    [allocations, syncDatasetWithFallback]
  );

  /**
   * Completely purges all Fiberization & Materials datasets (local + IndexedDB + Supabase dedicated & fallback rows)
   * without touching FTTS Plan, Availability, or any other module.
   */
  const purgeAllFiberizationData = useCallback(async () => {
    setProjects([]);
    setMaterials([]);
    setRates([]);
    setIssuances([]);
    setCompanyStock([]);
    setAllocations([]);
    setDataSourceLabel('clean');

    wipeFiberizationLocalStorageKeys();
    await Promise.all([deleteLegacyFiberizationDatabases(), idbClearAllDatasets()]);
    markFiberizationCleanCompleted(true, false);

    const cloudPurgeRes = await purgeCloudFiberizationOnly();
    if (cloudPurgeRes.ok) {
      markFiberizationCleanCompleted(true, true);
      setCloudError(null);
    } else if (cloudPurgeRes.errors.length > 0) {
      setCloudError(cloudPurgeRes.errors[0]);
    }

    void logActivity({
      action_type: 'حذف موقع',
      module: 'Fiberization & Materials',
      site_code: 'PURGE-ALL',
      details: 'إعادة ضبط وتصفير كافة بيانات وملفات قسم Fiberization & Materials فقط',
    });

    return {
      success: true,
      cloudSynced: cloudPurgeRes.ok,
      warning: cloudPurgeRes.errors.length > 0 ? cloudPurgeRes.errors.join(' | ') : undefined,
    };
  }, []);

  const resetToBaseline = purgeAllFiberizationData;

  return {
    projects,
    materials,
    rates,
    issuances,
    companyStock,
    allocations,
    isLoading,
    cloudSynced,
    missingCloudTables,
    cloudError,
    dataSourceLabel,
    refresh: fetchAll,
    importProjects,
    importMaterials,
    saveRate,
    importRates,
    deleteRate,
    addIssuance,
    importIssuances,
    importCompanyStock,
    importAllocations,
    deleteIssuance,
    purgeAllFiberizationData,
    resetToBaseline,
  };
}

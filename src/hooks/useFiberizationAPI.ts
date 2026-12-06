// src/hooks/useFiberizationAPI.ts
// Supabase-backed + IndexedDB/localStorage + Preloaded Baseline persistence hook for Fiberization & Materials

import { useState, useEffect, useCallback } from 'react';
import { supabaseClients, supabaseFallback } from '../lib/supabase';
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
import { idbDeleteDataset, idbGetDataset, idbSetDataset } from '../utils/fiberizationStorage';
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
] as const;

const PURGE_MIGRATION_FLAG = 'ftts_fiberization_clean_v3_done';

const LS_KEYS = {
  PROJECTS: 'ftts_fiberization_projects_v3',
  MATERIALS: 'ftts_materials_catalog_v3',
  RATES: 'ftts_consumption_rates_v3',
  ISSUANCES: 'ftts_material_issuances_v3',
  STOCK: 'ftts_company_stock_v3',
  ALLOCATIONS: 'ftts_project_allocations_v3',
} as const;

const TABLES = {
  PROJECTS: 'fiberization_projects',
  MATERIALS: 'materials_catalog',
  RATES: 'material_consumption_rates',
  ISSUANCES: 'project_material_issuances',
  STOCK: 'company_stock_snapshots',
  ALLOCATIONS: 'project_material_allocations',
} as const;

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

async function fetchAllPaginated(table: string): Promise<{
  rows: any[] | null;
  diagnosis?: SupabaseErrorDiagnosis;
}> {
  let lastDiagnosis: SupabaseErrorDiagnosis | undefined;
  for (const client of [supabaseFallback, ...supabaseClients.filter((c) => c !== supabaseFallback)]) {
    try {
      const pageSize = 1000;
      let allRows: any[] = [];
      let from = 0;

      while (true) {
        const { data, error } = await client
          .from(table)
          .select('*')
          .range(from, from + pageSize - 1);

        if (error) {
          lastDiagnosis = diagnoseSupabaseError(table, error);
          if (lastDiagnosis.kind === 'missing_table' || lastDiagnosis.kind === 'missing_column' || lastDiagnosis.kind === 'rls_blocked') {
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

export function useFiberizationAPI() {
  const [projects, setProjects] = useState<FiberizationProjectRow[]>(() =>
    loadLS<FiberizationProjectRow[]>(LS_KEYS.PROJECTS, [])
  );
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

  // Clear legacy v1/v2 Fiberization caches once so old baseline data never leaks back
  useEffect(() => {
    try {
      if (!localStorage.getItem(PURGE_MIGRATION_FLAG)) {
        for (const k of LEGACY_KEYS) {
          localStorage.removeItem(k);
          void idbDeleteDataset(k);
        }
        localStorage.setItem(PURGE_MIGRATION_FLAG, '1');
      }
    } catch {
      // ignore storage access issues
    }
  }, []);

  // Hydrate larger uploaded Excel datasets from IndexedDB first, then sync with Supabase
  const fetchAll = useCallback(async () => {
    setIsLoading(true);
    try {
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

      let anySynced = false;

      if (projRes.rows !== null) {
        anySynced = true;
        if (projRes.rows.length > 0) {
          const mapped = projRes.rows.map(mapDbProjectRow);
          setProjects(mapped);
          setDataSourceLabel('supabase');
          void persistLocalDataset(LS_KEYS.PROJECTS, mapped);
        }
      }

      if (matRes.rows !== null) {
        anySynced = true;
        if (matRes.rows.length > 0) {
          const mapped = matRes.rows.map(mapDbMaterialRow);
          setMaterials(mapped);
          void persistLocalDataset(LS_KEYS.MATERIALS, mapped);
        }
      }

      if (rateRes.rows !== null) {
        anySynced = true;
        if (rateRes.rows.length > 0) {
          const mapped = rateRes.rows.map(mapDbRateRow);
          setRates(mapped);
          void persistLocalDataset(LS_KEYS.RATES, mapped);
        }
      }

      if (issRes.rows !== null) {
        anySynced = true;
        if (issRes.rows.length > 0) {
          const mapped = issRes.rows.map(mapDbIssuanceRow);
          setIssuances(mapped);
          void persistLocalDataset(LS_KEYS.ISSUANCES, mapped);
        }
      }

      if (stkRes.rows !== null) {
        anySynced = true;
        if (stkRes.rows.length > 0) {
          const mapped = stkRes.rows.map(mapDbStockRow);
          setCompanyStock(mapped);
          void persistLocalDataset(LS_KEYS.STOCK, mapped);
        }
      }

      if (allocRes.rows !== null) {
        anySynced = true;
        if (allocRes.rows.length > 0) {
          const mapped = allocRes.rows.map(mapDbAllocationRow);
          setAllocations(mapped);
          void persistLocalDataset(LS_KEYS.ALLOCATIONS, mapped);
        }
      }

      setCloudSynced(anySynced && missing.length === 0 && !nonMissingErr);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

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
      const res = await replaceOrUpsertInBatches(TABLES.PROJECTS, dbPayload, mode);
      applyCloudWriteDiagnostics(TABLES.PROJECTS, res.diagnosis);
      if (res.ok) setDataSourceLabel('supabase');

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `FIBER-${newRows.length}`,
        details: `استيراد ${newRows.length} صف أنشطة Fiberization (${mode === 'replace' ? 'استبدال كامل' : 'دمج'})`,
      });

      return {
        success: true,
        cloudSynced: res.ok,
        warning: toCloudWarning(res.diagnosis),
      };
    },
    [projects, applyCloudWriteDiagnostics]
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
      const res = await replaceOrUpsertInBatches(
        TABLES.MATERIALS,
        dbPayload,
        mode,
        'normalized_write_off_code'
      );
      applyCloudWriteDiagnostics(TABLES.MATERIALS, res.diagnosis);

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `MAT-${newItems.length}`,
        details: `استيراد ${newItems.length} صنف مهمة بأرقام الشطب`,
      });

      return {
        success: true,
        cloudSynced: res.ok,
        warning: toCloudWarning(res.diagnosis),
      };
    },
    [materials, applyCloudWriteDiagnostics]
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

      setRates((prev) => {
        const exists = prev.some((r) => r.id === cleaned.id);
        const next = exists ? prev.map((r) => (r.id === cleaned.id ? cleaned : r)) : [cleaned, ...prev];
        void persistLocalDataset(LS_KEYS.RATES, next);
        return next;
      });

      const { error } = await supabaseFallback.from(TABLES.RATES).upsert(
        {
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
        },
        { onConflict: 'id' }
      );

      const diagnosis = error ? diagnoseSupabaseError(TABLES.RATES, error) : undefined;
      applyCloudWriteDiagnostics(TABLES.RATES, diagnosis);

      void logActivity({
        action_type: 'تعديل موقع',
        module: 'Fiberization & Materials',
        site_code: cleaned.writeOffCode,
        details: `تحديث معدل استهلاك الصنف (${cleaned.itemName}) [${cleaned.technology}]: MSAN=${cleaned.ratePerMsan}, Passive=${cleaned.ratePerPassiveNode}`,
      });

      return { success: true, cloudSynced: !error, warning: toCloudWarning(diagnosis) };
    },
    [applyCloudWriteDiagnostics]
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
      const res = await replaceOrUpsertInBatches(TABLES.RATES, dbPayload, mode);
      applyCloudWriteDiagnostics(TABLES.RATES, res.diagnosis);
      return { success: true, cloudSynced: res.ok, warning: toCloudWarning(res.diagnosis) };
    },
    [rates, applyCloudWriteDiagnostics]
  );

  const deleteRate = useCallback(
    async (rateId: string) => {
      setRates((prev) => {
        const next = prev.filter((r) => r.id !== rateId);
        void persistLocalDataset(LS_KEYS.RATES, next);
        return next;
      });
      const { error } = await supabaseFallback.from(TABLES.RATES).delete().eq('id', rateId);
      const diagnosis = error ? diagnoseSupabaseError(TABLES.RATES, error) : undefined;
      applyCloudWriteDiagnostics(TABLES.RATES, diagnosis);
      return { success: true, cloudSynced: !error, warning: toCloudWarning(diagnosis) };
    },
    [applyCloudWriteDiagnostics]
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

      setIssuances((prev) => {
        const next = [cleaned, ...prev];
        void persistLocalDataset(LS_KEYS.ISSUANCES, next);
        return next;
      });

      const { error } = await supabaseFallback.from(TABLES.ISSUANCES).upsert(
        {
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
        },
        { onConflict: 'id' }
      );

      const diagnosis = error ? diagnoseSupabaseError(TABLES.ISSUANCES, error) : undefined;
      applyCloudWriteDiagnostics(TABLES.ISSUANCES, diagnosis);

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `${cleaned.projectLongCode} | ${cleaned.writeOffCode}`,
        details: `صرف كمية ${cleaned.issuedQty} ${cleaned.unit} من (${cleaned.itemName}) لمشروع ${cleaned.projectLongCode}`,
      });

      return { success: true, cloudSynced: !error, warning: toCloudWarning(diagnosis) };
    },
    [applyCloudWriteDiagnostics]
  );

  const deleteIssuance = useCallback(
    async (issuanceId: string) => {
      setIssuances((prev) => {
        const next = prev.filter((i) => i.id !== issuanceId);
        void persistLocalDataset(LS_KEYS.ISSUANCES, next);
        return next;
      });
      const { error } = await supabaseFallback.from(TABLES.ISSUANCES).delete().eq('id', issuanceId);
      const diagnosis = error ? diagnoseSupabaseError(TABLES.ISSUANCES, error) : undefined;
      applyCloudWriteDiagnostics(TABLES.ISSUANCES, diagnosis);
      return { success: true, cloudSynced: !error, warning: toCloudWarning(diagnosis) };
    },
    [applyCloudWriteDiagnostics]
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
      const res = await replaceOrUpsertInBatches(TABLES.ISSUANCES, dbPayload, mode);
      applyCloudWriteDiagnostics(TABLES.ISSUANCES, res.diagnosis);

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `ISS-${newRows.length}`,
        details: `استيراد ${newRows.length} حركة صرف من بيان المهمات المنصرفة (${mode === 'replace' ? 'استبدال' : 'دمج'})`,
      });

      return { success: true, cloudSynced: res.ok, warning: toCloudWarning(res.diagnosis) };
    },
    [issuances, applyCloudWriteDiagnostics]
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
      const res = await replaceOrUpsertInBatches(TABLES.STOCK, dbPayload, mode);
      applyCloudWriteDiagnostics(TABLES.STOCK, res.diagnosis);

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `STK-${newRecords.length}`,
        details: `استيراد ${newRecords.length} سجل رصيد الشركة (${mode === 'replace' ? 'استبدال' : 'دمج'})`,
      });

      return { success: true, cloudSynced: res.ok, warning: toCloudWarning(res.diagnosis) };
    },
    [companyStock, applyCloudWriteDiagnostics]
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
      const res = await replaceOrUpsertInBatches(TABLES.ALLOCATIONS, dbPayload, mode);
      applyCloudWriteDiagnostics(TABLES.ALLOCATIONS, res.diagnosis);

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `ALLOC-${newRecords.length}`,
        details: `استيراد ${newRecords.length} سجل تخصيص من شيت التخصيص (${mode === 'replace' ? 'استبدال' : 'دمج'})`,
      });

      return { success: true, cloudSynced: res.ok, warning: toCloudWarning(res.diagnosis) };
    },
    [allocations, applyCloudWriteDiagnostics]
  );

  /**
   * Completely purges all Fiberization & Materials datasets (local + IndexedDB + Fiberization cloud tables)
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

    const keysToWipe = [...Object.values(LS_KEYS), ...LEGACY_KEYS];
    for (const k of keysToWipe) {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore
      }
      await idbDeleteDataset(k);
    }

    const purgeErrors: string[] = [];
    for (const table of Object.values(TABLES)) {
      const { error } = await supabaseFallback.from(table).delete().neq('id', '__never__');
      if (error) {
        const diag = diagnoseSupabaseError(table, error);
        if (diag.kind !== 'missing_table') {
          purgeErrors.push(`${table}: ${diag.friendlyMessage}`);
        }
      }
    }

    void logActivity({
      action_type: 'حذف موقع',
      module: 'Fiberization & Materials',
      site_code: 'PURGE-ALL',
      details: 'إعادة ضبط وتصفير كافة بيانات وملفات قسم Fiberization & Materials فقط',
    });

    return {
      success: true,
      cloudSynced: purgeErrors.length === 0,
      warning: purgeErrors.length > 0 ? purgeErrors.join(' | ') : undefined,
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

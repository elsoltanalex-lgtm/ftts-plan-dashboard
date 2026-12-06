// src/hooks/useFiberizationAPI.ts
// Supabase-backed + localStorage fallback state & persistence hook for Fiberization & Materials

import { useState, useEffect, useCallback } from 'react';
import { supabaseClients, supabaseFallback } from '../lib/supabase';
import type {
  ConsumptionRateItem,
  FiberizationProjectRow,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
} from '../types/fiberization';
import {
  cleanWriteOffCodeDisplay,
  convertExcelDateToISO,
  normalizeTechnology,
  normalizeWriteOffCode,
} from '../utils/fiberizationExcelService';
import { getActiveActor, logActivity } from '../utils/auditService';

const LS_KEYS = {
  PROJECTS: 'ftts_fiberization_projects_v1',
  MATERIALS: 'ftts_materials_catalog_v1',
  RATES: 'ftts_consumption_rates_v1',
  ISSUANCES: 'ftts_material_issuances_v1',
} as const;

const TABLES = {
  PROJECTS: 'fiberization_projects',
  MATERIALS: 'materials_catalog',
  RATES: 'material_consumption_rates',
  ISSUANCES: 'project_material_issuances',
} as const;

// Default editable starter consumption rates matching common cabinets from "بيان المهمات بأرقام الشطب"
export const DEFAULT_CONSUMPTION_RATES: ConsumptionRateItem[] = [
  {
    id: 'rate-default-msan-800',
    writeOffCode: '008/002/0005',
    normalizedWriteOffCode: '008/002/0005',
    itemName: 'كابينة توزيع 800 خط بالمشتملات',
    unit: '( وحدة )',
    technology: 'Traditional',
    ratePerMsan: 1,
    ratePerPassiveNode: 0,
    notes: 'معدل استرشادي قابل للتعديل — كابينة MSAN رئيسية',
  },
  {
    id: 'rate-default-passive-u15',
    writeOffCode: '007/002/0148',
    normalizedWriteOffCode: '007/002/0148',
    itemName: 'كابينة باسييف U15',
    unit: '( وحدة )',
    technology: 'Traditional',
    ratePerMsan: 0,
    ratePerPassiveNode: 1,
    notes: 'معدل استرشادي قابل للتعديل — كابينة Passive لكل Node',
  },
  {
    id: 'rate-default-passive-smc22u',
    writeOffCode: '007/005/1449',
    normalizedWriteOffCode: '007/005/1449',
    itemName: 'كابينة باسييف SMC 22U',
    unit: '( وحدة )',
    technology: 'ODN',
    ratePerMsan: 0,
    ratePerPassiveNode: 1,
    notes: 'معدل استرشادي قابل للتعديل — شبكات ODN',
  },
];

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

function saveLS<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota overflow for large sheets; Supabase still persists cloud rows
  }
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
    projectName: row.project_name ? String(row.project_name) : undefined,
    company: row.company ? String(row.company) : undefined,
    executionSectors: row.execution_sectors ? String(row.execution_sectors) : undefined,
    writeOffCode: code,
    normalizedWriteOffCode: String(row.normalized_write_off_code || normalizeWriteOffCode(code)),
    itemName: String(row.item_name || ''),
    unit: String(row.unit || '( وحدة )'),
    issuedQty: Number(row.issued_qty) || 0,
    issueDate: String(row.issue_date || ''),
    notes: row.notes ? String(row.notes) : undefined,
    createdBy: row.created_by ? String(row.created_by) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function fetchAllPaginated(table: string): Promise<{ rows: any[] | null; missingTable: boolean }> {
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
          const msg = `${error.message || ''} ${error.code || ''}`.toLowerCase();
          if (msg.includes('does not exist') || msg.includes('42p01') || msg.includes('pgrst205')) {
            return { rows: null, missingTable: true };
          }
          break;
        }

        if (!Array.isArray(data) || data.length === 0) {
          return { rows: allRows, missingTable: false };
        }
        allRows = allRows.concat(data);
        if (data.length < pageSize) {
          return { rows: allRows, missingTable: false };
        }
        from += pageSize;
      }
    } catch {
      // try next client
    }
  }
  return { rows: null, missingTable: false };
}

async function upsertInBatches(
  table: string,
  records: Record<string, any>[],
  conflictCol = 'id'
): Promise<{ ok: boolean; error?: string }> {
  if (records.length === 0) return { ok: true };
  const batchSize = 250;
  for (let i = 0; i < records.length; i += batchSize) {
    const chunk = records.slice(i, i + batchSize);
    const { error } = await supabaseFallback.from(table).upsert(chunk, { onConflict: conflictCol });
    if (error) {
      return { ok: false, error: error.message };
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
  const [rates, setRates] = useState<ConsumptionRateItem[]>(() => {
    const stored = loadLS<ConsumptionRateItem[]>(LS_KEYS.RATES, []);
    return stored.length > 0 ? stored : DEFAULT_CONSUMPTION_RATES;
  });
  const [issuances, setIssuances] = useState<MaterialIssuanceRecord[]>(() =>
    loadLS<MaterialIssuanceRecord[]>(LS_KEYS.ISSUANCES, [])
  );

  const [isLoading, setIsLoading] = useState(false);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [missingCloudTables, setMissingCloudTables] = useState<string[]>([]);

  const fetchAll = useCallback(async () => {
    setIsLoading(true);
    try {
      const [projRes, matRes, rateRes, issRes] = await Promise.all([
        fetchAllPaginated(TABLES.PROJECTS),
        fetchAllPaginated(TABLES.MATERIALS),
        fetchAllPaginated(TABLES.RATES),
        fetchAllPaginated(TABLES.ISSUANCES),
      ]);

      const missing: string[] = [];
      if (projRes.missingTable) missing.push(TABLES.PROJECTS);
      if (matRes.missingTable) missing.push(TABLES.MATERIALS);
      if (rateRes.missingTable) missing.push(TABLES.RATES);
      if (issRes.missingTable) missing.push(TABLES.ISSUANCES);
      setMissingCloudTables(missing);

      let anySynced = false;

      if (projRes.rows !== null) {
        anySynced = true;
        if (projRes.rows.length > 0) {
          const mapped = projRes.rows.map(mapDbProjectRow);
          setProjects(mapped);
          saveLS(LS_KEYS.PROJECTS, mapped);
        }
      }

      if (matRes.rows !== null) {
        anySynced = true;
        if (matRes.rows.length > 0) {
          const mapped = matRes.rows.map(mapDbMaterialRow);
          setMaterials(mapped);
          saveLS(LS_KEYS.MATERIALS, mapped);
        }
      }

      if (rateRes.rows !== null) {
        anySynced = true;
        if (rateRes.rows.length > 0) {
          const mapped = rateRes.rows.map(mapDbRateRow);
          setRates(mapped);
          saveLS(LS_KEYS.RATES, mapped);
        }
      }

      if (issRes.rows !== null) {
        anySynced = true;
        if (issRes.rows.length > 0) {
          const mapped = issRes.rows.map(mapDbIssuanceRow);
          setIssuances(mapped);
          saveLS(LS_KEYS.ISSUANCES, mapped);
        }
      }

      setCloudSynced(anySynced && missing.length === 0);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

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
      saveLS(LS_KEYS.PROJECTS, nextRows);

      if (mode === 'replace') {
        await supabaseFallback.from(TABLES.PROJECTS).delete().neq('id', '__never__');
      }
      const dbPayload = nextRows.map((r) => toDbProjectRow(r, actor));
      const res = await upsertInBatches(TABLES.PROJECTS, dbPayload);

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `FIBER-${newRows.length}`,
        details: `استيراد ${newRows.length} صف أنشطة Fiberization (${mode === 'replace' ? 'استبدال كامل' : 'دمج'})`,
      });

      return { success: true, cloudSynced: res.ok, warning: res.error };
    },
    [projects]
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
      saveLS(LS_KEYS.MATERIALS, nextItems);

      if (mode === 'replace') {
        await supabaseFallback.from(TABLES.MATERIALS).delete().neq('id', '__never__');
      }
      const dbPayload = nextItems.map((m) => ({
        id: m.id,
        write_off_code: m.writeOffCode,
        normalized_write_off_code: m.normalizedWriteOffCode,
        item_name: m.itemName,
        item_name_alt: m.itemNameAlt || '',
        unit: m.unit,
        updated_at: new Date().toISOString(),
      }));
      const res = await upsertInBatches(TABLES.MATERIALS, dbPayload, 'normalized_write_off_code');

      void logActivity({
        action_type: 'إضافة موقع',
        module: 'Fiberization & Materials',
        site_code: `MAT-${newItems.length}`,
        details: `استيراد ${newItems.length} صنف مهمة بأرقام الشطب`,
      });

      return { success: true, cloudSynced: res.ok, warning: res.error };
    },
    [materials]
  );

  const saveRate = useCallback(async (rate: ConsumptionRateItem) => {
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
      saveLS(LS_KEYS.RATES, next);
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
        rate_per_msan: cleaned.ratePerMsan,
        rate_per_passive_node: cleaned.ratePerPassiveNode,
        notes: cleaned.notes || '',
        updated_by: actor,
        updated_at: cleaned.updatedAt,
      },
      { onConflict: 'id' }
    );

    void logActivity({
      action_type: 'تعديل موقع',
      module: 'Fiberization & Materials',
      site_code: cleaned.writeOffCode,
      details: `تحديث معدل استهلاك الصنف (${cleaned.itemName}) [${cleaned.technology}]: MSAN=${cleaned.ratePerMsan}, Passive=${cleaned.ratePerPassiveNode}`,
    });

    return { success: true, cloudSynced: !error, warning: error?.message };
  }, []);

  const importRates = useCallback(async (newRates: ConsumptionRateItem[], mode: 'replace' | 'merge' = 'merge') => {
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
    saveLS(LS_KEYS.RATES, nextRates);

    if (mode === 'replace') {
      await supabaseFallback.from(TABLES.RATES).delete().neq('id', '__never__');
    }

    const dbPayload = nextRates.map((r) => ({
      id: r.id,
      write_off_code: cleanWriteOffCodeDisplay(r.writeOffCode),
      normalized_write_off_code: normalizeWriteOffCode(r.writeOffCode),
      item_name: r.itemName,
      unit: r.unit,
      technology: r.technology,
      rate_per_msan: r.ratePerMsan,
      rate_per_passive_node: r.ratePerPassiveNode,
      notes: r.notes || '',
      updated_by: actor,
      updated_at: new Date().toISOString(),
    }));
    const res = await upsertInBatches(TABLES.RATES, dbPayload);
    return { success: true, cloudSynced: res.ok, warning: res.error };
  }, [rates]);

  const deleteRate = useCallback(async (rateId: string) => {
    setRates((prev) => {
      const next = prev.filter((r) => r.id !== rateId);
      saveLS(LS_KEYS.RATES, next);
      return next;
    });
    const { error } = await supabaseFallback.from(TABLES.RATES).delete().eq('id', rateId);
    return { success: true, cloudSynced: !error, warning: error?.message };
  }, []);

  const addIssuance = useCallback(async (record: MaterialIssuanceRecord) => {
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
      saveLS(LS_KEYS.ISSUANCES, next);
      return next;
    });

    const { error } = await supabaseFallback.from(TABLES.ISSUANCES).upsert(
      {
        id: cleaned.id,
        project_long_code: cleaned.projectLongCode,
        project_code: cleaned.projectCode || '',
        project_name: cleaned.projectName || '',
        company: cleaned.company || '',
        execution_sectors: cleaned.executionSectors || '',
        write_off_code: cleaned.writeOffCode,
        normalized_write_off_code: cleaned.normalizedWriteOffCode,
        item_name: cleaned.itemName,
        unit: cleaned.unit,
        issued_qty: cleaned.issuedQty,
        issue_date: cleaned.issueDate,
        notes: cleaned.notes || '',
        created_by: actor,
        created_at: cleaned.createdAt,
        updated_at: cleaned.updatedAt,
      },
      { onConflict: 'id' }
    );

    void logActivity({
      action_type: 'إضافة موقع',
      module: 'Fiberization & Materials',
      site_code: `${cleaned.projectLongCode} | ${cleaned.writeOffCode}`,
      details: `صرف كمية ${cleaned.issuedQty} ${cleaned.unit} من (${cleaned.itemName}) لمشروع ${cleaned.projectLongCode}`,
    });

    return { success: true, cloudSynced: !error, warning: error?.message };
  }, []);

  const deleteIssuance = useCallback(async (issuanceId: string) => {
    setIssuances((prev) => {
      const next = prev.filter((i) => i.id !== issuanceId);
      saveLS(LS_KEYS.ISSUANCES, next);
      return next;
    });
    const { error } = await supabaseFallback.from(TABLES.ISSUANCES).delete().eq('id', issuanceId);
    return { success: true, cloudSynced: !error, warning: error?.message };
  }, []);

  return {
    projects,
    materials,
    rates,
    issuances,
    isLoading,
    cloudSynced,
    missingCloudTables,
    refresh: fetchAll,
    importProjects,
    importMaterials,
    saveRate,
    importRates,
    deleteRate,
    addIssuance,
    deleteIssuance,
  };
}

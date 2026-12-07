import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockOps = vi.hoisted(() => ({
  deletes: [] as Array<{ table: string; filterCol?: string; filterVal?: string }>,
  weQuotaRestricted: false,
}));

function makeChain(table: string) {
  let op = 'select';
  const filters: Record<string, string> = {};
  const chain: any = {
    select() {
      op = 'select';
      return chain;
    },
    delete() {
      op = 'delete';
      return chain;
    },
    neq(col: string, val: string) {
      filters[col] = `neq:${val}`;
      return chain;
    },
    ilike(col: string, val: string) {
      filters[col] = `ilike:${val}`;
      return chain;
    },
    then(resolve: any, reject: any) {
      if (op === 'delete') {
        const key = Object.keys(filters)[0];
        mockOps.deletes.push({
          table,
          filterCol: key,
          filterVal: key ? filters[key] : undefined,
        });
      }
      if (table === 'we_records' && mockOps.weQuotaRestricted) {
        return Promise.resolve({
          data: null,
          error: { message: 'exceed_egress_quota' },
        }).then(resolve, reject);
      }
      if (table !== 'we_records') {
        return Promise.resolve({
          data: null,
          error: { code: 'PGRST205', message: `Could not find the table 'public.${table}'` },
        }).then(resolve, reject);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    },
  };
  return chain;
}

vi.mock('../../lib/supabase', () => {
  const client = {
    from: (t: string) => makeChain(t),
    storage: {
      from: () => ({
        list: async () => ({ data: [], error: null }),
        remove: async () => ({ data: [], error: null }),
      }),
    },
  };
  return {
    supabase: client,
    supabaseFallback: client,
    supabaseClients: [client],
    isTableKnownMissing: () => false,
    markTableMissing: () => {},
    isQuotaError: (e: any) => String(e?.message || e || '').toLowerCase().includes('exceed_egress_quota'),
    markClientQuotaRestricted: () => {},
    getClientQuotaRestriction: () => null,
  };
});

import {
  FIBERIZATION_CLEAN_LOCAL_FLAG,
  FIBERIZATION_LS_KEYS,
  ensureLocalFiberizationPurgeOnce,
  purgeCloudFiberizationOnly,
} from '../useFiberizationAPI';

const memMap = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined' || typeof globalThis.localStorage.key !== 'function') {
  (globalThis as any).localStorage = {
    get length() {
      return memMap.size;
    },
    key: (idx: number) => Array.from(memMap.keys())[idx] ?? null,
    getItem: (k: string) => (memMap.has(k) ? memMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      memMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      memMap.delete(k);
    },
    clear: () => memMap.clear(),
  };
}

describe('Fiberization & Materials clean purge isolation', () => {
  beforeEach(() => {
    memMap.clear();
    mockOps.deletes = [];
    mockOps.weQuotaRestricted = false;
  });

  it('clears all yesterday Fiberization v1/v2/v3 localStorage entries while preserving FTTS Plan & Availability caches 100% intact', () => {
    globalThis.localStorage.setItem('ftts_fiberization_projects_v3', '[{"projectCode":"OLD-177"}]');
    globalThis.localStorage.setItem('ftts_materials_catalog_v3', '[{"writeOffCode":"W-1"}]');
    globalThis.localStorage.setItem('ftts_consumption_rates_v3', '[{"id":"r-1"}]');
    globalThis.localStorage.setItem('ftts_material_issuances_v3', '[{"id":"i-1"}]');
    globalThis.localStorage.setItem('ftts_company_stock_v3', '[{"id":"s-1"}]');
    globalThis.localStorage.setItem('ftts_project_allocations_v3', '[{"id":"a-1"}]');
    globalThis.localStorage.setItem(FIBERIZATION_LS_KEYS.PROJECTS, '[{"projectCode":"OLD-V4"}]');
    globalThis.localStorage.setItem('ftts_fiberization_clean_v3_done', '1');
    globalThis.localStorage.setItem('ftts_fiberization_clean_20261207_local_done', '1');
    globalThis.localStorage.setItem('ftts_fiberization_clean_20261207_cloud_done', '1');

    // Non-Fiberization modules that MUST stay untouched
    globalThis.localStorage.setItem('we_records_live_v3', '[{"site code":"LALXN100"}]');
    globalThis.localStorage.setItem('availability_etaha_records_v7_368', '[{"Code":"ETAH-1"}]');
    globalThis.localStorage.setItem('ftts_vodafone_records_v3', '[{"siteCode":"VDF-1"}]');
    globalThis.localStorage.setItem('ftts_orange_records_v3', '[{"siteCode":"ORG-1"}]');
    globalThis.localStorage.setItem('digital_transformation_records_v3_496', '[{"الكود":"DT-1"}]');

    ensureLocalFiberizationPurgeOnce();

    for (const k of [
      ...Object.values(FIBERIZATION_LS_KEYS),
      'ftts_fiberization_projects_v3',
      'ftts_materials_catalog_v3',
      'ftts_consumption_rates_v3',
      'ftts_material_issuances_v3',
      'ftts_company_stock_v3',
      'ftts_project_allocations_v3',
      'ftts_fiberization_clean_v3_done',
      'ftts_fiberization_clean_20261207_local_done',
      'ftts_fiberization_clean_20261207_cloud_done',
    ]) {
      expect(globalThis.localStorage.getItem(k)).toBeNull();
    }
    expect(globalThis.localStorage.getItem(FIBERIZATION_CLEAN_LOCAL_FLAG)).toBe('1');

    // Verify FTTS Plan & Availability remained completely untouched
    expect(globalThis.localStorage.getItem('we_records_live_v3')).toBe('[{"site code":"LALXN100"}]');
    expect(globalThis.localStorage.getItem('availability_etaha_records_v7_368')).toBe('[{"Code":"ETAH-1"}]');
    expect(globalThis.localStorage.getItem('ftts_vodafone_records_v3')).toBe('[{"siteCode":"VDF-1"}]');
    expect(globalThis.localStorage.getItem('ftts_orange_records_v3')).toBe('[{"siteCode":"ORG-1"}]');
    expect(globalThis.localStorage.getItem('digital_transformation_records_v3_496')).toBe('[{"الكود":"DT-1"}]');
  });

  it('scopes Supabase we_records deletion strictly to __FTTS_FIBER_% rows and never deletes FTTS/Availability rows', async () => {
    const res = await purgeCloudFiberizationOnly();
    expect(res.ok).toBe(true);
    const weDelete = mockOps.deletes.find((d) => d.table === 'we_records');
    expect(weDelete).toEqual({
      table: 'we_records',
      filterCol: 'site_code',
      filterVal: 'ilike:__FTTS_FIBER_%',
    });
  });

  it('surfaces clear quota warning if Supabase returns exceed_egress_quota during cloud purge', async () => {
    mockOps.weQuotaRestricted = true;
    const res = await purgeCloudFiberizationOnly();
    expect(res.ok).toBe(false);
    expect(res.errors.join(' ')).toContain('exceed_egress_quota');
  });
});

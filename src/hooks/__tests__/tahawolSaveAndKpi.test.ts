import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  primaryHandler: null as null | ((table: string, op: string, args: any) => Promise<any>),
  secondaryHandler: null as null | ((table: string, op: string, args: any) => Promise<any>),
  removedDeletedCodes: [] as string[],
}));

function makeMockClient(getHandler: () => ((table: string, op: string, args: any) => Promise<any>) | null) {
  return {
    from(table: string) {
      let currentOp = 'select';
      let currentPayload: any = null;
      const filters: Record<string, any> = {};
      const chain: any = {
        select(cols?: string) {
          filters.selectCols = cols;
          return chain;
        },
        update(payload: any) {
          currentOp = 'update';
          currentPayload = payload;
          return chain;
        },
        insert(payload: any) {
          currentOp = 'insert';
          currentPayload = payload;
          return chain;
        },
        upsert(payload: any, opts?: any) {
          currentOp = 'upsert';
          currentPayload = payload;
          filters.upsertOpts = opts;
          return chain;
        },
        eq(col: string, val: any) {
          filters[`eq:${col}`] = val;
          return chain;
        },
        ilike(col: string, val: any) {
          filters[`ilike:${col}`] = val;
          return chain;
        },
        in(col: string, val: any) {
          filters[`in:${col}`] = val;
          return chain;
        },
        or() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        then(resolve: any, reject: any) {
          const handler = getHandler();
          const p = handler
            ? handler(table, currentOp, { payload: currentPayload, filters })
            : Promise.resolve({ data: [], error: null });
          return p.then(resolve, reject);
        },
      };
      return chain;
    },
    storage: {
      listBuckets: async () => ({ data: [], error: null }),
      from: () => ({
        upload: async () => ({ data: null, error: new Error('Bucket not found') }),
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
      }),
    },
  };
}

vi.mock('../../lib/supabase', () => {
  const primary = makeMockClient(() => mockState.primaryHandler);
  const secondary = makeMockClient(() => mockState.secondaryHandler);
  return {
    supabase: primary,
    supabaseFallback: secondary,
    supabaseClients: [primary, secondary],
    STORAGE_BUCKETS: { ATTACHMENTS: 'site-attachments', DATASETS: 'excel-uploads' },
    isUUID: (v: unknown) =>
      typeof v === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim()),
    isTableKnownMissing: () => false,
    markTableMissing: () => {},
    isQuotaError: (e: any) => String(e?.message || e || '').toLowerCase().includes('exceed_egress_quota'),
    markClientQuotaRestricted: () => {},
    getClientQuotaRestriction: () => null,
  };
});

vi.mock('../../utils/deletedSitesSync', () => ({
  fetchCloudDeletedCodes: async () => new Set<string>(),
  addCloudDeletedCodes: async () => {},
  removeCloudDeletedCode: async (code: string) => {
    mockState.removedDeletedCodes.push(code);
  },
  getLocalDeletedCodes: () => new Set<string>(),
  normalizeSiteCode: (c: any) => String(c || '').trim().toUpperCase(),
  SYNC_DELETED_CODES_ID: 'deleted',
  SYNC_DELETED_CODES_SITE_CODE: '__SYNC__',
  SYNC_APP_USERS_ID: 'users',
  SYNC_APP_USERS_SITE_CODE: '__USERS__',
  isSystemSyncRecord: () => false,
}));

vi.mock('../../utils/auditService', () => ({
  logActivity: () => {},
  buildRecordDiffSummary: () => 'updated',
  getActiveActor: () => ({ displayName: 'شريف', username: 'sherif' }),
}));

import {
  normalizeTahawolRecord,
  persistTahawolRecord,
  loadStoredTahawolRecords,
  saveStoredTahawolRecords,
  isTahawolExternalDone,
  isDigitalTransformationOverallDone,
  computeTahawolKpis,
  mapTahawolRecordToSiteRecord,
  type TahawolRecord,
} from '../useTahawolAPI';

const memStorage = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memStorage.delete(k);
    },
    clear: () => memStorage.clear(),
  };
}

describe('Digital Transformation (Tahawol) save & persistence', () => {
  beforeEach(() => {
    memStorage.clear();
    saveStoredTahawolRecords([]);
    mockState.primaryHandler = null;
    mockState.secondaryHandler = null;
    mockState.removedDeletedCodes = [];
  });

  it('normalizes nested data and syncs both internal path spellings', () => {
    const row = {
      id: '50-35-2665-31',
      code: '50-35-2665-31',
      updated_at: '2026-12-13T10:00:00.000Z',
      data: {
        الكود: '50-35-2665-31',
        'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
        'المسار الداخلى': 'تم التنفيذ',
        data: { stale: true },
      },
    };
    const normalized = normalizeTahawolRecord(row);
    expect(normalized._id).toBe('50-35-2665-31');
    expect(normalized['الكود']).toBe('50-35-2665-31');
    expect((normalized as any).data).toBeUndefined();
    expect(normalized['المسار الداخلى']).toBe('تم التنفيذ');
    expect(normalized['المسار الداخلي']).toBe('تم التنفيذ');
  });

  it('persists update to tahawol_records, confirms returned row via .select(), and keeps updated status on refresh', async () => {
    const initial: TahawolRecord = {
      _id: '50-35-2665-31',
      code: '50-35-2665-31',
      الكود: '50-35-2665-31',
      'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
      'الادارة العامة': 'شرق الدلتا الأولى',
      'المسار الخارجي': 'جاري تصاريح',
      'التصنيف النهائي': 'جاري تصاريح',
    };
    saveStoredTahawolRecords([initial]);

    const capturedUpdates: any[] = [];
    mockState.primaryHandler = async (table, op, args) => {
      if (table === 'tahawol_records' && op === 'update') {
        capturedUpdates.push(args);
        const confirmedRow = {
          id: '50-35-2665-31',
          code: '50-35-2665-31',
          tags: [],
          updated_at: '2026-12-13T11:00:00.000Z',
          data: args.payload.data,
        };
        return { data: [confirmedRow], error: null };
      }
      return { data: [], error: null };
    };

    const syncedStates: TahawolRecord[][] = [];
    const updatedRecord: TahawolRecord = {
      ...initial,
      'المسار الخارجي': 'تم التنفيذ',
      'المسار الداخلي': 'تم التنفيذ',
      'التصنيف النهائي': 'تم الانتهاء',
    };

    const res = await persistTahawolRecord(updatedRecord, (next) => syncedStates.push(next));

    expect(res.success).toBe(true);
    expect(res.cloudSaved).toBe(true);
    expect(capturedUpdates.length).toBeGreaterThanOrEqual(1);
    expect(capturedUpdates[0].filters['eq:id']).toBe('50-35-2665-31');
    expect(capturedUpdates[0].payload.data['المسار الخارجي']).toBe('تم التنفيذ');
    expect(capturedUpdates[0].payload.data['المسار الداخلى']).toBe('تم التنفيذ');
    expect(capturedUpdates[0].payload.data.data).toBeUndefined();
    expect(res.record?.['التصنيف النهائي']).toBe('تم الانتهاء');

    const stored = loadStoredTahawolRecords();
    expect(stored[0]['التصنيف النهائي']).toBe('تم الانتهاء');
    expect(syncedStates[syncedStates.length - 1][0]['المسار الخارجي']).toBe('تم التنفيذ');
  });

  it('falls back to upsert when update matches 0 rows and saves new record with .select() confirmation', async () => {
    const existingSeed: TahawolRecord = {
      _id: '50-00-0001-31',
      code: '50-00-0001-31',
      الكود: '50-00-0001-31',
      'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
      'التصنيف النهائي': 'جاري معاينة',
    };
    saveStoredTahawolRecords([existingSeed]);

    const ops: string[] = [];
    mockState.primaryHandler = async (table, op, args) => {
      if (table === 'tahawol_records') {
        ops.push(op);
        if (op === 'update') {
          return { data: [], error: null };
        }
        if (op === 'upsert') {
          return {
            data: [
              {
                id: args.payload.id,
                code: args.payload.code,
                updated_at: args.payload.updated_at,
                data: args.payload.data,
              },
            ],
            error: null,
          };
        }
      }
      return { data: [], error: null };
    };

    const newRec: TahawolRecord = {
      code: '50-99-1234-31',
      الكود: '50-99-1234-31',
      'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
      'الادارة العامة': 'شرق الدلتا الأولى',
      'المسار الخارجي': 'تم التنفيذ خارجي',
      'التصنيف النهائي': 'تم الانتهاء من المسار الخارجي',
    };

    const res = await persistTahawolRecord(newRec);
    expect(res.success).toBe(true);
    expect(res.cloudSaved).toBe(true);
    expect(ops).toContain('update');
    expect(ops).toContain('upsert');
    const stored = loadStoredTahawolRecords();
    expect(stored).toHaveLength(2);
    expect(stored.some((r) => r['الكود'] === '50-99-1234-31')).toBe(true);
  });

  it('rolls back local state and returns explicit error when Supabase rejects with RLS or returns 0 rows', async () => {
    const initial: TahawolRecord = {
      _id: '50-35-2665-31',
      code: '50-35-2665-31',
      الكود: '50-35-2665-31',
      'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
      'التصنيف النهائي': 'جاري تصاريح',
    };
    saveStoredTahawolRecords([initial]);

    mockState.primaryHandler = async (table, op) => {
      if (table === 'tahawol_records') {
        return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
      }
      if (op === 'update' || op === 'insert') {
        return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
      }
      return { data: [], error: null };
    };

    const syncedStates: TahawolRecord[][] = [];
    const res = await persistTahawolRecord(
      { ...initial, 'التصنيف النهائي': 'تم الانتهاء' },
      (next) => syncedStates.push(next)
    );

    expect(res.success).toBe(false);
    expect(res.cloudSaved).toBe(false);
    expect(res.error).toContain('RLS');
    expect(res.error).toContain('صلاحيات الوصول');
    // Verify rollback restored pre-save status
    const storedAfterFailure = loadStoredTahawolRecords();
    expect(storedAfterFailure).toHaveLength(1);
    expect(storedAfterFailure[0]['التصنيف النهائي']).toBe('جاري تصاريح');
    expect(syncedStates[syncedStates.length - 1][0]['التصنيف النهائي']).toBe('جاري تصاريح');
  });
});

describe('Digital Transformation KPI cards external-done count', () => {
  it('recognizes all normalized external-done variants and final classification phrases', () => {
    expect(isTahawolExternalDone({ 'المسار الخارجي': 'تم التنفيذ' })).toBe(true);
    expect(isTahawolExternalDone({ 'المسار الخارجي': 'تم الانتهاء من المسار الخارجي' })).toBe(true);
    expect(isTahawolExternalDone({ 'المسار الخارجي': 'تم   التنفيذ   خارجى' })).toBe(true);
    expect(isTahawolExternalDone({ externalPath: 'تم الانتهاء من المسار الخارجى' })).toBe(true);
    expect(
      isTahawolExternalDone({
        'المسار الخارجي': 'جاري تصاريح',
        'التصنيف النهائي': 'تم الانتهاء خارجي ومتوقف عميل',
      })
    ).toBe(true);
    expect(
      isTahawolExternalDone({
        externalPath: 'جاري تصاريح',
        classification: 'تم التنفيذ خارجي ومتوقف عميل',
      })
    ).toBe(true);
    expect(
      isTahawolExternalDone({
        'المسار الخارجي': 'جاري تصاريح',
        'التصنيف النهائي': 'جاري تصاريح',
      })
    ).toBe(false);
  });

  it('counts 12 external-done sites in شرق الدلتا الأولى including 10 explicit + 2 تم الانتهاء خارجي ومتوقف عميل', () => {
    const sharq1Records: TahawolRecord[] = [];
    for (let i = 1; i <= 10; i++) {
      sharq1Records.push({
        _id: `SH1-${i}`,
        الكود: `SH1-${i}`,
        'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
        'الادارة العامة': 'شرق الدلتا الأولى',
        'المسار الخارجي': 'تم التنفيذ',
        'المسار الداخلى': 'تم التنفيذ',
        'التصنيف النهائي': 'تم الانتهاء',
      });
    }
    // Two real-world rows whose external path wasn't flipped to 'تم التنفيذ' yet
    // even though their final classification explicitly records external completion
    sharq1Records.push(
      {
        _id: '50-35-2665-31',
        الكود: '50-35-2665-31',
        'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
        'الادارة العامة': 'شرق الدلتا الأولى',
        'المسار الخارجي': 'جاري تصاريح',
        'المسار الداخلى': 'مسئولية العميل',
        'التصنيف النهائي': 'تم الانتهاء خارجي ومتوقف عميل',
      },
      {
        _id: '50-35-2666-31',
        الكود: '50-35-2666-31',
        'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
        'الادارة العامة': 'شرق الدلتا الأولى',
        'المسار الخارجي': 'جاري تصاريح',
        'المسار الداخلى': 'مسئولية العميل',
        'التصنيف النهائي': 'تم الانتهاء خارجي ومتوقف عميل',
      }
    );
    // Non-external-done rows in the same administration
    for (let i = 1; i <= 17; i++) {
      sharq1Records.push({
        _id: `SH1-P-${i}`,
        الكود: `SH1-P-${i}`,
        'قطاع التنفيذ': 'قطاع تنفيذ الشبكات الشرقيه',
        'الادارة العامة': 'شرق الدلتا الأولى',
        'المسار الخارجي': 'جاري تصاريح',
        'المسار الداخلى': 'جاري المعاينة',
        'التصنيف النهائي': 'جاري تصاريح',
      });
    }

    const mappedSites = sharq1Records.map((r, idx) => mapTahawolRecordToSiteRecord(r, idx));
    const kpis = computeTahawolKpis(mappedSites);

    expect(kpis.totalSites).toBe(29);
    expect(kpis.externalDone).toBe(12);
    expect(mappedSites.filter((s) => isTahawolExternalDone(s)).length).toBe(12);
    expect(kpis.overallDone).toBe(10);
    expect(isDigitalTransformationOverallDone(mappedSites[10])).toBe(false);
  });
});

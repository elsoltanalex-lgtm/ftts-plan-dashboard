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
          if (currentOp === 'select') currentOp = 'select';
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
    supabase: secondary,
    supabaseFallback: primary,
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
  persistVodafoneRecord,
  buildVodafoneCloudPayload,
  loadStoredVodafoneRecords,
  saveStoredVodafoneRecords,
} from '../useVodafoneAPI';
import { normalizeVodafoneRecord, normalizeVodafoneStalledLabel } from '../../utils/vodafoneNormalizer';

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

describe('Vodafone save & refresh persistence regression', () => {
  const existingUuid = 'bfc102ea-cf9e-4c88-ad1b-d4f20fa1458a';

  beforeEach(() => {
    memStorage.clear();
    saveStoredVodafoneRecords([]);
    mockState.primaryHandler = null;
    mockState.secondaryHandler = null;
    mockState.removedDeletedCodes = [];
  });

  it('normalizes Supabase vodafone_records row letting updated data JSONB override stale top-level SQL columns', () => {
    const dbRowWithStaleColumns = {
      id: existingUuid,
      site_code: '2031',
      status: 'جاري تصاريح',
      classification: 'تم التسليم',
      'التصنيف': 'تم التسليم',
      updated_at: '2026-12-09T12:00:00.000Z',
      created_at: '2026-12-01T00:00:00.000Z',
      data: {
        company: 'Vodafone',
        site_code: '2031',
        'Site code': '2031',
        'التصنيف': 'جاري تصاريح',
        classification: 'جاري تصاريح',
        status: 'جاري تصاريح',
        _lastModifiedAt: '2026-12-09T12:00:00.000Z',
      },
    };

    const normalized = normalizeVodafoneRecord(dbRowWithStaleColumns);
    expect(normalized._id).toBe(existingUuid);
    expect(normalized['التصنيف']).toBe('جاري تصاريح');
    expect(normalized.classification).toBe('جاري تصاريح');
    expect(normalized.status).toBe('جاري تصاريح');
  });

  it('canonicalizes "جاري التصاريح" to "جاري تصاريح" and keeps all classification fields synced in payload', () => {
    expect(normalizeVodafoneStalledLabel('جاري التصاريح')).toBe('جاري تصاريح');

    const payload = buildVodafoneCloudPayload(
      {
        'Site code': '2031',
        'Site name': 'Alexandria Site',
        'رئاسة قطاعات التنفيذ': 'اسكندرية والساحل الشمالى',
        'التصنيف': 'جاري تصاريح',
      },
      '2031',
      'vodafone_records',
      '2026-12-09T12:00:00.000Z',
      existingUuid
    );

    expect(payload.status).toBe('جاري تصاريح');
    expect(payload.classification).toBe('جاري تصاريح');
    expect(payload['التصنيف']).toBe('جاري تصاريح');
    expect(payload['Site code']).toBe('2031');
    expect(payload['site code']).toBe('2031');
    expect(payload[' Site code']).toBe('2031');
    expect(payload.data['التصنيف']).toBe('جاري تصاريح');
  });

  it('updates by UUID first when transitioning "تم التسليم" -> "جاري التصاريح", clears stale completed subfields, and persists across refresh', async () => {
    saveStoredVodafoneRecords([
      normalizeVodafoneRecord({
        _id: existingUuid,
        'Site code': '2031',
        'Site name': 'Test Site 2031',
        'التصنيف': 'تم التسليم',
        'التصنيف (مدني)': 'تم التسليم',
        'التصنيف (كهربي)': 'تم التسليم',
        'المرحله الكهربيه': 'تم التسليم',
      }),
    ]);

    const ops: Array<{ table: string; op: string; filters: any; payload: any }> = [];
    let simulatedDbRow: Record<string, any> = {
      id: existingUuid,
      site_code: '2031',
      status: 'تم التسليم',
      classification: 'تم التسليم',
      'التصنيف': 'تم التسليم',
      updated_at: '2026-12-08T00:00:00.000Z',
      created_at: '2026-12-01T00:00:00.000Z',
      data: {
        'Site code': '2031',
        'التصنيف': 'تم التسليم',
      },
    };

    mockState.primaryHandler = async (table, op, { payload, filters }) => {
      ops.push({ table, op, filters: { ...filters }, payload });
      if (table === 'vodafone_records' && op === 'update' && filters['eq:id'] === existingUuid) {
        simulatedDbRow = {
          ...simulatedDbRow,
          ...payload,
          id: existingUuid,
        };
        return { data: [simulatedDbRow], error: null };
      }
      return { data: [], error: null };
    };

    const syncedStates: any[] = [];
    const res = await persistVodafoneRecord(
      {
        _id: existingUuid,
        'Site code': '2031',
        'Site name': 'Test Site 2031',
        'التصنيف': 'جاري التصاريح',
        'التصنيف (مدني)': 'تم التسليم',
        'التصنيف (كهربي)': 'تم التسليم',
        'المرحله الكهربيه': 'تم التسليم',
      },
      (records) => syncedStates.push(records)
    );

    expect(res.success).toBe(true);
    expect(res.cloudSaved).toBe(true);

    // Must update directly by UUID first without issuing any upsert/insert
    expect(ops).toHaveLength(1);
    expect(ops[0].op).toBe('update');
    expect(ops[0].filters['eq:id']).toBe(existingUuid);
    expect(ops[0].payload.status).toBe('جاري تصاريح');
    expect(ops[0].payload.classification).toBe('جاري تصاريح');
    expect(ops[0].payload['التصنيف']).toBe('جاري تصاريح');
    expect(ops[0].payload.data['التصنيف']).toBe('جاري تصاريح');
    expect(ops[0].payload.data['التصنيف (مدني)']).toBe('');
    expect(ops[0].payload.data['التصنيف (كهربي)']).toBe('');
    expect(ops[0].payload.data['المرحله الكهربيه']).toBe('');

    // Simulate full page refresh reloading directly from simulated Postgres row
    const afterRefresh = normalizeVodafoneRecord(simulatedDbRow);
    expect(afterRefresh['التصنيف']).toBe('جاري تصاريح');
    expect(afterRefresh.status).toBe('جاري تصاريح');
    expect(afterRefresh.classification).toBe('جاري تصاريح');
    expect(syncedStates[syncedStates.length - 1][0]['التصنيف']).toBe('جاري تصاريح');
  });

  it('rolls back local cache and returns explicit error when UPDATE affects 0 rows for an existing DB UUID (never fakes success)', async () => {
    saveStoredVodafoneRecords([
      normalizeVodafoneRecord({
        _id: existingUuid,
        'Site code': '2031',
        'التصنيف': 'تم التسليم',
      }),
    ]);

    mockState.primaryHandler = async () => ({ data: [], error: null });
    mockState.secondaryHandler = async () => ({ data: [], error: null });

    const syncedStates: any[] = [];
    const res = await persistVodafoneRecord(
      {
        _id: existingUuid,
        'Site code': '2031',
        'التصنيف': 'جاري تصاريح',
      },
      (records) => syncedStates.push(records)
    );

    expect(res.success).toBe(false);
    expect(res.cloudSaved).toBe(false);
    expect(res.error).toContain('0 صفوف');

    // Local cache & React state must roll back cleanly to "تم التسليم"
    const storedAfterFailure = loadStoredVodafoneRecords();
    expect(storedAfterFailure[0]['التصنيف']).toBe('تم التسليم');
    expect(syncedStates[syncedStates.length - 1][0]['التصنيف']).toBe('تم التسليم');
  });

  it('rolls back local cache and surfaces database permission/RLS error on update failure', async () => {
    saveStoredVodafoneRecords([
      normalizeVodafoneRecord({
        _id: existingUuid,
        'Site code': '2031',
        'التصنيف': 'تم التسليم',
      }),
    ]);

    mockState.primaryHandler = async () => ({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });

    const res = await persistVodafoneRecord({
      _id: existingUuid,
      'Site code': '2031',
      'التصنيف': 'جاري تصاريح',
    });

    expect(res.success).toBe(false);
    expect(res.cloudSaved).toBe(false);
    expect(res.error).toBeTruthy();
    expect(loadStoredVodafoneRecords()[0]['التصنيف']).toBe('تم التسليم');
  });
});

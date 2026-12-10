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
        select() {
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
  getActiveActor: () => ({ displayName: 'هشام نجم', username: 'h.negm' }),
}));

import { saveRecord, loadStoredWeRecords, normalizeRecord } from '../useWeAPI';
import { formatSupabaseSaveError } from '../../utils/siteValidation';
import { getCanonicalSiteSector } from '../../utils/sectorPermissions';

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

describe('WE saveRecord flow ("تم الانتهاء" + proof attachment + cloud errors)', () => {
  beforeEach(() => {
    memStorage.clear();
    mockState.primaryHandler = null;
    mockState.secondaryHandler = null;
    mockState.removedDeletedCodes = [];
  });

  it('persists "تم الانتهاء", delivery date, and proof Data URL across case-insensitive match without dropping attachment', async () => {
    const updatedPayloads: any[] = [];
    const existingUuid = '11111111-2222-3333-4444-555555555555';

    mockState.primaryHandler = async (table, op, { payload, filters }) => {
      if (table !== 'we_records') return { data: null, error: { code: 'PGRST205', message: 'missing table' } };
      if (op === 'update' && (filters['eq:site_code'] || filters['eq:site code'])) {
        // Simulate case variance in DB ('lalxn100' vs 'LALXN100')
        return { data: [], error: null };
      }
      if (op === 'select' && filters['ilike:site_code']) {
        return { data: [{ id: existingUuid, site_code: 'lalxn100', updated_at: '2026-12-01T00:00:00Z' }], error: null };
      }
      if (op === 'select' && filters['ilike:site code']) {
        return { data: [], error: null };
      }
      if (op === 'update' && filters['in:id']) {
        updatedPayloads.push({ ids: filters['in:id'], payload });
        return {
          data: [
            {
              id: existingUuid,
              site_code: 'LALXN100',
              'site code': 'LALXN100',
              updated_at: payload.updated_at,
              data: payload.data,
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    };

    const res = await saveRecord(
      {
        'site code': 'LALXN100',
        'Exc sector': 'إسكندرية و الساحل',
        'التصنيف': 'تم الانتهاء',
        'تاريخ التسليم': '2026-12-07',
        'التاريخ الفعلى للانتهاء': '2026-12-07',
        'المستند': 'proof.pdf (120.0 KB)',
        documentUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
      },
      false,
      true
    );

    expect(res.success).toBe(true);
    expect(res.action).toBe('updated');
    expect(updatedPayloads).toHaveLength(1);
    expect(updatedPayloads[0].ids).toEqual([existingUuid]);
    expect(updatedPayloads[0].payload.data['التصنيف']).toBe('تم الانتهاء');
    expect(updatedPayloads[0].payload.data['تاريخ التسليم']).toBe('2026-12-07');
    expect(updatedPayloads[0].payload.data.documentUrl).toBe('data:application/pdf;base64,JVBERi0xLjQK');
    expect(res.record?.documentUrl).toBe('data:application/pdf;base64,JVBERi0xLjQK');

    const stored = loadStoredWeRecords();
    expect(stored).toHaveLength(1);
    expect(stored[0]['التصنيف']).toBe('تم الانتهاء');
    expect(stored[0]['المستند']).toBe('proof.pdf (120.0 KB)');
  });

  it('surfaces authoritative exceed_egress_quota error instead of masking it with secondary PGRST204/PGRST205 errors and rolls back cache', async () => {
    globalThis.localStorage.setItem(
      'we_records_live_v3',
      JSON.stringify([{ 'site code': 'LALXN200', 'التصنيف': 'جاري مدني', _id: 'we-old' }])
    );

    mockState.primaryHandler = async () => ({
      data: null,
      error: {
        message:
          'Service for this project is restricted due to the following violations: exceed_egress_quota. The project owner must upgrade their plan or remove spend caps to restore service.',
      },
    });
    mockState.secondaryHandler = async (table) => ({
      data: null,
      error:
        table === 'we_records'
          ? { code: 'PGRST205', message: "Could not find the table 'public.we_records' in the schema cache" }
          : { code: 'PGRST204', message: "Could not find the 'data' column of 'we' in the schema cache" },
    });

    const res = await saveRecord(
      {
        'site code': 'LALXN200',
        'التصنيف': 'تم الانتهاء',
        'المستند': 'acceptance.pdf',
        documentUrl: 'data:application/pdf;base64,JVBERi0=',
      },
      false,
      true
    );

    expect(res.success).toBe(false);
    expect(res.error).toContain('exceed_egress_quota');
    expect(res.error).not.toContain('PGRST204');

    const rolledBack = loadStoredWeRecords();
    expect(rolledBack).toHaveLength(1);
    expect(rolledBack[0]['التصنيف']).toBe('جاري مدني');
  });

  it('formats exceed_egress_quota errors into clear Arabic guidance', () => {
    const msg = formatSupabaseSaveError({
      message: 'Service for this project is restricted due to the following violations: exceed_egress_quota.',
    });
    expect(msg).toContain('exceed_egress_quota');
    expect(msg).toContain('srqkxzgaijcagseesvej');
  });

  it('unifies WE execution sector across normalizeRecord, getCanonicalSiteSector, and saveRecord even when legacy Exc Sectores or nested data is stale', async () => {
    const rowWithStalePresidency = {
      id: '66b17ae4-e997-45c3-ac81-5d2998d20f17',
      site_code: 'LDELW24914',
      'Exc Sectores': 'قطاع الشرقية',
      Sectores: 'قطاع الغربية',
      'Exc sector': 'قطاع الغربية',
      Sectore: 'قطاع الغربية',
      data: {
        'site code': 'LDELW24914',
        'قطاع التنفيذ': 'قطاع الغربية',
        'Exc sector': 'قطاع الغربية',
        Sectores: 'قطاع الغربية',
        'رئاسة قطاعات التنفيذ': 'قطاع الشرقية',
        'Exc Sectores': 'قطاع الشرقية',
        data: {
          'قطاع التنفيذ': 'قطاع الشرقية',
          'Exc sector': 'قطاع الشرقية',
        },
      },
    };

    const normalized = normalizeRecord(rowWithStalePresidency);
    expect(normalized['قطاع التنفيذ']).toBe('قطاع الغربية');
    expect(normalized['Exc sector']).toBe('قطاع الغربية');
    expect(normalized['رئاسة قطاعات التنفيذ']).toBe('قطاع الغربية');
    expect(normalized['Exc Sectores']).toBe('قطاع الغربية');
    expect((normalized as any).data).toBeUndefined();
    expect(getCanonicalSiteSector(normalized)).toBe('قطاع الغربية');

    let savedPayload: Record<string, any> | null = null;
    mockState.primaryHandler = async (table, op, { payload }) => {
      if (table !== 'we_records') return { data: null, error: { code: 'PGRST205', message: 'missing' } };
      if (op === 'update') {
        savedPayload = payload;
        return {
          data: [
            {
              id: '66b17ae4-e997-45c3-ac81-5d2998d20f17',
              ...payload,
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    };

    const saveRes = await saveRecord(
      {
        _id: '66b17ae4-e997-45c3-ac81-5d2998d20f17',
        'site code': 'LDELW24914',
        'قطاع التنفيذ': 'قطاع الغربية',
        'Exc sector': 'قطاع الغربية',
        'رئاسة قطاعات التنفيذ': 'قطاع الشرقية',
        'Exc Sectores': 'قطاع الشرقية',
        'التصنيف': 'جاري تصاريح',
        data: { 'قطاع التنفيذ': 'قطاع الشرقية' },
      } as any,
      true,
      true
    );

    expect(saveRes.success).toBe(true);
    expect(savedPayload?.['Exc sector']).toBe('قطاع الغربية');
    expect(savedPayload?.['Exc Sectores']).toBe('قطاع الغربية');
    expect(savedPayload?.Sectores).toBe('قطاع الغربية');
    expect(savedPayload?.Sectore).toBe('قطاع الغربية');
    expect(savedPayload?.data?.['رئاسة قطاعات التنفيذ']).toBe('قطاع الغربية');
    expect(savedPayload?.data?.data).toBeUndefined();
  });
});

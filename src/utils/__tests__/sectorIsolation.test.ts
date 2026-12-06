import { describe, it, expect } from 'vitest';
import {
  getUserAllowedSectors,
  hasGlobalSectorAccess,
  isRecordInAllowedSectors,
} from '../sectorPermissions';
import { evaluateUserMutationPermission } from '../../context/AuthContext';

describe('Strict Geographic Scope Isolation (e.g. h.* on قطاع إسكندرية والساحل)', () => {
  const scopedEditorAlex = {
    role: 'editor' as const,
    sector: 'قطاع إسكندرية والساحل',
    allowedSectors: ['قطاع إسكندرية والساحل'],
    canAdd: true,
    canEdit: true,
    canDelete: false,
  };

  const scopedViewerAlex = {
    role: 'viewer' as const,
    sector: 'قطاع إسكندرية والساحل',
    allowedSectors: ['قطاع إسكندرية والساحل'],
    canAdd: false,
    canEdit: false,
    canDelete: false,
  };

  const adminUser = {
    role: 'admin' as const,
    sector: 'ALL',
    allowedSectors: ['ALL'],
    canAdd: true,
    canEdit: true,
    canDelete: true,
  };

  it('recognizes scoped vs global access cleanly', () => {
    expect(hasGlobalSectorAccess(adminUser)).toBe(true);
    expect(hasGlobalSectorAccess(scopedEditorAlex)).toBe(false);
    expect(getUserAllowedSectors(scopedEditorAlex)).toEqual(['قطاع إسكندرية والساحل']);
  });

  it('filters FTTS, Availability, Digital Transformation & Fiberization records strictly to قطاع إسكندرية والساحل', () => {
    const allowed = scopedEditorAlex.allowedSectors;

    // Should match Alexandria & North Coast variants across all modules
    expect(isRecordInAllowedSectors(allowed, { 'Exc sector': 'إسكندرية و الساحل' })).toBe(true);
    expect(isRecordInAllowedSectors(allowed, { 'Sectore': 'قطاع الإسكندرية والساحل' })).toBe(true);
    expect(isRecordInAllowedSectors(allowed, { 'القطاعات': 'الاسكندرية ومطروح' })).toBe(true);
    expect(isRecordInAllowedSectors(allowed, { 'قطاع التنفيذ': 'قطاع مناطق مطروح والساحل الشمالي' })).toBe(true);
    expect(isRecordInAllowedSectors(allowed, { executionSectors: 'الاسكندريه و الساحل ', regionalSectors: 'الإسكندرية' })).toBe(true);
    expect(isRecordInAllowedSectors(allowed, { executionSectors: '', regionalSectors: 'الساحل الشمالى' })).toBe(true);

    // Should NEVER leak records from other sectors or empty sectors
    expect(isRecordInAllowedSectors(allowed, { 'Exc sector': 'قطاع شرق الدلتا' })).toBe(false);
    expect(isRecordInAllowedSectors(allowed, { executionSectors: 'الشرقية', regionalSectors: 'الإسماعيلية' })).toBe(false);
    expect(isRecordInAllowedSectors(allowed, { executionSectors: 'الغربية', regionalSectors: 'وسط الدلتا' })).toBe(false);
    expect(isRecordInAllowedSectors(allowed, { 'قطاع التنفيذ': 'القاهرة الكبرى' })).toBe(false);
    expect(isRecordInAllowedSectors(allowed, { 'القطاعات': 'قطاع مناطق الصعيد' })).toBe(false);
    expect(isRecordInAllowedSectors(allowed, { sector: '' })).toBe(false);
    expect(isRecordInAllowedSectors(allowed, {})).toBe(false);
  });

  it('blocks scoped Editors from mutating out-of-scope or unscoped records and keeps Viewers read-only', () => {
    // Allowed: Editor inside قطاع إسكندرية والساحل
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'edit', { 'Exc sector': 'إسكندرية و الساحل' }).allowed
    ).toBe(true);
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'add', { executionSectors: 'الاسكندريه و الساحل ' }).allowed
    ).toBe(true);
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'edit', { 'القطاعات': 'الساحل الشمالي' }).allowed
    ).toBe(true);

    // Blocked: Editor targeting other sectors or missing sector
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'edit', { 'Exc sector': 'قطاع شرق الدلتا' }).allowed
    ).toBe(false);
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'add', { executionSectors: 'الغربية' }).allowed
    ).toBe(false);
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'edit', { sector: '' }).allowed
    ).toBe(false);
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'edit', undefined).allowed
    ).toBe(false);
    // Blocked: Editor without delete flag
    expect(
      evaluateUserMutationPermission(scopedEditorAlex, 'delete', { 'Exc sector': 'إسكندرية و الساحل' }).allowed
    ).toBe(false);

    // Blocked: Viewer even within assigned sector
    expect(
      evaluateUserMutationPermission(scopedViewerAlex, 'edit', { 'Exc sector': 'إسكندرية و الساحل' }).allowed
    ).toBe(false);
    expect(
      evaluateUserMutationPermission(scopedViewerAlex, 'add', { executionSectors: 'الاسكندريه و الساحل ' }).allowed
    ).toBe(false);

    // Admin allowed everywhere
    expect(
      evaluateUserMutationPermission(adminUser, 'delete', { 'Exc sector': 'قطاع شرق الدلتا' }).allowed
    ).toBe(true);
  });
});

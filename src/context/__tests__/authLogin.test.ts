import { describe, it, expect } from 'vitest';
import { AuthTimeoutError, matchUserAccount, withAuthTimeout } from '../AuthContext';
import type { ManagedUser } from '../../types/auth';

describe('AuthContext login timeout & account lookup', () => {
  const sampleUsers: ManagedUser[] = [
    {
      id: 'usr-ashraf',
      username: 'm.ashraf',
      email: 'm.ashraf@ftts.local',
      displayName: 'م. أشرف',
      password: 'Secret@123',
      role: 'editor',
      sector: 'قطاع شرق الدلتا',
      allowedSectors: ['قطاع شرق الدلتا'],
      canAdd: true,
      canEdit: true,
      canDelete: false,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-coded',
      username: 'eng.sara',
      email: 'sara@telecom.eg',
      displayName: 'م. سارة',
      password: 'Pass@456',
      role: 'viewer',
      sector: 'ALL',
      allowedSectors: ['ALL'],
      canAdd: false,
      canEdit: false,
      canDelete: false,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      code: 'EMP-402',
    } as ManagedUser & { code?: string },
  ];

  it('matches username, email, email local-part, and user code cleanly', () => {
    expect(matchUserAccount(sampleUsers, 'm.ashraf')?.id).toBe('usr-ashraf');
    expect(matchUserAccount(sampleUsers, '  M.Ashraf  ')?.id).toBe('usr-ashraf');
    expect(matchUserAccount(sampleUsers, 'm.ashraf@ftts.local')?.id).toBe('usr-ashraf');
    expect(matchUserAccount(sampleUsers, 'sara')?.id).toBe('usr-coded');
    expect(matchUserAccount(sampleUsers, 'emp-402')?.id).toBe('usr-coded');
    expect(matchUserAccount(sampleUsers, 'unknown.user')).toBeUndefined();
  });

  it('rejects hanging promises cleanly with AuthTimeoutError instead of waiting indefinitely', async () => {
    const neverResolves = new Promise<string>(() => {
      // intentionally never resolves
    });

    await expect(
      withAuthTimeout(neverResolves, 30, 'انتهت مهلة الاتصال بقاعدة البيانات')
    ).rejects.toBeInstanceOf(AuthTimeoutError);
  });

  it('resolves immediately when the promise completes before timeout', async () => {
    const fastPromise = Promise.resolve({ ok: true });
    await expect(withAuthTimeout(fastPromise, 500)).resolves.toEqual({ ok: true });
  });
});

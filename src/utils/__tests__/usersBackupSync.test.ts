import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import type { ManagedUser } from '../../types/auth';
import {
  formatUsersForBackupSheet,
  parseUsersFromWorkbook,
  mergeImportedUsers,
} from '../usersBackupSync';

describe('usersBackupSync', () => {
  const sampleUsers: ManagedUser[] = [
    {
      id: 'usr-admin-root',
      username: 'admin',
      email: 'admin@ftts.local',
      displayName: 'د. شريف (Admin)',
      password: 'Admin@2026',
      role: 'admin',
      sector: 'ALL',
      allowedSectors: ['ALL'],
      canAdd: true,
      canEdit: true,
      canDelete: true,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-02-01T00:00:00Z',
    },
    {
      id: 'usr-editor-multi',
      username: 'm.ahmed',
      email: 'm.ahmed@ftts.local',
      displayName: 'م. أحمد',
      password: 'Editor@123',
      role: 'editor',
      sector: 'قطاع الاسكندرية و الساحل الشمالي',
      allowedSectors: ['قطاع الاسكندرية و الساحل الشمالي', 'قطاع غرب الدلتا'],
      canAdd: true,
      canEdit: true,
      canDelete: false,
      isActive: true,
      createdAt: '2026-01-10T00:00:00Z',
      updatedAt: '2026-02-10T00:00:00Z',
    },
    {
      id: 'usr-viewer-hashed',
      username: 'v.mona',
      email: 'mona@ftts.local',
      displayName: 'م. منى',
      password: '$2b$10$hashedPasswordShouldNeverBeExportedInPlain',
      role: 'viewer',
      sector: 'قطاع القاهرة الكبرى',
      allowedSectors: ['قطاع القاهرة الكبرى'],
      canAdd: false,
      canEdit: false,
      canDelete: false,
      isActive: false,
      createdAt: '2026-01-15T00:00:00Z',
      updatedAt: '2026-02-15T00:00:00Z',
    },
  ];

  it('exports Users sheet rows excluding bcrypt hashes and round-trips through XLSX workbook', () => {
    const exportedRows = formatUsersForBackupSheet(sampleUsers);
    expect(exportedRows).toHaveLength(3);

    const serialized = JSON.stringify(exportedRows);
    expect(serialized).not.toContain('$2b$10$');
    expect(serialized).toContain('Admin@2026');
    expect(serialized).toContain('Editor@123');

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(exportedRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Users');

    const parsed = parseUsersFromWorkbook(wb);
    expect(parsed).toHaveLength(3);

    const admin = parsed.find((u) => u.username === 'admin');
    expect(admin?.role).toBe('admin');
    expect(admin?.allowedSectors).toEqual(['ALL']);
    expect(admin?.password).toBe('Admin@2026');
    expect(admin?.canDelete).toBe(true);

    const editor = parsed.find((u) => u.username === 'm.ahmed');
    expect(editor?.role).toBe('editor');
    expect(editor?.allowedSectors).toEqual([
      'قطاع الاسكندرية و الساحل الشمالي',
      'قطاع غرب الدلتا',
    ]);
    expect(editor?.canAdd).toBe(true);
    expect(editor?.canEdit).toBe(true);
    expect(editor?.canDelete).toBe(false);

    const viewer = parsed.find((u) => u.username === 'v.mona');
    expect(viewer?.role).toBe('viewer');
    expect(viewer?.password).toBe('');
    expect(viewer?.isActive).toBe(false);
  });

  it('supports alternative sheet names (Profiles / المستخدمين) and returns [] when missing', () => {
    const emptyWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(emptyWb, XLSX.utils.json_to_sheet([{ 'Site Code': 'WE-1' }]), 'WE_Rollout');
    expect(parseUsersFromWorkbook(emptyWb)).toEqual([]);

    const profilesWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      profilesWb,
      XLSX.utils.json_to_sheet([
        {
          Username: 'eng.omar',
          'Display Name': 'م. عمر',
          Role: 'Editor',
          'Primary Sector': 'قطاع الصعيد',
          'Is Active': 'نشط',
          'Login Password / Code': 'Omar@999',
        },
      ]),
      'Profiles'
    );
    const parsed = parseUsersFromWorkbook(profilesWb);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].username).toBe('eng.omar');
    expect(parsed[0].role).toBe('editor');
    expect(parsed[0].password).toBe('Omar@999');
  });

  it('merges imported users with existing users without generating dummy sector accounts and preserves blank passwords', () => {
    const existing: ManagedUser[] = [
      sampleUsers[0],
      {
        id: 'usr-existing-hash',
        username: 'v.mona',
        email: 'mona@ftts.local',
        displayName: 'م. منى القديمة',
        password: 'KeptExistingPassword@1',
        role: 'viewer',
        sector: 'قطاع القاهرة الكبرى',
        allowedSectors: ['قطاع القاهرة الكبرى'],
        canAdd: false,
        canEdit: false,
        canDelete: false,
        isActive: true,
        createdAt: '2026-01-15T00:00:00Z',
        updatedAt: '2026-01-15T00:00:00Z',
      },
    ];

    const imported: ManagedUser[] = [
      {
        id: 'usr-imported-blank-pass',
        username: 'v.mona',
        email: 'mona@ftts.local',
        displayName: 'م. منى المحدثة',
        password: '',
        role: 'editor',
        sector: 'قطاع الإسكندرية',
        allowedSectors: ['قطاع الإسكندرية'],
        canAdd: true,
        canEdit: true,
        canDelete: false,
        isActive: true,
        createdAt: '2026-01-15T00:00:00Z',
        updatedAt: '2026-03-01T00:00:00Z',
      },
    ];

    const merged = mergeImportedUsers(existing, imported);
    expect(merged).toHaveLength(2);
    const mona = merged.find((u) => u.username === 'v.mona');
    expect(mona?.displayName).toBe('م. منى المحدثة');
    expect(mona?.role).toBe('editor');
    expect(mona?.password).toBe('KeptExistingPassword@1');
    expect(mona?.id).toBe('usr-existing-hash');
  });
});

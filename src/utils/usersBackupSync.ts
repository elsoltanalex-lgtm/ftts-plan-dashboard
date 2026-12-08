// src/utils/usersBackupSync.ts
// Export & restore helpers for the "Users" worksheet inside Full Backup workbooks (.xlsx / .zip).

import * as XLSX from 'xlsx';
import type { ManagedUser, UserRole } from '../types/auth';

export interface UsersBackupSheetRow {
  ID: string;
  Username: string;
  Email: string;
  'Display Name': string;
  Role: UserRole;
  'Primary Sector': string;
  'Allowed Sectors': string;
  'Can Add': 'TRUE' | 'FALSE';
  'Can Edit': 'TRUE' | 'FALSE';
  'Can Delete': 'TRUE' | 'FALSE';
  'Is Active': 'TRUE' | 'FALSE';
  'Login Password / Code': string;
  'Created At': string;
  'Updated At': string;
}

const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$/i;

function isUnreadableHash(pw?: string | null): boolean {
  return Boolean(pw && BCRYPT_HASH_RE.test(String(pw).trim()));
}

function parseBoolCell(val: any, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (['true', '1', 'yes', 'y', 'نعم', 'نشط'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'لا', 'معطل'].includes(s)) return false;
  return fallback;
}

function parseRoleCell(val: any): UserRole {
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'admin' || s.includes('مدير')) return 'admin';
  if (s === 'editor' || s.includes('محرر')) return 'editor';
  return 'viewer';
}

function parseAllowedSectorsCell(rawAllowed: any, primarySector: string, role: UserRole): string[] {
  if (role === 'admin') return ['ALL'];
  if (Array.isArray(rawAllowed)) {
    const cleaned = Array.from(new Set(rawAllowed.map((x) => String(x || '').trim()).filter(Boolean)));
    if (cleaned.some((s) => s.toUpperCase() === 'ALL')) return ['ALL'];
    if (cleaned.length > 0) return cleaned;
  }
  const str = String(rawAllowed ?? '').trim();
  if (str) {
    const parts = Array.from(new Set(str.split(/[,،;]+/).map((p) => p.trim()).filter(Boolean)));
    if (parts.some((s) => s.toUpperCase() === 'ALL')) return ['ALL'];
    if (parts.length > 0) return parts;
  }
  const sec = String(primarySector || '').trim();
  if (sec && sec.toUpperCase() !== 'ALL') return [sec];
  return ['ALL'];
}

function pickCell(row: Record<string, any>, candidates: string[]): any {
  for (const key of candidates) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  const lowerMap = new Map<string, any>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.trim().toLowerCase(), v);
  }
  for (const key of candidates) {
    const v = lowerMap.get(key.trim().toLowerCase());
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      return v;
    }
  }
  return undefined;
}

/**
 * Formats managed user accounts for the "Users" worksheet inside Full Backup workbooks.
 * Preserves exact app login identifiers/codes while omitting unreadable bcrypt hashes.
 */
export function formatUsersForBackupSheet(users: ManagedUser[]): UsersBackupSheetRow[] {
  return (users || [])
    .filter((u) => u && String(u.username || '').trim())
    .map((u) => {
      const role = (['admin', 'editor', 'viewer'].includes(u.role) ? u.role : 'viewer') as UserRole;
      const allowed = Array.isArray(u.allowedSectors) && u.allowedSectors.length > 0
        ? u.allowedSectors
        : [u.sector || 'ALL'];
      const primarySector = allowed.includes('ALL') ? 'ALL' : (allowed[0] || u.sector || 'ALL');
      const rawPassword = String(u.password || '').trim();

      return {
        ID: String(u.id || `usr-${String(u.username).trim()}`),
        Username: String(u.username).trim(),
        Email: String(u.email || '').trim(),
        'Display Name': String(u.displayName || u.username).trim(),
        Role: role,
        'Primary Sector': primarySector,
        'Allowed Sectors': allowed.join(', '),
        'Can Add': (role === 'admin' ? true : Boolean(u.canAdd)) ? 'TRUE' : 'FALSE',
        'Can Edit': (role === 'admin' ? true : Boolean(u.canEdit)) ? 'TRUE' : 'FALSE',
        'Can Delete': (role === 'admin' ? true : Boolean(u.canDelete)) ? 'TRUE' : 'FALSE',
        'Is Active': u.isActive !== false ? 'TRUE' : 'FALSE',
        'Login Password / Code': isUnreadableHash(rawPassword) ? '' : rawPassword,
        'Created At': String(u.createdAt || ''),
        'Updated At': String(u.updatedAt || ''),
      };
    });
}

/**
 * Extracts user accounts from a "Users" / "Profiles" / "المستخدمين" sheet inside an Excel workbook.
 * Never fabricates dummy/default per-sector users.
 */
export function parseUsersFromWorkbook(wb: XLSX.WorkBook): ManagedUser[] {
  if (!wb || !Array.isArray(wb.SheetNames)) return [];
  const sheetName = wb.SheetNames.find((name) => {
    const n = name.trim().toLowerCase();
    return n === 'users' || n === 'profiles' || n === 'app_users' || n === 'المستخدمين';
  });
  if (!sheetName) return [];

  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[sheetName], { defval: '' });
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const now = new Date().toISOString();
  const parsed: ManagedUser[] = [];
  const seenUsernames = new Set<string>();

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const usernameRaw = pickCell(row, ['Username', 'username', 'user_name', 'اسم المستخدم', 'كود المستخدم']);
    const emailRaw = pickCell(row, ['Email', 'email', 'البريد الإلكتروني', 'البريد']);
    const username = String(usernameRaw || emailRaw || '').trim();
    if (!username) continue;

    const normUser = username.toLowerCase();
    if (seenUsernames.has(normUser)) continue;
    seenUsernames.add(normUser);

    const role = parseRoleCell(pickCell(row, ['Role', 'role', 'الدور', 'الصلاحية']));
    const primarySectorRaw = String(
      pickCell(row, ['Primary Sector', 'sector', 'القطاع', 'نطاق القطاع']) || 'ALL'
    ).trim();
    const allowedRaw = pickCell(row, ['Allowed Sectors', 'allowed_sectors', 'allowedSectors', 'القطاعات المسموحة']);
    const allowedSectors = parseAllowedSectorsCell(allowedRaw, primarySectorRaw, role);
    const primarySector = allowedSectors.includes('ALL') ? 'ALL' : (allowedSectors[0] || primarySectorRaw || 'ALL');

    const canAdd = role === 'admin' ? true : parseBoolCell(pickCell(row, ['Can Add', 'can_add', 'canAdd', 'إضافة']), role === 'editor');
    const canEdit = role === 'admin' ? true : parseBoolCell(pickCell(row, ['Can Edit', 'can_edit', 'canEdit', 'تعديل']), role === 'editor');
    const canDelete = role === 'admin' ? true : parseBoolCell(pickCell(row, ['Can Delete', 'can_delete', 'canDelete', 'حذف']), false);
    const isActive = parseBoolCell(pickCell(row, ['Is Active', 'is_active', 'isActive', 'نشط', 'الحالة']), true);

    const passwordVal = String(
      pickCell(row, ['Login Password / Code', 'Password', 'password', 'كلمة المرور', 'الرمز']) || ''
    ).trim();
    const displayName = String(
      pickCell(row, ['Display Name', 'display_name', 'displayName', 'الاسم الكامل', 'الاسم']) || username
    ).trim();
    const id = String(pickCell(row, ['ID', 'id', 'المعرف']) || `usr-${normUser.replace(/[^a-z0-9_-]+/g, '-')}`).trim();
    const createdAt = String(pickCell(row, ['Created At', 'created_at', 'createdAt']) || now).trim();
    const updatedAt = String(pickCell(row, ['Updated At', 'updated_at', 'updatedAt']) || now).trim();

    parsed.push({
      id,
      username,
      email: emailRaw ? String(emailRaw).trim() : undefined,
      displayName,
      password: isUnreadableHash(passwordVal) ? '' : passwordVal,
      role,
      sector: primarySector,
      allowedSectors,
      canAdd,
      canEdit,
      canDelete,
      isActive,
      createdAt,
      updatedAt,
    });
  }

  return parsed;
}

/**
 * Merges restored users into the current list by normalized username/id,
 * preserving existing passwords if the backup row left password blank.
 */
export function mergeImportedUsers(existing: ManagedUser[], imported: ManagedUser[]): ManagedUser[] {
  const byUsername = new Map<string, ManagedUser>();
  for (const u of existing || []) {
    if (!u || !u.username) continue;
    byUsername.set(String(u.username).trim().toLowerCase(), u);
  }

  for (const inc of imported || []) {
    if (!inc || !inc.username) continue;
    const key = String(inc.username).trim().toLowerCase();
    const prev = byUsername.get(key);
    if (prev) {
      byUsername.set(key, {
        ...prev,
        ...inc,
        id: prev.id || inc.id,
        password: inc.password || prev.password || '',
        updatedAt: new Date().toISOString(),
      });
    } else {
      byUsername.set(key, inc);
    }
  }

  return Array.from(byUsername.values());
}

// src/context/AuthContext.tsx
// Phase 1 Authentication, Session Persistence, RBAC (Admin / Editor / Viewer), & User Management Context

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import type { AuthUser, DemoAccount, ManagedUser, UserRole } from '../types/auth';
import {
  isSectorMatch,
  extractRecordSector,
  isRecordInSector,
  isSectorAllowed,
  isRecordInAllowedSectors,
} from '../utils/sectorPermissions';
import { supabaseClients, supabaseFallback } from '../lib/supabase';
import { startUserSession, heartbeatUserSession, endUserSession } from '../utils/auditService';
import { SYNC_APP_USERS_ID, SYNC_APP_USERS_SITE_CODE } from '../utils/deletedSitesSync';
import { mergeImportedUsers } from '../utils/usersBackupSync';

export const INITIAL_ADMIN_CREDENTIALS = {
  username: 'admin',
  email: 'admin@ftts.local',
  password: 'Admin@2026',
  displayName: 'د. شريف — الإدارة العامة المركزية (Admin)',
};

export const PRESET_ACCOUNTS: DemoAccount[] = [
  {
    username: INITIAL_ADMIN_CREDENTIALS.username,
    displayName: INITIAL_ADMIN_CREDENTIALS.displayName,
    plainPassword: INITIAL_ADMIN_CREDENTIALS.password,
    sector: 'ALL',
    role: 'admin',
    description: 'صلاحية كاملة لإدارة جميع الوحدات والمستخدمين وكلمات المرور (Admin)',
    tagColor: 'bg-purple-500/10 text-purple-700 border-purple-300',
  },
];

const SESSION_STORAGE_KEY = 'ftts_auth_user_session_v2';
const USERS_STORAGE_KEY = 'ftts_managed_users_v1';
const USERS_TABLE_NAME = 'app_users';

function buildInitialAdminUser(): ManagedUser {
  const now = new Date().toISOString();
  return {
    id: 'usr-admin-root',
    username: INITIAL_ADMIN_CREDENTIALS.username,
    email: INITIAL_ADMIN_CREDENTIALS.email,
    displayName: INITIAL_ADMIN_CREDENTIALS.displayName,
    password: INITIAL_ADMIN_CREDENTIALS.password,
    role: 'admin',
    sector: 'ALL',
    allowedSectors: ['ALL'],
    canAdd: true,
    canEdit: true,
    canDelete: true,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeUserAllowedSectors(u: Partial<ManagedUser>, role: UserRole): string[] {
  if (role === 'admin') return ['ALL'];
  if (Array.isArray(u.allowedSectors) && u.allowedSectors.length > 0) {
    const cleaned = Array.from(new Set(u.allowedSectors.map((s) => String(s || '').trim()).filter(Boolean)));
    if (cleaned.some((s) => s.toUpperCase() === 'ALL')) return ['ALL'];
    if (cleaned.length > 0) return cleaned;
  }
  const fallback = String(u.sector || '').trim();
  if (fallback && fallback.toUpperCase() !== 'ALL') return [fallback];
  return ['ALL'];
}

function normalizeIdentifier(val: string): string {
  return String(val || '').trim().toLowerCase();
}

export class AuthTimeoutError extends Error {
  constructor(message = 'انتهت مهلة الاتصال بخادم التحقق (Supabase).') {
    super(message);
    this.name = 'AuthTimeoutError';
  }
}

export async function withAuthTimeout<T>(
  promise: PromiseLike<T>,
  timeoutMs: number,
  timeoutMessage = 'انتهت مهلة الاتصال بقاعدة البيانات أثناء التحقق من البيانات.'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AuthTimeoutError(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Matches a ManagedUser against username, email, optional user code, or email local-part.
 */
export function matchUserAccount(users: ManagedUser[], identifier: string): ManagedUser | undefined {
  const cleanId = normalizeIdentifier(identifier);
  if (!cleanId) return undefined;
  return users.find((u) => {
    const uName = normalizeIdentifier(u.username);
    const uMail = normalizeIdentifier(u.email || '');
    const uCode = normalizeIdentifier(String((u as any).code || (u as any).userCode || ''));
    const uMailLocal = uMail.includes('@') ? uMail.split('@')[0] : '';
    return (
      uName === cleanId ||
      (uMail !== '' && uMail === cleanId) ||
      (uCode !== '' && uCode === cleanId) ||
      (!cleanId.includes('@') && uMailLocal !== '' && uMailLocal === cleanId)
    );
  });
}

function ensureAdminPresent(users: ManagedUser[]): ManagedUser[] {
  const map = new Map<string, ManagedUser>();
  for (const u of users) {
    if (!u || !u.username) continue;
    const key = normalizeIdentifier(u.username);
    const role = (['admin', 'editor', 'viewer'].includes(u.role) ? u.role : 'viewer') as UserRole;
    const allowedSectors = normalizeUserAllowedSectors(u, role);
    const primarySector = allowedSectors.includes('ALL') ? 'ALL' : (allowedSectors[0] || u.sector || 'ALL');
    const canAdd = role === 'admin' ? true : typeof u.canAdd === 'boolean' ? u.canAdd : role === 'editor';
    const canEdit = role === 'admin' ? true : typeof u.canEdit === 'boolean' ? u.canEdit : role === 'editor';
    const canDelete = role === 'admin' ? true : typeof u.canDelete === 'boolean' ? u.canDelete : false;
    map.set(key, {
      ...u,
      username: u.username.trim(),
      email: u.email ? u.email.trim() : undefined,
      displayName: u.displayName?.trim() || u.username.trim(),
      role,
      sector: primarySector,
      allowedSectors,
      canAdd,
      canEdit,
      canDelete,
      isActive: u.isActive !== false,
    });
  }

  const hasActiveAdmin = Array.from(map.values()).some((u) => u.role === 'admin' && u.isActive);
  if (!hasActiveAdmin) {
    const existingAdmin = map.get('admin');
    if (existingAdmin) {
      map.set('admin', {
        ...existingAdmin,
        role: 'admin',
        isActive: true,
        sector: 'ALL',
        allowedSectors: ['ALL'],
        canAdd: true,
        canEdit: true,
        canDelete: true,
      });
    } else {
      map.set('admin', buildInitialAdminUser());
    }
  }
  return Array.from(map.values());
}

function loadLocalUsers(): ManagedUser[] {
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return ensureAdminPresent(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  const seeded = [buildInitialAdminUser()];
  saveLocalUsers(seeded);
  return seeded;
}

function saveLocalUsers(users: ManagedUser[]): void {
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(ensureAdminPresent(users)));
  } catch {
    // ignore quota errors
  }
}

function buildPermissionsForUser(u: ManagedUser): string[] {
  if (u.role === 'admin') return ['view_all', 'add_records', 'edit_all', 'delete_all', 'manage_users'];
  const perms = ['view_all'];
  if (u.canAdd) perms.push('add_records');
  if (u.canEdit) perms.push('edit_records');
  if (u.canDelete) perms.push('delete_records');
  return perms;
}

function toAuthUser(u: ManagedUser): AuthUser {
  const allowedSectors = normalizeUserAllowedSectors(u, u.role);
  const canAdd = u.role === 'admin' ? true : Boolean(u.canAdd);
  const canEdit = u.role === 'admin' ? true : Boolean(u.canEdit);
  const canDelete = u.role === 'admin' ? true : Boolean(u.canDelete);
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    displayName: u.displayName,
    sector: allowedSectors.includes('ALL') ? 'ALL' : (allowedSectors[0] || u.sector || 'ALL'),
    allowedSectors,
    canAdd,
    canEdit,
    canDelete,
    role: u.role,
    permissions: buildPermissionsForUser({ ...u, allowedSectors, canAdd, canEdit, canDelete }),
    loginTime: new Date().toISOString(),
  };
}

interface SectorPermissionInfo {
  canEdit: boolean;
  isOwnSector: boolean;
  recordSector: string;
  userSector: string;
  reason: string;
}

export interface CreateUserInput {
  displayName: string;
  username: string;
  email?: string;
  password: string;
  role: UserRole;
  sector?: string;
  allowedSectors?: string[];
  canAdd?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
}

export interface UpdateUserInput {
  displayName?: string;
  role?: UserRole;
  sector?: string;
  allowedSectors?: string[];
  canAdd?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  isActive?: boolean;
}

export interface MutationPermissionResult {
  allowed: boolean;
  reason?: string;
}

export function evaluateUserMutationPermission(
  user: Pick<AuthUser, 'role' | 'sector' | 'allowedSectors' | 'canAdd' | 'canEdit' | 'canDelete'> | null | undefined,
  action: 'add' | 'edit' | 'delete',
  targetRecordOrSector?: any
): MutationPermissionResult {
  if (!user) {
    return { allowed: false, reason: 'يرجى تسجيل الدخول أولاً لتنفيذ هذا الإجراء.' };
  }
  if (user.role === 'admin') {
    return { allowed: true };
  }

  const actionLabels: Record<'add' | 'edit' | 'delete', string> = {
    add: 'إضافة مواقع',
    edit: 'تعديل بيانات المواقع',
    delete: 'حذف المواقع',
  };

  const hasActionFlag =
    action === 'add' ? Boolean(user.canAdd) : action === 'edit' ? Boolean(user.canEdit) : Boolean(user.canDelete);

  if (!hasActionFlag) {
    return {
      allowed: false,
      reason: `حسابك غير مصرح له بصلاحية (${actionLabels[action]}). يرجى مراجعة مدير النظام.`,
    };
  }

  const userAllowed = Array.isArray(user.allowedSectors) && user.allowedSectors.length > 0
    ? user.allowedSectors
    : [user.sector || ''];

  if (userAllowed.some((s) => String(s || '').trim().toUpperCase() === 'ALL')) {
    return { allowed: true };
  }

  const cleanAllowed = userAllowed.map((s) => String(s || '').trim()).filter(Boolean);
  if (cleanAllowed.length === 0) {
    return {
      allowed: false,
      reason: 'لا يوجد قطاع جغرافي مسند إلى هذا الحساب؛ تم حظر التعديل حفاظاً على عزل القطاعات.',
    };
  }

  // Strict geographic enforcement: non-global users MUST pass a valid in-scope record or sector
  if (!targetRecordOrSector) {
    return {
      allowed: false,
      reason: `غير مصرح لحسابك بتنفيذ (${actionLabels[action]}) بدون تحديد القطاع المسموح به: (${cleanAllowed.join('، ')}).`,
    };
  }

  const targetSectorLabel =
    typeof targetRecordOrSector === 'string'
      ? targetRecordOrSector.trim()
      : extractRecordSector(targetRecordOrSector);

  const sectorOk =
    typeof targetRecordOrSector === 'string'
      ? Boolean(targetSectorLabel) && isSectorAllowed(cleanAllowed, targetSectorLabel)
      : isRecordInAllowedSectors(cleanAllowed, targetRecordOrSector);

  if (!sectorOk) {
    return {
      allowed: false,
      reason: `غير مصرح لحسابك بتنفيذ (${actionLabels[action]}) على قطاع "${targetSectorLabel || 'غير محدد'}". القطاعات المسموح بها لحسابك: (${cleanAllowed.join('، ')}).`,
    };
  }

  return { allowed: true };
}

interface AuthContextType {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isViewer: boolean;
  canManageUsers: boolean;
  isLoading: boolean;
  login: (usernameOrEmail: string, password: string, selectedSector?: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  canEditRecord: (record: any) => boolean;
  canDeleteRecord: (record?: any) => boolean;
  canCreateForSector: (targetSector?: string) => boolean;
  checkMutationPermission: (action: 'add' | 'edit' | 'delete', targetRecordOrSector?: any) => MutationPermissionResult;
  canAddSite: boolean;
  canEditAny: boolean;
  canDeleteAny: boolean;
  getSectorPermission: (record: any) => SectorPermissionInfo;
  demoAccounts: DemoAccount[];
  isLoginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  // Phase 1 User Management
  managedUsers: ManagedUser[];
  usersLoading: boolean;
  cloudUsersSynced: boolean;
  refreshUsers: () => Promise<void>;
  createUser: (input: CreateUserInput) => Promise<{ success: boolean; error?: string }>;
  updateUser: (userId: string, updates: UpdateUserInput) => Promise<{ success: boolean; cloudSynced?: boolean; error?: string }>;
  changeUserPassword: (userId: string, newPassword: string) => Promise<{ success: boolean; cloudSynced?: boolean; error?: string }>;
  deleteUser: (userId: string) => Promise<{ success: boolean; error?: string }>;
  importUsersFromBackup: (imported: ManagedUser[]) => Promise<{
    success: boolean;
    importedCount: number;
    cloudSynced: boolean;
    error?: string;
  }>;
  isUserManagementOpen: boolean;
  openUserManagement: () => void;
  closeUserManagement: () => void;
  // Phase 2 Activity & Sessions Log
  isAuditLogOpen: boolean;
  openAuditLog: () => void;
  closeAuditLog: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface CloudUsersFetchResult {
  users: ManagedUser[] | null;
  timedOut: boolean;
  error?: string;
}

const AUTH_QUERY_TIMEOUT_MS = 7_000;
const AUTH_OVERALL_TIMEOUT_MS = 10_000;

function mapAppUserRow(row: any): { user: ManagedUser | null; missingPermCols: boolean } {
  const payload = row?.data && typeof row.data === 'object' ? row.data : row;
  if (!payload) return { user: null, missingPermCols: false };
  const username = String(row.username || payload.username || row.email || payload.email || '').trim();
  if (!username) return { user: null, missingPermCols: false };
  const roleVal = (['admin', 'editor', 'viewer'].includes(row.role || payload.role)
    ? (row.role || payload.role)
    : 'viewer') as UserRole;
  const rawAllowed = row.allowed_sectors ?? payload.allowedSectors ?? payload.allowed_sectors;
  const missingPermCols =
    row.allowed_sectors === undefined || row.can_add === undefined || row.can_edit === undefined;
  const allowedSectors =
    Array.isArray(rawAllowed) && rawAllowed.length > 0
      ? rawAllowed.map((s: any) => String(s || '').trim()).filter(Boolean)
      : [String(row.sector || payload.sector || 'ALL')];
  const canAdd =
    roleVal === 'admin' ? true : (row.can_add ?? payload.canAdd ?? payload.can_add ?? roleVal === 'editor');
  const canEdit =
    roleVal === 'admin' ? true : (row.can_edit ?? payload.canEdit ?? payload.can_edit ?? roleVal === 'editor');
  const canDelete =
    roleVal === 'admin' ? true : (row.can_delete ?? payload.canDelete ?? payload.can_delete ?? false);

  return {
    missingPermCols,
    user: {
      id: String(row.id || payload.id || `usr-${username}`),
      username,
      email: row.email || payload.email || undefined,
      displayName: String(row.display_name || payload.displayName || username),
      password: String(row.password || payload.password || ''),
      role: roleVal,
      sector: allowedSectors.includes('ALL')
        ? 'ALL'
        : allowedSectors[0] || String(row.sector || payload.sector || 'ALL'),
      allowedSectors,
      canAdd: Boolean(canAdd),
      canEdit: Boolean(canEdit),
      canDelete: Boolean(canDelete),
      isActive: row.is_active !== undefined ? Boolean(row.is_active) : payload.isActive !== false,
      createdAt: String(row.created_at || payload.createdAt || new Date().toISOString()),
      updatedAt: String(row.updated_at || payload.updatedAt || new Date().toISOString()),
    } as ManagedUser,
  };
}

async function fetchUsersFromClientBounded(
  client: (typeof supabaseClients)[number],
  timeoutMs: number
): Promise<CloudUsersFetchResult> {
  // Run `app_users` and `we_records` sentinel lookups in parallel with strict per-query timeout
  // so missing columns, missing tables, or slow connections never hang sequentially.
  const [tableRes, sentinelRes] = await Promise.allSettled([
    withAuthTimeout(
      client
        .from(USERS_TABLE_NAME)
        .select('id, username, email, display_name, password, role, sector, allowed_sectors, can_add, can_edit, can_delete, is_active, created_at, updated_at')
        .limit(500),
      timeoutMs,
      'انتهت مهلة قراءة جدول المستخدمين (app_users).'
    ),
    withAuthTimeout(
      client.from('we_records').select('id, data').eq('id', SYNC_APP_USERS_ID).maybeSingle(),
      timeoutMs,
      'انتهت مهلة قراءة سجل مزامنة المستخدمين (we_records).'
    ),
  ]);

  let appUsersMapped: ManagedUser[] | null = null;
  let hasMissingPermCols = false;
  let sentinelUsers: ManagedUser[] | null = null;
  let timedOut = false;
  let lastError: string | undefined;

  if (tableRes.status === 'fulfilled') {
    const { data, error } = tableRes.value;
    if (!error && Array.isArray(data)) {
      const mapped: ManagedUser[] = [];
      for (const row of data) {
        const res = mapAppUserRow(row);
        if (res.missingPermCols) hasMissingPermCols = true;
        if (res.user) mapped.push(res.user);
      }
      appUsersMapped = mapped;
    } else if (error) {
      lastError = error.message;
    }
  } else {
    if (tableRes.reason instanceof AuthTimeoutError || String(tableRes.reason?.name) === 'AbortError') {
      timedOut = true;
    }
    lastError = tableRes.reason?.message || String(tableRes.reason || 'Timeout');
  }

  if (sentinelRes.status === 'fulfilled') {
    const { data, error } = sentinelRes.value;
    if (!error && data && data.data && Array.isArray((data.data as any).users)) {
      sentinelUsers = (data.data as any).users as ManagedUser[];
    } else if (error && !lastError) {
      lastError = error.message;
    }
  } else {
    if (sentinelRes.reason instanceof AuthTimeoutError || String(sentinelRes.reason?.name) === 'AbortError') {
      timedOut = true;
    }
    if (!lastError) {
      lastError = sentinelRes.reason?.message || String(sentinelRes.reason || 'Timeout');
    }
  }

  if (appUsersMapped !== null) {
    if (sentinelUsers && sentinelUsers.length > 0 && hasMissingPermCols) {
      const sentinelById = new Map<string, ManagedUser>();
      sentinelUsers.forEach((su) => {
        if (su?.id) sentinelById.set(String(su.id), su);
        if (su?.username) sentinelById.set(`u:${normalizeIdentifier(su.username)}`, su);
      });
      return {
        users: appUsersMapped.map((u) => {
          const sMatch =
            sentinelById.get(String(u.id)) || sentinelById.get(`u:${normalizeIdentifier(u.username)}`);
          if (!sMatch) return u;
          return {
            ...u,
            allowedSectors:
              Array.isArray(sMatch.allowedSectors) && sMatch.allowedSectors.length > 0
                ? sMatch.allowedSectors
                : u.allowedSectors,
            sector: sMatch.sector || u.sector,
            canAdd: typeof sMatch.canAdd === 'boolean' ? sMatch.canAdd : u.canAdd,
            canEdit: typeof sMatch.canEdit === 'boolean' ? sMatch.canEdit : u.canEdit,
            canDelete: typeof sMatch.canDelete === 'boolean' ? sMatch.canDelete : u.canDelete,
          };
        }),
        timedOut: false,
      };
    }
    return { users: appUsersMapped, timedOut: false };
  }

  if (sentinelUsers !== null) {
    return { users: sentinelUsers, timedOut: false };
  }

  return { users: null, timedOut, error: lastError };
}

async function fetchUsersFromSupabaseWithStatus(): Promise<CloudUsersFetchResult> {
  const uniqueClients = Array.from(new Set(supabaseClients));
  let anyTimedOut = false;
  let lastError: string | undefined;

  for (const client of uniqueClients) {
    const res = await fetchUsersFromClientBounded(client, AUTH_QUERY_TIMEOUT_MS);
    if (res.users !== null) {
      return res;
    }
    if (res.timedOut) anyTimedOut = true;
    if (res.error) lastError = res.error;
  }

  return {
    users: null,
    timedOut: anyTimedOut,
    error: lastError,
  };
}

async function fetchUsersFromSupabase(): Promise<ManagedUser[] | null> {
  const res = await fetchUsersFromSupabaseWithStatus();
  return res.users;
}

async function mirrorUsersToCloudSentinel(users: ManagedUser[]): Promise<boolean> {
  const payload = {
    id: SYNC_APP_USERS_ID,
    site_code: SYNC_APP_USERS_SITE_CODE,
    'site code': SYNC_APP_USERS_SITE_CODE,
    data: {
      __system: true,
      users: ensureAdminPresent(users),
      updatedAt: new Date().toISOString(),
    },
    updated_at: new Date().toISOString(),
  };
  try {
    const { error } = await supabaseFallback.from('we_records').upsert(payload, { onConflict: 'id' });
    if (!error) return true;
  } catch {
    // ignore
  }
  return false;
}

async function upsertUserToSupabase(u: ManagedUser, allUsers: ManagedUser[]): Promise<boolean> {
  const rowWithPerms = {
    id: u.id,
    username: u.username,
    email: u.email || null,
    display_name: u.displayName,
    password: u.password,
    role: u.role,
    sector: u.sector || 'ALL',
    allowed_sectors: u.allowedSectors || [u.sector || 'ALL'],
    can_add: Boolean(u.canAdd),
    can_edit: Boolean(u.canEdit),
    can_delete: Boolean(u.canDelete),
    is_active: u.isActive,
    updated_at: u.updatedAt,
    created_at: u.createdAt,
  };
  const rowLegacy = {
    id: u.id,
    username: u.username,
    email: u.email || null,
    display_name: u.displayName,
    password: u.password,
    role: u.role,
    sector: u.sector || 'ALL',
    is_active: u.isActive,
    updated_at: u.updatedAt,
    created_at: u.createdAt,
  };
  let tableSynced = false;
  for (const client of supabaseClients) {
    try {
      const { error } = await client.from(USERS_TABLE_NAME).upsert(rowWithPerms, { onConflict: 'id' });
      if (!error) {
        tableSynced = true;
        break;
      }
      // Fallback to legacy columns if new permission columns haven't been migrated on app_users yet
      const { error: legacyErr } = await client.from(USERS_TABLE_NAME).upsert(rowLegacy, { onConflict: 'id' });
      if (!legacyErr) {
        tableSynced = true;
        break;
      }
    } catch {
      // continue
    }
  }
  const sentinelSynced = await mirrorUsersToCloudSentinel(allUsers);
  return tableSynced || sentinelSynced;
}

async function deleteUserFromSupabase(userId: string, remainingUsers: ManagedUser[]): Promise<boolean> {
  let tableSynced = false;
  for (const client of supabaseClients) {
    try {
      const { error } = await client.from(USERS_TABLE_NAME).delete().eq('id', userId);
      if (!error) {
        tableSynced = true;
        break;
      }
    } catch {
      // continue
    }
  }
  const sentinelSynced = await mirrorUsersToCloudSentinel(remainingUsers);
  return tableSynced || sentinelSynced;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>(() => loadLocalUsers());
  const [usersLoading, setUsersLoading] = useState(false);
  const [cloudUsersSynced, setCloudUsersSynced] = useState(false);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isUserManagementOpen, setIsUserManagementOpen] = useState(false);
  const [isAuditLogOpen, setIsAuditLogOpen] = useState(false);

  const refreshUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      const local = loadLocalUsers();
      const cloud = await fetchUsersFromSupabase();
      if (cloud !== null) {
        setCloudUsersSynced(true);
        if (cloud.length === 0) {
          // Table exists but empty — seed initial admin to cloud
          const seeded = ensureAdminPresent(local);
          saveLocalUsers(seeded);
          setManagedUsers(seeded);
          for (const u of seeded) {
            await upsertUserToSupabase(u, seeded);
          }
        } else {
          // Merge cloud (authoritative) with ensureAdminPresent
          const merged = ensureAdminPresent(cloud);
          saveLocalUsers(merged);
          setManagedUsers(merged);
        }
      } else {
        setCloudUsersSynced(false);
        const ensured = ensureAdminPresent(local);
        saveLocalUsers(ensured);
        setManagedUsers(ensured);
      }
    } finally {
      setUsersLoading(false);
    }
  }, []);

  // Restore saved session on mount & sync user directory
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const localUsers = loadLocalUsers();
        setManagedUsers(localUsers);

        const saved = localStorage.getItem(SESSION_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as AuthUser;
          const match = localUsers.find(
            (u) =>
              u.isActive &&
              (u.id === parsed.id || normalizeIdentifier(u.username) === normalizeIdentifier(parsed.username))
          );
          if (match && active) {
            const refreshedSession = toAuthUser(match);
            setUser(refreshedSession);
            localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(refreshedSession));
            startUserSession(refreshedSession);
          } else {
            localStorage.removeItem(SESSION_STORAGE_KEY);
            if (active) setUser(null);
          }
        }
      } catch {
        localStorage.removeItem(SESSION_STORAGE_KEY);
        if (active) setUser(null);
      } finally {
        if (active) setIsLoading(false);
      }

      // Sync cloud users in background
      await refreshUsers();
    })();
    return () => {
      active = false;
    };
  }, [refreshUsers]);

  // Keep active user session in sync if admin updates own role/name or disables account
  useEffect(() => {
    if (!user) return;
    const match = managedUsers.find(
      (u) => u.id === user.id || normalizeIdentifier(u.username) === normalizeIdentifier(user.username)
    );
    if (!match || !match.isActive) {
      setUser(null);
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    const matchAllowed = normalizeUserAllowedSectors(match, match.role);
    const matchCanAdd = match.role === 'admin' ? true : Boolean(match.canAdd);
    const matchCanEdit = match.role === 'admin' ? true : Boolean(match.canEdit);
    const matchCanDelete = match.role === 'admin' ? true : Boolean(match.canDelete);
    if (
      match.role !== user.role ||
      match.displayName !== user.displayName ||
      match.sector !== user.sector ||
      matchCanAdd !== Boolean(user.canAdd) ||
      matchCanEdit !== Boolean(user.canEdit) ||
      matchCanDelete !== Boolean(user.canDelete) ||
      JSON.stringify(matchAllowed) !== JSON.stringify(user.allowedSectors)
    ) {
      const updatedSession = toAuthUser(match);
      setUser(updatedSession);
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(updatedSession));
    }
  }, [managedUsers, user]);

  // Egress-safe session heartbeat (every 180s) + close-only flush on pagehide/beforeunload.
  // Never ends or splits the session when switching windows/tabs (visibilitychange).
  useEffect(() => {
    if (!user) return;
    heartbeatUserSession(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        heartbeatUserSession(false);
      }
    }, 180_000);

    const handleCloseFlush = () => {
      endUserSession(true);
    };
    let lastVisSync = Date.now();
    const handleVisibilityChange = () => {
      // Keep the same continuous session alive across tab/window switches (throttled to avoid egress spikes)
      if (Date.now() - lastVisSync < 60_000) return;
      lastVisSync = Date.now();
      if (document.visibilityState === 'hidden') {
        heartbeatUserSession(true);
      } else if (document.visibilityState === 'visible') {
        heartbeatUserSession(false);
      }
    };

    window.addEventListener('pagehide', handleCloseFlush);
    window.addEventListener('beforeunload', handleCloseFlush);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pagehide', handleCloseFlush);
      window.removeEventListener('beforeunload', handleCloseFlush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user]);

  const login = useCallback(
    async (usernameOrEmail: string, password: string, selectedSector?: string): Promise<{ success: boolean; error?: string }> => {
      // Automatically trim leading/trailing whitespace on username/email (mobile keyboard auto-space)
      // while keeping password exact
      const cleanId = normalizeIdentifier(String(usernameOrEmail || '').trim());
      const exactPass = String(password ?? '');

      if (!cleanId || !exactPass) {
        return { success: false, error: 'يرجى إدخال اسم المستخدم أو البريد الإلكتروني وكلمة المرور' };
      }

      let currentUsers = ensureAdminPresent([...loadLocalUsers(), ...managedUsers]);
      let cloudStatus: CloudUsersFetchResult = { users: null, timedOut: false };

      try {
        cloudStatus = await withAuthTimeout(
          fetchUsersFromSupabaseWithStatus(),
          AUTH_OVERALL_TIMEOUT_MS,
          'انتهت مهلة الاتصال بخادم التحقق (Supabase) بعد 10 ثوانٍ.'
        );

        if (cloudStatus.users && cloudStatus.users.length > 0) {
          currentUsers = ensureAdminPresent(cloudStatus.users);
          saveLocalUsers(currentUsers);
          setManagedUsers(currentUsers);
          setCloudUsersSynced(true);
        } else if (cloudStatus.users !== null) {
          setCloudUsersSynced(true);
        } else {
          setCloudUsersSynced(false);
        }
      } catch (err: any) {
        setCloudUsersSynced(false);
        cloudStatus = {
          users: null,
          timedOut: err instanceof AuthTimeoutError || String(err?.name) === 'AbortError',
          error: err?.message || 'تعذر الاتصال بخادم المصادقة.',
        };
      }

      const found = matchUserAccount(currentUsers, cleanId);

      // If account isn't cached locally and cloud verification timed out/failed, give an explicit diagnostic message
      if (!found && cloudStatus.users === null) {
        if (cloudStatus.timedOut) {
          return {
            success: false,
            error:
              'انتهت مهلة الاتصال بخادم التحقق (Supabase) بعد 10 ثوانٍ. تعذر جلب بيانات الحساب من السحابة؛ يرجى التحقق من اتصال الإنترنت أو حالة مشروع Supabase والمحاولة مرة أخرى.',
          };
        }
        if (cloudStatus.error) {
          return {
            success: false,
            error: `تعذر التحقق من الحساب عبر Supabase (${cloudStatus.error}). يرجى التأكد من تفعيل جداول المستخدمين أو المحاولة لاحقاً.`,
          };
        }
      }

      const passwordMatches =
        Boolean(found) &&
        (found!.password === exactPass ||
          (exactPass.trim().length > 0 && String(found!.password || '').trim() === exactPass.trim()));

      if (!found || !passwordMatches) {
        return {
          success: false,
          error: 'اسم المستخدم أو كلمة المرور غير صحيحة. يرجى التحقق وإعادة المحاولة.',
        };
      }

      if (!found.isActive) {
        return {
          success: false,
          error: 'هذا الحساب معطّل حالياً. يرجى التواصل مع مدير النظام (Admin) لتفعيله.',
        };
      }

      if (selectedSector && selectedSector !== 'ALL' && found.role !== 'admin' && found.sector !== 'ALL') {
        const userSectors =
          Array.isArray(found.allowedSectors) && found.allowedSectors.length > 0
            ? found.allowedSectors
            : [found.sector];
        if (!userSectors.some((s) => isSectorMatch(s, selectedSector))) {
          return {
            success: false,
            error: `حساب (${found.displayName}) غير مصرح له بالدخول على (${selectedSector}).`,
          };
        }
      }

      const authUser = toAuthUser(found);
      setUser(authUser);
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(authUser));
      } catch {
        // ignore storage quota errors
      }
      try {
        startUserSession(authUser, { forceNew: true });
      } catch {
        // never block login if audit logging fails
      }
      setIsLoginModalOpen(false);
      return { success: true };
    },
    [managedUsers]
  );

  const logout = useCallback(() => {
    endUserSession(false);
    setUser(null);
    setIsUserManagementOpen(false);
    setIsAuditLogOpen(false);
    setIsLoginModalOpen(false);
    localStorage.removeItem(SESSION_STORAGE_KEY);
  }, []);

  const createUser = useCallback(async (input: CreateUserInput): Promise<{ success: boolean; error?: string }> => {
    const username = String(input.username || '').trim();
    const displayName = String(input.displayName || '').trim();
    const password = String(input.password || '').trim();
    const email = input.email ? String(input.email).trim() : (username.includes('@') ? username : undefined);

    if (!displayName) return { success: false, error: 'الاسم الكامل مطلوب' };
    if (!username) return { success: false, error: 'اسم المستخدم أو البريد الإلكتروني مطلوب' };
    if (password.length < 4) return { success: false, error: 'كلمة المرور يجب ألا تقل عن 4 أحرف' };

    const current = loadLocalUsers();
    const exists = current.some(
      (u) =>
        normalizeIdentifier(u.username) === normalizeIdentifier(username) ||
        (email && u.email && normalizeIdentifier(u.email) === normalizeIdentifier(email))
    );
    if (exists) {
      return { success: false, error: 'اسم المستخدم أو البريد الإلكتروني مستخدم بالفعل' };
    }

    const now = new Date().toISOString();
    const resolvedAllowedSectors = normalizeUserAllowedSectors(
      { allowedSectors: input.allowedSectors, sector: input.sector },
      input.role
    );
    const primarySector = resolvedAllowedSectors.includes('ALL')
      ? 'ALL'
      : (resolvedAllowedSectors[0] || input.sector || 'ALL');
    const resolvedCanAdd = input.role === 'admin' ? true : typeof input.canAdd === 'boolean' ? input.canAdd : input.role === 'editor';
    const resolvedCanEdit = input.role === 'admin' ? true : typeof input.canEdit === 'boolean' ? input.canEdit : input.role === 'editor';
    const resolvedCanDelete = input.role === 'admin' ? true : typeof input.canDelete === 'boolean' ? input.canDelete : false;

    const newUser: ManagedUser = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      username,
      email,
      displayName,
      password,
      role: input.role,
      sector: primarySector,
      allowedSectors: resolvedAllowedSectors,
      canAdd: resolvedCanAdd,
      canEdit: resolvedCanEdit,
      canDelete: resolvedCanDelete,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    const next = ensureAdminPresent([...current, newUser]);
    saveLocalUsers(next);
    setManagedUsers(next);

    const synced = await upsertUserToSupabase(newUser, next);
    if (synced) setCloudUsersSynced(true);

    return { success: true };
  }, []);

  const updateUser = useCallback(async (userId: string, updates: UpdateUserInput): Promise<{ success: boolean; cloudSynced?: boolean; error?: string }> => {
    const current = loadLocalUsers();
    const target = current.find((u) => u.id === userId);
    if (!target) return { success: false, error: 'المستخدم غير موجود' };

    const activeAdmins = current.filter((u) => u.role === 'admin' && u.isActive);
    const isLastActiveAdmin = activeAdmins.length === 1 && activeAdmins[0].id === userId;

    if (isLastActiveAdmin && (updates.isActive === false || (updates.role && updates.role !== 'admin'))) {
      return { success: false, error: 'لا يمكن تعطيل أو تغيير صلاحية آخر حساب مدير نظام (Admin) نشط.' };
    }

    const nextRole = updates.role ?? target.role;
    const nextAllowedSectors = normalizeUserAllowedSectors(
      {
        allowedSectors: updates.allowedSectors ?? target.allowedSectors,
        sector: updates.sector ?? target.sector,
      },
      nextRole
    );
    const nextPrimarySector = nextAllowedSectors.includes('ALL') ? 'ALL' : (nextAllowedSectors[0] || 'ALL');
    const updatedUser: ManagedUser = {
      ...target,
      ...updates,
      role: nextRole,
      sector: nextPrimarySector,
      allowedSectors: nextAllowedSectors,
      canAdd: nextRole === 'admin' ? true : (updates.canAdd ?? target.canAdd),
      canEdit: nextRole === 'admin' ? true : (updates.canEdit ?? target.canEdit),
      canDelete: nextRole === 'admin' ? true : (updates.canDelete ?? target.canDelete),
      updatedAt: new Date().toISOString(),
    };

    const next = ensureAdminPresent(current.map((u) => (u.id === userId ? updatedUser : u)));
    saveLocalUsers(next);
    setManagedUsers(next);

    // Keep current logged-in session synced if admin updated their own account
    setUser((prev) => {
      if (prev && prev.id === userId) {
        const syncedAuth = toAuthUser(updatedUser);
        try {
          localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(syncedAuth));
        } catch { }
        return syncedAuth;
      }
      return prev;
    });

    const synced = await upsertUserToSupabase(updatedUser, next);
    setCloudUsersSynced(synced);

    return { success: true, cloudSynced: synced };
  }, []);

  const changeUserPassword = useCallback(async (userId: string, newPassword: string): Promise<{ success: boolean; cloudSynced?: boolean; error?: string }> => {
    const cleanPass = String(newPassword || '').trim();
    if (cleanPass.length < 4) {
      return { success: false, error: 'كلمة المرور الجديدة يجب ألا تقل عن 4 أحرف' };
    }

    const current = loadLocalUsers();
    const target = current.find((u) => u.id === userId);
    if (!target) return { success: false, error: 'المستخدم غير موجود' };

    const updatedUser: ManagedUser = {
      ...target,
      password: cleanPass,
      updatedAt: new Date().toISOString(),
    };

    const next = ensureAdminPresent(current.map((u) => (u.id === userId ? updatedUser : u)));
    saveLocalUsers(next);
    setManagedUsers(next);

    const synced = await upsertUserToSupabase(updatedUser, next);
    setCloudUsersSynced(synced);

    return { success: true, cloudSynced: synced };
  }, []);

  const deleteUser = useCallback(async (userId: string): Promise<{ success: boolean; error?: string }> => {
    if (user && user.id === userId) {
      return { success: false, error: 'لا يمكنك حذف حسابك الحالي أثناء تسجيل الدخول.' };
    }

    const current = loadLocalUsers();
    const target = current.find((u) => u.id === userId);
    if (!target) return { success: false, error: 'المستخدم غير موجود' };

    const activeAdmins = current.filter((u) => u.role === 'admin' && u.isActive);
    if (activeAdmins.length === 1 && activeAdmins[0].id === userId) {
      return { success: false, error: 'لا يمكن حذف آخر حساب مدير نظام (Admin) نشط.' };
    }

    const next = ensureAdminPresent(current.filter((u) => u.id !== userId));
    saveLocalUsers(next);
    setManagedUsers(next);

    const synced = await deleteUserFromSupabase(userId, next);
    if (synced) setCloudUsersSynced(true);

    return { success: true };
  }, [user]);

  const importUsersFromBackup = useCallback(
    async (
      imported: ManagedUser[]
    ): Promise<{ success: boolean; importedCount: number; cloudSynced: boolean; error?: string }> => {
      if (!Array.isArray(imported) || imported.length === 0) {
        return {
          success: false,
          importedCount: 0,
          cloudSynced: false,
          error: 'لم يتم العثور على أي حسابات مستخدمين صالحة في ورقة Users بالملف المرفوع.',
        };
      }

      const current = loadLocalUsers();
      const merged = ensureAdminPresent(mergeImportedUsers(current, imported));
      saveLocalUsers(merged);
      setManagedUsers(merged);

      const importedKeys = new Set(imported.map((u) => u.username.trim().toLowerCase()));
      const targets = merged.filter((u) => importedKeys.has(u.username.trim().toLowerCase()));

      let anySynced = false;
      for (const target of targets) {
        const synced = await upsertUserToSupabase(target, merged);
        if (synced) anySynced = true;
      }
      if (!anySynced) {
        anySynced = await mirrorUsersToCloudSentinel(merged);
      }
      if (anySynced) {
        setCloudUsersSynced(true);
      }

      return {
        success: true,
        importedCount: targets.length,
        cloudSynced: anySynced,
      };
    },
    []
  );

  const isAdmin = useMemo(() => Boolean(user && user.role === 'admin'), [user]);
  const isViewer = useMemo(
    () => Boolean(user && user.role !== 'admin' && !user.canAdd && !user.canEdit && !user.canDelete),
    [user]
  );
  const canManageUsers = isAdmin;

  const checkMutationPermission = useCallback(
    (action: 'add' | 'edit' | 'delete', targetRecordOrSector?: any): MutationPermissionResult =>
      evaluateUserMutationPermission(user, action, targetRecordOrSector),
    [user]
  );

  const canEditRecord = useCallback(
    (record: any): boolean => checkMutationPermission('edit', record).allowed,
    [checkMutationPermission]
  );

  const canDeleteRecord = useCallback(
    (record?: any): boolean => checkMutationPermission('delete', record).allowed,
    [checkMutationPermission]
  );

  const canCreateForSector = useCallback(
    (targetSector?: string): boolean => checkMutationPermission('add', targetSector).allowed,
    [checkMutationPermission]
  );

  const canAddSite = useMemo(() => Boolean(user && (user.role === 'admin' || user.canAdd)), [user]);
  const canEditAny = useMemo(() => Boolean(user && (user.role === 'admin' || user.canEdit)), [user]);
  const canDeleteAny = useMemo(() => Boolean(user && (user.role === 'admin' || user.canDelete)), [user]);

  const getSectorPermission = useCallback(
    (record: any): SectorPermissionInfo => {
      const recordSector = extractRecordSector(record);

      if (!user) {
        return {
          canEdit: false,
          isOwnSector: false,
          recordSector,
          userSector: 'غير مسجل',
          reason: 'يرجى تسجيل الدخول أولاً',
        };
      }

      if (user.role === 'admin') {
        return {
          canEdit: true,
          isOwnSector: true,
          recordSector,
          userSector: 'الإدارة العامة (كافة القطاعات)',
          reason: 'صلاحية كاملة لجميع القطاعات والمشروعات وكافة الحقول (Admin)',
        };
      }

      const userAllowed = Array.isArray(user.allowedSectors) && user.allowedSectors.length > 0
        ? user.allowedSectors
        : [user.sector || 'ALL'];
      const userSectorLabel = userAllowed.includes('ALL') ? 'كافة القطاعات' : userAllowed.join('، ');
      const editCheck = checkMutationPermission('edit', record);
      const inOwnSector = userAllowed.includes('ALL') || isRecordInAllowedSectors(userAllowed, record);

      return {
        canEdit: editCheck.allowed,
        isOwnSector: inOwnSector,
        recordSector,
        userSector: userSectorLabel,
        reason: editCheck.allowed
          ? `لديك صلاحية التعديل على قطاع (${userSectorLabel})`
          : (editCheck.reason || 'غير مصرح بالتعديل'),
      };
    },
    [user, checkMutationPermission]
  );

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isAdmin,
      isViewer,
      canManageUsers,
      isLoading,
      login,
      logout,
      canEditRecord,
      canDeleteRecord,
      canCreateForSector,
      checkMutationPermission,
      canAddSite,
      canEditAny,
      canDeleteAny,
      getSectorPermission,
      demoAccounts: PRESET_ACCOUNTS,
      isLoginModalOpen,
      openLoginModal: () => setIsLoginModalOpen(true),
      closeLoginModal: () => setIsLoginModalOpen(false),
      managedUsers,
      usersLoading,
      cloudUsersSynced,
      refreshUsers,
      createUser,
      updateUser,
      changeUserPassword,
      deleteUser,
      importUsersFromBackup,
      isUserManagementOpen,
      openUserManagement: () => setIsUserManagementOpen(true),
      closeUserManagement: () => setIsUserManagementOpen(false),
      isAuditLogOpen,
      openAuditLog: () => setIsAuditLogOpen(true),
      closeAuditLog: () => setIsAuditLogOpen(false),
    }),
    [
      user,
      isAdmin,
      isViewer,
      canManageUsers,
      isLoading,
      login,
      logout,
      canEditRecord,
      canDeleteRecord,
      canCreateForSector,
      checkMutationPermission,
      canAddSite,
      canEditAny,
      canDeleteAny,
      getSectorPermission,
      isLoginModalOpen,
      managedUsers,
      usersLoading,
      cloudUsersSynced,
      refreshUsers,
      createUser,
      updateUser,
      changeUserPassword,
      deleteUser,
      importUsersFromBackup,
      isUserManagementOpen,
      isAuditLogOpen,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

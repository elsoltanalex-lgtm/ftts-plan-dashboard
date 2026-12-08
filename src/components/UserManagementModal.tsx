// src/components/UserManagementModal.tsx
// Admin-only User Management panel: view users, create accounts, assign roles, reset passwords, toggle active status

import React, { useState, useRef } from 'react';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { useAuth } from '../context/AuthContext';
import type { ManagedUser, UserRole } from '../types/auth';
import { EXECUTION_SECTOR_OPTIONS } from '../utils/sectorPermissions';
import { parseUsersFromWorkbook } from '../utils/usersBackupSync';
import {
  X,
  Users,
  UserPlus,
  ShieldCheck,
  Edit3,
  Eye,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Power,
  Trash2,
  RefreshCw,
  Cloud,
  HardDrive,
  Sliders,
  MapPin,
  PlusCircle,
  Upload,
} from 'lucide-react';

const ROLE_META: Record<UserRole, { label: string; badge: string; desc: string }> = {
  admin: {
    label: 'مدير نظام (Admin)',
    badge: 'bg-purple-100 text-purple-800 border-purple-300',
    desc: 'صلاحية كاملة + إدارة المستخدمين',
  },
  editor: {
    label: 'محرر (Editor)',
    badge: 'bg-blue-100 text-blue-800 border-blue-300',
    desc: 'عرض وإضافة وتعديل السجلات',
  },
  viewer: {
    label: 'مشاهد فقط (Viewer)',
    badge: 'bg-slate-100 text-slate-700 border-slate-300',
    desc: 'عرض وتصدير فقط (بدون تعديل)',
  },
};

export const UserManagementModal: React.FC = () => {
  const {
    user: currentUser,
    isAdmin,
    isUserManagementOpen,
    closeUserManagement,
    managedUsers,
    usersLoading,
    cloudUsersSynced,
    refreshUsers,
    createUser,
    updateUser,
    changeUserPassword,
    deleteUser,
    importUsersFromBackup,
  } = useAuth();

  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [importingUsers, setImportingUsers] = useState(false);

  // Create form state
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('editor');
  const [allowedSectors, setAllowedSectors] = useState<string[]>(['ALL']);
  const [canAdd, setCanAdd] = useState(true);
  const [canEdit, setCanEdit] = useState(true);
  const [canDelete, setCanDelete] = useState(false);
  const [creating, setCreating] = useState(false);

  // Edit permissions inline drawer state
  const [editPermTarget, setEditPermTarget] = useState<ManagedUser | null>(null);
  const [editRole, setEditRole] = useState<UserRole>('editor');
  const [editAllowedSectors, setEditAllowedSectors] = useState<string[]>(['ALL']);
  const [editCanAdd, setEditCanAdd] = useState(true);
  const [editCanEdit, setEditCanEdit] = useState(true);
  const [editCanDelete, setEditCanDelete] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);

  // Password reset inline modal state
  const [resetTarget, setResetTarget] = useState<ManagedUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  // Feedback alerts
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  if (!isUserManagementOpen || !isAdmin) return null;

  const showNotice = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 4000);
  };

  const toggleSectorSelection = (
    current: string[],
    sectorName: string,
    setter: (next: string[]) => void
  ) => {
    if (sectorName === 'ALL') {
      setter(['ALL']);
      return;
    }
    const withoutAll = current.filter((s) => s !== 'ALL');
    if (withoutAll.includes(sectorName)) {
      const next = withoutAll.filter((s) => s !== sectorName);
      setter(next.length > 0 ? next : ['ALL']);
    } else {
      setter([...withoutAll, sectorName]);
    }
  };

  const handleCreateRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    if (nextRole === 'admin') {
      setAllowedSectors(['ALL']);
      setCanAdd(true);
      setCanEdit(true);
      setCanDelete(true);
    } else if (nextRole === 'editor') {
      setCanAdd(true);
      setCanEdit(true);
      setCanDelete(false);
    } else {
      setCanAdd(false);
      setCanEdit(false);
      setCanDelete(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setFeedback(null);
    const effectiveSectors = role === 'admin' ? ['ALL'] : (allowedSectors.length > 0 ? allowedSectors : ['ALL']);
    const res = await createUser({
      displayName,
      username,
      email: email.trim() || undefined,
      password,
      role,
      sector: effectiveSectors.includes('ALL') ? 'ALL' : effectiveSectors[0],
      allowedSectors: effectiveSectors,
      canAdd: role === 'admin' ? true : canAdd,
      canEdit: role === 'admin' ? true : canEdit,
      canDelete: role === 'admin' ? true : canDelete,
    });
    setCreating(false);
    if (res.success) {
      setDisplayName('');
      setUsername('');
      setEmail('');
      setPassword('');
      setRole('editor');
      setAllowedSectors(['ALL']);
      setCanAdd(true);
      setCanEdit(true);
      setCanDelete(false);
      showNotice('success', `تم إنشاء حساب "${displayName || username}" بصلاحياته وقطاعاته بنجاح ✅`);
    } else {
      showNotice('error', res.error || 'فشل إنشاء المستخدم');
    }
  };

  const openEditPermissions = (u: ManagedUser) => {
    setResetTarget(null);
    setEditPermTarget(u);
    setEditRole(u.role);
    const userSectors =
      u.role === 'admin'
        ? ['ALL']
        : Array.isArray(u.allowedSectors) && u.allowedSectors.length > 0
          ? u.allowedSectors
          : [u.sector || 'ALL'];
    setEditAllowedSectors(userSectors);
    setEditCanAdd(u.role === 'admin' ? true : Boolean(u.canAdd));
    setEditCanEdit(u.role === 'admin' ? true : Boolean(u.canEdit));
    setEditCanDelete(u.role === 'admin' ? true : Boolean(u.canDelete));
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPermTarget) return;
    setSavingPerms(true);
    const effectiveSectors =
      editRole === 'admin' ? ['ALL'] : (editAllowedSectors.length > 0 ? editAllowedSectors : ['ALL']);
    const targetName = editPermTarget.displayName;
    const res = await updateUser(editPermTarget.id, {
      role: editRole,
      sector: effectiveSectors.includes('ALL') ? 'ALL' : effectiveSectors[0],
      allowedSectors: effectiveSectors,
      canAdd: editRole === 'admin' ? true : editCanAdd,
      canEdit: editRole === 'admin' ? true : editCanEdit,
      canDelete: editRole === 'admin' ? true : editCanDelete,
    });
    setSavingPerms(false);
    if (res.success) {
      setEditPermTarget(null);
      if (res.cloudSynced !== false) {
        await refreshUsers();
        showNotice('success', `تم تحديث وحفظ قطاعات وصلاحيات "${targetName}" في Supabase بنجاح ✅`);
      } else {
        showNotice('success', `تم تحديث صلاحيات "${targetName}" محلياً (تعذر تأكيد المزامنة السحابية فوراً)`);
      }
    } else {
      showNotice('error', res.error || 'تعذر تحديث الصلاحيات');
    }
  };

  const handleRoleChange = async (u: ManagedUser, nextRole: UserRole) => {
    const roleUpdates: Partial<ManagedUser> =
      nextRole === 'admin'
        ? { role: 'admin', sector: 'ALL', allowedSectors: ['ALL'], canAdd: true, canEdit: true, canDelete: true }
        : nextRole === 'editor'
          ? { role: 'editor', canAdd: true, canEdit: true, canDelete: u.canDelete ?? false }
          : { role: 'viewer', canAdd: false, canEdit: false, canDelete: false };
    const res = await updateUser(u.id, roleUpdates);
    if (res.success) {
      showNotice('success', `تم تحديث صلاحية "${u.displayName}" إلى ${ROLE_META[nextRole].label} ✅`);
    } else {
      showNotice('error', res.error || 'تعذر تغيير الصلاحية');
    }
  };

  const handleToggleActive = async (u: ManagedUser) => {
    const res = await updateUser(u.id, { isActive: !u.isActive });
    if (res.success) {
      showNotice('success', `تم ${!u.isActive ? 'تفعيل' : 'تعطيل'} حساب "${u.displayName}" ✅`);
    } else {
      showNotice('error', res.error || 'تعذر تحديث حالة الحساب');
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetting(true);
    const res = await changeUserPassword(resetTarget.id, newPassword);
    setResetting(false);
    if (res.success) {
      showNotice('success', `تم تغيير كلمة مرور "${resetTarget.displayName}" بنجاح ✅`);
      setResetTarget(null);
      setNewPassword('');
    } else {
      showNotice('error', res.error || 'فشل تغيير كلمة المرور');
    }
  };

  const handleDelete = async (u: ManagedUser) => {
    if (!window.confirm(`هل أنت متأكد من حذف حساب "${u.displayName}" (${u.username}) نهائياً؟`)) return;
    const res = await deleteUser(u.id);
    if (res.success) {
      showNotice('success', `تم حذف حساب "${u.displayName}" بنجاح`);
    } else {
      showNotice('error', res.error || 'تعذر حذف المستخدم');
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingUsers(true);
    try {
      const buffer = await file.arrayBuffer();
      let workbook: XLSX.WorkBook;

      if (file.name.toLowerCase().endsWith('.zip')) {
        const zip = await JSZip.loadAsync(buffer);
        const xlsxEntry = Object.values(zip.files).find(
          (f) => !f.dir && /\.(xlsx|xls)$/i.test(f.name)
        );
        if (!xlsxEntry) {
          showNotice('error', 'لم يتم العثور على ملف Excel (.xlsx) داخل حزمة الـ ZIP.');
          return;
        }
        const xlsxBuf = await xlsxEntry.async('arraybuffer');
        workbook = XLSX.read(xlsxBuf, { type: 'array' });
      } else {
        workbook = XLSX.read(buffer, { type: 'array' });
      }

      const parsedUsers = parseUsersFromWorkbook(workbook);
      if (parsedUsers.length === 0) {
        showNotice('error', 'الملف لا يحتوي على ورقة Users (أو Profiles / المستخدمين) أو أن الورقة فارغة.');
        return;
      }

      const res = await importUsersFromBackup(parsedUsers);
      if (res.success) {
        showNotice(
          'success',
          `تم استيراد ومزامنة ${res.importedCount} حساب مستخدم بنجاح من النسخة الاحتياطية${res.cloudSynced ? ' (متزامن مع Supabase)' : ''}.`
        );
      } else {
        showNotice('error', res.error || 'تعذر استيراد حسابات المستخدمين');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'حدث خطأ أثناء قراءة ملف النسخة الاحتياطية');
    } finally {
      setImportingUsers(false);
    }
  };

  const totalCount = managedUsers.length;
  const activeCount = managedUsers.filter((u) => u.isActive).length;
  const adminCount = managedUsers.filter((u) => u.role === 'admin').length;
  const editorCount = managedUsers.filter((u) => u.role === 'editor').length;
  const viewerCount = managedUsers.filter((u) => u.role === 'viewer').length;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      dir="rtl"
    >
      <div className="relative w-full max-w-5xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-600/30 border border-purple-400/40 flex items-center justify-center">
              <Users className="w-5 h-5 text-purple-200" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight flex items-center gap-2">
                <span>إدارة المستخدمين والصلاحيات</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/30 border border-purple-400/40 text-purple-100">
                  Admin Only
                </span>
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5 flex items-center gap-2">
                {cloudUsersSynced ? (
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <Cloud className="w-3.5 h-3.5" /> متزامن مع Supabase (`app_users`)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <HardDrive className="w-3.5 h-3.5" /> تخزين محلي نشط (مهيأ للربط الفوري مع Supabase `app_users`)
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={backupInputRef}
              type="file"
              accept=".xlsx,.xls,.zip"
              onChange={handleImportBackupFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              disabled={importingUsers}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-100 text-xs font-bold cursor-pointer transition disabled:opacity-50"
              title="استعادة حسابات المستخدمين من ملف النسخة الاحتياطية (.xlsx / .zip)"
            >
              <Upload className={`w-3.5 h-3.5 ${importingUsers ? 'animate-pulse' : ''}`} />
              <span>{importingUsers ? 'جارِ الاستيراد...' : 'استيراد من نسخة احتياطية'}</span>
            </button>
            <button
              type="button"
              onClick={() => refreshUsers()}
              disabled={usersLoading}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer transition"
              title="تحديث قائمة المستخدمين"
            >
              <RefreshCw className={`w-4 h-4 ${usersLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={closeUserManagement}
              className="p-2 rounded-lg bg-white/10 hover:bg-rose-500/80 text-white cursor-pointer transition"
              title="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Feedback Banner */}
          {feedback && (
            <div
              className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Quick Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">إجمالي الحسابات</div>
              <div className="text-lg font-black text-slate-900 font-mono">{totalCount}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[11px] font-bold text-emerald-700">نشط</div>
              <div className="text-lg font-black text-emerald-800 font-mono">{activeCount}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-purple-50 border border-purple-200">
              <div className="text-[11px] font-bold text-purple-700">مدير (Admin)</div>
              <div className="text-lg font-black text-purple-800 font-mono">{adminCount}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
              <div className="text-[11px] font-bold text-blue-700">محرر (Editor)</div>
              <div className="text-lg font-black text-blue-800 font-mono">{editorCount}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-100 border border-slate-200 col-span-2 sm:col-span-1">
              <div className="text-[11px] font-bold text-slate-600">مشاهد (Viewer)</div>
              <div className="text-lg font-black text-slate-800 font-mono">{viewerCount}</div>
            </div>
          </div>

          {/* Add New User Form */}
          <form
            onSubmit={handleCreateUser}
            className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-slate-800 font-extrabold text-xs sm:text-sm">
              <UserPlus className="w-4 h-4 text-blue-600" />
              <span>إضافة مستخدم جديد</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="الاسم الكامل (مثال: م. أحمد علي)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:border-blue-500 outline-none"
              />
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="اسم المستخدم (username)"
                dir="ltr"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:border-blue-500 outline-none"
              />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="البريد الإلكتروني (اختياري)"
                dir="ltr"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:border-blue-500 outline-none"
              />
              <input
                type="text"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="كلمة المرور (4+ أحرف)"
                dir="ltr"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono text-slate-800 focus:border-blue-500 outline-none"
              />
              <div className="flex gap-2">
                <select
                  value={role}
                  onChange={(e) => handleCreateRoleChange(e.target.value as UserRole)}
                  className="flex-1 bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold text-slate-800 focus:border-blue-500 outline-none cursor-pointer"
                >
                  <option value="admin">Admin (مدير)</option>
                  <option value="editor">Editor (محرر)</option>
                  <option value="viewer">Viewer (مشاهد)</option>
                </select>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl transition shadow-xs cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {creating ? '...' : 'إضافة'}
                </button>
              </div>
            </div>

            {/* Sector Scope + Granular Action Permissions for New User */}
            <div className="pt-2.5 border-t border-slate-200/80 grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
              {/* Allowed Execution Sectors */}
              <div className="lg:col-span-8 space-y-1.5">
                <div className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                  <span>قطاعات التنفيذ المسموح بها (Allowed Execution Sectors):</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={role === 'admin'}
                    onClick={() => toggleSectorSelection(allowedSectors, 'ALL', setAllowedSectors)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      allowedSectors.includes('ALL') || role === 'admin'
                        ? 'bg-purple-600 text-white border-purple-700 shadow-2xs'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-purple-400'
                    }`}
                  >
                    كافة القطاعات (ALL)
                  </button>
                  {EXECUTION_SECTOR_OPTIONS.map((sec) => {
                    const active = role !== 'admin' && !allowedSectors.includes('ALL') && allowedSectors.includes(sec);
                    return (
                      <button
                        key={sec}
                        type="button"
                        disabled={role === 'admin'}
                        onClick={() => toggleSectorSelection(allowedSectors, sec, setAllowedSectors)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer disabled:opacity-40 ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400'
                        }`}
                      >
                        {sec}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Granular Action Checkboxes */}
              <div className="lg:col-span-4 space-y-1.5">
                <div className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-blue-600" />
                  <span>صلاحيات الإجراءات داخل القطاعات المحددة:</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                    (role === 'admin' || canAdd) ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-slate-200 text-slate-500'
                  }`}>
                    <input
                      type="checkbox"
                      checked={role === 'admin' ? true : canAdd}
                      disabled={role === 'admin'}
                      onChange={(e) => setCanAdd(e.target.checked)}
                      className="accent-emerald-600"
                    />
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>إضافة مواقع</span>
                  </label>
                  <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                    (role === 'admin' || canEdit) ? 'bg-blue-50 border-blue-300 text-blue-800' : 'bg-white border-slate-200 text-slate-500'
                  }`}>
                    <input
                      type="checkbox"
                      checked={role === 'admin' ? true : canEdit}
                      disabled={role === 'admin'}
                      onChange={(e) => setCanEdit(e.target.checked)}
                      className="accent-blue-600"
                    />
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل مواقع</span>
                  </label>
                  <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                    (role === 'admin' || canDelete) ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-white border-slate-200 text-slate-500'
                  }`}>
                    <input
                      type="checkbox"
                      checked={role === 'admin' ? true : canDelete}
                      disabled={role === 'admin'}
                      onChange={(e) => setCanDelete(e.target.checked)}
                      className="accent-rose-600"
                    />
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف مواقع</span>
                  </label>
                </div>
              </div>
            </div>
          </form>

          {/* Floating Overlay Modal for Editing User Role, Sectors & Action Permissions */}
          {editPermTarget && (() => {
            const sectorOptionList = Array.from(
              new Set([
                ...EXECUTION_SECTOR_OPTIONS,
                ...editAllowedSectors.filter((s) => s && s.toUpperCase() !== 'ALL'),
              ])
            );
            return (
              <div
                className="fixed inset-0 z-[60] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
                onClick={() => !savingPerms && setEditPermTarget(null)}
              >
                <form
                  onSubmit={handleSavePermissions}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-2xl bg-white border-2 border-indigo-300 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-150"
                >
                  {/* Sub-modal Header */}
                  <div className="bg-gradient-to-r from-indigo-950 via-indigo-900 to-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                        <Sliders className="w-4 h-4 text-indigo-200" />
                      </div>
                      <div>
                        <h3 className="text-sm font-black">
                          تعديل قطاعات وصلاحيات: {editPermTarget.displayName}
                        </h3>
                        <p className="text-[11px] text-indigo-200 font-mono" dir="ltr">
                          @{editPermTarget.username}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={savingPerms}
                      onClick={() => setEditPermTarget(null)}
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500/80 text-white cursor-pointer transition"
                      title="إغلاق"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Sub-modal Body */}
                  <div className="p-5 overflow-y-auto space-y-4 text-xs">
                    {/* Role Selection */}
                    <div className="space-y-1.5">
                      <label className="block text-xs font-extrabold text-slate-800">
                        الدور الوظيفي (Role):
                      </label>
                      <select
                        value={editRole}
                        onChange={(e) => {
                          const nextR = e.target.value as UserRole;
                          setEditRole(nextR);
                          if (nextR === 'admin') {
                            setEditAllowedSectors(['ALL']);
                            setEditCanAdd(true);
                            setEditCanEdit(true);
                            setEditCanDelete(true);
                          } else if (nextR === 'editor') {
                            setEditCanAdd(true);
                            setEditCanEdit(true);
                          } else if (nextR === 'viewer') {
                            setEditCanAdd(false);
                            setEditCanEdit(false);
                            setEditCanDelete(false);
                          }
                        }}
                        className="w-full bg-slate-50 border border-indigo-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 cursor-pointer focus:bg-white focus:ring-2 focus:ring-indigo-500/20 outline-none"
                      >
                        <option value="admin">مدير نظام (Admin) — صلاحية كاملة</option>
                        <option value="editor">محرر (Editor) — إضافة وتعديل ضمن القطاعات المحددة</option>
                        <option value="viewer">مشاهد فقط (Viewer) — استعراض وتصدير فقط</option>
                      </select>
                    </div>

                    {/* Allowed Execution Sectors */}
                    <div className="space-y-2 pt-2 border-t border-slate-200">
                      <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                        <span>قطاعات التنفيذ المسموح بها:</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={editRole === 'admin'}
                          onClick={() => toggleSectorSelection(editAllowedSectors, 'ALL', setEditAllowedSectors)}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                            editAllowedSectors.includes('ALL') || editRole === 'admin'
                              ? 'bg-purple-600 text-white border-purple-700 shadow-2xs'
                              : 'bg-white text-slate-600 border-slate-300 hover:border-purple-400'
                          }`}
                        >
                          كافة القطاعات (ALL)
                        </button>
                        {sectorOptionList.map((sec) => {
                          const active = editRole !== 'admin' && !editAllowedSectors.includes('ALL') && editAllowedSectors.includes(sec);
                          return (
                            <button
                              key={sec}
                              type="button"
                              disabled={editRole === 'admin'}
                              onClick={() => toggleSectorSelection(editAllowedSectors, sec, setEditAllowedSectors)}
                              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer disabled:opacity-40 ${
                                active
                                  ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                                  : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400'
                              }`}
                            >
                              {sec}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Action Permissions */}
                    <div className="space-y-2 pt-2 border-t border-slate-200">
                      <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                        <Sliders className="w-3.5 h-3.5 text-blue-600" />
                        <span>صلاحيات الإجراءات:</span>
                      </div>
                      <div className="flex flex-wrap gap-2.5">
                        <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border bg-emerald-50/70 border-emerald-300 text-emerald-900 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editRole === 'admin' ? true : editCanAdd}
                            disabled={editRole === 'admin'}
                            onChange={(e) => setEditCanAdd(e.target.checked)}
                            className="accent-emerald-600 w-4 h-4"
                          />
                          <PlusCircle className="w-3.5 h-3.5 text-emerald-600" />
                          <span>إضافة مواقع</span>
                        </label>
                        <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border bg-blue-50/70 border-blue-300 text-blue-900 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editRole === 'admin' ? true : editCanEdit}
                            disabled={editRole === 'admin'}
                            onChange={(e) => setEditCanEdit(e.target.checked)}
                            className="accent-blue-600 w-4 h-4"
                          />
                          <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                          <span>تعديل مواقع</span>
                        </label>
                        <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border bg-rose-50/70 border-rose-300 text-rose-900 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editRole === 'admin' ? true : editCanDelete}
                            disabled={editRole === 'admin'}
                            onChange={(e) => setEditCanDelete(e.target.checked)}
                            className="accent-rose-600 w-4 h-4"
                          />
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                          <span>حذف مواقع</span>
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Sub-modal Footer */}
                  <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={savingPerms}
                      onClick={() => setEditPermTarget(null)}
                      className="px-4 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer transition"
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      disabled={savingPerms}
                      className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black cursor-pointer disabled:opacity-50 shadow-xs transition"
                    >
                      {savingPerms ? 'جارِ الحفظ...' : 'حفظ الصلاحيات'}
                    </button>
                  </div>
                </form>
              </div>
            );
          })()}

          {/* Change Password Floating Overlay Modal */}
          {resetTarget && (
            <div
              className="fixed inset-0 z-[60] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
              onClick={() => !resetting && (setResetTarget(null), setNewPassword(''))}
            >
              <form
                onSubmit={handleSavePassword}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md bg-white border-2 border-amber-300 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
              >
                <div className="bg-amber-600 text-white px-5 py-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-black">
                    <KeyRound className="w-4 h-4" />
                    <span>تغيير كلمة مرور: {resetTarget.displayName}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setResetTarget(null);
                      setNewPassword('');
                    }}
                    className="p-1 rounded-lg hover:bg-white/20 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-5 space-y-3">
                  <div className="text-xs text-slate-600 font-semibold">
                    المستخدم: <span className="font-mono font-bold text-slate-800">{resetTarget.username}</span>
                  </div>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="أدخل كلمة المرور الجديدة (4+ أحرف)"
                    dir="ltr"
                    className="w-full bg-slate-50 border border-amber-400 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 outline-none focus:bg-white focus:ring-2 focus:ring-amber-500/20"
                  />
                </div>
                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setResetTarget(null);
                      setNewPassword('');
                    }}
                    className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={resetting}
                    className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    {resetting ? 'جارِ الحفظ...' : 'حفظ كلمة المرور'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Users Table */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100 text-slate-700 font-extrabold border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2.5">الاسم</th>
                    <th className="px-3.5 py-2.5">اسم المستخدم / البريد</th>
                    <th className="px-3.5 py-2.5">الصلاحية (Role)</th>
                    <th className="px-3.5 py-2.5">القطاعات المسموح بها</th>
                    <th className="px-3.5 py-2.5">صلاحيات الإجراءات</th>
                    <th className="px-3.5 py-2.5">الحالة</th>
                    <th className="px-3.5 py-2.5 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {managedUsers.map((u) => {
                    const isSelf = currentUser?.id === u.id;
                    const userSectors =
                      u.role === 'admin'
                        ? ['ALL']
                        : Array.isArray(u.allowedSectors) && u.allowedSectors.length > 0
                          ? u.allowedSectors
                          : [u.sector || 'ALL'];
                    const uCanAdd = u.role === 'admin' || Boolean(u.canAdd);
                    const uCanEdit = u.role === 'admin' || Boolean(u.canEdit);
                    const uCanDelete = u.role === 'admin' || Boolean(u.canDelete);
                    return (
                      <tr key={u.id} className={u.isActive ? 'bg-white hover:bg-slate-50/70' : 'bg-slate-50/80 opacity-70'}>
                        <td className="px-3.5 py-2.5 font-bold text-slate-800">
                          <div className="flex items-center gap-1.5">
                            {u.role === 'admin' ? (
                              <ShieldCheck className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                            ) : u.role === 'editor' ? (
                              <Edit3 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            ) : (
                              <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                            <span>{u.displayName}</span>
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                أنت
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-slate-700" dir="ltr">
                          <div className="text-right">{u.username}</div>
                          {u.email && u.email !== u.username && (
                            <div className="text-[10px] text-slate-400 text-right">{u.email}</div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <select
                            value={u.role}
                            onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                            className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer outline-none ${ROLE_META[u.role].badge}`}
                          >
                            <option value="admin">مدير نظام (Admin)</option>
                            <option value="editor">محرر (Editor)</option>
                            <option value="viewer">مشاهد فقط (Viewer)</option>
                          </select>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex flex-wrap gap-1 max-w-[200px]">
                            {userSectors.includes('ALL') ? (
                              <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">
                                كافة القطاعات (ALL)
                              </span>
                            ) : (
                              userSectors.map((sec) => (
                                <span
                                  key={sec}
                                  className="px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold"
                                >
                                  {sec}
                                </span>
                              ))
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {uCanAdd && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                إضافة
                              </span>
                            )}
                            {uCanEdit && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold">
                                تعديل
                              </span>
                            )}
                            {uCanDelete && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                                حذف
                              </span>
                            )}
                            {!uCanAdd && !uCanEdit && !uCanDelete && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">
                                مشاهدة فقط
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              u.isActive
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${u.isActive ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                            {u.isActive ? 'نشط' : 'معطّل'}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditPermissions(u);
                              }}
                              className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition"
                              title="تعديل القطاعات وصلاحيات الإضافة والتعديل والحذف"
                            >
                              <Sliders className="w-3 h-3" />
                              <span>الصلاحيات</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(u);
                                setNewPassword('');
                              }}
                              className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition"
                              title="تغيير كلمة المرور"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>كلمة المرور</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleActive(u)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-bold border flex items-center gap-1 cursor-pointer transition ${
                                u.isActive
                                  ? 'bg-slate-50 hover:bg-rose-50 text-slate-700 hover:text-rose-700 border-slate-200'
                                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                              }`}
                              title={u.isActive ? 'تعطيل الحساب' : 'تفعيل الحساب'}
                            >
                              <Power className="w-3 h-3" />
                              <span>{u.isActive ? 'تعطيل' : 'تفعيل'}</span>
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => handleDelete(u)}
                                className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg cursor-pointer transition"
                                title="حذف الحساب"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

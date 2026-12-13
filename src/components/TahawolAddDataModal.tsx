// src/components/TahawolAddDataModal.tsx
// Data-entry and modification modal for Digital Transformation (التحول الرقمي) projects

import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { TahawolRecord } from '../data/tahawolSites';
import type { SiteRecord } from '../types/dashboard';
import { useAuth } from '../context/AuthContext';
import { isRecordInSector } from '../utils/sectorPermissions';
import {
  isCompletedOrNotRequired,
  computeTahawolOverallStatus,
  normalizeTahawolTags,
} from '../hooks/useTahawolAPI';
import { TahawolTagsSelect } from './TahawolTagsSelect';
import {
  findDuplicateInLocalSites,
  checkDuplicateSiteInSupabase,
  type DuplicateSiteMatch,
} from '../utils/siteValidation';
import { DuplicateSiteAlertBanner } from './DuplicateSiteAlertBanner';
import {
  X,
  PlusCircle,
  Edit3,
  Search,
  Save,
  Landmark,
  CheckCircle2,
  AlertCircle,
  Compass,
  Building2,
  FileSpreadsheet,
} from 'lucide-react';

export interface TahawolAddDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (record: TahawolRecord) => Promise<{ success: boolean; error?: string }>;
  allSiteCodes: string[];
  initialSiteCode?: string;
  initialRecord?: TahawolRecord | null;
  mode?: 'add' | 'edit';
  sitesData?: SiteRecord[];
  availableTags?: string[];
  onSwitchToBulk?: () => void;
}

const TARGET_OPTIONS = [
  'Target 2026',
  'جارى استكمال اعمال داخلي',
  'Backlog 2025',
];

const SECTOR_OPTIONS = [
  'قطاع تنفيذ شبكات الاسكندريه والساحل الشمالي',
  'قطاع تنفيذ الشبكات الشرقيه',
  'قطاع تنفيذ شبكات الغربيه',
];

const EXTERNAL_PATH_OPTIONS = [
  'تم التنفيذ',
  'جاري اعمال مدني',
  'جاري معاينة',
  'جارى تصاريح',
  'معوقات',
  'متعذرات',
  'غير مطلوب اعمال',
  'جاري حياه كريمه',
];

const INTERNAL_PATH_OPTIONS = [
  'تم التنفيذ',
  'مسئولية العميل',
  'غير مطلوب اعمال',
  'لم يتم الانتهاء من المسار الخارجي',
  'جاري التنفيذ',
  'منتظر شهادة الفايبر',
  'معوقات',
  'متعذرات',
];

const DELIVERY_STATUS_OPTIONS = [
  'تم التسليم',
  'لم يتم التسليم',
  '',
];

const FINAL_CLASSIFICATION_OPTIONS = [
  'تم الانتهاء خارجي و داخلي',
  'تم الانتهاء خارجي ومتوقف عميل',
  'تم الانتهاء خارجي وغير مطلوب اعمال داخلي',
  'تم الانتهاء خارجي وجاري مسار داخلي',
  'تم الانتهاء خارجي ومعوقات داخلي',
  'تم الانتهاء خارجي متعذرات مسار داخلي',
  'جاري مسار خارجي',
  'جاري معاينة',
  'جاري تصاريح',
  'معوقات مسار خارجي',
  'متعذرات',
  'حياة كريمة',
];

const BLANK_RECORD: TahawolRecord = {
  'الكود': '',
  'Target': 'Target 2026',
  'المرحلة النهائية': 'الرابعة',
  'قطاع التنفيذ': 'قطاع تنفيذ شبكات الاسكندريه والساحل الشمالي',
  'مسئولية المسار الداخلي': 'المصرية للاتصالات',
  'اسم الوزارة': '',
  'الجهات': '',
  'الجهة': '',
  'المحافظة': '',
  'رئاسة القطاعات': 'الغربيه',
  'الادارة العامة للتنفيذ': '',
  'اداره التنفيذ المختصة': '',
  'المبنى': '',
  'تاريخ التكليف': new Date().toISOString().slice(0, 10),
  'سنترال الربط': '',
  'قطاع المناطق': '',
  'الإدارة العامة للمنطقه': '',
  'المسار الخارجي': 'جاري معاينة',
  '( المعوقات / المتعذرات ) المسار الخارجي': '',
  'ملاحظات المسار الخارجي': '',
  'تاريخ تنفيذ المسار الخارجي': '',
  'المسار الداخلى': 'لم يتم الانتهاء من المسار الخارجي',
  '( المعوقات / المتعذرات ) المسار الداخلي': '',
  'ملاحظات المسار الداخلي': '',
  'تاريخ تنفيذ المسار الداخلي': '',
  'موقف التسليم': 'لم يتم التسليم',
  'تاريخ التسليم': '',
  deliveryDate: '',
  'موقف شهاده الفايبر': '',
  'الكابل المنفذ ( جديد / موجود سابقا )': 'جديد',
  'موقف المرفقات': '',
  'فيبر/تفعيل': '',
  'تكلفة اعمال': '',
  'تكلفة مهمات': '',
  'تكلفة استخراج تصاريح': '',
  'التصنيف النهائي': 'جاري معاينة',
  specialTarget: false,
  special_target: false,
  'سبيشال تارجت': false,
  tags: [],
};

export const TahawolAddDataModal: React.FC<TahawolAddDataModalProps> = ({
  isOpen,
  onClose,
  onSave,
  allSiteCodes,
  initialSiteCode,
  initialRecord,
  mode = 'edit',
  sitesData = [],
  availableTags = [],
  onSwitchToBulk,
}) => {
  const { user } = useAuth();
  const [activeMode, setActiveMode] = useState<'add' | 'edit'>(mode);
  const [step, setStep] = useState<'select-site' | 'fill-form'>(
    initialSiteCode || initialRecord || mode === 'add' ? 'fill-form' : 'select-site'
  );
  const [siteCodeSearch, setSiteCodeSearch] = useState('');
  const [formData, setFormData] = useState<TahawolRecord>({ ...BLANK_RECORD });
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [successMessage, setSuccessMessage] = useState('');
  const sitesDataRef = useRef(sitesData);
  sitesDataRef.current = sitesData;
  const initKeyRef = useRef('');
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  const defaultSectorForUser = useMemo(() => {
    if (!user || user.role === 'admin' || !user.sector || user.sector === 'ALL') {
      return SECTOR_OPTIONS[0];
    }
    const matched = SECTOR_OPTIONS.find((opt) => isRecordInSector(user.sector, { 'قطاع التنفيذ': opt }));
    return matched || SECTOR_OPTIONS[0];
  }, [user]);

  const availableSectorOptions = useMemo(() => {
    const cur = String(formData['قطاع التنفيذ'] || '').trim();
    if (cur && !SECTOR_OPTIONS.includes(cur)) {
      return [cur, ...SECTOR_OPTIONS];
    }
    return SECTOR_OPTIONS;
  }, [formData['قطاع التنفيذ']]);

  const filteredCodes = useMemo(() => {
    if (!siteCodeSearch.trim()) return allSiteCodes.slice(0, 50);
    const q = siteCodeSearch.trim().toLowerCase();
    return allSiteCodes.filter((c) => String(c || '').toLowerCase().includes(q)).slice(0, 50);
  }, [allSiteCodes, siteCodeSearch]);

  const handleSelectSiteCode = (code: string) => {
    const norm = String(code || '').trim().toUpperCase();
    const matched = (sitesDataRef.current || []).find(
      (s) => String(s?.siteCode || '').trim().toUpperCase() === norm
    );
    if (matched?.rawRecord) {
      const { data: _stripRawNested, ...rawRec } = matched.rawRecord as any;
      const isSpecial = Boolean(
        rawRec.specialTarget ??
        rawRec.special_target ??
        rawRec['سبيشال تارجت'] ??
        matched.specialTarget ??
        matched.special_target ??
        false
      );
      const resolvedSector =
        String(
          rawRec['قطاع التنفيذ'] ||
            rawRec['رئاسة القطاعات'] ||
            rawRec['القطاع'] ||
            matched.executionSector ||
            matched.sector ||
            ''
        ).trim() || defaultSectorForUser;
      const resolvedInternal = String(rawRec['المسار الداخلى'] || rawRec['المسار الداخلي'] || '').trim();
      setFormData({
        ...BLANK_RECORD,
        ...rawRec,
        'الكود': matched.siteCode,
        'قطاع التنفيذ': resolvedSector,
        ...(resolvedInternal ? { 'المسار الداخلى': resolvedInternal, 'المسار الداخلي': resolvedInternal } : {}),
        specialTarget: isSpecial,
        special_target: isSpecial,
        'سبيشال تارجت': isSpecial,
        tags: normalizeTahawolTags(rawRec.tags ?? matched.tags),
      });
    } else {
      setFormData({ ...BLANK_RECORD, 'الكود': code, 'قطاع التنفيذ': defaultSectorForUser });
    }
    setActiveMode('edit');
    setStep('fill-form');
    setErrors({});
    setSuccessMessage('');
  };

  useEffect(() => {
    if (!isOpen) {
      initKeyRef.current = '';
      return;
    }
    const recKey = initialRecord ? String(initialRecord['الكود'] || '') : '';
    const nextKey = `${mode}|${initialSiteCode || ''}|${recKey}`;
    if (initKeyRef.current === nextKey) return;
    initKeyRef.current = nextKey;

    setErrors({});
    setSuccessMessage('');

    if (initialRecord) {
      const { data: _stripInitNested, ...cleanInitRec } = initialRecord as any;
      const isSpecial = Boolean(
        cleanInitRec.specialTarget ??
        cleanInitRec.special_target ??
        cleanInitRec['سبيشال تارجت'] ??
        cleanInitRec['سبيشال_تارجت'] ??
        false
      );
      const resolvedSector =
        String(
          cleanInitRec['قطاع التنفيذ'] ||
            cleanInitRec['رئاسة القطاعات'] ||
            cleanInitRec['القطاع'] ||
            ''
        ).trim() || defaultSectorForUser;
      const resolvedInternal = String(cleanInitRec['المسار الداخلى'] || cleanInitRec['المسار الداخلي'] || '').trim();
      setFormData({
        ...BLANK_RECORD,
        ...cleanInitRec,
        'قطاع التنفيذ': resolvedSector,
        ...(resolvedInternal ? { 'المسار الداخلى': resolvedInternal, 'المسار الداخلي': resolvedInternal } : {}),
        specialTarget: isSpecial,
        special_target: isSpecial,
        'سبيشال تارجت': isSpecial,
        tags: normalizeTahawolTags(cleanInitRec.tags),
      });
      setActiveMode('edit');
      setStep('fill-form');
    } else if (initialSiteCode) {
      handleSelectSiteCode(initialSiteCode);
    } else if (mode === 'add') {
      setFormData({
        ...BLANK_RECORD,
        'قطاع التنفيذ': defaultSectorForUser,
        'تاريخ التكليف': new Date().toISOString().slice(0, 10),
      });
      setActiveMode('add');
      setStep('fill-form');
    } else {
      setActiveMode('edit');
      setStep('select-site');
      setSiteCodeSearch('');
    }
  }, [isOpen, mode, initialSiteCode, initialRecord]);

  const handleChange = (field: keyof TahawolRecord, value: string) => {
    if (field === 'المسار الداخلى') {
      setFormData((prev) => {
        const next = { ...prev, 'المسار الداخلى': value, 'المسار الداخلي': value };
        const ext = String(next['المسار الخارجي'] || '').trim();
        const intP = String(value || '').trim();
        const extDone = isCompletedOrNotRequired(ext);
        const intDone = isCompletedOrNotRequired(intP);

        next['الموقف العام'] = computeTahawolOverallStatus(ext, intP);

        if (extDone && intDone) {
          next['التصنيف النهائي'] = intP.includes('غير مطلوب')
            ? 'تم الانتهاء خارجي وغير مطلوب اعمال داخلي'
            : 'تم الانتهاء خارجي و داخلي';
          next['موقف التسليم'] = 'تم التسليم';
        } else if (extDone && intP === 'مسئولية العميل') {
          next['التصنيف النهائي'] = 'تم الانتهاء خارجي ومتوقف عميل';
        }
        return next;
      });
      return;
    }
    setFormData((prev) => {
      const next = { ...prev, [field]: value };
      // Auto-sync Overall Status ("الموقف العام") & Final Classification when External or Internal path changes
      if (field === 'المسار الخارجي' || field === 'المسار الداخلى') {
        const ext = String(next['المسار الخارجي'] || '').trim();
        const intP = String(next['المسار الداخلى'] || '').trim();
        const extDone = isCompletedOrNotRequired(ext);
        const intDone = isCompletedOrNotRequired(intP);

        next['الموقف العام'] = computeTahawolOverallStatus(ext, intP);

        if (extDone && intDone) {
          if (intP.includes('غير مطلوب')) {
            next['التصنيف النهائي'] = 'تم الانتهاء خارجي وغير مطلوب اعمال داخلي';
          } else {
            next['التصنيف النهائي'] = 'تم الانتهاء خارجي و داخلي';
          }
          next['موقف التسليم'] = 'تم التسليم';
        } else if (extDone && intP === 'مسئولية العميل') {
          next['التصنيف النهائي'] = 'تم الانتهاء خارجي ومتوقف عميل';
        }
      }
      return next;
    });
    if (errors[field as string]) {
      setErrors((prev) => {
        const n = { ...prev };
        delete n[field as string];
        return n;
      });
    }
  };

  const [cloudDuplicate, setCloudDuplicate] = useState<DuplicateSiteMatch | null>(null);

  const existingDuplicateSite = useMemo(() => {
    if (activeMode !== 'add') return null;
    return findDuplicateInLocalSites(String(formData['الكود'] || ''), sitesData, allSiteCodes) || cloudDuplicate;
  }, [activeMode, formData['الكود'], sitesData, allSiteCodes, cloudDuplicate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};
    const cleanCode = String(formData['الكود'] || '').trim();
    if (!cleanCode) {
      newErrors['الكود'] = 'يرجى إدخال كود الموقع قبل الحفظ';
    } else if (activeMode === 'add' && existingDuplicateSite) {
      newErrors['الكود'] = existingDuplicateSite.message;
      newErrors._general = existingDuplicateSite.message;
    }
    if (!String(formData['قطاع التنفيذ'] || '').trim()) {
      newErrors['قطاع التنفيذ'] = 'يرجى اختيار قطاع التنفيذ قبل الحفظ';
    }
    if (Object.keys(newErrors).length > 0) {
      if (!newErrors._general) {
        newErrors._general = Object.values(newErrors)[0];
      }
      setErrors(newErrors);
      setTimeout(() => errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      return;
    }

    setSaving(true);
    setErrors({});
    setCloudDuplicate(null);
    try {
      if (activeMode === 'add') {
        const remoteDup = await checkDuplicateSiteInSupabase('التحول الرقمي', cleanCode);
        if (remoteDup) {
          setCloudDuplicate(remoteDup);
          setErrors({ 'الكود': remoteDup.message, _general: remoteDup.message });
          setSaving(false);
          return;
        }
      }
      const computedOverall = computeTahawolOverallStatus(
        formData['المسار الخارجي'],
        formData['المسار الداخلى']
      );
      const isSpecial = Boolean(
        formData.specialTarget ||
        formData.special_target ||
        formData['سبيشال تارجت']
      );
      const manualDelDate = String(
        formData['تاريخ التسليم'] ||
        (formData as any)['تاريخ التسليم '] ||
        (formData as any).deliveryDate ||
        ''
      ).trim().slice(0, 10);
      const res = await onSave({
        ...formData,
        'الكود': String(formData['الكود']).trim(),
        'الجهات': formData['الجهات'] || formData['الجهة'] || '',
        'الموقف العام': computedOverall,
        'تاريخ التسليم': manualDelDate,
        'تاريخ التسليم ': manualDelDate,
        deliveryDate: manualDelDate,
        specialTarget: isSpecial,
        special_target: isSpecial,
        'سبيشال تارجت': isSpecial,
        tags: normalizeTahawolTags(formData.tags),
      });
      if (res.success) {
        setSuccessMessage(`تم حفظ بيانات موقع التحول الرقمي (${formData['الكود']}) بنجاح ✅`);
        setTimeout(() => {
          onClose();
          setSuccessMessage('');
        }, 900);
      } else {
        setErrors({ _general: res.error || 'حدث خطأ أثناء الحفظ' });
      }
    } catch (err: any) {
      setErrors({ _general: err?.message || 'فشل الحفظ' });
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-xs overflow-y-auto" dir="rtl">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white flex items-center justify-between shrink-0 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-xl">
              <Landmark className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight">
                {activeMode === 'add'
                  ? 'إضافة موقع تحول رقمي جديد (Add Digital Transformation Site)'
                  : 'تعديل بيانات موقع التحول الرقمي (Edit Digital Transformation Site)'}
              </h2>
              <p className="text-xs text-amber-100 font-medium">
                منظومة متابعة مشروعات التحول الرقمي (Digital Transformation 2025-2026)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {activeMode === 'add' && onSwitchToBulk && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchToBulk();
                }}
                className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 cursor-pointer border border-white/25"
                title="تحميل قالب إكسيل وإضافة مواقع متعددة دفعة واحدة"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>إضافة مواقع متعددة عبر إكسيل</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/20 text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-5">
          {errors._general && (
            <div ref={errorBannerRef} className="p-3.5 bg-red-50 border border-red-300 rounded-xl text-red-800 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{errors._general}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {step === 'select-site' && activeMode === 'edit' ? (
            <div className="space-y-4">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                <label className="text-xs font-bold text-amber-950 flex items-center gap-1.5 mb-2">
                  <Search className="w-4 h-4 text-amber-600" />
                  <span>ابحث عن كود موقع التحول الرقمي المراد تعديله:</span>
                </label>
                <input
                  type="text"
                  placeholder="اكتب كود الموقع (مثل: 03-20-1082-01)..."
                  value={siteCodeSearch}
                  onChange={(e) => setSiteCodeSearch(e.target.value)}
                  className="w-full bg-white border border-amber-300 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2 max-h-72 overflow-y-auto p-1">
                {filteredCodes.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => handleSelectSiteCode(code)}
                    className="p-2.5 bg-slate-50 hover:bg-amber-600 hover:text-white border border-slate-200 rounded-xl text-xs font-bold font-mono transition text-center cursor-pointer shadow-2xs"
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <form id="tahawol-data-form" onSubmit={handleSubmit} className="space-y-5">
              {activeMode === 'add' && (
                <DuplicateSiteAlertBanner
                  duplicate={existingDuplicateSite}
                  onSwitchToEdit={(dupCode) => {
                    setActiveMode('edit');
                    setCloudDuplicate(null);
                    setErrors({});
                    handleSelectSiteCode(dupCode);
                  }}
                />
              )}
              {/* Section 1: Basic Site & Ministry Info */}
              <div className="bg-amber-50/40 border border-amber-200 rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-amber-200">
                  <Building2 className="w-4 h-4 text-amber-700" />
                  <h3 className="font-extrabold text-amber-950 text-xs sm:text-sm">
                    البيانات الأساسية للموقع والوزارة
                  </h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">الكود <span className="text-red-500">*</span></label>
                    <input
                      type="text"
                      value={formData['الكود'] || ''}
                      onChange={(e) => handleChange('الكود', e.target.value)}
                      readOnly={activeMode === 'edit'}
                      disabled={activeMode === 'edit'}
                      placeholder="مثال: 03-20-1650-31"
                      className={`w-full border rounded-lg px-3 py-1.5 font-mono font-bold ${activeMode === 'edit'
                          ? 'bg-slate-200/70 border-slate-300 text-slate-700 cursor-not-allowed'
                          : 'bg-white border-amber-300 text-slate-900'
                        }`}
                    />
                    {errors['الكود'] && <p className="text-[11px] text-red-600 font-bold mt-1">{errors['الكود']}</p>}
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Target</label>
                    <select
                      value={formData['Target'] || 'Target 2026'}
                      onChange={(e) => handleChange('Target', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    >
                      {TARGET_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">المرحلة النهائية</label>
                    <input
                      type="text"
                      value={formData['المرحلة النهائية'] || ''}
                      onChange={(e) => handleChange('المرحلة النهائية', e.target.value)}
                      placeholder="مثال: الرابعة"
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">اسم الوزارة</label>
                    <input
                      type="text"
                      value={formData['اسم الوزارة'] || ''}
                      onChange={(e) => handleChange('اسم الوزارة', e.target.value)}
                      placeholder="مثال: الداخلية / الصحة / العدل"
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">الجهة / المشروع</label>
                    <input
                      type="text"
                      value={formData['الجهة'] || ''}
                      onChange={(e) => handleChange('الجهة', e.target.value)}
                      placeholder="اسم الجهة أو المشروع"
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">المبنى</label>
                    <input
                      type="text"
                      value={formData['المبنى'] || ''}
                      onChange={(e) => handleChange('المبنى', e.target.value)}
                      placeholder="اسم المبنى أو العنوان"
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">قطاع التنفيذ <span className="text-red-500">*</span></label>
                    <select
                      value={formData['قطاع التنفيذ'] || ''}
                      onChange={(e) => handleChange('قطاع التنفيذ', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    >
                      <option value="">-- اختر قطاع التنفيذ --</option>
                      {availableSectorOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {errors['قطاع التنفيذ'] && (
                      <p className="text-[11px] text-red-600 font-bold mt-1">{errors['قطاع التنفيذ']}</p>
                    )}
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">الإدارة العامة للتنفيذ</label>
                    <input
                      type="text"
                      value={formData['الادارة العامة للتنفيذ'] || ''}
                      onChange={(e) => handleChange('الادارة العامة للتنفيذ', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">إدارة التنفيذ المختصة</label>
                    <input
                      type="text"
                      value={formData['اداره التنفيذ المختصة'] || ''}
                      onChange={(e) => handleChange('اداره التنفيذ المختصة', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">المحافظة</label>
                    <input
                      type="text"
                      value={formData['المحافظة'] || ''}
                      onChange={(e) => handleChange('المحافظة', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">سنترال الربط</label>
                    <input
                      type="text"
                      value={formData['سنترال الربط'] || ''}
                      onChange={(e) => handleChange('سنترال الربط', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">مسئولية المسار الداخلي</label>
                    <input
                      type="text"
                      value={formData['مسئولية المسار الداخلي'] || ''}
                      onChange={(e) => handleChange('مسئولية المسار الداخلي', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    />
                  </div>

                  {/* Special Target Checkbox (matching WE / Vodafone / Orange / Etaha Add & Edit Modals) */}
                  <div className="sm:col-span-2 md:col-span-3">
                    <label className="flex items-center gap-2.5 p-3 bg-amber-50/80 hover:bg-amber-100/70 border-2 border-amber-300/80 rounded-xl cursor-pointer transition select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(formData.specialTarget || formData.special_target || formData['سبيشال تارجت'])}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setFormData((prev) => ({
                            ...prev,
                            specialTarget: checked,
                            special_target: checked,
                            'سبيشال تارجت': checked,
                          }));
                        }}
                        className="w-4 h-4 text-amber-600 rounded border-amber-300 focus:ring-amber-500 cursor-pointer"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-black text-amber-950 flex items-center gap-1">
                          <span>⭐</span>
                          <span>Special Target</span>
                        </span>
                        <span className="text-[11px] text-amber-700 font-semibold">
                          - تحديد هذا الموقع كهدف ذو أولوية خاصة واستراتيجية
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              </div>

              {/* Section 2: Execution Paths & Final Classification */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                  <Compass className="w-4 h-4 text-teal-600" />
                  <h3 className="font-extrabold text-slate-800 text-xs sm:text-sm">
                    المسار الخارجي والداخلي وموقف التسليم والتصنيف النهائي
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">المسار الخارجي</label>
                    <select
                      value={formData['المسار الخارجي'] || 'جاري معاينة'}
                      onChange={(e) => handleChange('المسار الخارجي', e.target.value)}
                      className="w-full bg-white border border-teal-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    >
                      {EXTERNAL_PATH_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">المسار الداخلي</label>
                    <select
                      value={formData['المسار الداخلى'] || 'لم يتم الانتهاء من المسار الخارجي'}
                      onChange={(e) => handleChange('المسار الداخلى', e.target.value)}
                      className="w-full bg-white border border-teal-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    >
                      {INTERNAL_PATH_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">موقف التسليم</label>
                    <select
                      value={formData['موقف التسليم'] || ''}
                      onChange={(e) => handleChange('موقف التسليم', e.target.value)}
                      className="w-full bg-white border border-purple-300 rounded-lg px-3 py-1.5 font-bold text-slate-800"
                    >
                      <option value="">غير محدد</option>
                      {DELIVERY_STATUS_OPTIONS.filter(Boolean).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">التصنيف النهائي</label>
                    <select
                      value={formData['التصنيف النهائي'] || 'جاري معاينة'}
                      onChange={(e) => handleChange('التصنيف النهائي', e.target.value)}
                      className="w-full bg-white border-2 border-amber-400 rounded-lg px-3 py-1.5 font-bold text-amber-950"
                    >
                      {FINAL_CLASSIFICATION_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">تاريخ التسليم</label>
                    <input
                      type="date"
                      name="تاريخ التسليم"
                      value={String(
                        formData['تاريخ التسليم'] ||
                        (formData as any)['تاريخ التسليم '] ||
                        (formData as any).deliveryDate ||
                        formData['تاريخ تنفيذ المسار الداخلي'] ||
                        formData['تاريخ تنفيذ المسار الخارجي'] ||
                        ''
                      ).slice(0, 10)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          'تاريخ التسليم': val,
                          'تاريخ التسليم ': val,
                          deliveryDate: val,
                        }));
                      }}
                      className="w-full bg-white border border-purple-300 rounded-lg px-3 py-1.5 font-mono font-bold text-slate-800"
                    />
                  </div>

                  {/* Auto-computed Overall Status ("الموقف العام") indicator */}
                  <div className="sm:col-span-2 md:col-span-4">
                    {(() => {
                      const overallDone =
                        isCompletedOrNotRequired(formData['المسار الخارجي']) &&
                        isCompletedOrNotRequired(formData['المسار الداخلى']);
                      const statusLabel = overallDone ? 'تم التنفيذ' : 'جاري الاستكمال';
                      return (
                        <div
                          className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold ${overallDone
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                              : 'bg-slate-100 border-slate-300 text-slate-700'
                            }`}
                        >
                          <div className="flex items-center gap-2">
                            <CheckCircle2
                              className={`w-4 h-4 ${overallDone ? 'text-emerald-600' : 'text-slate-400'}`}
                            />
                            <span>الموقف العام (محسوب تلقائياً من المسار الخارجي + الداخلي):</span>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-black ${overallDone
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-200 text-slate-700'
                              }`}
                          >
                            {statusLabel} {overallDone ? '✅' : ''}
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="font-bold text-slate-700 block mb-1">ملاحظات المسار الخارجي</label>
                    <input
                      type="text"
                      value={formData['ملاحظات المسار الخارجي'] || ''}
                      onChange={(e) => handleChange('ملاحظات المسار الخارجي', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-800"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="font-bold text-slate-700 block mb-1">ملاحظات المسار الداخلي</label>
                    <input
                      type="text"
                      value={formData['ملاحظات المسار الداخلي'] || ''}
                      onChange={(e) => handleChange('ملاحظات المسار الداخلي', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">تكلفة أعمال</label>
                    <input
                      type="text"
                      value={formData['تكلفة اعمال'] || ''}
                      onChange={(e) => handleChange('تكلفة اعمال', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-mono text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">تكلفة مهمات</label>
                    <input
                      type="text"
                      value={formData['تكلفة مهمات'] || ''}
                      onChange={(e) => handleChange('تكلفة مهمات', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-mono text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">تكلفة تصاريح</label>
                    <input
                      type="text"
                      value={formData['تكلفة استخراج تصاريح'] || ''}
                      onChange={(e) => handleChange('تكلفة استخراج تصاريح', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-mono text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">موقف شهادة الفايبر</label>
                    <input
                      type="text"
                      value={formData['موقف شهاده الفايبر'] || ''}
                      onChange={(e) => handleChange('موقف شهاده الفايبر', e.target.value)}
                      placeholder="تم / لم يتم"
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* Follow-Up Groups / Custom Multi-Tags (Exclusively for Digital Transformation) */}
              <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-2">
                <TahawolTagsSelect
                  value={normalizeTahawolTags(formData.tags)}
                  onChange={(nextTags) =>
                    setFormData((prev) => ({
                      ...prev,
                      tags: nextTags,
                    }))
                  }
                  availableTags={availableTags}
                  label="وسوم / مجموعات المتابعة (اختياري — متعدد)"
                  placeholder="اختر وسماً قائماً (مثل: كهرباء) أو اكتب اسماً جديداً واضغط Enter..."
                />
                <p className="text-[11px] text-indigo-700/80">
                  يمكنك إسناد أكثر من وسم متابعة للموقع الواحد أو إنشاء مجموعة جديدة فوراً للتصفية السريعة في لوحة التحول الرقمي (مستقل تماماً عن Special Target ★ والمواقف الأساسية).
                </p>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 space-y-2 shrink-0">
          {errors._general && (
            <div className="p-2.5 bg-red-50 border border-red-300 rounded-lg text-red-800 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{errors._general}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold cursor-pointer transition"
          >
            إلغاء
          </button>
          {step === 'fill-form' && (
            <button
              type="submit"
              form="tahawol-data-form"
              disabled={saving}
              className="px-5 py-2.5 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white rounded-xl text-xs font-black flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50 transition"
            >
              {activeMode === 'add' ? <PlusCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'جاري الحفظ...' : activeMode === 'add' ? 'حفظ وإضافة الموقع' : 'حفظ التعديلات'}</span>
            </button>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};

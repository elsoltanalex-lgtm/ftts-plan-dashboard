// src/components/OrangeAddDataModal.tsx
// Data-entry and modification modal for Orange sites with locked baseline constants and mandatory document upload

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { OrangeRecord } from '../types/orange';
import type { SiteRecord } from '../types/dashboard';
import { useAuth } from '../context/AuthContext';
import {
  ORANGE_APPROVED_CLASSIFICATIONS,
  ORANGE_STALL_REASONS,
  ORANGE_SUPPORT_ENTITIES,
  normalizeOrangeClassification,
} from '../types/orange';
import { isDocumentRequired } from '../config/fieldConfig';
import {
  uploadAttachment,
  uploadStalledProofAttachment,
  awaitUploadWithGrace,
  type UploadAttachmentResult,
} from '../lib/supabase';
import {
  STALLED_PROOF_REQUIRED_ERROR,
  hasValidStalledProofAttachment,
  requiresStalledPermitProof,
  resolveStalledProofName,
  resolveStalledProofUrl,
} from '../utils/stalledProofValidation';
import { StalledPermitProofSection } from './StalledPermitProofSection';
import { ProofDocumentModal } from './ProofDocumentModal';
import {
  extractGoogleDriveFileId,
  getSiteProofDocument,
  openProofDocumentInNewTab,
} from '../utils/proofDocument';
import {
  findDuplicateInLocalSites,
  checkDuplicateSiteInSupabase,
  type DuplicateSiteMatch,
} from '../utils/siteValidation';
import { DuplicateSiteAlertBanner } from './DuplicateSiteAlertBanner';
import { normalizeSectorName } from '../utils/sectorPermissions';
import {
  Lock,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  X,
  PlusCircle,
  Edit3,
  Search,
  Save,
  UploadCloud,
  FileCheck,
  Building2,
  Calendar,
  Sliders,
  DollarSign,
  FileText,
  FileSpreadsheet,
  ShieldCheck,
  ExternalLink,
  Eye,
  Link2,
  RefreshCw,
} from 'lucide-react';

export interface OrangeAddDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (record: OrangeRecord) => Promise<{ success: boolean; error?: string }>;
  allSiteCodes: string[];
  initialSiteCode?: string;
  initialRecord?: OrangeRecord | null;
  mode?: 'add' | 'edit';
  sitesData?: SiteRecord[];
  onSwitchToBulk?: () => void;
  focusAttachmentSection?: boolean;
}

export const OrangeAddDataModal: React.FC<OrangeAddDataModalProps> = ({
  isOpen,
  onClose,
  onSave,
  allSiteCodes,
  initialSiteCode,
  initialRecord,
  mode = 'edit',
  sitesData = [],
  onSwitchToBulk,
  focusAttachmentSection = false,
}) => {
  const { user, isAdmin, canEditRecord } = useAuth();
  const [activeMode, setActiveMode] = useState<'add' | 'edit'>(mode);
  const [step, setStep] = useState<'select-site' | 'fill-form'>(
    initialSiteCode || initialRecord || mode === 'add' ? 'fill-form' : 'select-site'
  );
  const [siteCodeSearch, setSiteCodeSearch] = useState('');
  const [masterRecord, setMasterRecord] = useState<OrangeRecord | null>(initialRecord || null);
  const [formData, setFormData] = useState<OrangeRecord>({
    'Site code': '',
    'رئاسة القطاعات ': '',
    'قطاع المناطق': '',
    'قطاع التنفيذ': '',
    'الادارة العامة للتنفيذ': '',
    'المنطقة': '',
    'المحافظه': '',
    'سنترال الربط': '',
    'مسئوليه التنفيذ': '',
  });

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [successMessage, setSuccessMessage] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);
  const [attachmentWarning, setAttachmentWarning] = useState('');
  const [showEditDocPreview, setShowEditDocPreview] = useState(false);
  const [showManualDriveLinkInput, setShowManualDriveLinkInput] = useState(false);
  const [manualDriveLinkDraft, setManualDriveLinkDraft] = useState('');
  const [pendingStalledFile, setPendingStalledFile] = useState<File | null>(null);
  const [uploadingStalledProof, setUploadingStalledProof] = useState(false);
  const [stalledProofUploadFailed, setStalledProofUploadFailed] = useState(false);
  const uploadPromiseRef = useRef<Promise<UploadAttachmentResult> | null>(null);
  const stalledUploadPromiseRef = useRef<Promise<UploadAttachmentResult> | null>(null);
  const stalledUploadSeqRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentSectionRef = useRef<HTMLDivElement | null>(null);
  const attachmentActionRef = useRef<HTMLButtonElement | null>(null);
  const [highlightAttachmentFocus, setHighlightAttachmentFocus] = useState(false);
  const sitesDataRef = useRef(sitesData);
  sitesDataRef.current = sitesData;
  const initKeyRef = useRef<string>('');

  const isAddMode = activeMode === 'add';
  const canEditCurrentRecord = useMemo(() => {
    if (isAddMode) return true;
    if (isAdmin) return true;
    return canEditRecord(masterRecord || formData);
  }, [isAddMode, isAdmin, canEditRecord, masterRecord, formData]);
  const isBaselineLocked = !isAddMode && !canEditCurrentRecord;

  // Canonical sector options + distinct suggestions from live Orange sites
  const canonicalSectorOptions = useMemo(() => {
    const base = [
      'إسكندرية و الساحل',
      'قطاع الشرقية',
      'قطاع الغربية',
      'القاهرة الكبرى',
      'المنطقة الجنوبية',
    ];
    const set = new Set<string>(base);
    (sitesData || []).forEach((s) => {
      const sec = normalizeSectorName(s.sector || s.executionSector || '');
      if (sec) set.add(sec);
    });
    const cur = normalizeSectorName(
      String(formData['رئاسة قطاعات التنفيذ'] || formData['رئاسة القطاعات '] || formData['رئاسة القطاعات'] || formData['قطاع التنفيذ'] || '')
    );
    if (cur) set.add(cur);
    return Array.from(set);
  }, [sitesData, formData]);

  const generalAdminSuggestions = useMemo(() => {
    const set = new Set<string>();
    (sitesData || []).forEach((s) => {
      const v = String(s.generalAdmin || '').trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [sitesData]);

  const subSectorSuggestions = useMemo(() => {
    const set = new Set<string>();
    (sitesData || []).forEach((s) => {
      const v = String(s.subSector || '').trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [sitesData]);

  const competentAdminSuggestions = useMemo(() => {
    const set = new Set<string>();
    (sitesData || []).forEach((s) => {
      const v = String(s.competentAdmin || '').trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [sitesData]);

  const centralSuggestions = useMemo(() => {
    const set = new Set<string>();
    (sitesData || []).forEach((s) => {
      const v = String(s.central || '').trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [sitesData]);

  const governorateSuggestions = useMemo(() => {
    const defaults = [
      'القاهرة', 'الجيزة', 'الإسكندرية', 'القليوبية', 'الشرقية', 'الدقهلية',
      'الغربية', 'المنوفية', 'البحيرة', 'كفر الشيخ', 'دمياط', 'بورسعيد',
      'الإسماعيلية', 'السويس', 'مطروح', 'الفيوم', 'بني سويف', 'المنيا',
      'أسيوط', 'سوهاج', 'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر',
      'الوادي الجديد', 'شمال سيناء', 'جنوب سيناء',
    ];
    const set = new Set<string>(defaults);
    (sitesData || []).forEach((s) => {
      const v = String(s.governorate || '').trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [sitesData]);

  // Computed Values
  const currentClassification = useMemo(() => {
    return normalizeOrangeClassification(formData['التصنيف (مدني)']);
  }, [formData]);

  const isStalled = currentClassification === 'متعذرات' || currentClassification === 'متعذر';
  const isObstacle = currentClassification === 'معوقات';
  const isCompleted =
    currentClassification === 'تم الانتهاء مدني' ||
    currentClassification === 'تم التشغيل فايبر';

  // Strict conditional document requirement: only for "جاري تصاريح" | "تم الانتهاء" | "تم التشغيل فايبر"
  const isDocRequired = useMemo(() => {
    return isDocumentRequired(formData['التصنيف (مدني)'] || currentClassification);
  }, [formData, currentClassification]);

  const isPermitStalledProofRequired = useMemo(() => {
    return requiresStalledPermitProof(
      formData['التصنيف (مدني)'] || currentClassification,
      formData['نوع المعوق المدني'] || formData['اسباب التعذر'] || formData['اسباب التعّذر']
    );
  }, [formData, currentClassification]);

  const handleStalledProofFileSelect = (file: File) => {
    const seq = ++stalledUploadSeqRef.current;
    const fileLabel = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    setPendingStalledFile(file);
    setUploadingStalledProof(true);
    setStalledProofUploadFailed(false);
    setAttachmentWarning('');

    setFormData((prev) => ({
      ...prev,
      stalledProofName: fileLabel,
      stalledProofUrl: '',
      stalledProofDriveFileId: '',
      المستند: fileLabel,
      documentUrl: '',
      attachmentUrl: '',
      driveFileId: '',
      'موقف المرفقات': 'تم الارفاق',
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.stalledProof;
      delete next._general;
      return next;
    });

    stalledUploadPromiseRef.current = uploadStalledProofAttachment(file, 'documents')
      .then((res) => {
        if (stalledUploadSeqRef.current === seq) {
          setUploadingStalledProof(false);
          if (!res.success || !res.url) {
            const errText = res.error || STALLED_PROOF_REQUIRED_ERROR;
            setStalledProofUploadFailed(true);
            setPendingStalledFile(null);
            setFormData((prev) => ({
              ...prev,
              stalledProofUrl: '',
              documentUrl: '',
              attachmentUrl: '',
            }));
            setErrors((prev) => ({
              ...prev,
              stalledProof: `${STALLED_PROOF_REQUIRED_ERROR} (${errText})`,
            }));
            return res;
          }
          setStalledProofUploadFailed(false);
          setPendingStalledFile(null);
          setFormData((prev) => ({
            ...prev,
            stalledProofUrl: res.url || '',
            stalledProofName: fileLabel,
            ...(res.fileId ? { stalledProofDriveFileId: res.fileId, driveFileId: res.fileId } : {}),
            documentUrl: res.url || '',
            attachmentUrl: res.url || '',
            المستند: fileLabel,
          }));
          setErrors((prev) => {
            const next = { ...prev };
            delete next.stalledProof;
            delete next._general;
            return next;
          });
        }
        return res;
      })
      .catch((err: any) => {
        const msg = err?.message || STALLED_PROOF_REQUIRED_ERROR;
        if (stalledUploadSeqRef.current === seq) {
          setUploadingStalledProof(false);
          setStalledProofUploadFailed(true);
          setPendingStalledFile(null);
          setErrors((prev) => ({
            ...prev,
            stalledProof: `${STALLED_PROOF_REQUIRED_ERROR} (${msg})`,
          }));
        }
        return { success: false, error: msg };
      });
  };

  const handleRemoveStalledProof = () => {
    stalledUploadSeqRef.current += 1;
    stalledUploadPromiseRef.current = null;
    setPendingStalledFile(null);
    setUploadingStalledProof(false);
    setStalledProofUploadFailed(false);
    setFormData((prev) => ({
      ...prev,
      stalledProofUrl: '',
      stalledProofName: '',
      stalledProofDriveFileId: '',
      المستند: '',
      documentUrl: '',
      attachmentUrl: '',
      driveFileId: '',
      'موقف المرفقات': 'لم يتم الارفاق',
    }));
  };

  // Filtered site codes for search
  const filteredCodes = useMemo(() => {
    if (!siteCodeSearch.trim()) return allSiteCodes.slice(0, 40);
    const q = siteCodeSearch.trim().toLowerCase();
    return allSiteCodes.filter((c) => String(c || '').toLowerCase().includes(q)).slice(0, 40);
  }, [allSiteCodes, siteCodeSearch]);

  // Handle Document Upload (tracks in-flight promise so Save always awaits real URL/DataURL persistence)
  const docUploadSeqRef = useRef(0);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const seq = ++docUploadSeqRef.current;
    setPendingFile(file);
    setIsUploadingDoc(true);
    setShowManualDriveLinkInput(false);
    const fileName = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    setFormData((prev) => ({
      ...prev,
      المستند: fileName,
      'مستند الموقف': fileName,
      documentUrl: '',
      attachmentUrl: '',
      driveFileId: '',
      'موقف المرفقات': 'جاري الرفع...',
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next['المستند'];
      return next;
    });
    setAttachmentWarning('');
    const p: Promise<UploadAttachmentResult> = uploadAttachment(file, 'documents')
      .then((res) => {
        if (docUploadSeqRef.current !== seq) return res;
        if (res.success && res.url) {
          setAttachmentWarning('');
          setFormData((prev) => ({
            ...prev,
            المستند: fileName,
            'مستند الموقف': fileName,
            documentUrl: res.url,
            attachmentUrl: res.url,
            'موقف المرفقات': 'تم الارفاق',
            ...(res.fileId ? { driveFileId: res.fileId } : {}),
            ...(isPermitStalledProofRequired ? { stalledProofUrl: res.url, stalledProofName: fileName } : {}),
            ...(isPermitStalledProofRequired && res.fileId ? { stalledProofDriveFileId: res.fileId } : {}),
          }));
          setPendingFile(null);
          return res;
        }
        const errMsg = res.error || 'تعذر رفع ملف المرفق إلى Google Drive.';
        setFormData((prev) => ({
          ...prev,
          documentUrl: '',
          attachmentUrl: '',
          driveFileId: '',
          'موقف المرفقات': 'لم يتم الربط (فشل الرفع)',
        }));
        setAttachmentWarning(`⚠️ تعذر رفع المرفق فقط (${errMsg}) — يمكنك حفظ بيانات الموقع ولن يتأثر الحفظ في Supabase، أو ربط رابط Google Drive مباشرة.`);
        setErrors((prev) => ({ ...prev, 'المستند': errMsg }));
        return res;
      })
      .catch((err: any) => {
        const errMsg = err?.message || 'تعذر رفع ملف المرفق إلى Google Drive.';
        if (docUploadSeqRef.current === seq) {
          setFormData((prev) => ({
            ...prev,
            documentUrl: '',
            attachmentUrl: '',
            driveFileId: '',
            'موقف المرفقات': 'لم يتم الربط (فشل الرفع)',
          }));
          setAttachmentWarning(`⚠️ تعذر رفع المرفق فقط (${errMsg}) — يمكنك حفظ بيانات الموقع ولن يتأثر الحفظ في Supabase، أو ربط رابط Google Drive مباشرة.`);
          setErrors((prev) => ({ ...prev, 'المستند': errMsg }));
        }
        return { success: false, error: errMsg };
      })
      .finally(() => {
        if (docUploadSeqRef.current === seq) {
          setIsUploadingDoc(false);
        }
      });
    uploadPromiseRef.current = p;
  };

  const resolveManualDriveDraft = (rawDraft: string) => {
    const rawLink = rawDraft.trim();
    if (!rawLink) return null;
    const isDriveId = /^[a-zA-Z0-9_-]{15,}$/.test(rawLink) && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLink);
    const extractedId = isDriveId ? rawLink : extractGoogleDriveFileId(rawLink);
    const normalizedUrl = isDriveId
      ? `https://drive.google.com/file/d/${rawLink}/view?usp=drivesdk`
      : extractedId
        ? `https://drive.google.com/file/d/${extractedId}/view?usp=drivesdk`
        : rawLink;

    return getSiteProofDocument({
      documentUrl: normalizedUrl,
      ...(extractedId ? { driveFileId: extractedId } : {}),
      المستند: formData.المستند || '',
    });
  };

  const handleApplyManualDriveLink = () => {
    const rawLink = manualDriveLinkDraft.trim();
    if (!rawLink) return;
    const previewCheck = resolveManualDriveDraft(rawLink);
    if (!previewCheck) {
      setErrors((prev) => ({
        ...prev,
        'المستند': 'يرجى إدخال رابط HTTPS / Google Drive صالح أو معرّف ملف Google Drive صحيح.',
      }));
      return;
    }
    docUploadSeqRef.current += 1;
    uploadPromiseRef.current = null;
    setFormData((prev) => {
      const keptName = String(prev.المستند || prev['مستند الموقف'] || previewCheck.name || '').trim();
      return {
        ...prev,
        documentUrl: previewCheck.url,
        attachmentUrl: previewCheck.url,
        ...(previewCheck.fileId ? { driveFileId: previewCheck.fileId } : {}),
        ...(isPermitStalledProofRequired || prev.stalledProofName
          ? {
              stalledProofUrl: previewCheck.url,
              stalledProofName: String(prev.stalledProofName || keptName).trim(),
              ...(previewCheck.fileId ? { stalledProofDriveFileId: previewCheck.fileId } : {}),
            }
          : {}),
        المستند: keptName,
        'مستند الموقف': keptName,
        'موقف المرفقات': 'تم الارفاق',
      };
    });
    setPendingFile(null);
    setAttachmentWarning('');
    setManualDriveLinkDraft('');
    setShowManualDriveLinkInput(false);
    setErrors((prev) => {
      const next = { ...prev };
      delete next['المستند'];
      delete next.stalledProof;
      return next;
    });
  };

  const handleRemoveDocument = () => {
    docUploadSeqRef.current += 1;
    setPendingFile(null);
    setIsUploadingDoc(false);
    setAttachmentWarning('');
    setShowManualDriveLinkInput(false);
    setManualDriveLinkDraft('');
    uploadPromiseRef.current = null;
    setFormData((prev) => ({
      ...prev,
      المستند: '',
      'مستند الموقف': '',
      documentUrl: '',
      attachmentUrl: '',
      driveFileId: '',
      'موقف المرفقات': 'لم يتم الارفاق',
    }));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Select Site to Edit
  const handleSelectSiteCode = useCallback(
    (code: string) => {
      const norm = String(code || '').trim().toUpperCase();
      const matchedSite = (sitesDataRef.current || []).find((s) => String(s?.siteCode || '').trim().toUpperCase() === norm);

      if (!matchedSite) {
        setErrors({ _general: `لم يتم العثور على بيانات الموقع: ${code}` });
        return;
      }

      const isSpecial = Boolean(
        matchedSite.specialTarget ??
        matchedSite.special_target ??
        matchedSite.rawRecord?.specialTarget ??
        matchedSite.rawRecord?.special_target ??
        matchedSite.rawRecord?.['سبيشال تارجت'] ??
        false
      );

      const canonSec = normalizeSectorName(matchedSite.sector || matchedSite.executionSector || '');
      const rawRec = (matchedSite.rawRecord || {}) as Record<string, any>;
      const rawId = rawRec._id;
      const validRawUuid =
        typeof rawId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)
          ? rawId
          : undefined;
      const hydratedReason = String(
        rawRec['نوع المعوق المدني'] ||
        rawRec['اسباب التعّذر'] ||
        rawRec['اسباب التعذر'] ||
        rawRec['أسباب التعذر'] ||
        rawRec['اسباب المعوق'] ||
        rawRec['أسباب المعوق'] ||
        (matchedSite.obstacleReason && matchedSite.obstacleReason !== 'لا يوجد تعذر' ? matchedSite.obstacleReason : '') ||
        ''
      ).trim();
      const hydratedDetails = String(
        rawRec['توضيح تفاصيل المعوق و المتعذر '] ||
        rawRec.obstacleDetails ||
        matchedSite.obstacleDetails ||
        ''
      ).trim();
      const resolvedMatchedDoc = getSiteProofDocument(matchedSite);
      const hydratedDocUrl =
        resolvedMatchedDoc?.url ||
        matchedSite.documentUrl ||
        matchedSite.attachmentUrl ||
        String(rawRec.documentUrl || rawRec.attachmentUrl || '').trim();
      const hydratedDriveFileId =
        resolvedMatchedDoc?.fileId ||
        String(rawRec.driveFileId || rawRec.stalledProofDriveFileId || '').trim();
      const hydratedDocName =
        matchedSite.documentRef ||
        matchedSite.documentName ||
        resolvedMatchedDoc?.name ||
        (hydratedDocUrl ? `Doc-Orange-${matchedSite.siteCode}.pdf` : '');
      const rec: OrangeRecord = {
        ...rawRec,
        'Site code': matchedSite.siteCode,
        specialTarget: isSpecial,
        special_target: isSpecial,
        'سبيشال تارجت': isSpecial,
        HUBID: matchedSite.siteCode,
        'رئاسة قطاعات التنفيذ': canonSec,
        'رئاسة القطاعات ': canonSec,
        'رئاسة القطاعات': canonSec,
        'الادارة العامة': matchedSite.generalAdmin,
        'الادارة العامة للتنفيذ': matchedSite.generalAdmin,
        'القطاع': matchedSite.subSector || '',
        'قطاع المناطق': matchedSite.subSector || '',
        'قطاع التنفيذ': canonSec || matchedSite.executionSector || matchedSite.sector,
        'المنطقة': matchedSite.competentAdmin,
        'المحافظه': matchedSite.governorate || '',
        'سنترال الربط': matchedSite.central,
        'مسئوليه التنفيذ': matchedSite.responsibility || matchedSite.civilContractor || '',
        العنوان: matchedSite.siteName || '',
        'احدثيات خط العرض': matchedSite.lat || '',
        'احدثيات خط الطول': matchedSite.lng || '',
        'التصنيف (مدني)': normalizeOrangeClassification(matchedSite.classification || 'جاري المعاينة'),
        'نوع المعوق المدني': hydratedReason,
        'اسباب التعّذر': hydratedReason,
        'اسباب التعذر': hydratedReason,
        'أسباب التعذر': hydratedReason,
        'اسباب المعوق': hydratedReason,
        'توضيح تفاصيل المعوق و المتعذر ': hydratedDetails,
        'تاكيد التسليم للمنطقه': matchedSite.deliveryArea || 'لم يتم التسليم',
        'موقف التسليم لاورنچ': matchedSite.deliveryOrange || 'لم يتم التسليم لاورنچ',
        'ملاحظات التسليمات': matchedSite.deliveryNotes || '',
        'موقف المرفقات': matchedSite.documentStatus || (hydratedDocUrl ? 'تم الارفاق' : 'لم يتم الارفاق'),
        المستند: hydratedDocName,
        documentUrl: hydratedDocUrl,
        attachmentUrl: hydratedDocUrl,
        ...(hydratedDriveFileId ? { driveFileId: hydratedDriveFileId } : {}),
        stalledProofUrl: resolveStalledProofUrl(matchedSite) || hydratedDocUrl,
        stalledProofName: resolveStalledProofName(matchedSite) || hydratedDocName,
        'التاريخ المتوقع للانتهاء': matchedSite.expectedDate || '',
        'تاريخ التسليم': String(
          matchedSite.deliveryDate ||
          rawRec['تاريخ التسليم'] ||
          rawRec['تاريخ التسليم '] ||
          rawRec['التاريخ الفعلى للانتهاء'] ||
          rawRec['التاريخ الفعلي للانتهاء'] ||
          ''
        ).slice(0, 10),
        الملاحظات: matchedSite.notes || '',
        _id: validRawUuid || matchedSite.id,
      };

      stalledUploadSeqRef.current += 1;
      stalledUploadPromiseRef.current = null;
      setPendingStalledFile(null);
      setUploadingStalledProof(false);
      setStalledProofUploadFailed(false);
      setMasterRecord(rec);
      setFormData(rec);
      setActiveMode('edit');
      setStep('fill-form');
      setErrors({});
    },
    []
  );

  // Initialize Blank Form for New Orange Site (all basic fields unlocked & ready)
  const initNewEntry = useCallback(() => {
    setPendingFile(null);
    stalledUploadSeqRef.current += 1;
    stalledUploadPromiseRef.current = null;
    setPendingStalledFile(null);
    setUploadingStalledProof(false);
    setStalledProofUploadFailed(false);
    setActiveMode('add');
    setStep('fill-form');
    setErrors({});
    setSuccessMessage('');

    const defaultSec = user && user.role !== 'admin' && user.sector && user.sector !== 'ALL'
      ? normalizeSectorName(user.sector)
      : 'إسكندرية و الساحل';

    const blank: OrangeRecord = {
      'Site code': '',
      'site code': '',
      HUBID: '',
      specialTarget: false,
      special_target: false,
      'سبيشال تارجت': false,
      'رئاسة قطاعات التنفيذ': defaultSec,
      'رئاسة القطاعات ': defaultSec,
      'رئاسة القطاعات': defaultSec,
      'قطاع المناطق': '',
      'القطاع': '',
      'قطاع التنفيذ': defaultSec,
      'الادارة العامة': '',
      'الادارة العامة للتنفيذ': '',
      'المنطقة': '',
      'المحافظه': '',
      'سنترال الربط': '',
      'مسئوليه التنفيذ': 'التنفيذ',
      العنوان: '',
      'احدثيات خط العرض': '',
      'احدثيات خط الطول': '',
      'التاريخ المتوقع للانتهاء': `${new Date().getFullYear()}-12-31`,
      'تاريخ التسليم': '',
      deliveryDate: '',
      'التصنيف (مدني)': 'جاري المعاينة',
      'التصنيف': 'جاري المعاينة',
      'تاكيد التسليم للمنطقه': 'لم يتم التسليم',
      'موقف التسليم لاورنچ': 'لم يتم التسليم لاورنچ',
      'موقف المرفقات': 'لم يتم الارفاق',
      المستند: '',
      documentUrl: '',
      الملاحظات: '',
    };
    setMasterRecord(blank);
    setFormData(blank);
  }, [user]);

  useEffect(() => {
    if (!isOpen) {
      initKeyRef.current = '';
      return;
    }
    const recKey = initialRecord
      ? String(initialRecord._id || initialRecord['Site code'] || initialRecord['site code'] || '')
      : '';
    const nextKey = `${mode}|${initialSiteCode || ''}|${recKey}`;
    if (initKeyRef.current === nextKey) return;
    initKeyRef.current = nextKey;

    if (initialRecord) {
      setMasterRecord(initialRecord);
      const isSpecial = Boolean(
        initialRecord.specialTarget ??
        initialRecord.special_target ??
        initialRecord['سبيشال تارجت'] ??
        (initialRecord as any)?.['سبيشال_تارجت'] ??
        false
      );
      const canonSec = normalizeSectorName(
        initialRecord['رئاسة قطاعات التنفيذ'] || initialRecord['رئاسة القطاعات '] || initialRecord['رئاسة القطاعات'] || initialRecord['قطاع التنفيذ'] || ''
      );
      const hydratedInitialReason = String(
        initialRecord['نوع المعوق المدني'] ||
        initialRecord['اسباب التعّذر'] ||
        initialRecord['اسباب التعذر'] ||
        (initialRecord as any)['أسباب التعذر'] ||
        initialRecord['اسباب المعوق'] ||
        (initialRecord as any)['أسباب المعوق'] ||
        ''
      ).trim();
      const initialDelDate = String(
        initialRecord['تاريخ التسليم'] ||
        (initialRecord as any)['تاريخ التسليم '] ||
        (initialRecord as any).deliveryDate ||
        initialRecord['التاريخ الفعلى للانتهاء'] ||
        (initialRecord as any)['التاريخ الفعلي للانتهاء'] ||
        ''
      ).slice(0, 10);
      const resolvedInitialDoc = getSiteProofDocument(initialRecord);
      const stalledUrlInit = resolveStalledProofUrl(initialRecord) || resolvedInitialDoc?.url || '';
      const stalledNameInit = resolveStalledProofName(initialRecord) || resolvedInitialDoc?.name || '';
      stalledUploadSeqRef.current += 1;
      stalledUploadPromiseRef.current = null;
      setPendingStalledFile(null);
      setUploadingStalledProof(false);
      setStalledProofUploadFailed(false);
      setShowManualDriveLinkInput(false);
      setManualDriveLinkDraft('');
      setFormData({
        ...initialRecord,
        ...(resolvedInitialDoc?.url ? { documentUrl: resolvedInitialDoc.url, attachmentUrl: resolvedInitialDoc.url } : {}),
        ...(resolvedInitialDoc?.fileId ? { driveFileId: resolvedInitialDoc.fileId } : {}),
        ...(canonSec ? {
          'رئاسة قطاعات التنفيذ': canonSec,
          'رئاسة القطاعات ': canonSec,
          'رئاسة القطاعات': canonSec,
          'قطاع التنفيذ': canonSec,
        } : {}),
        ...(stalledUrlInit ? { stalledProofUrl: stalledUrlInit } : {}),
        ...(stalledNameInit ? { stalledProofName: stalledNameInit } : {}),
        specialTarget: isSpecial,
        special_target: isSpecial,
        'سبيشال تارجت': isSpecial,
        'تاريخ التسليم': initialDelDate,
        deliveryDate: initialDelDate,
        'التصنيف (مدني)': normalizeOrangeClassification(initialRecord['التصنيف (مدني)'] || initialRecord['التصنيف']),
        'نوع المعوق المدني': hydratedInitialReason,
      });
      setActiveMode('edit');
      setStep('fill-form');
    } else if (initialSiteCode) {
      handleSelectSiteCode(initialSiteCode);
    } else if (mode === 'add') {
      initNewEntry();
    } else {
      setActiveMode('edit');
      setStep('select-site');
      setSiteCodeSearch('');
    }
  }, [isOpen, initialSiteCode, initialRecord, mode, handleSelectSiteCode, initNewEntry]);

  useEffect(() => {
    if (!isOpen || !focusAttachmentSection || step !== 'fill-form') {
      if (!isOpen) setHighlightAttachmentFocus(false);
      return;
    }
    setHighlightAttachmentFocus(true);
    const timer = setTimeout(() => {
      attachmentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      attachmentActionRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, [isOpen, focusAttachmentSection, step]);

  // Handle Field Changes
  const handleFieldChange = (key: keyof OrangeRecord, value: any) => {
    setFormData((prev) => ({
      ...prev,
      [key]: value,
    }));
    if (key === 'التصنيف (مدني)' || key === 'التصنيف') {
      if (!isDocumentRequired(value)) {
        setErrors((prev) => {
          if (!prev.المستند) return prev;
          const next = { ...prev };
          delete next.المستند;
          return next;
        });
      }
    }
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key as string];
      delete next.stalledProof;
      delete next._general;
      return next;
    });
  };

  const [cloudDuplicate, setCloudDuplicate] = useState<DuplicateSiteMatch | null>(null);

  const existingDuplicateSite = useMemo(() => {
    if (activeMode !== 'add') return null;
    const rawCode = formData['Site code'] || (formData as any)['site code'] || '';
    return findDuplicateInLocalSites(String(rawCode), sitesData, allSiteCodes) || cloudDuplicate;
  }, [activeMode, formData['Site code'], sitesData, allSiteCodes, cloudDuplicate]);

  // Submit Handler with Conditional Document Validation & Duplicate Protection
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};

    const cleanCode = String(formData['Site code'] || '').trim().toUpperCase();
    if (!cleanCode) {
      newErrors['Site code'] = 'يرجى إدخال كود الموقع قبل الحفظ.';
    } else if (activeMode === 'add' && existingDuplicateSite) {
      newErrors['Site code'] = existingDuplicateSite.message;
      newErrors._general = existingDuplicateSite.message;
    }

    if (!formData['التصنيف (مدني)']) {
      newErrors['التصنيف (مدني)'] = 'التصنيف الميداني مطلوب.';
    }

    // ── CONDITIONAL DOCUMENT UPLOAD VALIDATION ──
    // إلزامي فقط للحالات الثلاث: "جاري تصاريح" / "تم الانتهاء" / "تم التشغيل فايبر"
    if (isDocRequired) {
      if (!isAdmin && !String(formData.المستند || '').trim()) {
        newErrors.المستند = '⛔ إلزامي: يجب إرفاق مستند إثبات الموقف الحالي (PDF أو صورة أو تقرير) لحفظ بيانات الموقع.';
      } else if (!String(formData.المستند || '').trim()) {
        formData.المستند = `Doc-Orange-${formData['Site code'] || 'Admin'}.pdf`;
        formData['موقف المرفقات'] = 'تم الارفاق';
      }
    }

    if (isStalled && !String(formData['نوع المعوق المدني'] || '').trim()) {
      newErrors['نوع المعوق المدني'] = 'يرجى اختيار سبب التعذر.';
    }

    // ── MANDATORY STALLED PERMIT PROOF VALIDATION ──
    if (isPermitStalledProofRequired) {
      const hasProof = hasValidStalledProofAttachment(formData, {
        pendingFile: pendingStalledFile,
        uploading: uploadingStalledProof,
        uploadFailed: stalledProofUploadFailed,
      });
      if (!hasProof) {
        newErrors.stalledProof = STALLED_PROOF_REQUIRED_ERROR;
        newErrors._general = STALLED_PROOF_REQUIRED_ERROR;
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setSaving(true);
    setErrors({});
    setCloudDuplicate(null);
    try {
      const originalCode = String(
        masterRecord?.['Site code'] ||
        masterRecord?.HUBID ||
        masterRecord?.['site code'] ||
        (masterRecord as any)?.site_code ||
        initialSiteCode ||
        ''
      ).trim().toUpperCase();
      const isRenamingCode = activeMode === 'edit' && Boolean(originalCode) && cleanCode !== originalCode;

      if (activeMode === 'add' || isRenamingCode) {
        const localDup = findDuplicateInLocalSites(sitesData, cleanCode, 'Orange');
        if (localDup) {
          setErrors({ 'Site code': localDup.message, _general: localDup.message });
          setSaving(false);
          return;
        }
        const remoteDup = await checkDuplicateSiteInSupabase('Orange', cleanCode);
        if (remoteDup) {
          setCloudDuplicate(remoteDup);
          setErrors({ 'Site code': remoteDup.message, _general: remoteDup.message });
          setSaving(false);
          return;
        }
      }
      const isSpecial = Boolean(
        formData.specialTarget ||
        formData.special_target ||
        formData['سبيشال تارجت']
      );

      const resolvedCurrentDoc = getSiteProofDocument(formData);
      let docUrl = resolvedCurrentDoc?.url || formData.documentUrl || '';
      let driveFileId = String((formData as any).driveFileId || resolvedCurrentDoc?.fileId || '').trim();
      let resolvedStalledProofUrl = resolveStalledProofUrl(formData) || docUrl;
      let resolvedStalledProofName = resolveStalledProofName(formData) || String(formData.المستند || '').trim();
      let resolvedStalledDriveFileId = String((formData as any).stalledProofDriveFileId || driveFileId || '').trim();

      if (isPermitStalledProofRequired) {
        if (!resolvedStalledProofUrl && (stalledUploadPromiseRef.current || pendingStalledFile)) {
          const uploadRes = stalledUploadPromiseRef.current
            ? await stalledUploadPromiseRef.current
            : await uploadStalledProofAttachment(pendingStalledFile!, 'documents');
          stalledUploadPromiseRef.current = null;
          setUploadingStalledProof(false);

          if (!uploadRes?.success || !uploadRes.url) {
            const errMsg = uploadRes?.error
              ? `${STALLED_PROOF_REQUIRED_ERROR} (${uploadRes.error})`
              : STALLED_PROOF_REQUIRED_ERROR;
            setStalledProofUploadFailed(true);
            setPendingStalledFile(null);
            setErrors({ stalledProof: errMsg, _general: errMsg });
            setSaving(false);
            return;
          }

          resolvedStalledProofUrl = uploadRes.url;
          resolvedStalledProofName =
            resolvedStalledProofName || uploadRes.fileName || pendingStalledFile?.name || 'stalled-proof.pdf';
          resolvedStalledDriveFileId = uploadRes.fileId || resolvedStalledDriveFileId;
          docUrl = uploadRes.url;
          if (uploadRes.fileId) driveFileId = uploadRes.fileId;
          setPendingStalledFile(null);
          setStalledProofUploadFailed(false);
        }

        if (!resolvedStalledProofUrl) {
          setErrors({ stalledProof: STALLED_PROOF_REQUIRED_ERROR, _general: STALLED_PROOF_REQUIRED_ERROR });
          setSaving(false);
          return;
        }
      }
      let deferredUploadPromise: Promise<UploadAttachmentResult> | null = !docUrl ? uploadPromiseRef.current : null;
      let failedAttachmentError = '';

      // Auto-apply an unconfirmed pasted Drive link if user clicked Save without clicking "تأكيد الربط"
      if (!docUrl && showManualDriveLinkInput && manualDriveLinkDraft.trim()) {
        const draftCheck = resolveManualDriveDraft(manualDriveLinkDraft);
        if (!draftCheck) {
          setErrors({
            'المستند': 'يرجى إدخال رابط HTTPS / Google Drive صالح أو معرّف ملف Google Drive صحيح.',
          });
          setSaving(false);
          return;
        }
        docUrl = draftCheck.url;
        if (draftCheck.fileId) driveFileId = draftCheck.fileId;
        resolvedStalledProofUrl = resolvedStalledProofUrl || draftCheck.url;
        if (draftCheck.fileId && !resolvedStalledDriveFileId) resolvedStalledDriveFileId = draftCheck.fileId;
        setFormData((prev) => ({
          ...prev,
          documentUrl: draftCheck.url,
          attachmentUrl: draftCheck.url,
          ...(draftCheck.fileId ? { driveFileId: draftCheck.fileId } : {}),
          المستند: prev.المستند || draftCheck.name,
          'مستند الموقف': prev.المستند || draftCheck.name,
          'موقف المرفقات': 'تم الارفاق',
        }));
        setManualDriveLinkDraft('');
        setShowManualDriveLinkInput(false);
        deferredUploadPromise = null;
      }

      if (deferredUploadPromise) {
        const fastRes = await awaitUploadWithGrace(deferredUploadPromise, 5000);
        if (fastRes) {
          uploadPromiseRef.current = null;
          deferredUploadPromise = null;
          if (fastRes.success && fastRes.url) {
            docUrl = fastRes.url;
            if (fastRes.fileId) driveFileId = fastRes.fileId;
            setPendingFile(null);
          } else {
            failedAttachmentError = fastRes.error || 'تعذر رفع ملف المرفق إلى Google Drive.';
          }
        }
      } else if (pendingFile && !docUrl) {
        const retryPromise = uploadAttachment(pendingFile, 'documents');
        deferredUploadPromise = retryPromise;
        const fastRes = await awaitUploadWithGrace(retryPromise, 5000);
        if (fastRes) {
          deferredUploadPromise = null;
          if (fastRes.success && fastRes.url) {
            docUrl = fastRes.url;
            if (fastRes.fileId) driveFileId = fastRes.fileId;
            setPendingFile(null);
          } else {
            failedAttachmentError = fastRes.error || 'تعذر رفع ملف المرفق إلى Google Drive.';
          }
        }
      }

      const canonSector = normalizeSectorName(
        String(formData['قطاع التنفيذ'] || formData['رئاسة قطاعات التنفيذ'] || formData['رئاسة القطاعات '] || formData['رئاسة القطاعات'] || '').trim()
      );
      const finalCode = String(formData['Site code'] || formData.HUBID || cleanCode).trim().toUpperCase();
      const existingUuid =
        formData._id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(formData._id))
          ? formData._id
          : undefined;

      const finalTasneef = normalizeOrangeClassification(
        formData['التصنيف (مدني)'] || formData['التصنيف'] || 'جاري المعاينة'
      );
      const isObstacleOrStalled =
        finalTasneef.includes('متعذر') ||
        finalTasneef.includes('تعذر') ||
        finalTasneef.includes('متعثر') ||
        finalTasneef.includes('معوق');
      const finalReason = isObstacleOrStalled
        ? String(
          formData['نوع المعوق المدني'] ||
          formData['اسباب التعّذر'] ||
          formData['اسباب التعذر'] ||
          (formData as any)['أسباب التعذر'] ||
          formData['اسباب المعوق'] ||
          ''
        ).trim()
        : '';
      const finalObstacleDetails = isObstacleOrStalled
        ? String(formData['توضيح تفاصيل المعوق و المتعذر '] || (formData as any).obstacleDetails || '').trim()
        : '';

      const manualDelDate = String(
        formData['تاريخ التسليم'] ||
        (formData as any)['تاريخ التسليم '] ||
        (formData as any).deliveryDate ||
        formData['التاريخ الفعلى للانتهاء'] ||
        ''
      ).trim().slice(0, 10);

      const payload: OrangeRecord = {
        ...formData,
        'تاريخ التسليم': manualDelDate,
        'التاريخ الفعلى للانتهاء': manualDelDate,
        deliveryDate: manualDelDate,
        ...(existingUuid ? { _id: existingUuid } : {}),
        ...(isRenamingCode ? { _originalSiteCode: originalCode } : {}),
        'Site code': finalCode,
        'site code': finalCode,
        HUBID: finalCode,
        ...(canonSector ? {
          'رئاسة قطاعات التنفيذ': canonSector,
          'رئاسة القطاعات ': canonSector,
          'رئاسة القطاعات': canonSector,
          'قطاع التنفيذ': canonSector,
        } : {}),
        'الادارة العامة': formData['الادارة العامة للتنفيذ'] || formData['الادارة العامة'] || '',
        'الادارة العامة للتنفيذ': formData['الادارة العامة للتنفيذ'] || formData['الادارة العامة'] || '',
        'الادارة العامة لتنفيذ الشبكات': formData['الادارة العامة للتنفيذ'] || formData['الادارة العامة'] || '',
        'التصنيف': finalTasneef,
        'التصنيف (مدني)': finalTasneef,
        'نوع المعوق المدني': finalReason,
        'اسباب التعّذر': finalReason,
        'اسباب التعذر': finalReason,
        'أسباب التعذر': finalReason,
        'اسباب المعوق': finalReason,
        'أسباب المعوق': finalReason,
        obstacleReason: finalReason,
        'توضيح تفاصيل المعوق و المتعذر ': finalObstacleDetails,
        obstacleDetails: finalObstacleDetails,
        documentUrl: docUrl,
        attachmentUrl: docUrl,
        'مستند الموقف': String(formData.المستند || '').trim(),
        'موقف المرفقات': docUrl ? 'تم الارفاق' : (formData['موقف المرفقات'] || 'لم يتم الارفاق'),
        ...(driveFileId ? { driveFileId } : {}),
        ...(resolvedStalledProofUrl ? { stalledProofUrl: resolvedStalledProofUrl } : {}),
        ...(resolvedStalledProofName ? { stalledProofName: resolvedStalledProofName } : {}),
        ...(resolvedStalledDriveFileId ? { stalledProofDriveFileId: resolvedStalledDriveFileId } : {}),
        specialTarget: isSpecial,
        special_target: isSpecial,
        'سبيشال تارجت': isSpecial,
      };
      const res = await onSave(payload);
      if (res.success && (res as any).cloudSaved !== false) {
        if (deferredUploadPromise) {
          try {
            const lateRes = await deferredUploadPromise;
            uploadPromiseRef.current = null;
            if (lateRes?.success && lateRes.url) {
              setFormData((prev) => ({
                ...prev,
                documentUrl: lateRes.url,
                attachmentUrl: lateRes.url,
                'موقف المرفقات': 'تم الارفاق',
                'مستند الموقف': payload.المستند,
                ...(lateRes.fileId ? { driveFileId: lateRes.fileId } : {}),
              }));
              await onSave({
                ...payload,
                ...((res as any)?.id ? { _id: (res as any).id } : {}),
                documentUrl: lateRes.url,
                attachmentUrl: lateRes.url,
                'موقف المرفقات': 'تم الارفاق',
                'مستند الموقف': payload.المستند,
                ...(isPermitStalledProofRequired || resolvedStalledProofName ? { stalledProofUrl: lateRes.url } : {}),
                ...(lateRes.fileId
                  ? {
                      driveFileId: lateRes.fileId,
                      ...(isPermitStalledProofRequired ? { stalledProofDriveFileId: lateRes.fileId } : {}),
                    }
                  : {}),
              });
              setPendingFile(null);
            } else if (lateRes && !lateRes.success) {
              failedAttachmentError = lateRes.error || 'تعذر رفع ملف المرفق إلى Google Drive.';
            }
          } catch (upErr: any) {
            failedAttachmentError = upErr?.message || 'تعذر رفع ملف المرفق إلى Google Drive.';
          }
        }

        if (failedAttachmentError) {
          setSuccessMessage(res.message || `✅ تم حفظ بيانات موقع Orange في Supabase بنجاح (${finalCode})`);
          setAttachmentWarning(`⚠️ تم حفظ الموقع في Supabase، لكن تعذر رفع المرفق إلى Google Drive: ${failedAttachmentError}`);
          setErrors({ 'المستند': failedAttachmentError });
        } else {
          setAttachmentWarning('');
          setSuccessMessage(res.message || `✅ تم الحفظ في قاعدة بيانات Orange بنجاح (${finalCode})!`);
          setTimeout(() => {
            onClose();
            setSuccessMessage('');
          }, 1200);
        }
      } else {
        setErrors({ _general: res.error || 'فشل الحفظ في قاعدة بيانات Orange السحابية — لم يتم تسجيل الموقع.' });
      }
    } catch (err: any) {
      setErrors({ _general: err?.message || 'فشل الاتصال وحفظ البيانات.' });
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95">

        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-orange-600 via-orange-500 to-amber-600 text-white flex items-center justify-between shrink-0 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-xl backdrop-blur-xs">
              <Building2 className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight">
                {activeMode === 'add' ? 'إضافة موقع Orange جديد (Add Orange Site)' : 'تعديل بيانات موقع Orange (Edit Orange Site)'}
              </h2>
              <p className="text-xs text-orange-100 font-medium">
                منظومة تتبع أعمال فايبر FTTS • شبكة Orange مصر
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onSwitchToBulk && (
              <button
                type="button"
                onClick={onSwitchToBulk}
                className="px-3 py-1.5 bg-white/20 hover:bg-white/30 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                title="التحويل إلى الرفع الجماعي عبر ملف الإكسيل"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>الرفع الجماعي بالإكسيل</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/20 text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-5">
          {errors._general && (
            <div className="p-3.5 bg-red-50 border border-red-300 rounded-xl text-red-800 text-xs font-bold flex items-center gap-2">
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

          {attachmentWarning && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{attachmentWarning}</span>
            </div>
          )}

          {/* STEP 1: Select Site Code to Edit */}
          {step === 'select-site' && activeMode === 'edit' ? (
            <div className="space-y-4">
              <div className="bg-orange-50 border border-orange-200 rounded-xl p-4">
                <label className="text-xs font-bold text-orange-950 flex items-center gap-1.5 mb-2">
                  <Search className="w-4 h-4 text-orange-600" />
                  <span>ابحث عن كود موقع Orange المراد تعديل بياناته:</span>
                </label>
                <input
                  type="text"
                  placeholder="اكتب كود الموقع (مثل: 0005DE, 0006SI, 0008CA)..."
                  value={siteCodeSearch}
                  onChange={(e) => setSiteCodeSearch(e.target.value)}
                  className="w-full bg-white border border-orange-300 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-400"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-60 overflow-y-auto p-1">
                {filteredCodes.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => handleSelectSiteCode(code)}
                    className="p-2.5 bg-slate-50 hover:bg-orange-500 hover:text-white border border-slate-200 rounded-xl text-xs font-bold font-mono transition text-center cursor-pointer shadow-2xs"
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {isAddMode && (cloudDuplicate || existingDuplicateSite) && (
                <DuplicateSiteAlertBanner
                  duplicate={(cloudDuplicate || existingDuplicateSite)!}
                  onSwitchToEdit={(dupCode) => {
                    setCloudDuplicate(null);
                    setErrors({});
                    setActiveMode('edit');
                    handleSelectSiteCode(dupCode);
                  }}
                />
              )}

              {/* SECTION 1: Baseline Data (Fully Unlocked in Add Mode, Protected in Edit Mode) */}
              <div className={`border rounded-2xl p-4 sm:p-5 ${isAddMode ? 'bg-orange-50/40 border-orange-200' : 'bg-slate-50/80 border-slate-200'}`}>
                <div className={`flex items-center justify-between pb-2 mb-3 border-b ${isAddMode ? 'border-orange-200' : 'border-slate-200'}`}>
                  <div className="flex items-center gap-2">
                    {isAddMode ? (
                      <PlusCircle className="w-4 h-4 text-orange-600" />
                    ) : isBaselineLocked ? (
                      <Lock className="w-4 h-4 text-slate-600" />
                    ) : (
                      <Edit3 className="w-4 h-4 text-orange-600" />
                    )}
                    <h3 className={`font-extrabold text-xs sm:text-sm ${!isBaselineLocked ? 'text-orange-950' : 'text-slate-800'}`}>
                      {isAddMode
                        ? '➕ البيانات الأساسية لموقع Orange الجديد (مفتوحة بالكامل للإدخال):'
                        : isBaselineLocked
                          ? '🔒 البيانات الأساسية للموقع (مشاهدة فقط — خارج صلاحيات التعديل):'
                          : '✏️ البيانات الأساسية لموقع Orange (مفتوحة للتعديل):'}
                    </h3>
                  </div>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${!isBaselineLocked ? 'text-emerald-800 bg-emerald-100 border border-emerald-300' : 'text-slate-500 bg-slate-200/80'}`}>
                    {isAddMode ? 'مفتوح للإضافة ✨' : isBaselineLocked ? 'مشاهدة فقط 🔒' : 'مفتوح للتعديل ✏️'}
                  </span>
                </div>

                {/* Datalists for fast autocomplete in Add Mode */}
                <datalist id="orange-ga-list">
                  {generalAdminSuggestions.map((v) => <option key={v} value={v} />)}
                </datalist>
                <datalist id="orange-subsector-list">
                  {subSectorSuggestions.map((v) => <option key={v} value={v} />)}
                </datalist>
                <datalist id="orange-comp-list">
                  {competentAdminSuggestions.map((v) => <option key={v} value={v} />)}
                </datalist>
                <datalist id="orange-gov-list">
                  {governorateSuggestions.map((v) => <option key={v} value={v} />)}
                </datalist>
                <datalist id="orange-central-list">
                  {centralSuggestions.map((v) => <option key={v} value={v} />)}
                </datalist>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                  {/* كود الموقع */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">
                      كود الموقع (Site Code / HUBID) {isAddMode && <span className="text-red-500">*</span>}
                    </label>
                    <input
                      type="text"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="مثال: 0009AL أو ORG-101"
                      value={formData['Site code'] || formData.HUBID || ''}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setFormData((prev) => ({
                          ...prev,
                          'Site code': val,
                          'site code': val,
                          HUBID: val,
                        }));
                        setErrors((prev) => {
                          const next = { ...prev };
                          delete next['Site code'];
                          delete next._general;
                          return next;
                        });
                      }}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold font-mono text-slate-700 cursor-not-allowed'
                        : `w-full bg-white border-2 ${errors['Site code'] ? 'border-red-400 ring-1 ring-red-200' : 'border-orange-300'} rounded-lg px-3 py-1.5 font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400`}
                    />
                    {errors['Site code'] && (
                      <p className="text-[11px] font-bold text-red-600 mt-1">{errors['Site code']}</p>
                    )}
                  </div>

                  {/* القطاع / رئاسة القطاعات */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">القطاع / رئاسة القطاعات</label>
                    {isBaselineLocked ? (
                      <input
                        type="text"
                        readOnly
                        disabled
                        value={normalizeSectorName(formData['قطاع التنفيذ'] || formData['رئاسة قطاعات التنفيذ'] || formData['رئاسة القطاعات '] || formData['رئاسة القطاعات'] || '')}
                        className="w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed"
                      />
                    ) : (
                      <select
                        value={normalizeSectorName(formData['قطاع التنفيذ'] || formData['رئاسة قطاعات التنفيذ'] || formData['رئاسة القطاعات '] || formData['رئاسة القطاعات'] || '')}
                        onChange={(e) => {
                          const val = normalizeSectorName(e.target.value);
                          setFormData((prev) => ({
                            ...prev,
                            'رئاسة قطاعات التنفيذ': val,
                            'رئاسة القطاعات ': val,
                            'رئاسة القطاعات': val,
                            'قطاع التنفيذ': val,
                          }));
                        }}
                        className="w-full bg-white border border-orange-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400 cursor-pointer"
                      >
                        {canonicalSectorOptions.map((sec) => (
                          <option key={sec} value={sec}>{sec}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* الإدارة العامة للتنفيذ */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">الإدارة العامة للتنفيذ</label>
                    <input
                      type="text"
                      list="orange-ga-list"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="اختر أو اكتب الإدارة العامة..."
                      value={formData['الادارة العامة للتنفيذ'] || formData['الادارة العامة'] || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          'الادارة العامة للتنفيذ': val,
                          'الادارة العامة': val,
                          'الادارة العامة لتنفيذ الشبكات': val,
                        }));
                      }}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  {/* الإدارة المختصة (قطاع المناطق) */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">الإدارة المختصة / قطاع المناطق</label>
                    <input
                      type="text"
                      list="orange-subsector-list"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="اختر أو اكتب الإدارة المختصة..."
                      value={formData['القطاع'] || formData['قطاع المناطق'] || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          'القطاع': val,
                          'قطاع المناطق': val,
                        }));
                      }}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  {/* إدارة المنطقة (المنطقة) */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">إدارة المنطقة (المنطقة)</label>
                    <input
                      type="text"
                      list="orange-comp-list"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="اختر أو اكتب إدارة المنطقة..."
                      value={formData['المنطقة'] || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          'المنطقة': val,
                          'ادارة التنفيذ الفرعية': val,
                        }));
                      }}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  {/* المحافظة */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">المحافظة</label>
                    <input
                      type="text"
                      list="orange-gov-list"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="اختر أو اكتب المحافظة..."
                      value={formData['المحافظه'] || ''}
                      onChange={(e) => handleFieldChange('المحافظه', e.target.value)}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  {/* سنترال الربط */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">سنترال الربط</label>
                    <input
                      type="text"
                      list="orange-central-list"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="اختر أو اكتب السنترال..."
                      value={formData['سنترال الربط'] || ''}
                      onChange={(e) => handleFieldChange('سنترال الربط', e.target.value)}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  {/* مسؤولية التنفيذ */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">مسؤولية التنفيذ</label>
                    <input
                      type="text"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="مثال: التنفيذ أو المناطق"
                      value={formData['مسئوليه التنفيذ'] || formData['مسئولية التنفيذ'] || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          'مسئوليه التنفيذ': val,
                          'مسئولية التنفيذ': val,
                        }));
                      }}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  {/* اسم الموقع / العنوان */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">اسم الموقع / العنوان</label>
                    <input
                      type="text"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="اكتب اسم الموقع أو العنوان..."
                      value={formData['العنوان'] || ''}
                      onChange={(e) => handleFieldChange('العنوان', e.target.value)}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  {/* الإحداثيات (خط العرض / خط الطول) والتاريخ المتوقع */}
                  <div>
                    <label className="text-slate-700 font-bold block mb-1">خط العرض (Latitude)</label>
                    <input
                      type="text"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="مثال: 31.2001"
                      value={formData['احدثيات خط العرض'] || ''}
                      onChange={(e) => handleFieldChange('احدثيات خط العرض', e.target.value)}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-mono font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  <div>
                    <label className="text-slate-700 font-bold block mb-1">خط الطول (Longitude)</label>
                    <input
                      type="text"
                      readOnly={isBaselineLocked}
                      disabled={isBaselineLocked}
                      placeholder="مثال: 29.9187"
                      value={formData['احدثيات خط الطول'] || ''}
                      onChange={(e) => handleFieldChange('احدثيات خط الطول', e.target.value)}
                      className={isBaselineLocked
                        ? 'w-full bg-slate-200/70 border border-slate-300 rounded-lg px-3 py-1.5 font-mono font-bold text-slate-700 cursor-not-allowed'
                        : 'w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400'}
                    />
                  </div>

                  <div>
                    <label className="text-slate-700 font-bold block mb-1">التاريخ المتوقع للانتهاء</label>
                    <input
                      type="date"
                      value={String(formData['التاريخ المتوقع للانتهاء'] || '').slice(0, 10)}
                      onChange={(e) => handleFieldChange('التاريخ المتوقع للانتهاء', e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-400"
                    />
                  </div>

                  {/* Special Target Checkbox */}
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

              {/* SECTION 2: Editable Status & Classification */}
              <div className="bg-orange-50/50 border border-orange-200 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center gap-2 pb-2 border-b border-orange-200">
                  <Sliders className="w-4 h-4 text-orange-600" />
                  <h3 className="font-extrabold text-orange-950 text-xs sm:text-sm">
                    ✏️ الموقف التنفيذي والتصنيف الميداني (متاح للتعديل):
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {/* Classification Dropdown */}
                  <div>
                    <label className="text-xs font-bold text-slate-800 flex items-center justify-between mb-1.5">
                      <span>التصنيف الميداني (Classification):</span>
                      <span className="text-red-500 font-bold">* مطلوب</span>
                    </label>
                    <select
                      value={formData['التصنيف (مدني)'] || 'جاري المعاينة'}
                      onChange={(e) => handleFieldChange('التصنيف (مدني)', e.target.value)}
                      className="w-full bg-white border-2 border-orange-300 rounded-xl px-3.5 py-2 text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-400 cursor-pointer shadow-xs"
                    >
                      {ORANGE_APPROVED_CLASSIFICATIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Site Status */}
                  <div>
                    <label className="text-xs font-bold text-slate-800 flex items-center justify-between mb-1.5">
                      <span>موقف التسليم لأورنج:</span>
                      <span className="text-slate-500 font-normal">تحديث التسليم</span>
                    </label>
                    <select
                      value={formData['موقف التسليم لاورنچ'] || 'لم يتم التسليم لاورنچ'}
                      onChange={(e) => handleFieldChange('موقف التسليم لاورنچ', e.target.value)}
                      className="w-full bg-white border-2 border-slate-300 rounded-xl px-3.5 py-2 text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-400 cursor-pointer shadow-xs"
                    >
                      <option value="لم يتم التسليم لاورنچ">لم يتم التسليم لاورنچ</option>
                      <option value="تم التسليم لاورنچ">تم التسليم لاورنچ</option>
                    </select>
                  </div>

                  {/* Delivery Date */}
                  <div>
                    <label className="text-xs font-bold text-slate-800 flex items-center justify-between mb-1.5">
                      <span>تاريخ التسليم</span>
                      <span className="text-slate-400 font-normal text-[10px]">اختياري</span>
                    </label>
                    <input
                      type="date"
                      name="تاريخ التسليم"
                      value={String(
                        formData['تاريخ التسليم'] ||
                        (formData as any)['تاريخ التسليم '] ||
                        (formData as any).deliveryDate ||
                        formData['التاريخ الفعلى للانتهاء'] ||
                        ''
                      ).slice(0, 10)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          'تاريخ التسليم': val,
                          'التاريخ الفعلى للانتهاء': val,
                          deliveryDate: val,
                        }));
                      }}
                      className="w-full bg-white border-2 border-slate-300 rounded-xl px-3.5 py-2 text-sm font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-400 shadow-xs"
                    />
                  </div>
                </div>

                {/* DYNAMIC CASE: التصنيف "متعذر" */}
                {isStalled && (
                  <div className="bg-rose-50/80 border-2 border-rose-300 rounded-xl p-4 space-y-3.5 animate-in fade-in">
                    <div className="flex items-center justify-between pb-2 border-b border-rose-200">
                      <div className="flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-rose-600" />
                        <h4 className="font-extrabold text-rose-950 text-xs sm:text-sm">
                          تفاصيل وموقف التعذر الميداني لـ Orange:
                        </h4>
                      </div>
                      <span className="text-[11px] font-bold text-rose-800 bg-rose-200 px-2 py-0.5 rounded-full">
                        تعبئة بيانات التعذر إلزامية
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="font-bold text-rose-950 block mb-1">
                          قائمة أسباب التعذر: <span className="text-red-500">*</span>
                        </label>
                        <select
                          value={formData['نوع المعوق المدني'] || ''}
                          onChange={(e) => handleFieldChange('نوع المعوق المدني', e.target.value)}
                          className="w-full bg-white border border-rose-300 rounded-lg p-2 font-bold text-slate-800"
                        >
                          <option value="">-- اختر سبب التعذر --</option>
                          {ORANGE_STALL_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="font-bold text-rose-950 block mb-1">الجهة المطلوب الدعم منها:</label>
                        <select
                          value={formData['الجهة المطلوب الدعم منها'] || ''}
                          onChange={(e) => handleFieldChange('الجهة المطلوب الدعم منها', e.target.value)}
                          className="w-full bg-white border border-rose-300 rounded-lg p-2 font-medium text-slate-800"
                        >
                          <option value="">-- اختر الجهة --</option>
                          {ORANGE_SUPPORT_ENTITIES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="font-bold text-slate-700 block mb-1">التكلفة المتوقعة (ج.م):</label>
                        <input
                          type="number"
                          placeholder="مثال: 150000"
                          value={formData['تكلفة الاعمال بالجنيه'] || ''}
                          onChange={(e) => handleFieldChange('تكلفة الاعمال بالجنيه', e.target.value)}
                          className="w-full bg-white border border-rose-300 rounded-lg p-2 font-mono"
                        />
                      </div>

                      <div>
                        <label className="font-bold text-slate-700 block mb-1">المسافة (كم):</label>
                        <input
                          type="number"
                          step="0.1"
                          placeholder="مثال: 3.5"
                          value={formData['المسافة كم'] || ''}
                          onChange={(e) => handleFieldChange('المسافة كم', e.target.value)}
                          className="w-full bg-white border border-rose-300 rounded-lg p-2 font-mono"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="font-bold text-rose-950 block mb-1">
                          توضيح وتفاصيل أسباب التعذر الميداني بدقة:
                        </label>
                        <textarea
                          rows={3}
                          placeholder="يرجى كتابة وتفصيل أسباب التعذر الميداني أو رفض التصاريح أو المشكلات الفنية..."
                          value={formData['توضيح تفاصيل المعوق و المتعذر '] || ''}
                          onChange={(e) => handleFieldChange('توضيح تفاصيل المعوق و المتعذر ', e.target.value)}
                          className="w-full bg-white border border-rose-300 rounded-lg p-2.5"
                        />
                      </div>

                      {isPermitStalledProofRequired && (
                        <div className="md:col-span-2 pt-1">
                          <StalledPermitProofSection
                            fileName={(formData as any).stalledProofName || formData.المستند}
                            fileUrl={resolveStalledProofUrl(formData)}
                            record={formData}
                            uploading={uploadingStalledProof}
                            disabled={isBaselineLocked}
                            error={errors.stalledProof}
                            onFileSelect={handleStalledProofFileSelect}
                            onRemove={handleRemoveStalledProof}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* DYNAMIC CASE: التصنيف "معوقات" */}
                {isObstacle && (
                  <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-4 space-y-3 animate-in fade-in">
                    <h4 className="font-extrabold text-amber-950 text-xs sm:text-sm flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-600" />
                      <span>تفاصيل المعوقات الميدانية:</span>
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="font-bold text-amber-950 block mb-1">نوع المعوق:</label>
                        <select
                          value={formData['نوع المعوق المدني'] || ''}
                          onChange={(e) => handleFieldChange('نوع المعوق المدني', e.target.value)}
                          className="w-full bg-white border border-amber-300 rounded-lg p-2 font-bold"
                        >
                          <option value="">-- اختر نوع المعوق --</option>
                          {ORANGE_STALL_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="font-bold text-amber-950 block mb-1">الجهة المعنية:</label>
                        <select
                          value={formData['الجهة المطلوب الدعم منها'] || ''}
                          onChange={(e) => handleFieldChange('الجهة المطلوب الدعم منها', e.target.value)}
                          className="w-full bg-white border border-amber-300 rounded-lg p-2 font-medium"
                        >
                          <option value="">-- اختر الجهة --</option>
                          {ORANGE_SUPPORT_ENTITIES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* SECTION 3: DOCUMENT UPLOAD & EXISTING ATTACHMENT VIEWER */}
              {(() => {
                const resolvedFormDoc = getSiteProofDocument(formData);
                const hasRecordedNameOnly = Boolean(formData.المستند && !resolvedFormDoc);
                if (!isDocRequired && !resolvedFormDoc && !hasRecordedNameOnly) return null;

                return (
                  <div
                    ref={attachmentSectionRef}
                    className={`border-2 rounded-2xl p-4 sm:p-5 transition ${
                      highlightAttachmentFocus ? 'ring-4 ring-amber-400/75 shadow-md ' : ''
                    }${errors.المستند
                      ? 'bg-red-50/60 border-red-400 ring-2 ring-red-300'
                      : hasRecordedNameOnly && !isUploadingDoc
                        ? 'bg-amber-50/70 border-amber-300'
                        : 'bg-emerald-50/40 border-emerald-300'
                      }`}
                  >
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handleFileUpload}
                      className="hidden"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
                    />

                    <div className="flex items-center justify-between pb-2 mb-3 border-b border-emerald-200/80 flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <UploadCloud className="w-5 h-5 text-emerald-700" />
                        <h3 className="font-extrabold text-emerald-950 text-xs sm:text-sm">
                          📎 مستند إثبات الموقف الحالي (Document Proof Upload):
                        </h3>
                      </div>
                      {isDocRequired ? (
                        <span className="text-[11px] font-extrabold bg-red-100 text-red-800 px-2.5 py-0.5 rounded-full border border-red-300">
                          * إلزامي لهذه الحالة (* مطلوب)
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full border border-slate-200">
                          مرفق الموقع
                        </span>
                      )}
                    </div>

                    {errors.المستند && (
                      <p className="text-xs font-bold text-red-700 mb-3 flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                        <span>{errors.المستند}</span>
                      </p>
                    )}

                    {isUploadingDoc ? (
                      <div className="p-3.5 bg-white border border-sky-300 rounded-xl flex items-center justify-between gap-3 shadow-2xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <RefreshCw className="w-5 h-5 text-sky-600 animate-spin shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-800 truncate">{formData.المستند || 'جاري تجهيز الملف'}</p>
                            <p className="text-[11px] text-sky-700 font-semibold">جاري رفع الملف وربط رابط العرض في Google Drive / التخزين...</p>
                          </div>
                        </div>
                      </div>
                    ) : resolvedFormDoc ? (
                      <div className="p-3.5 bg-white border border-emerald-300 rounded-xl flex items-center justify-between gap-3 flex-wrap shadow-2xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                            <FileCheck className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-800 truncate max-w-[260px] sm:max-w-sm">
                              {formData.المستند || resolvedFormDoc.name}
                            </p>
                            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                              <span className="text-[10px] text-emerald-700 font-bold">
                                مستند مرفق وقابل للمعاينة المباشرة ✅
                              </span>
                              {resolvedFormDoc.isGoogleDrive && (
                                <span className="text-[10px] font-mono bg-sky-50 text-sky-700 border border-sky-200 px-1.5 py-0.2 rounded">
                                  Google Drive
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setShowEditDocPreview(true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition cursor-pointer shadow-2xs"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>معاينة</span>
                          </button>
                          <a
                            href={resolvedFormDoc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              if (resolvedFormDoc.isDataUrl) {
                                e.preventDefault();
                                openProofDocumentInNewTab(resolvedFormDoc);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-lg transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>فتح ↗</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition cursor-pointer"
                          >
                            استبدال
                          </button>
                          <button
                            type="button"
                            onClick={handleRemoveDocument}
                            className="px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded-lg font-bold transition cursor-pointer"
                          >
                            إزالة
                          </button>
                        </div>
                      </div>
                    ) : hasRecordedNameOnly ? (
                      <div className="p-3.5 bg-white border-2 border-amber-300 rounded-xl space-y-3 shadow-2xs">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                              <AlertTriangle className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-800 truncate max-w-[260px] sm:max-w-sm">
                                {formData.المستند}
                              </p>
                              <p className="text-[11px] text-amber-800 font-bold">
                                اسم الملف مسجل فقط دون رابط عرض في قاعدة البيانات — أعد رفع الملف أو الصق رابط Google Drive لتفعيل المعاينة
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              ref={attachmentActionRef}
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition cursor-pointer shadow-2xs"
                            >
                              <UploadCloud className="w-3.5 h-3.5" />
                              <span>إعادة رفع وربط الملف</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowManualDriveLinkInput((v) => !v)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg transition cursor-pointer"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              <span>ربط رابط Drive</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleRemoveDocument}
                              className="px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded-lg font-bold transition cursor-pointer"
                            >
                              إزالة
                            </button>
                          </div>
                        </div>

                        {showManualDriveLinkInput && (
                          <div className="pt-2 border-t border-amber-200 flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              dir="ltr"
                              value={manualDriveLinkDraft}
                              onChange={(e) => setManualDriveLinkDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleApplyManualDriveLink();
                                }
                              }}
                              placeholder="https://drive.google.com/file/d/.../view  أو معرّف الملف"
                              className="flex-1 bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-mono"
                            />
                            <button
                              type="button"
                              onClick={handleApplyManualDriveLink}
                              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold cursor-pointer shrink-0"
                            >
                              تأكيد الربط
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div
                          onClick={() => fileInputRef.current?.click()}
                          className="border-2 border-dashed border-emerald-400 hover:border-emerald-600 bg-white/80 p-5 rounded-xl text-center cursor-pointer transition group"
                        >
                          <UploadCloud className="w-8 h-8 mx-auto text-emerald-600 group-hover:scale-110 transition mb-2" />
                          <p className="text-xs font-bold text-slate-800">
                            انقر هنا لاختيار ورفع مستند إثبات الموقف الحالي للموقع
                          </p>
                          <p className="text-[11px] text-slate-400 mt-1">
                            يدعم ملفات PDF، الصور (PNG, JPG)، ومستندات الإكسيل (الحد الأقصى 15 ميجابايت)
                          </p>
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => setShowManualDriveLinkInput((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            <span>أو ربط رابط Google Drive / رابط مباشر</span>
                          </button>
                        </div>
                        {showManualDriveLinkInput && (
                          <div className="flex flex-col sm:flex-row gap-2 bg-white p-2.5 rounded-xl border border-indigo-200">
                            <input
                              type="text"
                              dir="ltr"
                              value={manualDriveLinkDraft}
                              onChange={(e) => setManualDriveLinkDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleApplyManualDriveLink();
                                }
                              }}
                              placeholder="https://drive.google.com/file/d/.../view"
                              className="flex-1 bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-mono"
                            />
                            <button
                              type="button"
                              onClick={handleApplyManualDriveLink}
                              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold cursor-pointer shrink-0"
                            >
                              ربط الرابط
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* SECTION 4: Notes */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">الملاحظات والتسليمات الميدانية:</label>
                <textarea
                  rows={2}
                  value={formData.الملاحظات || ''}
                  onChange={(e) => handleFieldChange('الملاحظات', e.target.value)}
                  placeholder="ملاحظات عامة حول الموقف التنفيذي لموقع أورنج..."
                  className="w-full bg-white border border-slate-300 rounded-xl p-3 text-xs focus:ring-2 focus:ring-orange-300"
                />
              </div>

              {(errors._general || errors.stalledProof) && (
                <div className="p-3 bg-rose-50 border-2 border-rose-300 rounded-xl text-rose-800 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{errors.stalledProof || errors._general}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving || isBaselineLocked}
                  className="px-5 py-2.5 bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-700 hover:to-amber-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'جارٍ الحفظ...' : 'حفظ التحديثات (Save Changes)'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Built-in Proof Document Preview Modal for Edit/View Mode */}
      <ProofDocumentModal
        isOpen={showEditDocPreview}
        onClose={() => setShowEditDocPreview(false)}
        document={getSiteProofDocument(formData)}
        siteCode={String(formData['Site code'] || formData.HUBID || '')}
        siteName={String(formData.العنوان || formData.site_name || '')}
      />
    </div>
  );
};


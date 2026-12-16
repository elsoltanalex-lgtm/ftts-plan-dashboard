import React, { useState, useMemo, useEffect } from 'react';
import {
  PieChart,
  Info,
  RotateCcw,
  ChevronRight,
  Layers,
  Building,
  Briefcase,
  ArrowRight
} from 'lucide-react';
import type { StatusSummary, SiteRecord } from '../types/dashboard';
import { getSiteClassification } from '../data/dashboardData';
import {
  isRecordInSector,
  getFilterSiteSector,
  normalizeArabicSectorKey,
  doesSiteMatchFilterSector,
} from '../utils/sectorPermissions';
import { toFilterArray } from '../utils/filterUtils';
import {
  normalizeTahawolAdminDisplay,
  normalizeTahawolAdminKey,
} from '../utils/tahawolMetrics';

export interface CustomPieBreakdownSlice {
  id: string;
  label: string;
  count: number;
  percentage: number;
  color: string;
  sites: SiteRecord[];
}

export interface CustomPieBreakdownMode {
  title: string;
  subtitle: string;
  totalCount: number;
  centerSubtitle?: string;
  centerHint?: string;
  slices: CustomPieBreakdownSlice[];
  onReset: () => void;
  backActions?: Array<{ label: string; onClick: () => void }>;
  breadcrumbs?: Array<{ label: string; onClick?: () => void }>;
  onSelectSlice?: (slice: CustomPieBreakdownSlice) => void;
}

interface DonutChartProps {
  data: StatusSummary[];
  totalSites: number;
  activeStatusFilter?: string | string[];
  onSelectStatus: (status: string) => void;
  sitesData?: SiteRecord[];
  activeSector?: string | string[];
  onSelectSector?: (sector: string) => void;
  onSelectGeneralAdmin?: (admin: string) => void;
  onSelectCompetentAdmin?: (admin: string) => void;
  resetTrigger?: number;
  onResetAll?: () => void;
  embedded?: boolean;
  hideStatusLegend?: boolean;
  customBreakdownMode?: CustomPieBreakdownMode | null;
}

const DRILL_COLORS = [
  '#6366f1', '#8b5cf6', '#ec4899', '#06b6d4', '#10b981',
  '#f59e0b', '#3b82f6', '#14b8a6', '#f97316', '#a855f7'
];

function normAdmin(text?: string | null): string {
  return normalizeTahawolAdminKey(text);
}

function matchesDrilledStatus(site: SiteRecord, targetStatus: string): boolean {
  const cat = getSiteClassification(site);
  if (targetStatus === 'جاري كهربي') {
    if (cat !== 'جاري العمل') return false;
    const rawCls = String(site.classification || site.status || site.rawRecord?.['التصنيف'] || '').trim();
    const elecCls = String(site.electricalClassification || site.rawRecord?.['التصنيف (كهربي)'] || '').trim();
    return rawCls.includes('كهرب') || elecCls.includes('جاري العمل كهرب');
  }
  if (targetStatus === 'جاري مدني') {
    if (cat !== 'جاري العمل') return false;
    const rawCls = String(site.classification || site.status || site.rawRecord?.['التصنيف'] || '').trim();
    const elecCls = String(site.electricalClassification || site.rawRecord?.['التصنيف (كهربي)'] || '').trim();
    return !(rawCls.includes('كهرب') || elecCls.includes('جاري العمل كهرب'));
  }
  if (cat === targetStatus) return true;
  if ((targetStatus === 'متعذرات' || targetStatus === 'متعذر') && cat === 'متعذر') return true;
  return false;
}

export const DonutChart: React.FC<DonutChartProps> = ({
  data,
  totalSites,
  activeStatusFilter,
  onSelectStatus,
  sitesData = [],
  activeSector,
  onSelectSector,
  onSelectGeneralAdmin,
  onSelectCompetentAdmin,
  resetTrigger,
  onResetAll,
  embedded = false,
  hideStatusLegend = false,
  customBreakdownMode = null,
}) => {
  // Hierarchical Drill-down navigation levels:
  // Level 0: Main Status Overview (الموقف العام)
  // Level 1:
  //   - If Sector is "ALL": Breakdown of chosen Status across SECTORS (القطاعات المختلفة)
  //   - If Sector is specific: Breakdown across General Directorates (الإدارات العامة)
  // Level 2:
  //   - If Sector is "ALL": General Directorates (الإدارات العامة) for chosen Sector
  //   - If Sector is specific: Execution Admins (إدارات التنفيذ المختصة)
  // Level 3:
  //   - Execution Admins (إدارات التنفيذ المختصة) for chosen General Directorate
  const [drillLevel, setDrillLevel] = useState<0 | 1 | 2 | 3>(0);
  const [drilledStatus, setDrilledStatus] = useState<string>('');
  const [drilledSector, setDrilledSector] = useState<string>('');
  const [drilledGeneralAdmin, setDrilledGeneralAdmin] = useState<string>('');
  const [drilledCompetentAdmin, setDrilledCompetentAdmin] = useState<string>('');
  const [hoveredSlice, setHoveredSlice] = useState<{
    label: string;
    count: number;
    percentage: number;
    color: string;
  } | null>(null);

  // Synchronize reset when external resetTrigger fires (e.g. from Reset Filters button)
  useEffect(() => {
    if (resetTrigger !== undefined) {
      setDrillLevel(0);
      setDrilledStatus('');
      setDrilledSector('');
      setDrilledGeneralAdmin('');
      setDrilledCompetentAdmin('');
      setHoveredSlice(null);
    }
  }, [resetTrigger]);

  // Synchronize when activeSector changes from the top filters
  useEffect(() => {
    setDrillLevel(0);
    setDrilledStatus('');
    setDrilledSector('');
    setDrilledGeneralAdmin('');
    setDrilledCompetentAdmin('');
    setHoveredSlice(null);
  }, [activeSector]);

  // Synchronize when status filter is cleared from outside
  const activeStatusList = useMemo(() => toFilterArray(activeStatusFilter), [activeStatusFilter]);
  const activeSectors = useMemo(() => toFilterArray(activeSector), [activeSector]);
  const isSectorAll = activeSectors.length === 0 || activeSectors.includes('ALL') || activeSectors.includes('All');

  useEffect(() => {
    if (activeStatusList.length === 0 && drillLevel > 0) {
      setDrillLevel(0);
      setDrilledStatus('');
      setDrilledSector('');
      setDrilledGeneralAdmin('');
      setDrilledCompetentAdmin('');
      setHoveredSlice(null);
    }
  }, [activeStatusList, drillLevel]);

  // Compute active dataset based on drill level
  const currentLevelItems = useMemo(() => {
    // ── Level 0: Main Status Overview ──
    if (drillLevel === 0) {
      return data
        .filter((d) => d.sitesCount > 0)
        .map((d) => ({
          id: d.status,
          label: d.status,
          count: d.sitesCount,
          percentage: d.percentage,
          color: d.color,
          badgeBg: d.badgeBg,
        }));
    }

    // ── Level 1: Sectors (if Sector='ALL') OR General Directorates (if specific Sector) ──
    if (drillLevel === 1) {
      if (isSectorAll) {
        // Group matching status sites across SECTORS (normalized Arabic sector keys)
        const filtered = sitesData.filter((s) => matchesDrilledStatus(s, drilledStatus));
        const totalMatching = filtered.length || 1;
        const map = new Map<string, { label: string; count: number }>();

        filtered.forEach((s) => {
          const isTahawolSite = String(s.id || '').trim().toUpperCase().startsWith('DT-');
          const secLabel = isTahawolSite
            ? getFilterSiteSector(s, 'TAHAWOL')
            : (String(s.sector || 'غير محدد').replace(/\s+/g, ' ').trim() || 'غير محدد');
          const key = normalizeArabicSectorKey(secLabel) || secLabel;
          const prev = map.get(key);
          if (prev) {
            prev.count += 1;
          } else {
            map.set(key, { label: secLabel, count: 1 });
          }
        });

        return Array.from(map.values())
          .sort((a, b) => b.count - a.count)
          .map((item, idx) => ({
            id: item.label,
            label: item.label,
            count: item.count,
            percentage: Number(((item.count / totalMatching) * 100).toFixed(1)),
            color: DRILL_COLORS[idx % DRILL_COLORS.length],
            badgeBg: '#f1f5f9',
          }));
      } else {
        // Specific sector already active: drill directly to General Directorates belonging to this Sector
        const filtered = sitesData.filter((s) => {
          const matchesStatus = matchesDrilledStatus(s, drilledStatus);
          const isTahawolSite = String(s.id || '').trim().toUpperCase().startsWith('DT-');
          const matchesSector = isTahawolSite
            ? toFilterArray(activeSector).some((sec) => doesSiteMatchFilterSector(s, sec, 'TAHAWOL'))
            : isRecordInSector(activeSector, s);
          return matchesStatus && matchesSector;
        });

        const totalMatching = filtered.length || 1;
        const map = new Map<string, { label: string; count: number }>();
        filtered.forEach((s) => {
          const gaLabel = normalizeTahawolAdminDisplay(s.generalAdmin || 'الإدارة العامة لتنفيذ الشبكات') || 'الإدارة العامة لتنفيذ الشبكات';
          const key = normAdmin(gaLabel) || gaLabel;
          const prev = map.get(key);
          if (prev) {
            prev.count += 1;
          } else {
            map.set(key, { label: gaLabel, count: 1 });
          }
        });

        return Array.from(map.values())
          .sort((a, b) => b.count - a.count)
          .map((item, idx) => ({
            id: item.label,
            label: item.label,
            count: item.count,
            percentage: Number(((item.count / totalMatching) * 100).toFixed(1)),
            color: DRILL_COLORS[idx % DRILL_COLORS.length],
            badgeBg: '#f1f5f9',
          }));
      }
    }

    // ── Level 2: General Directorates (if Sector='ALL') OR Competent Execution Admins (if specific Sector) ──
    if (drillLevel === 2) {
      if (isSectorAll) {
        // In Sector='ALL' mode, Level 2 is General Directorates for the chosen drilledSector
        const filtered = sitesData.filter((s) => {
          const matchesStatus = matchesDrilledStatus(s, drilledStatus);
          const isTahawolSite = String(s.id || '').trim().toUpperCase().startsWith('DT-');
          const matchesSector = isTahawolSite
            ? doesSiteMatchFilterSector(s, drilledSector, 'TAHAWOL')
            : isRecordInSector(drilledSector, s);
          return matchesStatus && matchesSector;
        });

        const totalMatching = filtered.length || 1;
        const map = new Map<string, { label: string; count: number }>();
        filtered.forEach((s) => {
          const gaLabel = normalizeTahawolAdminDisplay(s.generalAdmin || 'الإدارة العامة لتنفيذ الشبكات') || 'الإدارة العامة لتنفيذ الشبكات';
          const key = normAdmin(gaLabel) || gaLabel;
          const prev = map.get(key);
          if (prev) {
            prev.count += 1;
          } else {
            map.set(key, { label: gaLabel, count: 1 });
          }
        });

        return Array.from(map.values())
          .sort((a, b) => b.count - a.count)
          .map((item, idx) => ({
            id: item.label,
            label: item.label,
            count: item.count,
            percentage: Number(((item.count / totalMatching) * 100).toFixed(1)),
            color: DRILL_COLORS[idx % DRILL_COLORS.length],
            badgeBg: '#f1f5f9',
          }));
      } else {
        // Specific sector: Level 2 is Competent Execution Admins for chosen drilledGeneralAdmin
        const targetGaNorm = normAdmin(drilledGeneralAdmin);
        const filtered = sitesData.filter((s) => {
          const matchesStatus = matchesDrilledStatus(s, drilledStatus);
          const isTahawolSite = String(s.id || '').trim().toUpperCase().startsWith('DT-');
          const matchesSector = isTahawolSite
            ? toFilterArray(activeSector).some((sec) => doesSiteMatchFilterSector(s, sec, 'TAHAWOL'))
            : isRecordInSector(activeSector, s);
          const matchesGa = normAdmin(s.generalAdmin) === targetGaNorm || normAdmin(s.generalAdmin).includes(targetGaNorm);
          return matchesStatus && matchesSector && matchesGa;
        });

        const totalMatching = filtered.length || 1;
        const map = new Map<string, { label: string; count: number }>();
        filtered.forEach((s) => {
          const caLabel = normalizeTahawolAdminDisplay(s.competentAdmin || 'إدارة التنفيذ والمسارات') || 'إدارة التنفيذ والمسارات';
          const key = normAdmin(caLabel) || caLabel;
          const prev = map.get(key);
          if (prev) {
            prev.count += 1;
          } else {
            map.set(key, { label: caLabel, count: 1 });
          }
        });

        return Array.from(map.values())
          .sort((a, b) => b.count - a.count)
          .map((item, idx) => ({
            id: item.label,
            label: item.label,
            count: item.count,
            percentage: Number(((item.count / totalMatching) * 100).toFixed(1)),
            color: DRILL_COLORS[idx % DRILL_COLORS.length],
            badgeBg: '#f1f5f9',
          }));
      }
    }

    // ── Level 3: Competent Execution Admins (when Sector was 'ALL') ──
    if (drillLevel === 3) {
      const targetGaNorm = normAdmin(drilledGeneralAdmin);
      const filtered = sitesData.filter((s) => {
        const matchesStatus = matchesDrilledStatus(s, drilledStatus);
        const isTahawolSite = String(s.id || '').trim().toUpperCase().startsWith('DT-');
        const matchesSector = isTahawolSite
          ? doesSiteMatchFilterSector(s, drilledSector, 'TAHAWOL')
          : isRecordInSector(drilledSector, s);
        const matchesGa = normAdmin(s.generalAdmin) === targetGaNorm || normAdmin(s.generalAdmin).includes(targetGaNorm);
        return matchesStatus && matchesSector && matchesGa;
      });

      const totalMatching = filtered.length || 1;
      const map = new Map<string, { label: string; count: number }>();
      filtered.forEach((s) => {
        const caLabel = normalizeTahawolAdminDisplay(s.competentAdmin || 'إدارة التنفيذ والمسارات') || 'إدارة التنفيذ والمسارات';
        const key = normAdmin(caLabel) || caLabel;
        const prev = map.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          map.set(key, { label: caLabel, count: 1 });
        }
      });

      return Array.from(map.values())
        .sort((a, b) => b.count - a.count)
        .map((item, idx) => ({
          id: item.label,
          label: item.label,
          count: item.count,
          percentage: Number(((item.count / totalMatching) * 100).toFixed(1)),
          color: DRILL_COLORS[idx % DRILL_COLORS.length],
          badgeBg: '#f1f5f9',
        }));
    }

    return [];
  }, [drillLevel, drilledStatus, drilledSector, drilledGeneralAdmin, data, sitesData, isSectorAll, activeSector]);

  // Current level total sites count
  const currentTotal = useMemo(() => {
    if (drillLevel === 0) return totalSites > 0 ? totalSites : 1;
    return currentLevelItems.reduce((acc, it) => acc + it.count, 0) || 1;
  }, [drillLevel, totalSites, currentLevelItems]);

  // Calculate SVG arc paths
  let cumulativeAngle = -90;
  const slices = currentLevelItems.map((item) => {
    const sliceAngle = (item.count / currentTotal) * 360;
    const startAngle = cumulativeAngle;
    const endAngle = cumulativeAngle + sliceAngle;
    cumulativeAngle += sliceAngle;

    return {
      ...item,
      startAngle,
      endAngle,
      sliceAngle,
    };
  });

  const createArc = (
    centerX: number,
    centerY: number,
    radius: number,
    innerRadius: number,
    startDeg: number,
    endDeg: number
  ) => {
    const isFull = endDeg - startDeg >= 359.99;
    const effectiveEndDeg = isFull ? startDeg + 359.99 : endDeg;

    const startRad = (startDeg * Math.PI) / 180;
    const endRad = (effectiveEndDeg * Math.PI) / 180;

    const x1 = centerX + radius * Math.cos(startRad);
    const y1 = centerY + radius * Math.sin(startRad);
    const x2 = centerX + radius * Math.cos(endRad);
    const y2 = centerY + radius * Math.sin(endRad);

    const x3 = centerX + innerRadius * Math.cos(endRad);
    const y3 = centerY + innerRadius * Math.sin(endRad);
    const x4 = centerX + innerRadius * Math.cos(startRad);
    const y4 = centerY + innerRadius * Math.sin(startRad);

    const largeArcFlag = endDeg - startDeg > 180 ? 1 : 0;

    return `
      M ${x1} ${y1}
      A ${radius} ${radius} 0 ${largeArcFlag} 1 ${x2} ${y2}
      L ${x3} ${y3}
      A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 0 ${x4} ${y4}
      Z
    `;
  };

  // Handler for slice click with Drill-down logic
  const handleSliceClick = (item: (typeof currentLevelItems)[0]) => {
    if (drillLevel === 0) {
      setDrilledStatus(item.label);
      setDrillLevel(1);
      onSelectStatus(item.label);
      setHoveredSlice(null);
    } else if (drillLevel === 1) {
      if (isSectorAll) {
        setDrilledSector(item.label);
        setDrillLevel(2);
        if (onSelectSector) onSelectSector(item.label);
      } else {
        setDrilledGeneralAdmin(item.label);
        setDrillLevel(2);
        if (onSelectGeneralAdmin) onSelectGeneralAdmin(item.label);
      }
      setHoveredSlice(null);
    } else if (drillLevel === 2) {
      if (isSectorAll) {
        setDrilledGeneralAdmin(item.label);
        setDrillLevel(3);
        if (onSelectGeneralAdmin) onSelectGeneralAdmin(item.label);
      } else {
        setDrilledCompetentAdmin(item.label);
        if (onSelectCompetentAdmin) onSelectCompetentAdmin(item.label);
      }
      setHoveredSlice(null);
    } else if (drillLevel === 3) {
      setDrilledCompetentAdmin(item.label);
      if (onSelectCompetentAdmin) onSelectCompetentAdmin(item.label);
      setHoveredSlice(null);
    }
  };

  const handleBackStep = () => {
    if (drillLevel === 3) {
      setDrillLevel(2);
      setDrilledCompetentAdmin('');
      if (onSelectCompetentAdmin) onSelectCompetentAdmin('');
    } else if (drillLevel === 2) {
      setDrillLevel(1);
      if (isSectorAll) {
        setDrilledGeneralAdmin('');
        if (onSelectGeneralAdmin) onSelectGeneralAdmin('');
      } else {
        setDrilledGeneralAdmin('');
        setDrilledCompetentAdmin('');
        if (onSelectGeneralAdmin) onSelectGeneralAdmin('');
        if (onSelectCompetentAdmin) onSelectCompetentAdmin('');
      }
    } else if (drillLevel === 1) {
      setDrillLevel(0);
      setDrilledStatus('');
      setDrilledSector('');
      setDrilledGeneralAdmin('');
      setDrilledCompetentAdmin('');
      onSelectStatus('');
      if (onSelectGeneralAdmin) onSelectGeneralAdmin('');
      if (onSelectCompetentAdmin) onSelectCompetentAdmin('');
    }
    setHoveredSlice(null);
  };

  const handleResetDrill = () => {
    setDrillLevel(0);
    setDrilledStatus('');
    setDrilledSector('');
    setDrilledGeneralAdmin('');
    setDrilledCompetentAdmin('');
    setHoveredSlice(null);
    onSelectStatus('');
    if (onResetAll) {
      onResetAll();
    }
  };

  const activeDisplay = hoveredSlice || null;
  const isCustomMode = Boolean(customBreakdownMode);
  const showLegend = isCustomMode ? true : !(hideStatusLegend && drillLevel === 0);

  // Build SVG slices for custom breakdown mode (e.g. WE unfeasible reasons)
  const customModeSlices = useMemo(() => {
    if (!customBreakdownMode) return [];
    const total = customBreakdownMode.totalCount || 1;
    let cumulativeAngle = -90;
    return customBreakdownMode.slices.map((item) => {
      const ratio = item.count / total;
      const angle = ratio * 360;
      const startAngle = cumulativeAngle;
      const endAngle = cumulativeAngle + angle;
      cumulativeAngle = endAngle;
      return {
        ...item,
        startAngle,
        endAngle,
      };
    });
  }, [customBreakdownMode]);

  const effectiveSlices = isCustomMode ? customModeSlices : slices;
  const effectiveTotal = isCustomMode ? (customBreakdownMode?.totalCount ?? 0) : currentTotal;

  return (
    <div className={embedded ? 'flex flex-col justify-between h-full' : 'pbi-card p-5 flex flex-col justify-between h-full bg-white/95'}>
      {/* Visual Header with Drill Breadcrumbs */}
      <div className="pb-3 mb-3 border-b border-slate-100">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
          <div className="flex items-center gap-2">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center border ${isCustomMode ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-purple-50 text-purple-700 border-purple-100'}`}>
              <PieChart className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-800 leading-tight">
                  {isCustomMode ? customBreakdownMode!.title : 'الموقف العام لتنفيذ المواقع (Drill-down Interactive)'}
                </h3>
                {!isCustomMode && drillLevel > 0 && (
                  <span className="text-[10px] bg-purple-100 text-purple-800 border border-purple-300 px-2 py-0.5 rounded-full font-bold flex items-center gap-1">
                    <Layers className="w-3 h-3 text-purple-600" />
                    <span>
                      مستوى تدرج:{' '}
                      {drillLevel === 1
                        ? isSectorAll ? `القطاعات (${drilledStatus})` : `الإدارات العامة (${drilledStatus})`
                        : drillLevel === 2
                          ? isSectorAll ? `الإدارات العامة (${drilledSector})` : `إدارات التنفيذ المختصة (${drilledGeneralAdmin})`
                          : `إدارات التنفيذ المختصة (${drilledGeneralAdmin})`}
                    </span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {isCustomMode ? customBreakdownMode!.subtitle : 'توزيع المواقع حسب المراحل مع إمكانية التدرج الهرمي بالنقر'}
              </p>
            </div>
          </div>

          {/* Drill Reset or Overall Reset Button */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {isCustomMode ? (
              <>
                {customBreakdownMode!.backActions?.map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    onClick={() => {
                      setHoveredSlice(null);
                      act.onClick();
                    }}
                    className="flex items-center gap-1 text-xs font-bold px-2.5 py-1 bg-purple-50 text-purple-700 border border-purple-300 rounded-lg hover:bg-purple-100 transition cursor-pointer"
                  >
                    <span>{act.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setHoveredSlice(null);
                    customBreakdownMode!.onReset();
                  }}
                  className="flex items-center gap-1 text-xs font-bold px-2.5 py-1 bg-rose-50 text-rose-700 border border-rose-300 rounded-lg hover:bg-rose-100 transition cursor-pointer"
                  title="العودة لعرض الموقف العام لتنفيذ المواقع"
                >
                  <RotateCcw className="w-3 h-3 text-rose-600" />
                  <span>العودة للموقف العام</span>
                </button>
              </>
            ) : drillLevel > 0 ? (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleBackStep}
                  className="flex items-center gap-1 text-xs font-bold px-2.5 py-1 bg-purple-50 text-purple-700 border border-purple-300 rounded-lg hover:bg-purple-100 transition cursor-pointer"
                  title="الرجوع للمستوى الهرمي السابق"
                >
                  <span>◀ رجوع خطوة</span>
                </button>
                <button
                  onClick={handleResetDrill}
                  className="flex items-center gap-1 text-xs font-bold px-2 py-1 bg-slate-100 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-200 transition cursor-pointer"
                  title="إلغاء التدرج والعودة للموقف العام لكافة القطاعات"
                >
                  <RotateCcw className="w-3 h-3 text-slate-600" />
                  <span>إلغاء التدرج</span>
                </button>
              </div>
            ) : activeStatusList.length > 0 ? (
              <button
                onClick={() => onSelectStatus('')}
                className="flex items-center gap-1 text-xs font-semibold px-2 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-md hover:bg-amber-100 transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>عرض الكل</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Drill-down Interactive Breadcrumb Bar */}
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200 overflow-x-auto">
          {isCustomMode && customBreakdownMode!.breadcrumbs && customBreakdownMode!.breadcrumbs.length > 0 ? (
            customBreakdownMode!.breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={`${crumb.label}-${idx}`}>
                {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                {crumb.onClick ? (
                  <button
                    type="button"
                    onClick={() => {
                      setHoveredSlice(null);
                      crumb.onClick?.();
                    }}
                    className="hover:text-rose-700 transition cursor-pointer font-bold text-slate-600 whitespace-nowrap"
                  >
                    {crumb.label}
                  </button>
                ) : (
                  <span className="font-extrabold text-rose-800 whitespace-nowrap">{crumb.label}</span>
                )}
              </React.Fragment>
            ))
          ) : (
            <>
              <button
                onClick={handleResetDrill}
                className={`hover:text-purple-700 transition cursor-pointer font-bold ${drillLevel === 0 ? 'text-purple-800' : 'text-slate-600'
                  }`}
              >
                الموقف العام {!isSectorAll ? `(${activeSector})` : '(كافة القطاعات)'}
              </button>

              {drillLevel >= 1 && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <button
                    onClick={() => {
                      setDrillLevel(1);
                      setDrilledSector('');
                      setDrilledGeneralAdmin('');
                      setDrilledCompetentAdmin('');
                      setHoveredSlice(null);
                    }}
                    className={`hover:text-purple-700 transition cursor-pointer font-bold ${drillLevel === 1 ? 'text-purple-800' : 'text-slate-600'
                      }`}
                  >
                    {drilledStatus} {isSectorAll ? '(القطاعات)' : '(الإدارات العامة)'}
                  </button>
                </>
              )}

              {drillLevel >= 2 && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <button
                    onClick={() => {
                      setDrillLevel(2);
                      setDrilledGeneralAdmin('');
                      setDrilledCompetentAdmin('');
                      setHoveredSlice(null);
                    }}
                    className={`hover:text-purple-700 transition cursor-pointer font-bold ${drillLevel === 2 ? 'text-purple-800' : 'text-slate-600'
                      }`}
                  >
                    {isSectorAll ? `${drilledSector} (الإدارات العامة)` : `${drilledGeneralAdmin} (إدارات التنفيذ المختصة)`}
                  </button>
                </>
              )}

              {drillLevel >= 3 && isSectorAll && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-purple-900 font-extrabold truncate">
                    {drilledGeneralAdmin} (إدارات التنفيذ المختصة)
                  </span>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Main SVG Donut + Center Overlay (+ Drill Legend only when drilling down or not hidden) */}
      <div className={`flex flex-col ${showLegend ? 'xl:flex-row' : ''} items-center justify-center gap-6 my-3 flex-1`}>
        <div className="relative flex items-center justify-center">
          <svg
            viewBox="0 0 320 320"
            className={
              showLegend
                ? 'w-64 h-64 sm:w-72 sm:h-72 drop-shadow-sm select-none'
                : 'w-72 h-72 sm:w-80 sm:h-80 xl:w-[345px] xl:h-[345px] drop-shadow-md select-none transition-all'
            }
          >
            {/* Background ring */}
            <circle
              cx="160"
              cy="160"
              r="135"
              fill="none"
              stroke="#f8fafc"
              strokeWidth="2"
            />

            {/* Slices */}
            {effectiveSlices.map((slice) => {
              const isHovered = hoveredSlice?.label === slice.label;
              const isSelected = !isCustomMode && activeStatusList.includes(slice.label) && drillLevel === 0;
              const outerR = isHovered || isSelected ? 142 : 135;
              const innerR = isHovered || isSelected ? 84 : 88;

              return (
                <path
                  key={slice.id}
                  d={createArc(160, 160, outerR, innerR, slice.startAngle, slice.endAngle)}
                  fill={slice.color}
                  stroke="#ffffff"
                  strokeWidth="2.5"
                  className="cursor-pointer transition-all duration-200"
                  style={{
                    filter: isHovered || isSelected ? 'drop-shadow(0 4px 6px rgba(0,0,0,0.18))' : 'none',
                  }}
                  onMouseEnter={() =>
                    setHoveredSlice({
                      label: slice.label,
                      count: slice.count,
                      percentage: slice.percentage,
                      color: slice.color,
                    })
                  }
                  onMouseLeave={() => setHoveredSlice(null)}
                  onClick={() => {
                    if (isCustomMode) {
                      customBreakdownMode?.onSelectSlice?.(slice as CustomPieBreakdownSlice);
                    } else {
                      handleSliceClick(slice as any);
                    }
                  }}
                />
              );
            })}

            {/* Center Circle */}
            <circle cx="160" cy="160" r="82" fill="#ffffff" />
          </svg>

          {/* Center Info Overlay */}
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-4">
            {activeDisplay ? (
              <div className="animate-fade-in">
                <span
                  className="text-2xl sm:text-3xl font-extrabold font-sans tracking-tight block"
                  style={{ color: activeDisplay.color }}
                >
                  {activeDisplay.count}
                </span>
                <span className="text-[11px] font-bold text-slate-800 line-clamp-1 block max-w-[125px]">
                  {activeDisplay.label}
                </span>
                <span className="inline-block mt-0.5 px-2 py-0.5 text-[10px] font-bold rounded-full font-mono bg-slate-100 text-slate-700 border border-slate-200">
                  {activeDisplay.percentage}%
                </span>
              </div>
            ) : (
              <div>
                <span className={`text-3xl sm:text-4xl font-extrabold font-sans tracking-tight block ${isCustomMode ? 'text-rose-700' : 'text-slate-800'}`}>
                  {effectiveTotal}
                </span>
                <span className="text-xs font-bold text-slate-500 block mt-0.5 line-clamp-2 max-w-[140px] mx-auto">
                  {isCustomMode
                    ? (customBreakdownMode?.centerSubtitle || (!isSectorAll ? `إجمالي: ${Array.isArray(activeSector) ? activeSector.join(' • ') : activeSector}` : 'إجمالي كافة القطاعات'))
                    : drillLevel === 0
                      ? !isSectorAll ? `إجمالي: ${activeSector}` : 'إجمالي كافة القطاعات'
                      : drillLevel === 1
                        ? isSectorAll ? `توزيع قطاعات: ${drilledStatus}` : `إدارات عامة: ${drilledStatus}`
                        : drillLevel === 2
                          ? isSectorAll ? `إدارات عامة: ${drilledSector}` : `إدارات التنفيذ المختصة`
                          : `إدارات التنفيذ المختصة`}
                </span>
                <span className={`text-[10px] font-medium block ${isCustomMode ? 'text-rose-600' : 'text-purple-600'}`}>
                  {isCustomMode ? (customBreakdownMode?.centerHint || 'توزيع أسباب المتعذرات') : drillLevel === 0 ? 'انقر للتدرج الهرمي 🔍' : 'مستوى تدرجي هرمي'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Legend List (hidden at top level in unified FTTS layout to avoid duplicating Summary Table, shown in drill/custom mode) */}
        {showLegend && (
          <div className="flex-1 w-full space-y-1.5 max-w-md max-h-56 overflow-y-auto pr-1">
            {effectiveSlices.map((item) => {
              const isHovered = hoveredSlice?.label === item.label;

              return (
                <div
                  key={item.id}
                  onMouseEnter={() =>
                    setHoveredSlice({
                      label: item.label,
                      count: item.count,
                      percentage: item.percentage,
                      color: item.color,
                    })
                  }
                  onMouseLeave={() => setHoveredSlice(null)}
                  onClick={() => {
                    if (isCustomMode) {
                      customBreakdownMode?.onSelectSlice?.(item as CustomPieBreakdownSlice);
                    } else {
                      handleSliceClick(item as any);
                    }
                  }}
                  className={`flex items-center justify-between p-2 rounded-lg cursor-pointer transition-all text-xs border ${isHovered
                    ? 'bg-purple-50 text-purple-900 border-purple-300 shadow-2xs font-bold'
                    : 'bg-white hover:bg-slate-50 border-slate-200/80 text-slate-700'
                    }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full flex-shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="font-semibold truncate max-w-[160px] sm:max-w-[200px]">
                      {item.label}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 font-mono flex-shrink-0">
                    <span className="font-bold text-slate-800">{item.count}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                      {item.percentage}%
                    </span>
                    <span className="text-[10px] text-purple-500">▶</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
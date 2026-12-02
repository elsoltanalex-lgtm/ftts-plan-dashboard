// src/components/SectorAreaBreakdownModal.tsx
// Hierarchical Sector -> Area/Region breakdown modal for WE "متعذر" & "معوقات"

import React, { useMemo, useState, useEffect } from 'react';
import { X, MapPin, ChevronDown, ChevronLeft, Eye, Layers } from 'lucide-react';
import type { SiteRecord } from '../types/dashboard';
import { getCanonicalSiteSector } from '../utils/sectorPermissions';

export interface SectorAreaBreakdownModalProps {
  isOpen: boolean;
  onClose: () => void;
  sites: SiteRecord[];
  categoryKind?: 'unfeasible' | 'obstacles';
  moduleLabel?: string;
  activeSectorLabel?: string;
  onSelectSites: (title: string, matchingSites: SiteRecord[]) => void;
}

export function extractWeSectorLabel(site: SiteRecord): string {
  return getCanonicalSiteSector(site, false);
}

/**
 * Extracts WE's General Execution Department ("الإدارة العامة للتنفيذ") from Excel / `we_records`.
 * Strictly excludes Area/Region fields ("الادارة العامة للمنطقة", "المنطقة", "قطاع المناطق", etc.).
 */
export function extractWeGeneralExecAdminLabel(site: SiteRecord): string {
  const raw = (site.rawRecord && typeof site.rawRecord === 'object' ? site.rawRecord : {}) as Record<string, any>;
  const cleanStr = (v: unknown) =>
    String(v ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const areaOnlyValues = new Set(
    [raw['الادارة العامة للمنطقة'], raw['الإدارة العامة للمنطقة'], raw['المنطقة'], raw['قطاع المناطق']]
      .map(cleanStr)
      .filter(Boolean)
      .map(normKey)
  );

  const candidates = [
    raw['الادارة العامة للتنفيذ'],
    raw['الإدارة العامة للتنفيذ'],
    raw['الادارة العامة لتنفيذ الشبكات'],
    raw['الإدارة العامة لتنفيذ الشبكات'],
    raw['الادارة العامة المنفذة'],
    raw['الإدارة العامة المنفذة'],
    raw['الادارة العامة'],
    raw['الإدارة العامة'],
    raw['Exc Zone'],
  ];

  for (const c of candidates) {
    const cleaned = cleanStr(c);
    if (cleaned && cleaned !== '0' && cleaned !== '-' && cleaned !== 'غير محدد') {
      return cleaned;
    }
  }

  // Fallback to site.generalAdmin only if it does not come from an Area/Region field
  const ga = cleanStr(site.generalAdmin);
  if (ga && ga !== '0' && ga !== '-' && ga !== 'غير محدد' && !areaOnlyValues.has(normKey(ga))) {
    return ga;
  }

  return 'غير محدد';
}

export function extractWeAreaLabel(site: SiteRecord): string {
  const raw = (site.rawRecord && typeof site.rawRecord === 'object' ? site.rawRecord : {}) as Record<string, any>;
  const candidates = [
    raw['الادارة العامة للمنطقة'],
    raw['المنطقة'],
    raw['ادارة التنفيذ'],
    raw['قطاع المناطق'],
    raw['ادارة التنفيذ الفرعية'],
    raw['Area'],
    raw['region'],
    raw['area'],
    site.subSector,
    site.competentAdmin,
    raw['المحافظة'],
    raw['المحافظه'],
    site.governorate,
  ];
  for (const c of candidates) {
    const cleaned = String(c ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned && cleaned !== '0' && cleaned !== '-' && cleaned !== 'غير محدد') {
      return cleaned;
    }
  }
  return 'غير محدد';
}

function normKey(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export const SectorAreaBreakdownModal: React.FC<SectorAreaBreakdownModalProps> = ({
  isOpen,
  onClose,
  sites,
  categoryKind = 'unfeasible',
  moduleLabel = 'WE',
  activeSectorLabel,
  onSelectSites,
}) => {
  const isObstacles = categoryKind === 'obstacles';
  const isWeModule = String(moduleLabel || '').trim().toUpperCase() === 'WE';
  const categoryTitle = isObstacles ? `معوقات ${moduleLabel}` : `متعذرات ${moduleLabel}`;
  const [expandedSectors, setExpandedSectors] = useState<Set<string>>(new Set());

  const hierarchy = useMemo(() => {
    const sectorMap = new Map<
      string,
      {
        sector: string;
        sites: SiteRecord[];
        areas: Map<string, { area: string; sites: SiteRecord[] }>;
      }
    >();

    sites.forEach((site) => {
      if (!site) return;
      const sectorLabel = extractWeSectorLabel(site);
      const sKey = sectorLabel === 'غير محدد' ? '__unspecified_sector__' : normKey(sectorLabel);
      let sEntry = sectorMap.get(sKey);
      if (!sEntry) {
        sEntry = { sector: sectorLabel, sites: [], areas: new Map() };
        sectorMap.set(sKey, sEntry);
      }
      sEntry.sites.push(site);

      // For WE module: group under Execution Sector by "الإدارة العامة للتنفيذ" (NOT "الإدارة العامة للمنطقة")
      const areaLabel = isWeModule ? extractWeGeneralExecAdminLabel(site) : extractWeAreaLabel(site);
      const aKey = areaLabel === 'غير محدد' ? '__unspecified_area__' : normKey(areaLabel);
      let aEntry = sEntry.areas.get(aKey);
      if (!aEntry) {
        aEntry = { area: areaLabel, sites: [] };
        sEntry.areas.set(aKey, aEntry);
      }
      aEntry.sites.push(site);
    });

    const total = sites.length || 1;
    return Array.from(sectorMap.values())
      .map((s) => {
        const sTotal = s.sites.length || 1;
        const areaList = Array.from(s.areas.values())
          .map((a) => ({
            area: a.area,
            count: a.sites.length,
            pctOfSector: Number(((a.sites.length / sTotal) * 100).toFixed(1)),
            pctOfTotal: Number(((a.sites.length / total) * 100).toFixed(1)),
            sites: a.sites,
          }))
          .sort((a, b) => {
            if (a.area === 'غير محدد' && b.area !== 'غير محدد') return 1;
            if (b.area === 'غير محدد' && a.area !== 'غير محدد') return -1;
            if (b.count !== a.count) return b.count - a.count;
            return a.area.localeCompare(b.area, 'ar');
          });

        return {
          sector: s.sector,
          count: s.sites.length,
          percentage: Number(((s.sites.length / total) * 100).toFixed(1)),
          sites: s.sites,
          areas: areaList,
        };
      })
      .sort((a, b) => {
        if (a.sector === 'غير محدد' && b.sector !== 'غير محدد') return 1;
        if (b.sector === 'غير محدد' && a.sector !== 'غير محدد') return -1;
        if (b.count !== a.count) return b.count - a.count;
        return a.sector.localeCompare(b.sector, 'ar');
      });
  }, [sites, isWeModule]);

  // Auto-expand the top sector on open for immediate clarity
  useEffect(() => {
    if (isOpen && hierarchy.length > 0) {
      setExpandedSectors(new Set([hierarchy[0].sector]));
    }
  }, [isOpen, hierarchy.length]);

  if (!isOpen) return null;

  const totalCount = sites.length;
  const maxSectorCount = Math.max(...hierarchy.map((h) => h.count), 1);
  const allExpanded = hierarchy.length > 0 && expandedSectors.size === hierarchy.length;

  const toggleSector = (sectorName: string) => {
    setExpandedSectors((prev) => {
      const next = new Set(prev);
      if (next.has(sectorName)) next.delete(sectorName);
      else next.add(sectorName);
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Header */}
        <div
          className={`px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0 ${isObstacles
              ? 'bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700'
              : 'bg-gradient-to-r from-rose-700 via-red-700 to-rose-800'
            }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold leading-tight truncate">
                توزيع القطاعات والمناطق — {categoryTitle}
              </h3>
              <p className={`text-[11px] mt-0.5 truncate ${isObstacles ? 'text-amber-100' : 'text-rose-100'}`}>
                {activeSectorLabel ? `النطاق: ${activeSectorLabel}` : 'إجمالي كافة القطاعات'} •{' '}
                {isObstacles ? 'إجمالي المعوقات' : 'إجمالي المتعذرات'}:{' '}
                <strong className="font-mono text-white">{totalCount}</strong> موقع ({hierarchy.length} قطاع)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hierarchy.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  if (allExpanded) {
                    setExpandedSectors(new Set());
                  } else {
                    setExpandedSectors(new Set(hierarchy.map((h) => h.sector)));
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold border border-white/25 transition cursor-pointer"
              >
                {allExpanded ? 'طي الكل' : 'توسيع الكل'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-white/80 hover:text-white hover:bg-white/15 transition cursor-pointer"
              title="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50/70 space-y-2.5">
          {hierarchy.length === 0 ? (
            <div className="text-center py-10 text-slate-500 text-sm font-semibold">
              لا توجد مواقع مطابقة ضمن الفلتر الحالي.
            </div>
          ) : (
            hierarchy.map((sec) => {
              const isExpanded = expandedSectors.has(sec.sector);
              const barWidth = Math.round((sec.count / maxSectorCount) * 100);

              return (
                <div
                  key={sec.sector}
                  className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden"
                >
                  {/* Sector Row */}
                  <div
                    onClick={() => toggleSector(sec.sector)}
                    className="p-3.5 cursor-pointer hover:bg-slate-50/90 transition flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${isObstacles
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                        >
                          {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                        </span>
                        <Layers className="w-4 h-4 text-slate-500 shrink-0" />
                        <span className="text-xs sm:text-sm font-extrabold text-slate-800 truncate">
                          {sec.sector}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-400">
                          ({sec.areas.length} {isWeModule ? 'إدارة عامة للتنفيذ' : 'منطقة'})
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`inline-flex items-baseline gap-1 px-2.5 py-0.5 rounded-full font-mono font-extrabold text-xs border whitespace-nowrap ${isObstacles
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-rose-50 text-rose-800 border-rose-200'
                            }`}
                        >
                          <span>{sec.count}</span>
                          <span className="text-[10px] font-bold opacity-80">({sec.percentage}%)</span>
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSites(`${categoryTitle} — ${sec.sector}`, sec.sites);
                          }}
                          title={`عرض جميع مواقع ${sec.sector}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 text-[10px] font-bold transition cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span className="hidden sm:inline">المواقع</span>
                        </button>
                      </div>
                    </div>

                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${isObstacles
                            ? 'bg-gradient-to-r from-amber-500 to-orange-600'
                            : 'bg-gradient-to-r from-rose-500 to-red-600'
                          }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>

                  {/* Expanded Areas List */}
                  {isExpanded && (
                    <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 space-y-1.5">
                      {sec.areas.map((areaItem) => (
                        <div
                          key={areaItem.area}
                          onClick={() =>
                            onSelectSites(`${categoryTitle} — ${sec.sector} — ${areaItem.area}`, areaItem.sites)
                          }
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white hover:bg-indigo-50/70 border border-slate-200/70 hover:border-indigo-300 cursor-pointer transition group"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 shrink-0" />
                            <span className="text-xs font-bold text-slate-700 group-hover:text-indigo-900 truncate">
                              {areaItem.area}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono text-xs font-extrabold text-slate-800 whitespace-nowrap">
                              {areaItem.count}{' '}
                              <span className="text-[10px] font-semibold text-slate-500">
                                ({areaItem.pctOfSector}% من القطاع)
                              </span>
                            </span>
                            <Eye className="w-3.5 h-3.5 text-indigo-500 opacity-60 group-hover:opacity-100" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between text-xs text-slate-500 shrink-0">
          <span>
            {isWeModule
              ? 'انقر على أي قطاع لعرض الإدارات العامة للتنفيذ، أو انقر على أي إدارة لفتح قائمة المواقع'
              : 'انقر على أي قطاع لعرض مناطقه، أو انقر على أي منطقة لفتح قائمة المواقع'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};

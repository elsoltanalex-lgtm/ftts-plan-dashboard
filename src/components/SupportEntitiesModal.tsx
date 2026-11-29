// src/components/SupportEntitiesModal.tsx
// Modal listing every distinct "الجهة المطلوب الدعم منها" among currently filtered WE unfeasible ("متعذر") sites

import React, { useMemo } from 'react';
import { X, Building2, Eye, ShieldAlert } from 'lucide-react';
import type { SiteRecord } from '../types/dashboard';

export interface SupportEntitiesModalProps {
  isOpen: boolean;
  onClose: () => void;
  sites: SiteRecord[];
  activeSectorLabel?: string;
  categoryKind?: 'unfeasible' | 'obstacles';
  moduleLabel?: string;
  onSelectEntitySites: (entityLabel: string, entitySites: SiteRecord[]) => void;
}

const UNSPECIFIED_ENTITY_LABEL = 'غير محدد';

function extractSupportEntity(site: SiteRecord): string {
  const raw = (site.rawRecord && typeof site.rawRecord === 'object' ? site.rawRecord : {}) as Record<string, any>;
  const candidates = [
    raw['الجهة المطلوب الدعم منها'],
    raw['الجهه المطلوب الدعم منها'],
    raw['الجهة الطالبة للدعم'],
    raw['جهة الدعم'],
    raw['الجهة المعنية'],
    raw.support_entity,
    raw.required_support,
    raw.authority,
  ];
  for (const c of candidates) {
    const cleaned = String(c ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned && cleaned !== '0' && cleaned !== '-' && cleaned !== 'لا يوجد') {
      return cleaned;
    }
  }
  return UNSPECIFIED_ENTITY_LABEL;
}

function normalizeEntityKey(label: string): string {
  return label
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export const SupportEntitiesModal: React.FC<SupportEntitiesModalProps> = ({
  isOpen,
  onClose,
  sites,
  activeSectorLabel,
  categoryKind = 'unfeasible',
  moduleLabel = 'WE',
  onSelectEntitySites,
}) => {
  const isObstacles = categoryKind === 'obstacles';
  const grouped = useMemo(() => {
    const map = new Map<string, { label: string; sites: SiteRecord[] }>();
    sites.forEach((site) => {
      if (!site) return;
      const entityLabel = extractSupportEntity(site);
      const key = entityLabel === UNSPECIFIED_ENTITY_LABEL ? '__unspecified__' : normalizeEntityKey(entityLabel);
      const existing = map.get(key);
      if (existing) {
        existing.sites.push(site);
      } else {
        map.set(key, { label: entityLabel, sites: [site] });
      }
    });

    const total = sites.length || 1;
    return Array.from(map.values())
      .map((entry) => ({
        entity: entry.label,
        count: entry.sites.length,
        percentage: Number(((entry.sites.length / total) * 100).toFixed(1)),
        sites: entry.sites,
        isUnspecified: entry.label === UNSPECIFIED_ENTITY_LABEL,
      }))
      .sort((a, b) => {
        if (a.isUnspecified !== b.isUnspecified) return a.isUnspecified ? 1 : -1;
        if (b.count !== a.count) return b.count - a.count;
        return a.entity.localeCompare(b.entity, 'ar');
      });
  }, [sites]);

  if (!isOpen) return null;

  const totalCount = sites.length;
  const maxCount = Math.max(...grouped.map((g) => g.count), 1);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Header */}
        <div
          className={`px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0 ${
            isObstacles
              ? 'bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700'
              : 'bg-gradient-to-r from-indigo-700 via-violet-700 to-purple-700'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold leading-tight truncate">
                الجهات المطلوب الدعم منها — {isObstacles ? `معوقات ${moduleLabel}` : `متعذرات ${moduleLabel}`}
              </h3>
              <p className={`text-[11px] mt-0.5 truncate ${isObstacles ? 'text-amber-100' : 'text-indigo-100'}`}>
                {activeSectorLabel ? `النطاق: ${activeSectorLabel}` : 'إجمالي كافة القطاعات'} •{' '}
                {isObstacles ? 'إجمالي المعوقات' : 'إجمالي المتعذرات'}:{' '}
                <strong className="font-mono text-white">{totalCount}</strong> موقع
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-indigo-100 hover:text-white hover:bg-white/15 transition cursor-pointer shrink-0"
            title="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50/70 space-y-2.5">
          {grouped.length === 0 ? (
            <div className="text-center py-10 text-slate-500 text-sm font-semibold">
              {isObstacles ? 'لا توجد مواقع بها معوقات ضمن الفلتر الحالي.' : 'لا توجد مواقع متعذرة ضمن الفلتر الحالي.'}
            </div>
          ) : (
            grouped.map((item) => {
              const barWidth = Math.round((item.count / maxCount) * 100);
              return (
                <div
                  key={item.entity}
                  onClick={() => onSelectEntitySites(item.entity, item.sites)}
                  className={`p-3.5 rounded-xl border bg-white hover:shadow-sm transition-all cursor-pointer group ${
                    item.isUnspecified
                      ? 'border-slate-200 hover:border-slate-300 bg-slate-50/60'
                      : 'border-indigo-100 hover:border-indigo-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          item.isUnspecified
                            ? 'bg-slate-100 text-slate-500'
                            : 'bg-indigo-50 text-indigo-700 border border-indigo-100'
                        }`}
                      >
                        {item.isUnspecified ? (
                          <ShieldAlert className="w-4 h-4" />
                        ) : (
                          <Building2 className="w-4 h-4" />
                        )}
                      </span>
                      <span
                        className={`text-xs sm:text-sm font-bold truncate ${
                          item.isUnspecified ? 'text-slate-500 italic' : 'text-slate-800 group-hover:text-indigo-800'
                        }`}
                      >
                        {item.entity}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="inline-flex items-baseline gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 font-mono font-extrabold text-xs text-indigo-800 whitespace-nowrap">
                        <span>{item.count}</span>
                        <span className="text-[10px] font-bold text-indigo-600">({item.percentage}%)</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 opacity-75 group-hover:opacity-100">
                        <Eye className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">عرض</span>
                      </span>
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        item.isUnspecified ? 'bg-slate-400' : 'bg-gradient-to-r from-indigo-500 to-violet-600'
                      }`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between text-xs text-slate-500 shrink-0">
          <span>
            {isObstacles
              ? 'انقر على أي جهة لعرض قائمة مواقع المعوقات التابعة لها'
              : 'انقر على أي جهة لعرض قائمة المواقع المتعذرة التابعة لها'}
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

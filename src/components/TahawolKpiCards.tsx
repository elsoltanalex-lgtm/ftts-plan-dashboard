import React, { useMemo } from 'react';
import {
  Landmark,
  CheckCircle2,
  Zap,
  Award,
  RotateCcw,
  CheckSquare,
} from 'lucide-react';
import { toFilterArray } from '../utils/filterUtils';

export interface TahawolKpiCardsProps {
  totalSites?: number;
  externalDone?: number;
  internalDone?: number;
  internalExecuted?: number;
  internalNotRequired?: number;
  overallDone?: number;
  completedCount?: number;
  delivered?: number;
  pausedOnClient?: number;
  blockedCount?: number;
  blocked?: number;
  activeStatusFilter: string | string[];
  onSelectStatusFilter: (status: string) => void;
  onClearStatusFilters?: () => void;
}

export const TahawolKpiCards: React.FC<TahawolKpiCardsProps> = ({
  totalSites = 0,
  externalDone = 0,
  internalDone = 0,
  internalExecuted = 0,
  internalNotRequired = 0,
  overallDone,
  delivered = 0,
  pausedOnClient = 0,
  blockedCount,
  blocked,
  activeStatusFilter,
  onSelectStatusFilter,
  onClearStatusFilters,
}) => {
  const safeTotalSites = Number(totalSites) || 0;
  const safeExternalDone = Number(externalDone) || 0;
  const safeInternalExecuted = Number(internalExecuted) || 0;
  const safeInternalNotRequired = Number(internalNotRequired) || 0;
  const safeInternalDone = Number(internalDone) || (safeInternalExecuted + safeInternalNotRequired);
  const safeOverallDone = Number(overallDone ?? delivered) || 0;
  const safePausedOnClient = Number(pausedOnClient) || 0;
  const safeBlockedCount = Number(blockedCount ?? blocked) || 0;
  const formatPct = (count: number) =>
    safeTotalSites > 0 ? ((count / safeTotalSites) * 100).toFixed(1) : '0.0';
  const activeList = useMemo(() => toFilterArray(activeStatusFilter), [activeStatusFilter]);
  const isAllActive = activeList.length === 0 || activeList.includes('All');

  const cards = [
    {
      id: 'tahawol-kpi-total',
      title: 'إجمالي مواقع التحول الرقمي',
      titleEn: 'Total Digital Transformation Sites',
      value: safeTotalSites,
      subValue: `${safeTotalSites.toLocaleString()} موقع حكومي معتمد`,
      extraFooter: `معوقات / متعذرات: ${safeBlockedCount.toLocaleString()} موقع`,
      icon: Landmark,
      color: 'from-amber-600 via-orange-600 to-amber-700',
      textColor: 'text-amber-800',
      bgColor: 'bg-amber-50/70',
      borderColor: 'border-amber-200',
      ringColor: 'ring-amber-500',
      filterTarget: 'All',
      isActive: isAllActive,
    },
    {
      id: 'tahawol-kpi-external-done',
      title: 'تم التنفيذ خارجي',
      titleEn: 'External Path Completed',
      value: safeExternalDone,
      subValue: `${formatPct(safeExternalDone)}% من الإجمالي`,
      icon: Zap,
      color: 'from-cyan-500 to-teal-600',
      textColor: 'text-cyan-700',
      bgColor: 'bg-cyan-50/80',
      borderColor: 'border-cyan-200',
      ringColor: 'ring-cyan-500',
      filterTarget: 'تم التنفيذ خارجي',
      isActive: activeList.includes('تم التنفيذ خارجي'),
    },
    {
      id: 'tahawol-kpi-internal-done',
      title: 'تم التنفيذ داخلي',
      titleEn: 'Internal Path Completed',
      value: safeInternalDone,
      subValue: `${formatPct(safeInternalDone)}% من الإجمالي`,
      breakdown: [
        { label: 'تم التنفيذ', count: safeInternalExecuted },
        { label: 'غير مطلوب أعمال', count: safeInternalNotRequired },
      ],
      icon: CheckCircle2,
      color: 'from-emerald-500 to-green-600',
      textColor: 'text-emerald-700',
      bgColor: 'bg-emerald-50/80',
      borderColor: 'border-emerald-200',
      ringColor: 'ring-emerald-500',
      filterTarget: 'تم التنفيذ داخلي',
      isActive: activeList.includes('تم التنفيذ داخلي'),
    },
    {
      id: 'tahawol-kpi-completed',
      title: 'تم الانتهاء',
      titleEn: 'Completed (External & Internal)',
      value: safeOverallDone,
      subValue: `${formatPct(safeOverallDone)}% من الإجمالي`,
      breakdown3: [
        { label: 'تم خارجي', count: safeExternalDone, colorClass: 'text-cyan-700 border-cyan-200/80' },
        { label: 'تم داخلي', count: safeInternalDone, colorClass: 'text-emerald-700 border-emerald-200/80' },
        { label: 'متوقف على العميل', count: safePausedOnClient, colorClass: 'text-amber-700 border-amber-200/80' },
      ],
      icon: Award,
      color: 'from-purple-500 to-indigo-600',
      textColor: 'text-purple-700',
      bgColor: 'bg-purple-50/80',
      borderColor: 'border-purple-200',
      ringColor: 'ring-purple-500',
      filterTarget: 'تم الانتهاء (خارجي + داخلي)',
      isActive:
        activeList.includes('تم الانتهاء (خارجي + داخلي)') ||
        activeList.includes('الموقف العام') ||
        activeList.includes('تم التسليم تحول'),
    },
  ];

  return (
    <div className="mb-6">
      {activeList.length > 0 && !isAllActive && (
        <div className="mb-2.5 px-3 py-1.5 bg-gradient-to-r from-amber-50 via-orange-50 to-indigo-50 border border-amber-200/90 rounded-xl flex items-center justify-between text-xs text-amber-950 font-bold shadow-2xs flex-wrap gap-2 animate-in fade-in duration-150">
          <div className="flex items-center gap-1.5 flex-wrap">
            <CheckSquare className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span>تصفية التحول الرقمي النشطة:</span>
            <div className="flex items-center gap-1 flex-wrap">
              {activeList.map((st) => (
                <span
                  key={st}
                  className="bg-amber-700 text-white text-[10px] font-black px-2 py-0.5 rounded-md shadow-2xs"
                >
                  {st}
                </span>
              ))}
            </div>
          </div>
          <button
            onClick={() => (onClearStatusFilters ? onClearStatusFilters() : onSelectStatusFilter('All'))}
            className="text-[11px] text-rose-700 hover:text-rose-900 bg-white hover:bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200 flex items-center gap-1 font-bold cursor-pointer transition"
          >
            <RotateCcw className="w-3 h-3 text-rose-600" />
            <span>إلغاء التحديد وعرض كافة مواقع التحول الرقمي</span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {cards.map((card) => {
          const IconComponent = card.icon;
          return (
            <div
              key={card.id}
              id={card.id}
              onClick={() => onSelectStatusFilter(card.filterTarget)}
              title={
                card.filterTarget === 'All'
                  ? 'عرض إجمالي كافة مواقع التحول الرقمي'
                  : `تصفية حسب: ${card.title}`
              }
              className={`pbi-card p-4 sm:p-5 flex flex-col justify-between relative overflow-hidden transition-all duration-200 select-none cursor-pointer ${card.bgColor
                } ${card.borderColor} hover:-translate-y-0.5 ${card.isActive && card.filterTarget !== 'All'
                  ? 'ring-2 ring-offset-2 ' + card.ringColor + ' shadow-md scale-[1.02] border-amber-500'
                  : card.isActive && card.filterTarget === 'All'
                    ? 'ring-2 ring-offset-1 ring-amber-500 shadow-xs'
                    : 'opacity-95 hover:opacity-100 hover:shadow-xs'
                }`}
            >
              <div className={`absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r ${card.color}`} />

              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="min-w-0">
                  <span className="text-[11px] font-semibold text-slate-500 block truncate">
                    {card.titleEn}
                  </span>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-800 tracking-tight truncate">
                    {card.title}
                  </h3>
                </div>
                <div
                  className={`w-9 h-9 rounded-xl flex-shrink-0 flex items-center justify-center bg-white shadow-2xs border border-slate-100 ${card.textColor}`}
                >
                  <IconComponent className="w-5 h-5" />
                </div>
              </div>

              <div className="mt-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-2xl sm:text-3xl font-black font-sans tracking-tight ${card.textColor}`}>
                    {(Number(card.value) || 0).toLocaleString()}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full transition-colors ${card.isActive && card.filterTarget !== 'All'
                        ? 'bg-slate-900 text-white'
                        : card.isActive && card.filterTarget === 'All'
                          ? 'bg-amber-600 text-white'
                          : 'bg-white/90 text-slate-600 border border-slate-200'
                      }`}
                  >
                    {card.isActive && card.filterTarget !== 'All' ? '✓ محدد' : card.filterTarget === 'All' ? 'الإجمالي' : 'اختيار'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 font-semibold truncate" title={card.subValue}>
                  {card.subValue}
                </p>
                {'breakdown' in card && Array.isArray(card.breakdown) && card.breakdown.length > 0 && (
                  <div className="mt-2 pt-1.5 border-t border-emerald-200/80 grid grid-cols-2 gap-1.5 text-[11px] font-bold">
                    {card.breakdown.map((item) => (
                      <div
                        key={item.label}
                        className="flex items-center justify-between gap-1 bg-white/85 px-2 py-1 rounded-lg border border-emerald-200/70 text-emerald-900"
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="font-mono font-black text-emerald-700 shrink-0">
                          {(Number(item.count) || 0).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {'breakdown3' in card && Array.isArray(card.breakdown3) && card.breakdown3.length > 0 && (
                  <div className="mt-2 pt-1.5 border-t border-purple-200/80 grid grid-cols-3 gap-1 text-[10px] font-bold">
                    {card.breakdown3.map((item) => (
                      <div
                        key={item.label}
                        className={`flex flex-col items-center justify-center bg-white/90 px-1.5 py-1 rounded-lg border text-center leading-tight ${item.colorClass}`}
                        title={`${item.label}: ${(Number(item.count) || 0).toLocaleString()}`}
                      >
                        <span className="truncate w-full text-slate-600 font-semibold">{item.label}</span>
                        <span className="font-mono font-black text-xs mt-0.5">
                          {(Number(item.count) || 0).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {'extraFooter' in card && card.extraFooter && (
                  <div className="mt-2 pt-1.5 border-t border-slate-200/80 flex items-center justify-between gap-1.5 text-[11px] font-bold text-amber-900 bg-white/80 px-2 py-1 rounded-lg border border-amber-200/70">
                    <span className="truncate">{card.extraFooter}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

import { describe, it, expect } from 'vitest';
import type { SiteRecord } from '../../types/dashboard';
import {
  VODAFONE_STAGE_ORDER,
  classifyVodafoneStage,
  computeVodafoneStageCounts,
  buildVodafoneBarSegments,
} from '../vodafoneExecutiveMetrics';

function makeVdfSite(siteCode: string, tasneef: string): SiteRecord {
  return {
    id: `VDF-${siteCode}`,
    siteCode,
    siteName: `Site ${siteCode}`,
    company: 'Vodafone',
    status: tasneef as any,
    classification: tasneef,
    linksCount: 1,
    sector: 'قطاع الغربية',
    generalAdmin: 'الإدارة العامة لتنفيذ شبكات غرب الدلتا',
    competentAdmin: 'ادارة التنفيذ',
    central: 'طنطا',
    obstacleReason: '',
    expectedDate: '2026-12-31',
    progressPercent: 50,
    rawRecord: {
      'التصنيف': tasneef,
    },
  };
}

describe('Vodafone RTL 6-Stage Bright Executive & Hierarchical Progress Bar Metrics', () => {
  it('enforces exact RTL 6-stage order and vibrant bright hex color palette', () => {
    expect(VODAFONE_STAGE_ORDER.map((s) => s.key)).toEqual([
      'completed',
      'civil',
      'electrical',
      'survey',
      'obstacles',
      'stalled',
    ]);
    expect(VODAFONE_STAGE_ORDER.map((s) => s.hex)).toEqual([
      '#22C55E',
      '#38BDF8',
      '#FACC15',
      '#A855F7',
      '#F97316',
      '#FF2E4C',
    ]);
  });

  it('normalizes Arabic spelling variants accurately and separates obstacles from stalled sites', () => {
    expect(classifyVodafoneStage(makeVdfSite('1', 'تم التسليم'))).toBe('completed');
    expect(classifyVodafoneStage(makeVdfSite('2', 'تم الانتهاء'))).toBe('completed');
    expect(classifyVodafoneStage(makeVdfSite('3', 'تم الانتهاء كهربي'))).toBe('completed');
    expect(classifyVodafoneStage(makeVdfSite('4', 'تم الانتهاء كهربي ولم يتم التسليم للمنطقة'))).toBe('completed');

    expect(classifyVodafoneStage(makeVdfSite('5', 'جاري العمل مدني'))).toBe('civil');
    expect(classifyVodafoneStage(makeVdfSite('6', 'جاري  تصاريح'))).toBe('civil');
    expect(classifyVodafoneStage(makeVdfSite('7', 'جاري تصاريح'))).toBe('civil');

    expect(classifyVodafoneStage(makeVdfSite('8', 'جاري العمل كهربى'))).toBe('electrical');
    expect(classifyVodafoneStage(makeVdfSite('9', 'جاري العمل كهربي'))).toBe('electrical');
    expect(classifyVodafoneStage(makeVdfSite('10', 'تم مدني'))).toBe('electrical');

    expect(classifyVodafoneStage(makeVdfSite('11', 'جاري المعاينة'))).toBe('survey');

    expect(classifyVodafoneStage(makeVdfSite('12', 'معوقات'))).toBe('obstacles');
    expect(classifyVodafoneStage(makeVdfSite('13', 'متعذر'))).toBe('stalled');
    expect(classifyVodafoneStage(makeVdfSite('14', 'متعذرات'))).toBe('stalled');

    // Negative guard ensures uncompleted statuses never count as Completed
    expect(classifyVodafoneStage(makeVdfSite('15', 'لم يتم التسليم'))).not.toBe('completed');
  });

  it('computes exact 100% total parity and segment widths across all 6 RTL stages', () => {
    const sampleSites: SiteRecord[] = [
      makeVdfSite('V1', 'تم التسليم'),
      makeVdfSite('V2', 'تم الانتهاء'),
      makeVdfSite('V3', 'تم الانتهاء كهربي'),
      makeVdfSite('V4', 'جاري العمل مدني'),
      makeVdfSite('V5', 'جاري  تصاريح'),
      makeVdfSite('V6', 'جاري العمل كهربى'),
      makeVdfSite('V7', 'جاري المعاينة'),
      makeVdfSite('V8', 'معوقات'),
      makeVdfSite('V9', 'متعذرات'),
      makeVdfSite('V10', 'متعذر'),
    ];

    const counts = computeVodafoneStageCounts(sampleSites);
    expect(counts.completed).toBe(3);
    expect(counts.civil).toBe(2);
    expect(counts.electrical).toBe(1);
    expect(counts.survey).toBe(1);
    expect(counts.obstacles).toBe(1);
    expect(counts.stalled).toBe(2);
    expect(
      counts.completed +
        counts.civil +
        counts.electrical +
        counts.survey +
        counts.obstacles +
        counts.stalled
    ).toBe(sampleSites.length);

    const segments = buildVodafoneBarSegments(counts);
    expect(segments.map((s) => s.key)).toEqual([
      'completed',
      'civil',
      'electrical',
      'survey',
      'obstacles',
      'stalled',
    ]);
    expect(segments.map((s) => s.widthPercent)).toEqual([30, 20, 10, 10, 10, 20]);
    const widthSum = segments.reduce((acc, s) => acc + s.widthPercent, 0);
    expect(widthSum).toBeCloseTo(100, 1);
  });
});

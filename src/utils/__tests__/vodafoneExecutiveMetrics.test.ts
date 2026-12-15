import { describe, it, expect } from 'vitest';
import type { SiteRecord } from '../../types/dashboard';
import {
  VODAFONE_STAGE_ORDER,
  classifyVodafoneStage,
  computeVodafoneStageCounts,
  buildVodafoneBarSegments,
  matchVodafoneDecemberSectorKey,
  getVodafoneDecemberSectorPlan,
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

  it('computes December weekly sector targets (W2, W3, W4) for Vodafone sectors with Arabic normalization', () => {
    expect(matchVodafoneDecemberSectorKey('قطاع الشرقية')).toBe('east');
    expect(matchVodafoneDecemberSectorKey('  الشرقيه ')).toBe('east');
    expect(matchVodafoneDecemberSectorKey('قطاع الغربية')).toBe('west');
    expect(matchVodafoneDecemberSectorKey('الغربية')).toBe('west');
    expect(matchVodafoneDecemberSectorKey('قطاع إسكندرية والساحل')).toBe('alex_coast');
    expect(matchVodafoneDecemberSectorKey('إسكندرية و الساحل')).toBe('alex_coast');
    expect(matchVodafoneDecemberSectorKey('قطاعات الإسكندرية والساحل الشمالي')).toBe('alex_coast');
    expect(matchVodafoneDecemberSectorKey('غير محدد')).toBeNull();

    const eastPlan = getVodafoneDecemberSectorPlan('قطاع الشرقية', 19, 150)!;
    expect(eastPlan.currentCompleted).toBe(19);
    expect(eastPlan.totalPlanTarget).toBe(30);
    expect(eastPlan.totalPlanAchieved).toBe(5);
    expect(eastPlan.weeks.map((w) => [w.weekKey, w.target, w.achieved, w.achievementRate])).toEqual([
      ['W2', 9, 5, 55.6],
      ['W3', 10, 0, 0],
      ['W4', 11, 0, 0],
    ]);
    expect(eastPlan.weeks[0].checkpointSites).toBe(23);
    expect(eastPlan.weeks[1].checkpointSites).toBe(33);
    expect(eastPlan.weeks[2].checkpointSites).toBe(44);
    expect(eastPlan.weeks[0].markerRightPercent).toBeLessThan(eastPlan.weeks[1].markerRightPercent);
    expect(eastPlan.weeks[1].markerRightPercent).toBeLessThan(eastPlan.weeks[2].markerRightPercent);

    const westPlan = getVodafoneDecemberSectorPlan('قطاع الغربية', 66, 150)!;
    expect(westPlan.currentCompleted).toBe(66);
    expect(westPlan.totalPlanTarget).toBe(24);
    expect(westPlan.weeks.map((w) => [w.weekKey, w.target, w.achieved, w.achievementRate])).toEqual([
      ['W2', 8, 1, 12.5],
      ['W3', 8, 0, 0],
      ['W4', 8, 0, 0],
    ]);

    const alexPlan = getVodafoneDecemberSectorPlan('إسكندرية و الساحل', 17, 65)!;
    expect(alexPlan.currentCompleted).toBe(17);
    expect(alexPlan.totalPlanTarget).toBe(10);
    expect(alexPlan.weeks.map((w) => [w.weekKey, w.target, w.achieved, w.achievementRate])).toEqual([
      ['W2', 3, 1, 33.3],
      ['W3', 3, 0, 0],
      ['W4', 4, 0, 0],
    ]);
  });
});

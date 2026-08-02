import { describe, expect, it } from 'vitest';
import {
  formatGenTime,
  genTimeColor,
  storyBarColor,
} from './DashboardPageWrapper';
import {
  defaultAppliedFilters,
  dashboardGenTimeColors,
  dashboardStoryTypeColors,
} from '@/core-ui/interface/dashboard/dashboardPage.interface';

describe('DashboardPageWrapper', () => {
  it('formats generation time under one minute', () => {
    expect(formatGenTime(45)).toBe('45s');
  });

  it('formats generation time with minutes and seconds', () => {
    expect(formatGenTime(125)).toBe('2m 5s');
  });

  it('formats exact minutes without trailing seconds', () => {
    expect(formatGenTime(120)).toBe('2m');
  });

  it('resolves known story type colors', () => {
    expect(storyBarColor('FE')).toBe(dashboardStoryTypeColors.FE);
    expect(storyBarColor('UNKNOWN')).toBe('#64748b');
  });

  it('resolves generation bucket colors', () => {
    expect(genTimeColor('PRD')).toBe(dashboardGenTimeColors.PRD);
    expect(genTimeColor('Other')).toBe('#888');
  });

  it('provides empty default filters', () => {
    expect(defaultAppliedFilters).toEqual({
      domains: [],
      platforms: [],
      projectIds: [],
      preset: '7d',
    });
  });
});

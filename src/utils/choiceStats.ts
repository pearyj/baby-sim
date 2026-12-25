import type { Option } from '../types/game';

export function applyChoiceStats(state: { finance: number; marital: number; isSingleParent: boolean }, option: Option & { isRecovery?: boolean }, age: number) {
  const delta = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(-2, Math.min(2, Math.round(value))) : 0;
  const clamp = (value: number) => Math.max(0, Math.min(10, value));
  let financeDelta = delta(option.financeDelta ?? option.cost);
  if (age <= 5 && financeDelta < 0) financeDelta = 0;
  let finance = clamp(state.finance + financeDelta);
  if (state.finance === 0 && option.isRecovery) finance = clamp(Math.max(3, finance + 2));
  return { finance, marital: state.isSingleParent ? state.marital : clamp(state.marital + delta(option.maritalDelta)) };
}

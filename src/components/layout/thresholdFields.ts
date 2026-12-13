import type { CalculationAssumptions } from '../../types/models';

/**
 * Numeric warning/threshold assumption keys editable in the sidebar
 * Project Settings → Calculation & Warning Thresholds subsection.
 */
export type WarningThresholdKey =
  | 'voltageDropLimit5V'
  | 'voltageDropLimitPercent'
  | 'feedDropBudgetRatio'
  | 'fuseMultiplier'
  | 'psuMaxLoadFactor'
  | 'psuEfficiency'
  | 'breakerMaxLoadFactor'
  | 'wireSlackFactor'
  | 'minFpsWarning';

export interface ThresholdFieldConfig {
  key: WarningThresholdKey;
  inputId: string;
  label: string;
  step: number;
  /** True when the stored value is a ratio (e.g. 0.8) but the input displays/edits it as a percent (80). */
  percent: boolean;
}

export const THRESHOLD_FIELDS: ThresholdFieldConfig[] = [
  { key: 'voltageDropLimit5V', inputId: 'threshold-vdrop-5v', label: 'Max voltage drop — 5V systems (V)', step: 0.1, percent: false },
  { key: 'voltageDropLimitPercent', inputId: 'threshold-vdrop-hv', label: 'Max voltage drop — 12V/24V systems (%)', step: 0.5, percent: false },
  { key: 'feedDropBudgetRatio', inputId: 'threshold-feed-budget', label: 'Feed wire share of drop budget (%)', step: 5, percent: true },
  { key: 'fuseMultiplier', inputId: 'threshold-fuse-multiplier', label: 'Fuse size multiplier (%)', step: 5, percent: true },
  { key: 'psuMaxLoadFactor', inputId: 'threshold-psu-load', label: 'Max continuous PSU load (%)', step: 1, percent: true },
  { key: 'psuEfficiency', inputId: 'threshold-psu-efficiency', label: 'PSU efficiency (%)', step: 1, percent: true },
  { key: 'breakerMaxLoadFactor', inputId: 'threshold-breaker-load', label: 'Max breaker continuous load (%)', step: 1, percent: true },
  { key: 'wireSlackFactor', inputId: 'threshold-wire-slack', label: 'Wire slack allowance (%)', step: 1, percent: true },
  { key: 'minFpsWarning', inputId: 'threshold-min-fps', label: 'Min FPS warning threshold (fps)', step: 1, percent: false },
];

export const WARNING_THRESHOLD_KEYS: WarningThresholdKey[] = THRESHOLD_FIELDS.map((field) => field.key);

/** Tolerance for detecting that a numeric assumption differs from its default (float-safe). */
export const MODIFIED_EPSILON = 1e-9;

/**
 * Builds a partial assumptions patch that resets only the warning/threshold fields
 * to defaults, preserving every other assumption key (injection settings, Art-Net
 * indexing, PSU preferences, data-line lengths, custom intervals, …).
 */
export function warningThresholdDefaults(defaults: CalculationAssumptions): Partial<CalculationAssumptions> {
  return Object.fromEntries(WARNING_THRESHOLD_KEYS.map((key) => [key, defaults[key]])) as Partial<CalculationAssumptions>;
}

/** Converts a stored ratio/absolute assumption value into the units shown in its input. */
export function thresholdDisplayValue(stored: number, percent: boolean): number {
  return Number(((percent ? stored * 100 : stored)).toFixed(6));
}

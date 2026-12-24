import type { CurrencyCode, UnitSystem, WireGauge } from '../types/models';

export function metersToFeet(meters: number): number {
  return meters * 3.280839895;
}

export function feetToMeters(feet: number): number {
  return feet / 3.280839895;
}

export function formatLength(meters: number, units: UnitSystem = 'metric', digits = 2): string {
  if (units === 'imperial') return `${metersToFeet(meters).toFixed(digits)} ft`;
  return `${meters.toFixed(digits)} m`;
}

export function formatWireGauge(gauge: WireGauge): string {
  return typeof gauge === 'number' ? `${gauge} AWG` : `${gauge.slice(4)} mm²`;
}

export function formatCurrency(amount: number, currency: CurrencyCode = 'USD'): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
}

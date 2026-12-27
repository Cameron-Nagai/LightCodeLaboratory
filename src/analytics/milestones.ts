export const roles = [
  ['role_home', 'Homeowner'],
  ['role_hobby', 'Lighting hobbyist'],
  ['role_installer', 'Professional installer'],
  ['role_owner', 'Installation business owner'],
  ['role_production', 'Entertainment / production'],
  ['role_exploring', 'Just exploring'],
] as const;
export type Role = typeof roles[number][0];

// Finite counter names, not dates or an open-ended event property. An outcome
// on day D with offset N belongs to the starters counted on day D - N.
const windows = {
  design_active: [1, 30],
  installer_active: [1, 30],
  reached_design: [0, 7],
  reached_export: [0, 7],
  installer_return: [1, 7],
  second_job: [0, 60],
  third_job: [0, 90],
  job_pricing: [0, 60],
  job_proposal: [0, 60],
  repeat_proposal: [0, 60],
} as const;

export type Metric = keyof typeof windows;
type DayEvent = `${Metric}_d${number}`;

export function dayEvent(metric: Metric, days: number): DayEvent | undefined {
  const [min, max] = windows[metric];
  if (Number.isInteger(days) && days >= min && days <= max) return `${metric}_d${days}`;
}

export const dayEvents = new Map<DayEvent, { metric: Metric; days: number }>();
for (const metric of Object.keys(windows) as Metric[]) {
  const [min, max] = windows[metric];
  for (let days = min; days <= max; days++) dayEvents.set(`${metric}_d${days}`, { metric, days });
}

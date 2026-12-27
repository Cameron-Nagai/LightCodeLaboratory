import type { ProjectPlan } from '../engine';
import type { ValidationIssue } from '../types/models';

export const disclaimer = 'Estimates for planning only. Verify against manufacturer datasheets and local electrical code before installation.';

export interface Draft {
  notice: string;
  errors: ValidationIssue[];
}

/** Present while a design has errors. The notice never includes project details. */
export function designDraft(plan: ProjectPlan): Draft | undefined {
  const errors = plan.validationIssues.filter(issue => issue.severity === 'error');
  return errors.length ? {
    errors, notice: `DRAFT - NOT FOR INSTALLATION. ${errors.length} unresolved design ${errors.length === 1 ? 'error' : 'errors'}.`,
  } : undefined;
}

export const draftNotice = (plan: ProjectPlan) => designDraft(plan)?.notice;

export function exportNotice(plan: ProjectPlan): string {
  return [draftNotice(plan), disclaimer].filter(Boolean).join(' ');
}

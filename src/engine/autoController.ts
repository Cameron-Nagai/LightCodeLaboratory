import type { AutoControllerPortMode, Project, Run } from '../types/models';

/**
 * Resolves the effective preferred controller library product id constraining
 * automatic port assignment for a chain root, or undefined when unconstrained.
 * Always undefined when automatic controller assignment is off.
 */
export function preferredControllerId(project: Project, root: Run): string | undefined {
  const a = project.assumptions;
  if (a.autoControllerEnabled === false) return undefined;
  if (a.autoControllerScope === 'global') return a.preferredControllerId;
  if (a.autoControllerScope === 'perRun') return root.preferredControllerId;
  return undefined;
}

export function autoControllerEnabled(project: Project): boolean {
  return project.assumptions.autoControllerEnabled !== false;
}

export function autoControllerScope(project: Project): 'auto' | 'global' | 'perRun' {
  return project.assumptions.autoControllerScope ?? 'auto';
}

export function autoControllerPortMode(project: Project): AutoControllerPortMode {
  return project.assumptions.autoControllerPortMode ?? 'daisyChain';
}

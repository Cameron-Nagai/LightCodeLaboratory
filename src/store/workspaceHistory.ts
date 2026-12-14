import type { Project } from '../types/models';
import type { AppState } from './useAppStore';

export type WorkspaceEdit = Pick<AppState, 'projects' | 'libraries' | 'theme' | 'unitSystem' | 'activeProjectId'>;
type DiagramPoint = { x: number; y: number };
export type DiagramDropCorrections = Record<string, { expected: DiagramPoint; position: DiagramPoint }>;

export function editSnapshot({ projects, libraries, theme, unitSystem, activeProjectId }: WorkspaceEdit): WorkspaceEdit {
  return { projects, libraries, theme, unitSystem, activeProjectId };
}

export function sameWorkspaceValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => sameWorkspaceValue(value, b[i]));
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => sameWorkspaceValue(left[key], right[key]));
}

export function workspaceEdited(before: WorkspaceEdit, after: WorkspaceEdit): boolean {
  return before.theme !== after.theme || before.unitSystem !== after.unitSystem
    || !sameWorkspaceValue(before.projects, after.projects) || !sameWorkspaceValue(before.libraries, after.libraries);
}

export function correctDroppedPositions(projects: Project[], projectId: string, corrections: DiagramDropCorrections): Project[] {
  const project = projects.find((candidate) => candidate.id === projectId);
  if (!project?.diagramPositions) return projects;
  const positions = project.diagramPositions;
  // Only replace the exact estimate we saved, never a later user-placed position.
  const matching = Object.entries(corrections).filter(([id, { expected }]) => positions[id] === expected);
  if (!matching.length) return projects;
  const diagramPositions = { ...positions };
  for (const [id, { position }] of matching) diagramPositions[id] = position;
  return projects.map((candidate) => candidate === project ? { ...project, diagramPositions } : candidate);
}

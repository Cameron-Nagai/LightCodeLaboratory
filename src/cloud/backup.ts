import { z } from 'zod';
import type { Libraries, Project } from '../types/models';
import { workspaceSchema, type Workspace } from './schema';

export const WORKSPACE_BACKUP_FORMAT = 'lightcode-workspace';
export const MAX_WORKSPACE_BACKUP_WORKSPACE_BYTES = 1_500_000;
export const MAX_WORKSPACE_BACKUP_FILE_BYTES = 1_600_000;

export class WorkspaceBackupError extends Error {}

export const workspaceBackupSchema = z.object({
  format: z.literal(WORKSPACE_BACKUP_FORMAT),
  version: z.literal(1),
  createdAt: z.string().datetime({ offset: true }),
  workspace: workspaceSchema,
}).strict();

export interface WorkspaceBackup {
  format: typeof WORKSPACE_BACKUP_FORMAT;
  version: 1;
  createdAt: string;
  workspace: Workspace;
}

function assertNoMissingKeys(raw: unknown, parsed: unknown, path: string): void {
  if (raw === undefined) return;
  if (Array.isArray(raw)) {
    if (!Array.isArray(parsed)) return;
    for (const [index, child] of Object.entries(raw)) {
      if (child === undefined) continue;
      const parsedChild = parsed[Number(index)];
      if (parsedChild === undefined) throw new WorkspaceBackupError(`Unsupported field at ${path}${index}`);
      assertNoMissingKeys(child, parsedChild, `${path}${index}.`);
    }
    return;
  }
  if (typeof raw !== 'object' || raw === null) return;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
  const parsedObject = parsed as Record<string, unknown>;
  for (const [key, child] of Object.entries(raw as Record<string, unknown>)) {
    if (child === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(parsedObject, key) || parsedObject[key] === undefined) {
      throw new WorkspaceBackupError(`Unsupported field at ${path}${key}`);
    }
    assertNoMissingKeys(child, parsedObject[key], `${path}${key}.`);
  }
}

/** Drops the removed affiliateTag field from legacy backups before strict validation. */
function stripLegacyFields(workspace: unknown): void {
  if (typeof workspace !== 'object' || workspace === null || !Array.isArray((workspace as { projects?: unknown }).projects)) return;
  for (const project of (workspace as { projects: unknown[] }).projects) {
    if (typeof project === 'object' && project !== null && 'affiliateTag' in project) {
      delete (project as Record<string, unknown>).affiliateTag;
    }
  }
}

function assertNoIdentityFields(workspace: unknown): void {
  if (typeof workspace !== 'object' || workspace === null || !Array.isArray((workspace as { projects?: unknown }).projects)) return;
  for (const project of (workspace as { projects: unknown[] }).projects) {
    if (typeof project === 'object' && project !== null && ('userId' in project || 'orgId' in project)) {
      throw new WorkspaceBackupError('Workspace backup must not contain account or organization identifiers');
    }
  }
}

function portableWorkspace(workspace: Workspace): Workspace {
  return {
    ...workspace,
    projects: workspace.projects.map((project) => {
      const copy: Project = { ...project };
      delete copy.userId;
      delete copy.orgId;
      delete (copy as unknown as Record<string, unknown>).affiliateTag;
      return copy;
    }),
  };
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function workspaceByteLength(workspace: Workspace): number {
  return byteLength(JSON.stringify(workspace));
}

export function createWorkspaceBackup(workspace: Workspace, createdAt = new Date().toISOString()): WorkspaceBackup {
  const portable = portableWorkspace(workspace);
  let validated: Workspace;
  try {
    validated = workspaceSchema.parse(portable) as Workspace;
  } catch {
    throw new WorkspaceBackupError('Workspace backup failed validation');
  }
  assertNoMissingKeys(portable, validated, 'workspace.');
  validateWorkspaceReferences(validated);
  return {
    format: WORKSPACE_BACKUP_FORMAT,
    version: 1,
    createdAt,
    workspace: validated,
  };
}

export function serializeWorkspaceBackup(workspace: Workspace, createdAt?: string): string {
  return JSON.stringify(createWorkspaceBackup(workspace, createdAt));
}

function validateWorkspaceReferences(workspace: Workspace): void {
  const ids = new Set<string>();
  for (const project of workspace.projects) {
    if (project.schemaVersion !== 1) throw new WorkspaceBackupError(`Project "${project.name || project.id}" uses unsupported schema version`);
    if (ids.has(project.id)) throw new WorkspaceBackupError('Workspace contains duplicate project ids');
    ids.add(project.id);
  }
  if (workspace.activeProjectId !== undefined && !ids.has(workspace.activeProjectId)) {
    throw new WorkspaceBackupError('Workspace active project reference is invalid');
  }
}

export function parseWorkspaceBackup(text: string): Workspace {
  if (byteLength(text) > MAX_WORKSPACE_BACKUP_FILE_BYTES) throw new WorkspaceBackupError('Workspace backup file exceeds 1.6 MB');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new WorkspaceBackupError('Workspace backup is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || !('workspace' in raw)) throw new WorkspaceBackupError('Workspace backup is malformed');
  stripLegacyFields((raw as { workspace: unknown }).workspace);
  assertNoIdentityFields((raw as { workspace: unknown }).workspace);
  let parsed: z.infer<typeof workspaceBackupSchema>;
  try {
    parsed = workspaceBackupSchema.parse(raw);
  } catch {
    throw new WorkspaceBackupError('Workspace backup failed validation');
  }
  assertNoMissingKeys((raw as { workspace: unknown }).workspace, parsed.workspace, 'workspace.');
  validateWorkspaceReferences(parsed.workspace);
  if (workspaceByteLength(parsed.workspace) > MAX_WORKSPACE_BACKUP_WORKSPACE_BYTES) {
    throw new WorkspaceBackupError('Workspace exceeds the 1.5 MB cloud workspace limit');
  }
  return parsed.workspace;
}

export function projectRecoveryBackup(project: Project, libraries: Libraries, unitSystem: Workspace['unitSystem']): string {
  if (project.schemaVersion !== 1) throw new WorkspaceBackupError(`Project "${project.name || project.id}" uses unsupported schema version`);
  const portableProject: Project = { ...project };
  delete portableProject.userId;
  delete portableProject.orgId;
  return JSON.stringify({
    ...portableProject,
    backup: {
      version: 1,
      unitSystem,
      libraries,
    },
  }, null, 2);
}

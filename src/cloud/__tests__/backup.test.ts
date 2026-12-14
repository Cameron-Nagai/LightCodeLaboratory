import { describe, expect, it } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { memoryRepository } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { testLibraries, testProject } from '../../engine/__tests__/helpers';
import { createAppStore } from '../../store/useAppStore';
import {
  createWorkspaceBackup,
  MAX_WORKSPACE_BACKUP_FILE_BYTES,
  parseWorkspaceBackup,
  projectRecoveryBackup,
  serializeWorkspaceBackup,
  workspaceByteLength,
} from '../backup';
import { workspaceSchema, type Workspace } from '../schema';
import { workspaceRestoreBlocked } from '../WorkspaceBackups';

function multiProjectWorkspace(): Workspace {
  return {
    projects: [
      testProject(),
      testProject({ id: 'project-2', name: 'Second Project', runs: [] }),
    ],
    libraries: testLibraries(),
    theme: 'light',
    unitSystem: 'metric',
    activeProjectId: 'project-2',
  };
}

describe('workspace backup format', () => {
  it('round trips multiple projects, shared libraries, and preferences', () => {
    const original = workspaceSchema.parse(multiProjectWorkspace());
    const text = serializeWorkspaceBackup(original, '2026-01-02T03:04:05.000Z');
    const parsed = parseWorkspaceBackup(text);
    expect(parsed).toEqual(original);
    expect(parsed.projects).toHaveLength(2);
    expect(parsed.libraries.leds.length).toBeGreaterThan(0);
    expect(parsed.theme).toBe('light');
    expect(parsed.unitSystem).toBe('metric');
  });

  it('round trips the real seed libraries and example project with optional fields', () => {
    const example = createExampleProject();
    example.runs[0].injectionModeOverride = 'manual';
    example.runs[0].manualInjectionPositionsMeters = [2.4384, 9.144];
    const original = workspaceSchema.parse({
      projects: [example],
      libraries: createSeedLibraries(),
      theme: 'dark',
      unitSystem: 'imperial',
      activeProjectId: example.id,
    });
    const parsed = parseWorkspaceBackup(serializeWorkspaceBackup(original, '2026-01-02T03:04:05.000Z'));
    expect(parsed).toEqual(original);
    expect(parsed.projects[0].runs.length).toBeGreaterThan(0);
    expect(parsed.libraries.powerSupplies.length).toBeGreaterThan(0);
  });

  it('uses a versioned portable envelope without provider identity', () => {
    const backup = createWorkspaceBackup(multiProjectWorkspace(), '2026-01-02T03:04:05.000Z');
    expect(backup.format).toBe('lightcode-workspace');
    expect(backup.version).toBe(1);
    expect(Object.keys(backup).sort()).toEqual(['createdAt', 'format', 'version', 'workspace']);
    expect(JSON.stringify(backup)).not.toContain('clerk');
    expect(JSON.stringify(backup)).not.toContain('token');
  });

  it('strips legacy ownership metadata only when generating an export', () => {
    const workspace = multiProjectWorkspace();
    workspace.projects[0] = { ...workspace.projects[0], userId: 'legacy-user', orgId: 'legacy-org' };
    const exported = serializeWorkspaceBackup(workspace, '2026-01-02T03:04:05.000Z');
    expect(exported).not.toContain('legacy-user');
    expect(exported).not.toContain('legacy-org');
    const parsed = parseWorkspaceBackup(exported);
    expect(parsed.projects[0].userId).toBeUndefined();
    expect(parsed.projects[0].orgId).toBeUndefined();
  });

  it('strips the removed affiliate tag from legacy exports and backup files', () => {
    const workspace = multiProjectWorkspace();
    workspace.projects[0] = { ...workspace.projects[0], affiliateTag: 'ref=legacy' } as typeof workspace.projects[0];
    const exported = serializeWorkspaceBackup(workspace, '2026-01-02T03:04:05.000Z');
    expect(exported).not.toContain('affiliateTag');
    const parsed = parseWorkspaceBackup(exported);
    expect('affiliateTag' in parsed.projects[0]).toBe(false);

    const legacyFile = JSON.parse(serializeWorkspaceBackup(multiProjectWorkspace(), '2026-01-02T03:04:05.000Z')) as { workspace: { projects: Record<string, unknown>[] } };
    legacyFile.workspace.projects[0].affiliateTag = 'ref=legacy';
    const restored = parseWorkspaceBackup(JSON.stringify(legacyFile));
    expect('affiliateTag' in restored.projects[0]).toBe(false);
  });

  it('rejects corrupted and malformed files without returning partial state', () => {
    expect(() => parseWorkspaceBackup('not json')).toThrow('not valid JSON');
    expect(() => parseWorkspaceBackup('{"format":"lightcode-workspace"}')).toThrow('malformed');
    const backup = JSON.parse(serializeWorkspaceBackup(multiProjectWorkspace(), '2026-01-02T03:04:05.000Z')) as { version: number };
    backup.version = 2;
    expect(() => parseWorkspaceBackup(JSON.stringify(backup))).toThrow('failed validation');
  });

  it('rejects unsupported project schema versions, unknown fields, and account identifiers', () => {
    const workspace = multiProjectWorkspace();
    const backup = JSON.parse(serializeWorkspaceBackup(workspace, '2026-01-02T03:04:05.000Z')) as { workspace: { projects: Record<string, unknown>[] } };
    backup.workspace.projects[0].schemaVersion = 2;
    expect(() => parseWorkspaceBackup(JSON.stringify(backup))).toThrow('unsupported schema version');
    backup.workspace.projects[0].schemaVersion = 1;
    backup.workspace.projects[0].unexpectedFutureField = true;
    expect(() => parseWorkspaceBackup(JSON.stringify(backup))).toThrow('Unsupported field');
    delete backup.workspace.projects[0].unexpectedFutureField;
    (backup.workspace.projects[0].controllers as Record<string, unknown>[])[0].unexpectedNestedField = true;
    expect(() => parseWorkspaceBackup(JSON.stringify(backup))).toThrow('Unsupported field');
    delete (backup.workspace.projects[0].controllers as Record<string, unknown>[])[0].unexpectedNestedField;
    backup.workspace.projects[0].userId = 'user-provider-owned';
    expect(() => parseWorkspaceBackup(JSON.stringify(backup))).toThrow('must not contain account');
  });

  it('rejects duplicate project ids and invalid active project references', () => {
    const duplicate = multiProjectWorkspace();
    duplicate.projects[1] = { ...duplicate.projects[1], id: 'project-1' };
    expect(() => parseWorkspaceBackup(serializeWorkspaceBackup(duplicate, '2026-01-02T03:04:05.000Z'))).toThrow('duplicate project ids');
    const invalidReference = { ...multiProjectWorkspace(), activeProjectId: 'missing-project' };
    expect(() => parseWorkspaceBackup(serializeWorkspaceBackup(invalidReference, '2026-01-02T03:04:05.000Z'))).toThrow('active project reference');
  });

  it('rejects oversized files and oversized workspaces', () => {
    expect(() => parseWorkspaceBackup(' '.repeat(MAX_WORKSPACE_BACKUP_FILE_BYTES + 1))).toThrow('exceeds 1.6 MB');
    const large = multiProjectWorkspace();
    large.projects[0] = { ...large.projects[0], siteNotes: 'x'.repeat(1_500_001) };
    expect(workspaceByteLength(large)).toBeGreaterThan(1_500_000);
    expect(() => parseWorkspaceBackup(serializeWorkspaceBackup(large, '2026-01-02T03:04:05.000Z'))).toThrow('1.5 MB');
  });
});

describe('workspace restore and project recovery', () => {
  it('blocks restore while dirty, saving, conflicted, or stale', () => {
    const saved = { phase: 'saved' as const, dirty: false, conflict: false };
    expect(workspaceRestoreBlocked(saved, 'same', 'same')).toBeUndefined();
    expect(workspaceRestoreBlocked({ ...saved, dirty: true }, 'same', 'same')).toContain('current edits');
    expect(workspaceRestoreBlocked({ ...saved, phase: 'saving' }, 'same', 'same')).toContain('current save');
    expect(workspaceRestoreBlocked({ ...saved, conflict: true }, 'same', 'same')).toContain('conflict');
    expect(workspaceRestoreBlocked(saved, 'changed', 'previewed')).toContain('changed after this preview');
  });

  it('recovers one project through importProjectJson with full library backup', () => {
    const currentLibraries = testLibraries();
    const store = createAppStore(memoryRepository({
      projects: [],
      libraries: currentLibraries,
      prefs: { theme: 'dark', unitSystem: 'imperial' },
    }));
    const recoveredProject = testProject({ id: 'recovered-project', name: 'Recovered Project' });
    const backupLibraries = testLibraries();
    const json = projectRecoveryBackup({ ...recoveredProject, userId: 'provider-user', orgId: 'provider-org' }, backupLibraries, 'metric');
    expect(json).not.toContain('provider-user');
    expect(json).not.toContain('provider-org');
    const result = store.getState().importProjectJson(json, true);
    expect(result.success).toBe(true);
    expect(store.getState().projects.map((project) => project.id)).toEqual(['recovered-project']);
    expect(store.getState().activeProjectId).toBe('recovered-project');
    expect(store.getState().libraries.leds).toHaveLength(backupLibraries.leds.length);
    expect(store.getState().unitSystem).toBe('metric');
  });

  it('rejects project recovery for unsupported schema versions instead of forcing them', () => {
    expect(() => projectRecoveryBackup(testProject({ schemaVersion: 2 }), testLibraries(), 'imperial')).toThrow('unsupported schema version');
  });

  it('project-only recovery returns explicit confirmation instead of automatically replacing differences', () => {
    const existing = testProject();
    const store = createAppStore(memoryRepository({
      projects: [existing],
      libraries: testLibraries(),
      prefs: { theme: 'dark', unitSystem: 'imperial' },
    }));
    const replacement = testProject({ name: 'Recovered replacement' });
    const first = store.getState().importProjectJson(projectRecoveryBackup(replacement, testLibraries(), 'imperial'));
    expect(first.success).toBe(false);
    expect(first.confirmation).toContain('Replace the local project');
    expect(store.getState().projects[0].name).toBe('Test Project');
    const confirmed = store.getState().importProjectJson(projectRecoveryBackup(replacement, testLibraries(), 'imperial'), true);
    expect(confirmed.success).toBe(true);
    expect(store.getState().projects[0].name).toBe('Recovered replacement');
  });
});

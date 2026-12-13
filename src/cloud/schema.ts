import { z } from 'zod';
import type { Libraries, Project, UnitSystem } from '../types/models';
import { librariesSchema, projectSchema } from '../types/schemas';

export interface Workspace {
  projects: Project[];
  libraries: Libraries;
  theme: 'light' | 'dark';
  unitSystem: UnitSystem;
  activeProjectId?: string;
}

export const workspaceSchema = z.object({
  projects: z.array(projectSchema),
  libraries: librariesSchema,
  theme: z.enum(['light', 'dark']),
  unitSystem: z.enum(['imperial', 'metric']),
  activeProjectId: z.string().optional(),
}).strict();

export const saveSchema = z.object({
  revision: z.number().int().nonnegative().safe(),
  workspace: workspaceSchema,
}).strict();

export interface WorkspaceReadResponse {
  revision: number;
  workspace: Workspace | null;
}

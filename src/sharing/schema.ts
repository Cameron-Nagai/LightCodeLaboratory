import { z } from 'zod';

export const maxImageBytes = 1_500_000;
export const maxLinks = 10;
export const diagramView = z.enum(['editor', 'schematic']);
export const diagramToken = z.string().uuid();
export const diagramLink = z.object({
  id: diagramToken,
  projectId: z.string().min(1).max(256),
  view: diagramView,
  createdAt: z.string().datetime(),
}).strict();

export type DiagramView = z.infer<typeof diagramView>;
export type DiagramLink = z.infer<typeof diagramLink>;

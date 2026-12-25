import { z } from 'zod';

// Only these counters may leave the browser. Never accept arbitrary event properties.
export const usageSchema = z.object({
  event: z.enum([
    'landing_viewed', 'guest_selected', 'signup_selected', 'signin_selected',
    'design_selected', 'example_selected', 'project_created_from_example',
    'workspace_opened', 'returning_browser', 'project_created', 'example_loaded',
    'project_imported', 'project_duplicated', 'second_project_created', 'strip_added',
    'data_viewed', 'power_viewed', 'controllers_viewed', 'diagram_viewed',
    'diagram_hardware_added', 'schematic_viewed', 'bom_viewed',
    'plan_exported', 'diagram_exported', 'bom_exported', 'proposal_exported',
    'installer_pdf_exported', 'patch_exported', 'backup_exported',
    'cloud_saved', 'first_cloud_save', 'share_opened', 'image_shared',
    'link_created', 'link_revoked', 'shared_diagram_viewed', 'shared_planner_selected',
  ]),
  mode: z.enum(['public', 'guest', 'account']),
  screen: z.enum(['compact', 'wide']),
}).strict();

export type Usage = z.infer<typeof usageSchema>;
export type RecordUsage = (event: Usage['event']) => void;

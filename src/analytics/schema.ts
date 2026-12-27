import { z } from 'zod';
import { dayEvents, roles } from './milestones';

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
    'design_started', 'first_strip', 'first_controller', 'first_psu', 'first_cable',
    'first_design', 'first_clean_design', 'first_deliverable', 'design_reopened',
    'design_under_15m', 'design_under_hour', 'design_later',
    'export_under_15m', 'export_under_hour', 'export_later',
    'labor_hours_changed', 'labor_rate_changed', 'markup_changed', 'tax_changed',
    'deposit_changed', 'bom_price_changed', 'supplier_link_changed', 'catalog_price_changed',
    'multi_project_save', 'customer_design', 'first_customer_design', 'template_job', 'customer_proposal',
    ...roles.map(([event]) => event), ...dayEvents.keys(),
  ]),
  mode: z.enum(['public', 'guest', 'account']),
  screen: z.enum(['compact', 'wide']),
}).strict();

export type Usage = z.infer<typeof usageSchema>;
export type RecordUsage = (event: Usage['event']) => void;

import type { ExportQuality } from './diagramExport';

export const templates = {
  studio: {
    label: 'Studio', description: 'Deep ink and teal with a bold masthead.',
    ink: '#102B3C', accent: '#006E68', muted: '#496171', rule: '#D5E3E7', wash: '#E9F6F4',
  },
  folio: {
    label: 'Folio', description: 'Warm copper rules and editorial serif headings.',
    ink: '#302B27', accent: '#99502B', muted: '#6B5D51', rule: '#E7DBCD', wash: '#FAF3E9',
  },
  mono: {
    label: 'Mono', description: 'High contrast, minimal ink and technical detailing.',
    ink: '#181A1D', accent: '#282E34', muted: '#525960', rule: '#CFD3D7', wash: '#F2F4F5',
  },
};

export type Template = keyof typeof templates;
export interface ExportOptions {
  template: Template;
  quality: ExportQuality;
  original: boolean;
}

export const documentTitles = {
  proposal: 'Customer Proposal',
  estimate: 'Internal Estimate',
  installation: 'Installation Package',
};

export type DocumentKind = keyof typeof documentTitles;

export const defaultScope = 'Supply, installation and setup of the planned LED lighting system, including controls, power equipment and wiring.';

export function fileBase(name: string) {
  return name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'led-project';
}

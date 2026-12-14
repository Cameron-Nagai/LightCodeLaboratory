import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { FalconF16v4Settings } from '../controllers/FalconF16v4Settings';
import { createSeedLibraries } from '../../data/seedLibraries';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import type { Project, ProjectController } from '../../types/models';

const libraries = createSeedLibraries();
const F16V4 = 'ctrl-falcon-f16v4';
const F16V5 = 'ctrl-falcon-f16v5';

function controller(controllerLibraryId: string, mode?: ProjectController['f16v4BoardMode']): ProjectController {
  return {
    id: 'ctrl-1', controllerLibraryId, label: 'Falcon', protocol: 'E1.31',
    ipAddress: '', startUniverse: 0, f16v4BoardMode: mode as never,
  };
}

function projectWith(controllers: ProjectController[]): Project {
  return {
    id: 'p1', schemaVersion: 1, name: 'P', client: '', siteNotes: '', mainsVoltage: 120, breakerRatingAmps: 15,
    currency: 'USD', markupPercent: 0, laborHours: 0, laborRate: 0, taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers, psus: [], distros: [], runs: [], bomOverrides: {}, customBomLines: [],
    createdAt: '', updatedAt: '',
  };
}

function render(ctrl: ProjectController): string {
  return renderToString(createElement(FalconF16v4Settings, { project: projectWith([ctrl]), libraries, controller: ctrl })).replace(/<!-- -->/g, '');
}

describe('FalconF16v4Settings', () => {
  it('renders all ten documented modes with firmware and pixel-cap facts for mode 8', () => {
    const html = render(controller(F16V4, 8));
    expect(html).toContain('data-testid="f16v4-settings"');
    expect(html.match(/<option/g)).toHaveLength(10);
    expect(html).toContain('0: 16 local only');
    expect(html).toContain('9: 16 local + 8 chains');
    expect(html).toContain('48 firmware ports');
    expect(html).toContain('704 px/port');
    // Mode 8 has a local expansion and mirrored onboard receivers: both warnings show.
    expect(html).toContain('separate DC feed');
    expect(html).toContain('mirror ports 33–40');
    expect(html).toContain('not independent outputs');
    expect(html).toContain('Falcon Status');
  });

  it('omits the expansion warnings for the onboard-only default mode', () => {
    const html = render(controller(F16V4, 1));
    expect(html).toContain('24 firmware ports');
    expect(html).toContain('1024 px/port');
    expect(html).not.toContain('separate DC feed');
    expect(html).not.toContain('mirror ports');
  });

  it('renders nothing for non-F16v4 controllers', () => {
    expect(render(controller(F16V5))).toBe('');
  });
});

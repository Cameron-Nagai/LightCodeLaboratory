import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { ReceiverSettings } from '../controllers/ReceiverSettings';
import { createSeedLibraries } from '../../data/seedLibraries';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import type { Project, ProjectController } from '../../types/models';

const libraries = createSeedLibraries();
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const T16X = 'ctrl-advatek-pixlite-t16x-s-mk3';
const R1F = 'rcvr-advatek-pixlite-r1f-s';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';

function sender(controllerLibraryId: string, overrides: Partial<ProjectController> = {}): ProjectController {
  return {
    id: 'ctrl-1', controllerLibraryId, label: 'Sender', protocol: 'Art-Net',
    ipAddress: '', startUniverse: 0, ...overrides,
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

function render(controller: ProjectController, receiverId?: string): string {
  const project = projectWith([controller]);
  // strip SSR text-node separators so text assertions see contiguous strings
  return renderToString(createElement(ReceiverSettings, { project, libraries, controller, receiverId })).replace(/<!-- -->/g, '');
}

describe('ReceiverSettings model options', () => {
  it('T8 normal mode lists the union of both modes with mode/limit annotations and no duplicates', () => {
    const html = render(sender(T8, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }],
    }));
    // union: normal [R2F, R1F] + expanded [R4D], deduped
    expect(html).toContain('R2F-S');
    expect(html).toContain('R1F-S');
    expect(html).toContain('R4D-S');
    // expanded-only model annotated
    expect(html).toMatch(/R4D-S Receiver \(requires Expanded Mode\)/);
    // limited pinout annotation on the T8 R1F pairing
    expect(html).toMatch(/R1F-S Receiver \(limited, data-only\)/);
    // each model appears exactly once as an option (no duplicates)
    expect(html.match(/<option[^>]*>R4D-S Receiver/g)).toHaveLength(1);
    expect(html.match(/<option[^>]*>R1F-S Receiver/g)).toHaveLength(1);
    // concise per-sender guidance, not the stale boilerplate
    expect(html).toContain('Normal Mode:');
    expect(html).toContain('Expanded Mode:');
    expect(html).not.toContain('e.g. T8-S R2F-S ↔ R4D-S');
  });

  it('T16X expanded lists R1F-S unannotated and R2F-S without a mode requirement', () => {
    const html = render(sender(T16X, {
      expandedMode: true,
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R1F, senderPort: 1 }],
    }));
    // R1F-S is valid in both modes on the T16X: no mode annotation
    expect(html).not.toMatch(/R1F-S Receiver \(requires/);
    // R2F-S is expanded-only on the T16X and annotated accordingly
    expect(html).toMatch(/R2F-S Receiver \(requires Expanded Mode\)/);
    // expanded R1F-S shares one connector across both data-only runs
    expect(html).toContain('10 A total, not per run');
  });

  it('does not show the shared-connector warning for R2F-S boards or normal mode', () => {
    const r2f = render(sender(T16X, {
      expandedMode: true,
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }],
    }));
    expect(r2f).not.toContain('10 A total, not per run');
    const normalR1f = render(sender(T16X, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R1F, senderPort: 1 }],
    }));
    expect(normalR1f).not.toContain('10 A total, not per run');
  });

  it('wrong-mode board in the union shows explicit warning and a mode-switch button without duplicate options', () => {
    const html = render(sender(T8, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R4D, senderPort: 1 }],
    }));
    // R4D-S appears once (the union option), not duplicated as a separate incompatible entry
    expect(html.match(/<option[^>]*>R4D-S Receiver/g)).toHaveLength(1);
    expect(html).not.toContain('(incompatible)');
    // explicit warning + switch button
    expect(html).toContain('requires Expanded Mode');
    expect(html).toContain('it cannot drive outputs while the sender is in Normal Mode');
    expect(html).toContain('Switch sender to Expanded Mode');
  });

  it('T8 R1F-S board shows the inline limited pinout warning, in the board list and single-board inspector', () => {
    const controller = sender(T8, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R1F, senderPort: 1 }],
    });
    for (const html of [render(controller), render(controller, 'b1')]) {
      expect(html).toContain('Limited pinout: 2 data-only outputs, no clock');
      expect(html).toContain('sender Expanded Mode OFF');
      expect(html).toContain('data-only');
    }
    // capacity reflects the limited pinout: 2 outputs at full pixel capacity
    const html = render(controller);
    expect(html).toContain('2 outputs');
    expect(html).toContain('1020 px/output');
  });

  it('shows the RJ45 differential pair wiring for pair-defined senders', () => {
    const html = render(sender(T8, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }],
    }));
    expect(html).toContain('4 differential pairs');
    expect(html).toContain('8/8 pins active per RJ45');
    const html16 = render(sender(T16X, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R1F, senderPort: 1 }],
    }));
    expect(html16).toContain('2 differential pairs');
    expect(html16).toContain('4/8 pins active per RJ45');
  });

  it('expanded-mode boards show the data-only indication', () => {
    const html = render(sender(T8, {
      expandedMode: true,
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R4D, senderPort: 1 }],
    }));
    expect(html).toContain('4 outputs');
    expect(html).toContain('510 px/output');
    expect(html).toContain('data-only');
    expect(html).not.toContain('Limited pinout');
  });

  it('truly incompatible model (outside the union) still shows the incompatible option', () => {
    const html = render(sender(T16X, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R4D, senderPort: 1 }],
    }));
    expect(html).toContain('(incompatible)');
  });
});

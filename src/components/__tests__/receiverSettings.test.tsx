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
  it.each([
    [T8, false, [R2F, R1F]],
    [T8, true, [R4D, R2F]],
    [T16X, false, [R1F]],
    [T16X, true, [R1F, R2F]],
  ] as const)('offers only active models on %s (expanded: %s) in the planner and diagram inspector', (model, expandedMode, allowed) => {
    const controller = sender(model, {
      expandedMode, receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: allowed[0], senderPort: 1 }],
    });
    for (const html of [render(controller), render(controller, 'b1')]) {
      const options = html.match(/<select aria-label="Model for Receiver 1"[^>]*>(.*?)<\/select>/)?.[1] ?? '';
      expect([...options.matchAll(/<option value="([^"]*)"/g)].map(m => m[1])).toEqual(allowed);
    }
  });

  it('distinguishes the T8-S limited wiring from switching the whole sender to expanded mode', () => {
    const html = render(sender(T8, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }],
    }));
    expect(html).toContain('R1F-S Receiver (partial, data-only, Expanded Mode OFF)');
    expect(html).toContain('Normal Mode: R2F-S Receiver');
    expect(html).toContain('Expanded Mode: R4D-S Receiver, R2F-S Receiver (partial, data-only, R4D-S recommended)');
  });

  it('T16X expanded supports both receivers fully and shares the R1F-S connector', () => {
    const html = render(sender(T16X, {
      expandedMode: true,
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R1F, senderPort: 1 }],
    }));
    expect(html).not.toContain('partial');
    expect(html).toContain('2 data runs');
    expect(html).toContain('510 RGB or 384 RGBW');
    expect(html).toContain('10 A total, not per strip');
  });

  it('does not show the shared-connector warning for R2F-S boards or normal mode', () => {
    const r2f = render(sender(T16X, {
      expandedMode: true,
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }],
    }));
    expect(r2f).not.toContain('10 A total, not per strip');
    const normalR1f = render(sender(T16X, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R1F, senderPort: 1 }],
    }));
    expect(normalR1f).toContain('1 data run');
    expect(normalR1f).toContain('1020 RGB or 768 RGBW');
    expect(normalR1f).toContain('data + clock');
    expect(normalR1f).not.toContain('10 A total, not per strip');
  });

  it('labels wrong-mode jacks for hardware review rather than pretending they can connect immediately', () => {
    const html = render(sender(T8, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R4D, senderPort: 1 }],
    }));
    expect(html).toMatch(/<option[^>]*disabled[^>]*>R4D-S Receiver \(requires Expanded Mode\)/);
    expect(html.match(/RJ45 \d+ \(review hardware\)/g)).toHaveLength(8);
    expect(html).toContain('it cannot drive outputs while the sender is in Normal Mode');
    expect(html).toContain('Switch sender to Expanded Mode');
  });

  it('offers Normal Mode on free R1F-S jacks only when the other T8-S receivers allow it', () => {
    const other = { id: 'b2', label: 'Other', receiverProductId: R2F, senderPort: 2 };
    const controller = sender(T8, { expandedMode: true, receivers: [
      { id: 'b1', label: 'Porch', receiverProductId: R1F }, other,
    ] });
    const html = render(controller, 'b1');
    expect(html).toContain('RJ45 1 (Normal Mode)');
    expect(html).toMatch(/<option[^>]*disabled[^>]*>RJ45 2 \(in use\)/);
    other.receiverProductId = R4D;
    const blocked = render(controller, 'b1');
    expect(blocked.match(/RJ45 \d+ \(review hardware\)/g)).toHaveLength(7);
    expect(blocked).toMatch(/<option[^>]*disabled[^>]*>RJ45 2 \(in use\)/);
    expect(blocked).not.toContain('RJ45 1 (Normal Mode)');
  });

  it('T8 R1F-S board shows the inline limited pinout warning, in the board list and single-board inspector', () => {
    const controller = sender(T8, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R1F, senderPort: 1 }],
    });
    for (const html of [render(controller), render(controller, 'b1')]) {
      expect(html).toContain('Partial support: use the expanded wiring layout');
      expect(html).toContain('sender Expanded Mode OFF');
      expect(html).toContain('Both data-only strips share one connector: 10 A total, not per strip');
      expect(html).toContain('Advatek pairing guide');
      expect(html).toContain('2 data runs');
      expect(html).toContain('1020 RGB or 768 RGBW');
    }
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
    expect(html).toContain('4 data runs');
    expect(html).toContain('510 RGB or 384 RGBW');
    expect(html).toContain('data-only');
    expect(html).not.toContain('Partial support: use the expanded wiring layout');
  });

  it('marks a saved unsupported model as incompatible and offers no mode change', () => {
    const html = render(sender(T16X, {
      receivers: [{ id: 'b1', label: 'Receiver 1', receiverProductId: R4D, senderPort: 1 }],
    }));
    expect(html).toMatch(/<option[^>]*disabled[^>]*>R4D-S Receiver \(incompatible\)/);
    expect(html).not.toContain('Switch sender to');
    expect(html).toContain('Choose compatible hardware');
  });
});

describe('ReceiverSettings for Falcon chain senders', () => {
  const F16V5 = 'ctrl-falcon-f16v5';
  const SRX1 = 'rcvr-falcon-srx1-v5';
  const SRX2 = 'rcvr-falcon-srx2';
  const SRX4 = 'rcvr-falcon-srx4';

  it('groups boards by chain with slot usage headers', () => {
    const html = render(sender(F16V5, {
      receivers: [
        { id: 'b1', label: 'Alpha', receiverProductId: SRX2, senderPort: 1 },
        { id: 'b2', label: 'Beta', receiverProductId: SRX1, senderPort: 1 },
        { id: 'b3', label: 'Gamma', receiverProductId: SRX4, senderPort: 2 },
      ],
    }));
    expect(html).toContain('Chain 1');
    expect(html).toContain('Chain 2');
    expect(html).toContain('3/6 slots');
    expect(html).toContain('4/6 slots');
    expect(html).toContain('shares one port&#x27;s pixels');
  });

  it('labels the port picker as chains with per-chain slot annotations', () => {
    const html = render(sender(F16V5, {
      receivers: [{ id: 'b1', label: 'Alpha', receiverProductId: SRX2, senderPort: 1 }],
    }));
    expect(html).toContain('Chain (RJ45)');
    expect(html).toMatch(/Chain 1 \(0\/6 slots\)/);
    expect(html).toMatch(/Chain 2 \(0\/6 slots\)/);
  });

  it('disables chains that cannot fit the board being edited', () => {
    const html = render(sender(F16V5, {
      receivers: [
        { id: 'b1', label: 'Alpha', receiverProductId: SRX4, senderPort: 1 },
        { id: 'b2', label: 'Beta', receiverProductId: SRX4, senderPort: 2 },
      ],
    }));
    expect(html).toMatch(/Chain 2 \(4\/6 slots — needs 4\)/);
    expect(html).toMatch(/<option[^>]*disabled[^>]*>Chain 2/);
    // Alpha excludes its own slots, so its chain-1 option renders enabled and selected.
    expect(html).toContain('<option value="1" selected="">Chain 1 (0/6 slots)</option>');
  });

  it('shows reorder buttons only when a chain holds multiple boards', () => {
    const html = render(sender(F16V5, {
      receivers: [
        { id: 'b1', label: 'Alpha', receiverProductId: SRX1, senderPort: 1 },
        { id: 'b2', label: 'Beta', receiverProductId: SRX1, senderPort: 1 },
        { id: 'b3', label: 'Gamma', receiverProductId: SRX1, senderPort: 2 },
      ],
    }));
    expect(html).toContain('Move Alpha earlier in chain');
    expect(html).toContain('Move Beta later in chain');
    expect(html).not.toContain('Move Gamma earlier in chain');
  });

  it('annotates chain boards with slot cost, data-only operation, and the shared budget note', () => {
    const html = render(sender(F16V5, {
      receivers: [{ id: 'b1', label: 'Alpha', receiverProductId: SRX2, senderPort: 1 }],
    }));
    expect(html).toContain('2 chain slots');
    expect(html).toContain('data-only');
    expect(html).toContain('Shares the chain pixel budget');
    expect(html).toContain('terminate the last receiver only');
  });

  it('treats external receivers as optional on a hybrid', () => {
    const html = render(sender(F16V5));
    expect(html).toContain('Use the onboard pixel outputs');
    expect(html).not.toContain('cannot drive any pixel strips');
    expect(html).toContain('Add receiver');
  });

  it('summarises chains in the header instead of point-to-point RJ45 occupancy', () => {
    const html = render(sender(F16V5, {
      receivers: [{ id: 'b1', label: 'Alpha', receiverProductId: SRX1, senderPort: 1 }],
    }));
    expect(html).toContain('4 chains × 6 slots');
    expect(html).not.toContain('RJ45 connected');
  });
});

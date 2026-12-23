import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { ControllerOptions } from '../controllers/ControllerOptions';
import {
  confirmAndConvertControllerToReceiver, conversionHostFor, conversionHosts,
  defaultSenderForReceiver, isReceiverPick, longRangeSenders, receiverPickId, receiverPickValue,
  senderBoardCapacityFull, senderSupportsReceiver,
} from '../controllers/receiverPick';
import type { Project, ProjectController } from '../../types/models';

const libraries = createSeedLibraries();
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const T16X = 'ctrl-advatek-pixlite-t16x-s-mk3';
const DIG_QUAD = 'ctrl-quinled-dig-quad';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';
const R1F = 'rcvr-advatek-pixlite-r1f-s';

function controller(id: string, libraryId: string, receivers?: ProjectController['receivers']): ProjectController {
  return { id, controllerLibraryId: libraryId, label: id, protocol: 'Art-Net', ipAddress: '', startUniverse: 0, receivers };
}

function projectWith(controllers: ProjectController[]): Project {
  return {
    id: 'p1', schemaVersion: 1, name: 'T', client: '', siteNotes: '', mainsVoltage: 120, breakerRatingAmps: 15,
    currency: 'USD', markupPercent: 0, laborHours: 0, laborRate: 0, taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS }, controllers, psus: [], distros: [], runs: [],
    bomOverrides: {}, customBomLines: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('receiver pick values', () => {
  it('prefixes receiver values so they never collide with controller ids', () => {
    expect(receiverPickValue(R4D)).toBe(`receiver:${R4D}`);
    expect(isReceiverPick(receiverPickValue(R4D))).toBe(true);
    expect(isReceiverPick(T8)).toBe(false);
    expect(receiverPickId(receiverPickValue(R4D))).toBe(R4D);
  });
});

describe('longRangeSenders', () => {
  it('lists only controllers whose product is a long-range transmitter', () => {
    const project = projectWith([controller('t8', T8), controller('quad', DIG_QUAD), controller('t16', T16X)]);
    const senders = longRangeSenders(project, libraries);
    expect(senders.map((sender) => sender.instance.id)).toEqual(['t8', 't16']);
  });
});

describe('senderSupportsReceiver', () => {
  it('unions normal and expanded mode compatibility', () => {
    const t8 = libraries.controllers.find((candidate) => candidate.id === T8)!;
    expect(senderSupportsReceiver(t8, R2F)).toBe(true);
    expect(senderSupportsReceiver(t8, R4D)).toBe(true); // expanded mode only, still selectable
    expect(senderSupportsReceiver(t8, R1F)).toBe(true); // limited pinout in normal mode
    const t16 = libraries.controllers.find((candidate) => candidate.id === T16X)!;
    expect(senderSupportsReceiver(t16, R4D)).toBe(false); // never compatible with the T16X
    expect(senderSupportsReceiver(t16, R2F)).toBe(true); // expanded mode
  });
});

describe('defaultSenderForReceiver', () => {
  it('prefers the first sender supporting the model over one that does not', () => {
    const project = projectWith([controller('t16', T16X), controller('t8', T8)]);
    const senders = longRangeSenders(project, libraries);
    // R4D is never compatible with the T16X but works on the T8 in expanded mode.
    expect(defaultSenderForReceiver(senders, R4D)?.instance.id).toBe('t8');
    // R2F works on both — the first sender wins.
    expect(defaultSenderForReceiver(senders, R2F)?.instance.id).toBe('t16');
  });

  it('skips full senders when another sender has free capacity', () => {
    const boards = Array.from({ length: 16 }, (_, index) => ({ id: `b${index}`, label: `R${index}`, receiverProductId: R1F, senderPort: index + 1 }));
    const project = projectWith([controller('t16', T16X, boards), controller('t8', T8)]);
    const senders = longRangeSenders(project, libraries);
    // T16X is full and incompatible with R4D anyway; the T8 is the only usable host.
    expect(defaultSenderForReceiver(senders, R4D)?.instance.id).toBe('t8');
    // Even for a model both support, a full first sender is skipped.
    expect(defaultSenderForReceiver(senders, R2F)?.instance.id).toBe('t8');
  });

  it('falls back to the first sender when none support the model', () => {
    const project = projectWith([controller('t16', T16X)]);
    const senders = longRangeSenders(project, libraries);
    expect(defaultSenderForReceiver(senders, 'rcvr-unknown')?.instance.id).toBe('t16');
    expect(defaultSenderForReceiver([], R2F)).toBeUndefined();
  });
});

describe('senderBoardCapacityFull', () => {
  it('is full at maxReceivers boards', () => {
    const boards = Array.from({ length: 8 }, (_, index) => ({ id: `b${index}`, label: `R${index}`, receiverProductId: R2F, senderPort: index + 1 }));
    const project = projectWith([controller('t8', T8, boards)]);
    const sender = longRangeSenders(project, libraries)[0];
    expect(senderBoardCapacityFull(sender)).toBe(true);
    const empty = longRangeSenders(projectWith([controller('t8b', T8)]), libraries)[0];
    expect(senderBoardCapacityFull(empty)).toBe(false);
  });
});

describe('ControllerOptions receiver optgroup', () => {
  it('renders receiver boards with prefixed values when receivers are provided', () => {
    const html = renderToStaticMarkup(createElement('select', {},
      createElement(ControllerOptions, { controllers: libraries.controllers, receivers: libraries.receivers }),
    ));
    expect(html).toContain('Advatek Receiver boards');
    expect(html).toContain(`value="receiver:${R4D}"`);
    expect(html).toContain('R4D-S');
    expect(html).toContain('Mk2 Long Range Receiver');
    // Controller ids remain unprefixed.
    expect(html).toContain(`value="${T8}"`);
  });

  it('renders the receiver group directly after its brand controller group', () => {
    const html = renderToStaticMarkup(createElement('select', {},
      createElement(ControllerOptions, { controllers: libraries.controllers, receivers: libraries.receivers }),
    ));
    const advatekControllers = html.indexOf('label="Advatek"');
    const advatekReceivers = html.indexOf('label="Advatek Receiver boards"');
    const nextBrand = html.indexOf('label="', advatekReceivers + 1);
    expect(advatekControllers).toBeGreaterThan(-1);
    expect(advatekReceivers).toBeGreaterThan(advatekControllers);
    // exactly one optgroup boundary between them: Advatek controllers close and the receiver group opens
    const between = html.slice(advatekControllers, advatekReceivers);
    expect(between.split('</optgroup>').length - 1).toBe(1);
    // the only label in between is the Advatek controller group's own opening label
    expect(between.split('label="').length - 1).toBe(1);
    expect(nextBrand).toBeGreaterThan(advatekReceivers);
  });

  it('keeps multi-word brands together and groups orphan receiver brands at the end', () => {
    const html = renderToStaticMarkup(createElement('select', {},
      createElement(ControllerOptions, { controllers: libraries.controllers, receivers: libraries.receivers }),
    ));
    // "Experience Lights" is two words — the receiver must land in the full brand group, not "Experience"
    expect(html).toContain('Experience Lights Receiver boards');
    expect(html).not.toContain('label="Experience Receiver boards"');
    expect(html).toContain('Genius 16-Port Receiver');
  });

  it('groups receivers by brand even when no matching controller group exists', () => {
    const loneReceiver = [{ id: 'rcvr-test', name: 'TestBrand Solo Receiver', outputs: 2, maxPixelsPerOutput: 100, price: 10, supplierLink: '', verified: false, isCustom: true }];
    const advatekOnly = libraries.controllers.filter((controller) => controller.manufacturer === 'Advatek');
    const html = renderToStaticMarkup(createElement('select', {},
      createElement(ControllerOptions, { controllers: advatekOnly, receivers: loneReceiver }),
    ));
    expect(html).toContain('TestBrand Receiver boards');
    expect(html.indexOf('TestBrand Receiver boards')).toBeGreaterThan(html.indexOf('label="Advatek"'));
  });

  it('omits the receiver optgroup when receivers are not passed (preferred-controller pickers)', () => {
    const html = renderToStaticMarkup(createElement('select', {},
      createElement(ControllerOptions, { controllers: libraries.controllers }),
    ));
    expect(html).not.toContain('Receiver boards');
    expect(html).not.toContain('receiver:rcvr');
  });
});

describe('conversionHosts / conversionHostFor', () => {
  it('excludes the controller being converted even when it is a sender', () => {
    const project = projectWith([controller('t8', T8)]);
    expect(conversionHosts(project, libraries, 't8')).toEqual([]);
  });

  it('excludes senders at board capacity', () => {
    const full = controller('t8', T8, Array.from({ length: 8 }, (_, index) => ({ id: `r${index}`, label: `R${index}`, receiverProductId: R2F, senderPort: index + 1 })));
    const project = projectWith([full, controller('other', DIG_QUAD)]);
    expect(conversionHosts(project, libraries, 'other')).toEqual([]);
  });

  it('picks the host supporting the model over one that never does', () => {
    const project = projectWith([controller('t16', T16X), controller('t8', T8), controller('quad', DIG_QUAD)]);
    // R4D is only ever supported by the T8
    expect(conversionHostFor(project, libraries, 'quad', R4D)?.instance.id).toBe('t8');
    // R1F is supported by both in some mode — first sender wins
    expect(conversionHostFor(project, libraries, 'quad', R1F)?.instance.id).toBe('t16');
  });
});

describe('confirmAndConvertControllerToReceiver', () => {
  function confirmEnvironment(confirmResult: boolean) {
    const confirms: string[] = [];
    const alerts: string[] = [];
    vi.stubGlobal('window', {
      confirm: (message?: string) => { confirms.push(String(message)); return confirmResult; },
      alert: (message?: string) => { alerts.push(String(message)); },
    });
    return {
      confirms,
      alerts,
      restore: () => vi.unstubAllGlobals(),
    };
  }

  it('alerts and converts nothing when no sender can host the board', () => {
    const env = confirmEnvironment(true);
    try {
      const project = projectWith([controller('quad', DIG_QUAD)]);
      const convert = vi.fn();
      const result = confirmAndConvertControllerToReceiver({
        project, libraries, controller: project.controllers[0], receiverProductId: R2F, convertControllerToReceiver: convert,
      });
      expect(result).toBeUndefined();
      expect(convert).not.toHaveBeenCalled();
      expect(env.alerts[0]).toContain('needs a long-range sender');
      expect(env.confirms).toHaveLength(0);
    } finally {
      env.restore();
    }
  });

  it('does not convert when the user cancels the confirmation', () => {
    const env = confirmEnvironment(false);
    try {
      const project = projectWith([controller('t8', T8), controller('quad', DIG_QUAD)]);
      const convert = vi.fn();
      const result = confirmAndConvertControllerToReceiver({
        project, libraries, controller: project.controllers[1], receiverProductId: R2F, convertControllerToReceiver: convert,
      });
      expect(result).toBeUndefined();
      expect(convert).not.toHaveBeenCalled();
    } finally {
      env.restore();
    }
  });

  it('confirms with run/board consequences and converts through the store action', () => {
    const env = confirmEnvironment(true);
    try {
      const sender = controller('t8', T8, [{ id: 'b1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }]);
      const project = projectWith([controller('host16', T16X), sender]);
      project.runs = [
        { id: 'run1', name: 'A', controllerInstanceId: 't8' } as never,
        { id: 'run2', name: 'B', controllerInstanceId: 't8' } as never,
      ];
      const convert = vi.fn().mockReturnValue('new-board');
      const result = confirmAndConvertControllerToReceiver({
        project, libraries, controller: sender, receiverProductId: R1F, convertControllerToReceiver: convert,
      });
      expect(result).toBe('new-board');
      expect(convert).toHaveBeenCalledWith('p1', 't8', R1F);
      const message = env.confirms[0];
      expect(message).toContain('R1F-S');
      expect(message).toContain('host16');
      expect(message).toContain('2 LED strips wired to it will be disconnected');
      expect(message).toContain('1 receiver board will be removed with it');
    } finally {
      env.restore();
    }
  });
});

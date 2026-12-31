import { describe, expect, it, vi } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { controllerPickerGroups, psuPickerGroups } from '../hardwarePickerGroups';
import {
  confirmAndConvertControllerToReceiver, conversionHostFor, conversionHosts,
  defaultSenderForReceiver, isReceiverPick, longRangeSenders, receiverPickId, receiverPickOptions, receiverPickValue,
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
  it('checks the active transmitter mode rather than the union of both modes', () => {
    const [t8, t16] = longRangeSenders(projectWith([controller('eight', T8), controller('sixteen', T16X)]), libraries);
    expect(senderSupportsReceiver(t8, R2F)).toBe(true);
    expect(senderSupportsReceiver(t8, R4D)).toBe(false);
    expect(senderSupportsReceiver(t8, R1F)).toBe(true);
    expect(senderSupportsReceiver(t16, R2F)).toBe(false);
    t8.instance.expandedMode = t16.instance.expandedMode = true;
    expect(senderSupportsReceiver(t8, R1F)).toBe(false);
    expect(senderSupportsReceiver(t8, R4D)).toBe(true);
    expect(senderSupportsReceiver(t16, R4D)).toBe(false);
    expect(senderSupportsReceiver(t16, R2F)).toBe(true);
  });
});

describe('defaultSenderForReceiver', () => {
  it('prefers full R1F-S support even when the T8-S is listed first, without removing the partial option', () => {
    const project = projectWith([controller('t8', T8), controller('t16', T16X), controller('quad', DIG_QUAD)]);
    const senders = longRangeSenders(project, libraries);
    expect(defaultSenderForReceiver(senders, R1F)?.instance.id).toBe('t16');
    expect(conversionHostFor(project, libraries, 'quad', R1F)?.instance.id).toBe('t16');
    expect(defaultSenderForReceiver([senders[0]], R1F)?.instance.id).toBe('t8');
  });

  it('prefers full R2F-S support over expanded T8-S, never a sender in the wrong mode', () => {
    const project = projectWith([controller('t16', T16X), controller('t8', T8)]);
    const senders = longRangeSenders(project, libraries);
    expect(defaultSenderForReceiver(senders, R4D)).toBeUndefined();
    expect(defaultSenderForReceiver(senders, R2F)?.instance.id).toBe('t8');
    senders[1].instance.expandedMode = true;
    expect(defaultSenderForReceiver(senders, R4D)?.instance.id).toBe('t8');
    expect(defaultSenderForReceiver(senders, R2F)?.instance.id).toBe('t8');
    senders[0].instance.expandedMode = true;
    expect(defaultSenderForReceiver([...senders].reverse(), R2F)?.instance.id).toBe('t16');
  });

  it('skips full senders when another sender has free capacity', () => {
    const boards = Array.from({ length: 16 }, (_, index) => ({ id: `b${index}`, label: `R${index}`, receiverProductId: R1F, senderPort: index + 1 }));
    const project = projectWith([controller('t16', T16X, boards), controller('t8', T8)]);
    const senders = longRangeSenders(project, libraries);
    expect(defaultSenderForReceiver(senders, R1F)?.instance.id).toBe('t8');
    expect(defaultSenderForReceiver([senders[0]], R1F)).toBeUndefined();
  });

  it('never falls back to an incompatible sender', () => {
    const project = projectWith([controller('t16', T16X)]);
    const senders = longRangeSenders(project, libraries);
    expect(defaultSenderForReceiver(senders, 'rcvr-unknown')).toBeUndefined();
    expect(defaultSenderForReceiver(senders, R4D)).toBeUndefined();
    expect(defaultSenderForReceiver([], R2F)).toBeUndefined();
  });
});

describe('senderBoardCapacityFull', () => {
  it('is full only when every physical jack is occupied', () => {
    const boards = Array.from({ length: 8 }, (_, index) => ({ id: `b${index}`, label: `R${index}`, receiverProductId: R2F, senderPort: index + 1 }));
    const project = projectWith([controller('t8', T8, boards)]);
    const sender = longRangeSenders(project, libraries)[0];
    expect(senderBoardCapacityFull(sender)).toBe(true);
    sender.instance.receivers![3].senderPort = undefined;
    expect(receiverPickOptions(project, libraries).get(R2F)?.hosts[0].instance.id).toBe('t8');
    const empty = longRangeSenders(projectWith([controller('t8b', T8)]), libraries)[0];
    expect(senderBoardCapacityFull(empty)).toBe(false);
  });
});

describe('Hardware model submenus', () => {
  const groups = controllerPickerGroups(libraries);
  it('keeps controller ids and prefixes only receivers, including with price display', () => {
    const priced = controllerPickerGroups({ ...libraries, showPrice: true }).flatMap(g => g.products);
    expect(priced.find(p => p.id === `receiver:${R4D}`)).toMatchObject({ name: expect.stringContaining('R4D-S'), price: expect.any(Number) });
    expect(priced.find(p => p.id === T8)).toMatchObject({ name: expect.stringContaining('T8-S'), price: expect.any(Number) });
    expect(priced.some(p => p.name.includes('Mk2 Long Range Receiver'))).toBe(true);
  });

  it('renders each receiver group directly after its brand controller group', () => {
    const labels = groups.map(group => group.label);
    for (const brand of ['Advatek', 'Experience Lights', 'Falcon']) {
      expect(labels).toContain(brand);
      expect(labels[labels.indexOf(brand) + 1]).toBe(`${brand} receivers`);
    }
  });

  it('disables only receiver conversions when no sender is available', () => {
    const receiverOptions = receiverPickOptions(projectWith([controller('quad', DIG_QUAD)]), libraries);
    const products = controllerPickerGroups({ ...libraries, receiverOptions }).flatMap(g => g.products);
    expect(products.filter(p => p.disabled).map(p => p.id).sort()).toEqual(libraries.receivers.map(r => receiverPickValue(r.id)).sort());
    expect(groups.flatMap(g => g.products).some(p => p.disabled)).toBe(false);
  });

  it('disables wrong-mode and cross-generation picks and excludes the sender being converted', () => {
    const project = projectWith([controller('t8', T8), controller('t16', T16X)]);
    const options = () => controllerPickerGroups({ ...libraries, receiverOptions: receiverPickOptions(project, libraries, 't16') })
      .flatMap(group => group.products).filter(product => isReceiverPick(product.id));
    const normal = options();
    expect(normal.filter(p => !p.disabled).map(p => receiverPickId(p.id)).sort()).toEqual([R1F, R2F]);
    expect(normal.find(p => p.id === receiverPickValue(R4D))?.detail).toContain('Requires Expanded Mode');
    expect(normal.find(p => p.id === receiverPickValue(R1F))?.detail).toContain('partial');
    project.controllers[0].expandedMode = true;
    const expanded = options();
    expect(expanded.filter(p => !p.disabled).map(p => receiverPickId(p.id)).sort()).toEqual([R2F, R4D]);
    expect(expanded.find(p => p.id === receiverPickValue(R2F))?.detail).toContain('R4D-S recommended');
    expect(receiverPickOptions(project, libraries).get(R2F)?.hosts.map(s => s.instance.id)).toEqual(['t8']);
  });

  it('groups receivers by brand even when no matching controller group exists', () => {
    const loneReceiver = [{ id: 'rcvr-test', name: 'TestBrand Solo Receiver', outputs: 2, maxPixelsPerOutput: 100, price: 10, supplierLink: '', verified: false, isCustom: true }];
    const advatekOnly = libraries.controllers.filter((controller) => controller.manufacturer === 'Advatek');
    expect(controllerPickerGroups({ controllers: advatekOnly, receivers: loneReceiver }).map(g => g.label))
      .toEqual(['Advatek', 'TestBrand receivers']);
  });

  it('offers only controller ids for preferred-controller pickers', () => {
    const preferred = controllerPickerGroups({ controllers: libraries.controllers });
    expect(preferred.flatMap(g => g.products.map(p => p.id)).sort()).toEqual(libraries.controllers.map(p => p.id).sort());
  });

  it('groups PSU models by voltage and distinguishes dedicated supplies from instances', () => {
    const supplies = [...libraries.powerSupplies].reverse();
    const voltages = [...new Set(supplies.map(p => p.voltage))].sort((a, b) => a - b);
    const dedicated = psuPickerGroups(supplies, 'prod:');
    expect(dedicated.map(g => g.label)).toEqual(voltages.map(v => `${v}V`));
    expect(dedicated.find(g => g.label === '12V')?.products.map(p => p.id))
      .toEqual(supplies.filter(p => p.voltage === 12).map(p => `prod:${p.id}`));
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
    expect(conversionHostFor(project, libraries, 'quad', R4D)).toBeUndefined();
    project.controllers[1].expandedMode = true;
    expect(conversionHostFor(project, libraries, 'quad', R4D)?.instance.id).toBe('t8');
    // R1F is fully supported by the T16X.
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

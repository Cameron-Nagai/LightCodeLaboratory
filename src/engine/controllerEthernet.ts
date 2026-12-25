import type { LightingModule } from '../types/lighting';
import type { ProjectController } from '../types/models';

// Network protocols alone cannot distinguish Wi-Fi boards from wired hardware.
// Keep defaults keyed by model so existing saved libraries work without migration.
const wiredModels = new Set([
  'ctrl-advatek-pixlite-16-mkii', 'ctrl-advatek-pixlite-4-rugged',
  'ctrl-advatek-pixlite-a4-s-mk3', 'ctrl-advatek-pixlite-e4-s-mk3',
  'ctrl-advatek-pixlite-e16-s-mk3', 'ctrl-advatek-pixlite-t8-s-mk3', 'ctrl-advatek-pixlite-t16x-s-mk3',
  'ctrl-falcon-f16v4', 'ctrl-falcon-f16v5', 'ctrl-falcon-f48v4-ns', 'ctrl-falcon-f48v5',
  'ctrl-kulp-k32a-b', 'ctrl-quinled-dig-quad',
  'ctrl-sheet-quinled-dig-octa', 'ctrl-sheet-baldrick-board', 'ctrl-sheet-obtainium-lightkraken',
  'ctrl-sheet-kulp-k8-b', 'ctrl-sheet-kulp-k16a-b', 'ctrl-sheet-kulp-k64d-b', 'ctrl-sheet-kulp-k128d-b',
  'ctrl-sheet-falcon-f4v3', 'ctrl-sheet-falcon-f48', 'ctrl-sheet-holidaycoro-alphapix-flex-with-expansion',
  'ctrl-sheet-advatek-pixlite-4-mk2', 'ctrl-sheet-advatek-pixlite-16-long-range-mk2',
  'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2', 'ctrl-sheet-enttec-octo-mk2',
  'ctrl-sheet-dmxking-ledmx2-max', 'ctrl-sheet-dmxking-ledmx4-max',
  'ctrl-sheet-digidot-c4-live-12', 'ctrl-sheet-digidot-c4-extended-8',
  'ctrl-sheet-protopixel-1-channel-ethernet', 'ctrl-sheet-protopixel-8-channel-controller',
  'ctrl-sheet-led-strip-studio-led-ethernet-controller-3', 'ctrl-sheet-led-strip-studio-led-ethernet-controller-powered',
  'ctrl-sheet-experience-lights-genius-pro-32-port', 'ctrl-sheet-experience-lights-genius-long-range-pixel-controller',
]);

export function hasControllerEthernet(controller: ProjectController) {
  return controller.ethernetEnabled ?? wiredModels.has(controller.controllerLibraryId);
}

export function ethernetSource(modules: LightingModule[], input: ProjectController['ethernetInput']) {
  if (!input) return;
  return modules.find(m => m.id === input.source && (m.kind === 'showPc' || m.kind === 'networkSwitch')
    && input.output >= 1 && input.output <= m.artnetOut);
}

export function lostEthernetInputs(controllers: ProjectController[], modules: LightingModule[]) {
  return controllers.filter(c => c.ethernetInput && !ethernetSource(modules, c.ethernetInput));
}

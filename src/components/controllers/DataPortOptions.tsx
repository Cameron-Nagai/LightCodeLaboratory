import { controllerOutputs } from '../../engine/receivers';
import type { Libraries, ProjectController } from '../../types/models';

/** The controller plan selects a port on one sender; strip editors select a controller:port pair. */
export function dataPortOptions(source: ProjectController | ProjectController[], libraries: Libraries, requiresClock: boolean) {
  const combined = Array.isArray(source);
  return (combined ? source : [source]).flatMap(controller => controllerOutputs(controller, libraries).map(output => ({
    value: combined ? `${controller.id}:${output.port}` : String(output.port),
    label: `${combined ? `${controller.label} — ` : ''}Port ${output.port}${output.receiver ? ` · ${output.label}` : ''}`,
    disabled: requiresClock && Boolean(output.dataOnly),
  })));
}

export function DataPortOptions({ options }: { options: ReturnType<typeof dataPortOptions> }) {
  return options.map(({ value, label, disabled }) => (
    <option key={value} value={value} disabled={disabled}>{label}{disabled ? ' (no clock)' : ''}</option>
  ));
}

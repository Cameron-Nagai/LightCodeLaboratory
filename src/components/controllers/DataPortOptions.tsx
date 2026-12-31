import { controllerOutputs } from '../../engine/receivers';
import type { Libraries, ProjectController } from '../../types/models';
import { clockPortIssues } from './clockedPixels';

/** The controller plan selects a port on one sender; strip editors select a controller:port pair. */
export function dataPortOptions(source: ProjectController | ProjectController[], libraries: Libraries, requiresClock: boolean) {
  const combined = Array.isArray(source);
  return (combined ? source : [source]).flatMap(controller => {
    const outputs = controllerOutputs(controller, libraries);
    const issues = requiresClock ? clockPortIssues(controller, libraries, outputs) : undefined;
    return outputs.map(output => ({
      value: combined ? `${controller.id}:${output.port}` : String(output.port),
      label: `${combined ? `${controller.label} — ` : ''}Port ${output.port}${output.receiver ? ` · ${output.label}` : ''}`,
      clock: issues?.get(output.port)?.kind,
    }));
  });
}

export function DataPortOptions({ options }: { options: ReturnType<typeof dataPortOptions> }) {
  // A disabled native option cannot open the explanation or ask to switch modes.
  return options.map(({ value, label, clock }) => (
    <option key={value} value={value}>{label}{clock === 'switch' ? ' (requires Normal Mode)' : clock ? ' (no clock)' : ''}</option>
  ));
}

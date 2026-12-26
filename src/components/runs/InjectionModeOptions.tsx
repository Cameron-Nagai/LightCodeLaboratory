export function InjectionModeOptions({ allowInherit = false }: { allowInherit?: boolean }) {
  return <>
    {allowInherit && <option value="inherit">Inherit project default</option>}
    <option value="auto_voltage_drop">Auto voltage drop</option>
    <option value="common_rule">Common pixel rule</option>
    <option value="custom_interval">Custom interval</option>
    <option value="manual">Manual points only</option>
  </>;
}

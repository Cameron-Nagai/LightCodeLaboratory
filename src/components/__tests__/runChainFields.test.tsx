import { Children, isValidElement, type ChangeEvent, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import type { Run } from '../../types/models';
import { RunChainFields } from '../runs/RunChainFields';

type SelectProps = {
  id?: string;
  value?: string;
  children?: ReactNode;
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
};

function findSelect(node: ReactNode, id: string): ReactElement<SelectProps> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findSelect(child, id);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<SelectProps>(node)) return undefined;
  if (node.type === 'select' && node.props.id === id) return node;
  return findSelect(node.props.children, id);
}

function optionValues(select: ReactElement<SelectProps>): unknown[] {
  return Children.toArray(select.props.children)
    .filter(isValidElement)
    .map((element) => (element.props as { value?: unknown }).value);
}

function fixture() {
  const target = testRun({
    id: 'target',
    name: 'Target',
    psuInstanceId: 'psu-instance-1',
    controllerInstanceId: 'controller-instance-1',
    controllerPort: 1,
  });
  const compatible = testRun({ id: 'compatible', name: 'Compatible' });
  const mismatch = testRun({ id: 'mismatch', name: 'Mismatch', voltageOverride: 12 });
  const occupied = testRun({ id: 'occupied', name: 'Occupied' });
  const powerConsumer = testRun({ id: 'power-consumer', name: 'Power consumer', powerFromRunId: 'occupied' });
  const dataChild = testRun({ id: 'data-child', name: 'Data child', dataFromRunId: 'target' });
  const project = testProject({ runs: [target, compatible, mismatch, occupied, powerConsumer, dataChild] });
  return { project, run: target, libraries: testLibraries() };
}

describe('RunChainFields combined upstream picker', () => {
  it('offers only runs eligible for both power and data while independent data keeps voltage flexibility', () => {
    const { project, run, libraries } = fixture();
    const patches: Partial<Run>[] = [];
    const tree = RunChainFields({
      project,
      run,
      libraries,
      onChange: (updates) => patches.push(updates),
      idPrefix: 'test-chain',
      inputClass: 'input',
      labelClass: 'label',
    });

    const combined = findSelect(tree, 'test-chain-both');
    const dataOnly = findSelect(tree, 'test-chain-dataFromRunId');
    expect(combined).toBeDefined();
    expect(dataOnly).toBeDefined();
    expect(optionValues(combined!)).toContain('compatible');
    expect(optionValues(combined!)).toContain('occupied');
    for (const ineligible of ['target', 'mismatch', 'data-child']) {
      expect(optionValues(combined!)).not.toContain(ineligible);
    }
    expect(optionValues(dataOnly!)).toContain('mismatch');

    const change = combined!.props.onChange;
    expect(change).toBeDefined();
    change!({ target: { value: 'compatible' } } as ChangeEvent<HTMLSelectElement>);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({
      powerFromRunId: 'compatible',
      dataFromRunId: 'compatible',
    });
    for (const cleared of ['psuInstanceId', 'distroInstanceId', 'distroOutput', 'powerReceiverId', 'receiverPowerOutput', 'powerControllerId', 'controllerPowerOutput', 'powerStepDownId', 'powerDisconnected', 'controllerInstanceId', 'controllerPort', 'dataDisconnected']) {
      expect(Object.prototype.hasOwnProperty.call(patches[0], cleared)).toBe(true);
      expect(patches[0][cleared as keyof Run]).toBeUndefined();
    }

    change!({ target: { value: 'mismatch' } } as ChangeEvent<HTMLSelectElement>);
    expect(patches).toHaveLength(1);
  });
});

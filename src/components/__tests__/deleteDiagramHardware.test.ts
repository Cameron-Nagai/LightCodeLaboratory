import { expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { projectMains } from '../../engine/mains';
import { createAppStore } from '../../store/useAppStore';
import { hardwareRemoval } from '../diagram/deleteHardware';
import { editorGraph } from '../diagram/editorGraph';

it('removes only editable modules and undoes the group as one change', () => {
  const store = createAppStore(memoryRepository());
  const id = store.getState().loadExampleProject();
  const current = () => store.getState().projects.find(candidate => candidate.id === id)!;
  const before = current();
  const libraries = store.getState().libraries;
  const { nodes } = editorGraph({ project: before, libraries, plan: calculateProjectPlan(before, libraries), unitSystem: 'imperial' });
  const items = nodes.filter(node => node.data.kind === 'mains' || node.data.kind === 'run' && node.data.key !== before.runs[2].id).map(node => node.data);
  const removal = hardwareRemoval(store, id, items)!;
  expect(removal.count).toBe(2);
  removal.apply();
  expect(current().runs.map(run => run.id)).toEqual([before.runs[2].id]);
  expect(projectMains(current())).toEqual(projectMains(before));
  expect(store.getState().undo()).toBe(true);
  expect(current()).toEqual(before);
});

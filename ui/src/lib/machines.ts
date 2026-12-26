// The machines of a task, as the detail views name them: worked on and finished (capability `machines`), checked
// (capability `checked_on`). One row per fact the document holds; an engine without the capability shows none.
import type { Key } from './i18n';
import { markHidden } from './text';

export type MachineFacts = { worked_on?: readonly string[]; finished_on?: string; checked_on?: readonly string[] };

export type MachineRow = { id: 'worked' | 'finished' | 'checked'; label: Key; names: string; note?: Key };

export function machineRows(task: MachineFacts, can: (capability: string) => boolean): MachineRow[] {
  const rows: MachineRow[] = [];
  const add = (id: MachineRow['id'], label: Key, names: readonly string[], note?: Key) => {
    if (names.length > 0) rows.push({ id, label, names: names.map(markHidden).join(', '), note });
  };
  if (can('machines')) {
    add('worked', 'machines.worked', task.worked_on ?? []);
    add('finished', 'machines.finished', task.finished_on ? [task.finished_on] : []);
  }
  // A run that found something counts too, so the row says that the result may have been red.
  if (can('checked_on')) add('checked', 'machines.checked', task.checked_on ?? [], 'machines.checked.note');
  return rows;
}

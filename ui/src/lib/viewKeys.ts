// The keys of a view for the overview in the status bar (`views/KeysHelp.svelte`): the sentences the view itself shows,
// by their key, so that there is no second list to keep. A view whose keys stand in no sentence of its own has one here
// (`keys.*`). The inbox draws its keys (`views/InboxKeys.svelte`), and the words of the decisions come with their chunk.

import type { View } from './app.svelte';
import type { Key } from './i18n';

export const VIEW_KEYS: Partial<Record<View, readonly Key[]>> = {
  list: ['list.help'],
  board: ['board.help'],
  views: ['views.help'],
  plan: ['keys.marks', 'graph.legend'],
  tree: ['keys.tree'],
  abnahme: ['abnahme.keys'],
  calendar: ['calendar.help', 'calendar.grid_help'],
  taskcalendar: ['taskcal.help'],
  timeline: ['timeline.help'],
  meetings: ['keys.meetings'],
  contacts: ['keys.contacts'],
};

// The words of the congratulation on a milestone and of its switch in the dialog Options; they come with those chunks
// (lib/chunkTexts.ts), not with the start.

import { chunkTexts } from './chunkTexts';

const EN = {
  'cheer.region': 'Milestones reached',
  'cheer.one': 'Milestone reached: {title}. Well done!',
  'cheer.many': '{n} milestones reached: {title}. Well done!',
  'cheer.open': 'Show {title}',
  'cheer.close': 'Close',
  'cheer.legend': 'Milestones',
  'cheer.switch': 'Congratulate when a milestone is reached',
  'cheer.hint': 'A short message, once for each milestone that is reached, in one of the open windows. It stays until you close it. Kept in this browser.',
};

const DE: Record<keyof typeof EN, string> = {
  'cheer.region': 'Erreichte Meilensteine',
  'cheer.one': 'Meilenstein erreicht: {title}. Glückwunsch!',
  'cheer.many': '{n} Meilensteine erreicht: {title}. Glückwunsch!',
  'cheer.open': '{title} zeigen',
  'cheer.close': 'Schließen',
  'cheer.legend': 'Meilensteine',
  'cheer.switch': 'Gratulieren, wenn ein Meilenstein erreicht ist',
  'cheer.hint': 'Eine kurze Meldung, einmal je erreichtem Meilenstein, in einem der offenen Fenster. Sie bleibt, bis du sie schließt. In diesem Browser gemerkt.',
};

export type CheerKey = keyof typeof EN;
export const cheerTexts = chunkTexts<CheerKey>(EN, DE);

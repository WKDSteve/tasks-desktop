// The words of the files a form attaches once the thing is made (`views/PendingAttachments.svelte`), English and
// German. They live here and not in `i18n`: the start of the page does not carry them (lib/chunkTexts.ts).

import { chunkTexts } from './chunkTexts';

const EN = {
  'pending.legend': 'Attach once it is made',
  'pending.files': 'Files from this computer',
  'pending.list': 'Files to attach',
  'pending.remove': 'Do not attach {name}',
};

const DE: typeof EN = {
  'pending.legend': 'Nach dem Anlegen anhängen',
  'pending.files': 'Dateien von diesem Rechner',
  'pending.list': 'Anzuhängende Dateien',
  'pending.remove': '{name} nicht anhängen',
};

export type PendingKey = keyof typeof EN;
export const pendingAttachmentsTexts = chunkTexts<PendingKey>(EN, DE);

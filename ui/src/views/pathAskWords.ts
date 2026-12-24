// The words every form that asks ai-desktop about a learning path shares (PathAsk.svelte), in both languages. Here and not
// in the tables of `i18n` because only those forms, loaded on demand, use them (tools/check-bundle-size.py).

import type { Lang } from '../lib/i18n';

const WORDS = {
  de: {
    'loading': 'Text wird zusammengestellt …',
    'text': 'Text für ai-desktop',
    'private': 'Mindestens ein Bereich des Pfads ist privat oder nicht klassifiziert: Ein Modell auf diesem Rechner antwortet sofort, jedes andere erst nach deinem Ja.',
    'confirm': 'Der Pfad gilt als privat, und das Modell von ai-desktop läuft nicht auf diesem Rechner. Den Text trotzdem dorthin schicken?',
    'yes': 'Schicken',
    'no': 'Nicht schicken',
    'declined': 'Es ging nichts an ein Modell.',
    'failed': 'Keine Vorschläge: {why}',
    'not_running': 'ai-desktop läuft nicht. Starte es und versuche es noch einmal.',
    'too_old': 'Dieses ai-desktop kann das für Lernpfade noch nicht. Es braucht ein Update.',
    'changed': 'Der Pfad wurde inzwischen geändert, es ging nichts hinaus. Lies den neuen Text und schicke ihn dann.',
    'again': 'Text neu laden',
    'cancel': 'Schließen',
  },
  en: {
    'loading': 'Putting the text together …',
    'text': 'Text for ai-desktop',
    'private': 'At least one area of the path is private or not classified: a model on this machine answers at once, any other only after your yes.',
    'confirm': 'The path counts as private, and the model of ai-desktop does not run on this machine. Send the text there anyway?',
    'yes': 'Send',
    'no': 'Do not send',
    'declined': 'Nothing went to a model.',
    'failed': 'No suggestions: {why}',
    'not_running': 'ai-desktop is not running. Start it and try again.',
    'too_old': 'This ai-desktop cannot do that for learning paths yet. It needs an update.',
    'changed': 'The path changed meanwhile, nothing was sent. Read the new text, then send it.',
    'again': 'Load the text again',
    'cancel': 'Close',
  },
} as const;

export type AskWord = keyof (typeof WORDS)['en'];

export function askWord(lang: Lang, key: AskWord, params: Record<string, string | number> = {}): string {
  return WORDS[lang === 'de' ? 'de' : 'en'][key].replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole));
}

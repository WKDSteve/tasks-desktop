// The words of the questions ai-desktop proposes for a learning path (PathQuestions.svelte), in both languages. Here
// and not in the tables of `i18n` because only that form, loaded on demand, uses them (tools/check-bundle-size.py). The
// button that opens it stands in the tables (`paths.questions.open`).

import type { Lang } from '../lib/i18n';

const WORDS = {
  de: {
    'loading': 'Text wird zusammengestellt …',
    'intro': 'Fragen im Selbstcheck bisher: {have}. Genau dieser Text geht an ai-desktop, sonst nichts aus dem Pfad:',
    'text': 'Text für ai-desktop',
    'private': 'Mindestens ein Bereich des Pfads ist privat oder nicht klassifiziert: Ein Modell auf diesem Rechner antwortet sofort, jedes andere erst nach deinem Ja.',
    'send': 'Bis zu {n} Fragen vorschlagen lassen',
    'asking': 'ai-desktop denkt sich Fragen aus …',
    'confirm': 'Der Pfad gilt als privat, und das Modell von ai-desktop läuft nicht auf diesem Rechner. Den Text trotzdem dorthin schicken?',
    'yes': 'Schicken',
    'no': 'Nicht schicken',
    'declined': 'Es ging nichts an ein Modell.',
    'choose': 'Vorschläge, einzeln wählbar',
    'hint.choose': 'Nur abgehakte Fragen kommen in den Selbstcheck, unter die vorhandenen.',
    'point': 'zu: {label}',
    'add': 'Abgehakte übernehmen ({n})',
    'failed': 'Keine Vorschläge: {why}',
    'not_running': 'ai-desktop läuft nicht. Starte es und versuche es noch einmal.',
    'too_old': 'Dieses ai-desktop kennt Fragen zu Lernpfaden noch nicht. Es braucht ein Update.',
    'changed': 'Der Pfad wurde inzwischen geändert, es ging nichts hinaus. Lies den neuen Text und schicke ihn dann.',
    'again': 'Text neu laden',
    'cancel': 'Schließen',
  },
  en: {
    'loading': 'Putting the text together …',
    'intro': 'Questions in the self check so far: {have}. Exactly this text goes to ai-desktop, nothing else of the path:',
    'text': 'Text for ai-desktop',
    'private': 'At least one area of the path is private or not classified: a model on this machine answers at once, any other only after your yes.',
    'send': 'Suggest up to {n} questions',
    'asking': 'ai-desktop is thinking of questions …',
    'confirm': 'The path counts as private, and the model of ai-desktop does not run on this machine. Send the text there anyway?',
    'yes': 'Send',
    'no': 'Do not send',
    'declined': 'Nothing went to a model.',
    'choose': 'Suggestions, picked one by one',
    'hint.choose': 'Only ticked questions go into the self check, below the ones there are.',
    'point': 'about: {label}',
    'add': 'Take the ticked ones ({n})',
    'failed': 'No suggestions: {why}',
    'not_running': 'ai-desktop is not running. Start it and try again.',
    'too_old': 'This ai-desktop does not know questions of learning paths yet. It needs an update.',
    'changed': 'The path changed meanwhile, nothing was sent. Read the new text, then send it.',
    'again': 'Load the text again',
    'cancel': 'Close',
  },
} as const;

export type QuestionsWord = keyof (typeof WORDS)['en'];

export function questionsWord(lang: Lang, key: QuestionsWord, params: Record<string, string | number> = {}): string {
  return WORDS[lang === 'de' ? 'de' : 'en'][key].replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole));
}

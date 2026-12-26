// The words of the tab Documents (`views/ReportsView.svelte`), English and German. They live here and not in `i18n`: the
// view is a chunk of its own, and its words come with it instead of with the start of the page (the start has a
// budget, tools/check-bundle-size.py). The menu entries and their hints stay in `i18n`.

import type { Lang } from './i18n';

const EN = {
  'reports.title': 'Reports',
  'references.title': 'Reference works',
  'reports.intro':
    'The reports of the vault (ROADMAP/reports of each area): written once for an occasion, newest first. A task, a report, a file or a rule named in one opens with a click; a middle click opens it in a new tab.',
  'references.intro':
    'The reference works of the vault (ROADMAP/nachschlagewerke of each area): kept up to date, with the day of their last state. A task, a report, a file or a rule named in one opens with a click; a middle click opens it in a new tab.',
  'reports.search': 'Search',
  'reports.search.hint': 'Only the documents whose title or id holds these words.',
  'reports.area': 'Area',
  'reports.area.all': 'All areas',
  'reports.area.hint': 'Only the documents of one area.',
  'reports.month': 'Month',
  'reports.month.all': 'All months',
  'reports.month.hint': 'Only the documents of one month (by the day in their name or their Stand line).',
  'reports.empty': 'No document of this kind in the vault.',
  'reports.none_filtered': 'No document fits the filter.',
  'reports.loading': 'Reading the documents ...',
  'reports.failed': 'The documents could not be read.',
  'reports.count': '{n} of {total}',
  'reports.undated': 'no day',
  'reports.choose': 'Choose a document on the left to read it.',
  'reports.reading': 'Reading ...',
  'reports.read_failed': 'This document could not be read: {id}',
  'reports.back': 'Back',
  'reports.back.hint': 'The document read before this one.',
  'reports.truncated': 'The text is long: only its first part is shown.',
  'reports.contents': 'Contents',
  'reports.find': 'Find in the text',
  'reports.find.hint': 'Enter goes to the next hit, Shift+Enter to the one before, Escape clears the field.',
  'reports.find.next': 'Next hit',
  'reports.find.previous': 'Previous hit',
  'reports.find.none': 'No hit',
  'reports.find.count': '{at} of {n}',
  'reports.find.count_most': '{at} of {n} or more',
  'reports.files': 'Files of this report',
  'reports.files.hint': 'Opens the file here in the reader',
  'reports.file.title': 'File {name}',
  'reports.file.close': 'Back to the text',
  'reports.file.close.hint': 'Shows the text of the report again',
  'reports.file.missing': '{name} cannot be read: the report does not name it, or it is not in the vault.',
  'reports.file.too_large': '{name} is larger than this page shows.',
  'reports.file.chunk_failed': 'The view of files could not be loaded. Reload the page.',
  'reports.list': 'Documents',
  'reports.named_by': 'Named by ({n})',
  'reports.named_by.none': 'No document and no open task names this one.',
  'reports.named_by.reading': 'Looking for what names this ...',
  'reports.named_by.failed': 'What names this document could not be read.',
  'reports.named_by.more': 'Show {n} more',
  'reports.named_by.open_task': 'Task, {status}',
  'reports.named_by.open_only': 'Finished tasks are not searched.',
  'reports.named_by.cut': 'Only the first {n} are listed.',
  'reports.named_by.partial': 'Some folders could not be read: the list may be short.',
  'rule.label': 'Rule {id}',
  'rule.ruleset': 'Ruleset',
  'rule.severity': 'Severity',
  'rule.loading': 'Reading the rule ...',
  'rule.missing': 'The rule {id} is not in the rules-vault (or two rulesets have it).',
  'rule.failed': 'The rule {id} could not be read now (the hub or the engine did not answer).',
  'rule.close': 'Close',
  'rule.close.hint': 'Back to the document (Escape).',
  'rule.truncated': 'The rule is long: only its first part is shown.',
} as const;

type ReportsKey = keyof typeof EN;

const DE: Record<ReportsKey, string> = {
  'reports.title': 'Reports',
  'references.title': 'Nachschlagewerke',
  'reports.intro':
    'Die Reports des Vaults (ROADMAP/reports jeder Area): einmal zu einem Anlass geschrieben, die neuesten zuerst. Eine Task, ein Report, eine Datei oder eine Regel, die darin genannt ist, öffnet sich mit einem Klick; ein Mittelklick öffnet sie in einem neuen Tab.',
  'references.intro':
    'Die Nachschlagewerke des Vaults (ROADMAP/nachschlagewerke jeder Area): laufend aktuell gehalten, mit dem Tag ihres letzten Stands. Eine Task, ein Report, eine Datei oder eine Regel, die darin genannt ist, öffnet sich mit einem Klick; ein Mittelklick öffnet sie in einem neuen Tab.',
  'reports.search': 'Suche',
  'reports.search.hint': 'Nur die Dokumente, deren Titel oder Id diese Wörter enthält.',
  'reports.area': 'Area',
  'reports.area.all': 'Alle Areas',
  'reports.area.hint': 'Nur die Dokumente einer Area.',
  'reports.month': 'Monat',
  'reports.month.all': 'Alle Monate',
  'reports.month.hint': 'Nur die Dokumente eines Monats (nach dem Tag im Namen oder der Stand-Zeile).',
  'reports.empty': 'Keine Dokumente dieser Art im Vault.',
  'reports.none_filtered': 'Kein Dokument passt zum Filter.',
  'reports.loading': 'Lese die Dokumente ...',
  'reports.failed': 'Die Dokumente ließen sich nicht lesen.',
  'reports.count': '{n} von {total}',
  'reports.undated': 'ohne Tag',
  'reports.choose': 'Wähle links ein Dokument, um es zu lesen.',
  'reports.reading': 'Lese ...',
  'reports.read_failed': 'Dieses Dokument ließ sich nicht lesen: {id}',
  'reports.back': 'Zurück',
  'reports.back.hint': 'Das Dokument, das du davor gelesen hast.',
  'reports.truncated': 'Der Text ist lang: nur sein erster Teil wird gezeigt.',
  'reports.contents': 'Inhalt',
  'reports.find': 'Im Text suchen',
  'reports.find.hint': 'Enter geht zum nächsten Treffer, Umschalt+Enter zum vorigen, Escape leert das Feld.',
  'reports.find.next': 'Nächster Treffer',
  'reports.find.previous': 'Voriger Treffer',
  'reports.find.none': 'Kein Treffer',
  'reports.find.count': '{at} von {n}',
  'reports.find.count_most': '{at} von {n} oder mehr',
  'reports.files': 'Dateien dieses Reports',
  'reports.files.hint': 'Öffnet die Datei hier im Leser',
  'reports.file.title': 'Datei {name}',
  'reports.file.close': 'Zurück zum Text',
  'reports.file.close.hint': 'Zeigt wieder den Text des Reports',
  'reports.file.missing': '{name} kann nicht gelesen werden: der Report nennt sie nicht, oder sie liegt nicht im Vault.',
  'reports.file.too_large': '{name} ist größer, als diese Seite zeigt.',
  'reports.file.chunk_failed': 'Die Ansicht der Dateien konnte nicht geladen werden. Lade die Seite neu.',
  'reports.list': 'Dokumente',
  'reports.named_by': 'Genannt von ({n})',
  'reports.named_by.none': 'Kein Dokument und keine offene Task nennt dieses.',
  'reports.named_by.reading': 'Suche, wer dieses Dokument nennt ...',
  'reports.named_by.failed': 'Welche Dokumente und Tasks dieses nennen, konnte nicht gelesen werden.',
  'reports.named_by.more': '{n} weitere zeigen',
  'reports.named_by.open_task': 'Task, {status}',
  'reports.named_by.open_only': 'Erledigte Tasks werden nicht durchsucht.',
  'reports.named_by.cut': 'Nur die ersten {n} stehen hier.',
  'reports.named_by.partial': 'Einige Ordner ließen sich nicht lesen: die Liste kann zu kurz sein.',
  'rule.label': 'Regel {id}',
  'rule.ruleset': 'Regelwerk',
  'rule.severity': 'Schwere',
  'rule.loading': 'Lese die Regel ...',
  'rule.missing': 'Die Regel {id} steht nicht im rules-vault (oder zwei Regelwerke haben sie).',
  'rule.failed': 'Die Regel {id} ließ sich gerade nicht lesen (Hub oder Engine haben nicht geantwortet).',
  'rule.close': 'Schließen',
  'rule.close.hint': 'Zurück zum Dokument (Escape).',
  'rule.truncated': 'Die Regel ist lang: nur ihr erster Teil wird gezeigt.',
};

export type { ReportsKey };

/** Whether `key` is a word of the tab Documents (else one of the page, `i18n`). */
export function isReportsKey(key: string): key is ReportsKey {
  return Object.hasOwn(EN, key);
}

/** A word of the tab Documents. */
export function reportsText(lang: Lang, key: ReportsKey, params: Record<string, string | number> = {}): string {
  const text: string = lang === 'de' ? DE[key] : EN[key];
  return text.replace(/\{(\w+)\}/g, (all, k: string) => (Object.hasOwn(params, k) ? String(params[k]) : all));
}

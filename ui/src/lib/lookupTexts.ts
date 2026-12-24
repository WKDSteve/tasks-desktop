// The words of the page Look up (`views/LookupView.svelte`), English and German. They live here and not in `i18n`: the page
// is a chunk of its own, and its words come with it instead of with the start (the start has a budget,
// tools/check-bundle-size.py). The menu entry and its hint stay in `i18n`.

import type { Lang } from './i18n';

const EN = {
  'lookup.title': 'Look up',
  'lookup.intro':
    'The commands of the engine, its documents and the documents of this app, to search and read here. The commands come from `tasks --help` of the engine this app is built against, not from a hand-kept list.',
  'lookup.search': 'Search',
  'lookup.search.placeholder': 'a command, a word ...',
  'lookup.search.hint': 'Only the entries that hold every word you type, in the title or the text.',
  'lookup.outline': 'Sources',
  'lookup.source.commands': 'Commands of the engine (tasks --help)',
  'lookup.source.editor': 'Editor commands (COMMANDS.md)',
  'lookup.source.workflows': 'Workflows (WORKFLOWS.md)',
  'lookup.source.app': 'This app',
  'lookup.all': 'All sources',
  'lookup.count': '{n} of {total}',
  'lookup.limited': 'Showing the first {shown} of {n}.',
  'lookup.more': 'Show more',
  'lookup.none': 'Nothing fits "{query}".',
  'lookup.loading': 'Loading the documents ...',
  'lookup.failed': 'The documents could not be loaded.',
  'lookup.choose': 'Choose an entry on the left to read it.',
  'lookup.usage': 'Usage',
  'lookup.globals': 'Global options',
  'lookup.view': 'Show as',
  'lookup.view.rendered': 'Formatted',
  'lookup.view.plain': 'Plain text',
  'lookup.view.hint': 'Formatted draws the Markdown; plain text shows it as written.',
  'lookup.copy.command': 'Copy command',
  'lookup.copy.command.hint': 'Puts the command on the clipboard: `tasks` and its name, ready to complete in a terminal.',
  'lookup.copy.text': 'Copy text',
  'lookup.copy.text.hint': 'Puts the text of this entry on the clipboard.',
  'lookup.copied': 'Copied',
  'lookup.copy_failed': 'Copy failed',
  'lookup.folder.choose': 'Choose a folder ...',
  'lookup.folder.choose.hint':
    'Reads the Markdown files of a folder of yours (cheat sheets, use cases, workflows) into this page, to search with the rest. Only in memory: nothing is uploaded or saved, and a reload forgets it.',
  'lookup.folder.unsupported': 'This browser cannot read a folder.',
  'lookup.folder.nothing': 'The browser found no file in this folder.',
  'lookup.folder.no_paths': 'This browser hands over single files, not a folder (Safari on an iPhone or iPad does so).',
  'lookup.folder.forget': 'Forget the folder',
  'lookup.folder.forget.hint': 'Drops what was read from the folder; the folder itself is not touched.',
  'lookup.folder.reading': 'Reading the folder ...',
  'lookup.folder.failed': 'The folder could not be read.',
  'lookup.folder.read': '{files} files read from {name}, {sections} sections. Kept in memory only.',
  'lookup.folder.empty': 'No Markdown file in {name}.',
  'lookup.folder.partial': 'Stopped early: {reason}.',
  'lookup.folder.left': 'Left out: {large} too large, {unreadable} unreadable, {depth} folders too deep.',
  'lookup.folder.reason.count': 'more than {n} files',
  'lookup.folder.reason.total': 'more than {n} MB of text',
  'lookup.source.folder': 'Folder: {name}',
  'lookup.where': 'in {file}',
  'lookup.pin': 'Commands of the engine at commit {commit}.',
} as const;

type LookupKey = keyof typeof EN;

const DE: Record<LookupKey, string> = {
  'lookup.title': 'Nachschlagen',
  'lookup.intro':
    'Die Befehle der Engine, ihre Dokumente und die Dokumente dieser App, hier zu durchsuchen und zu lesen. Die Befehle kommen aus `tasks --help` der Engine, gegen die diese App gebaut ist, nicht aus einer von Hand gepflegten Liste.',
  'lookup.search': 'Suche',
  'lookup.search.placeholder': 'ein Befehl, ein Wort ...',
  'lookup.search.hint': 'Nur die Einträge, die jedes getippte Wort in Titel oder Text haben.',
  'lookup.outline': 'Quellen',
  'lookup.source.commands': 'Befehle der Engine (tasks --help)',
  'lookup.source.editor': 'Editor-Befehle (COMMANDS.md)',
  'lookup.source.workflows': 'Workflows (WORKFLOWS.md)',
  'lookup.source.app': 'Diese App',
  'lookup.all': 'Alle Quellen',
  'lookup.count': '{n} von {total}',
  'lookup.limited': 'Die ersten {shown} von {n} werden gezeigt.',
  'lookup.more': 'Mehr zeigen',
  'lookup.none': 'Nichts passt zu "{query}".',
  'lookup.loading': 'Die Dokumente werden geladen ...',
  'lookup.failed': 'Die Dokumente ließen sich nicht laden.',
  'lookup.choose': 'Links einen Eintrag wählen, um ihn zu lesen.',
  'lookup.usage': 'Aufruf',
  'lookup.globals': 'Globale Optionen',
  'lookup.view': 'Anzeigen als',
  'lookup.view.rendered': 'Formatiert',
  'lookup.view.plain': 'Nur Text',
  'lookup.view.hint': 'Formatiert zeichnet das Markdown; Nur Text zeigt es, wie es geschrieben ist.',
  'lookup.copy.command': 'Befehl kopieren',
  'lookup.copy.command.hint': 'Legt den Befehl in die Zwischenablage: `tasks` und sein Name, im Terminal fertig zum Ergänzen.',
  'lookup.copy.text': 'Text kopieren',
  'lookup.copy.text.hint': 'Legt den Text dieses Eintrags in die Zwischenablage.',
  'lookup.copied': 'Kopiert',
  'lookup.copy_failed': 'Kopieren fehlgeschlagen',
  'lookup.folder.choose': 'Ordner wählen ...',
  'lookup.folder.choose.hint':
    'Liest die Markdown-Dateien eines Ordners von dir (Cheat Sheets, Use Cases, Workflows) in diese Seite, damit sie mit dem Rest durchsucht werden. Nur im Speicher: nichts wird hochgeladen oder gespeichert, ein Neuladen vergisst es.',
  'lookup.folder.unsupported': 'Dieser Browser kann keinen Ordner lesen.',
  'lookup.folder.nothing': 'Der Browser hat in diesem Ordner keine Datei gefunden.',
  'lookup.folder.no_paths': 'Dieser Browser gibt einzelne Dateien weiter, keinen Ordner (so ist es bei Safari auf iPhone und iPad).',
  'lookup.folder.forget': 'Ordner vergessen',
  'lookup.folder.forget.hint': 'Verwirft, was aus dem Ordner gelesen wurde; der Ordner selbst bleibt unberührt.',
  'lookup.folder.reading': 'Der Ordner wird gelesen ...',
  'lookup.folder.failed': 'Der Ordner ließ sich nicht lesen.',
  'lookup.folder.read': '{files} Dateien aus {name} gelesen, {sections} Abschnitte. Nur im Speicher gehalten.',
  'lookup.folder.empty': 'Keine Markdown-Datei in {name}.',
  'lookup.folder.partial': 'Früh beendet: {reason}.',
  'lookup.folder.left': 'Ausgelassen: {large} zu groß, {unreadable} nicht lesbar, {depth} Ordner zu tief.',
  'lookup.folder.reason.count': 'mehr als {n} Dateien',
  'lookup.folder.reason.total': 'mehr als {n} MB Text',
  'lookup.source.folder': 'Ordner: {name}',
  'lookup.where': 'in {file}',
  'lookup.pin': 'Befehle der Engine im Commit {commit}.',
};

export type { LookupKey };

/** Every key of the page (for the tests). */
export const LOOKUP_KEYS = Object.keys(EN) as LookupKey[];

/** Whether `key` is a word of the page Look up (else one of the page, `i18n`). */
export function isLookupKey(key: string): key is LookupKey {
  return Object.hasOwn(EN, key);
}

/** A word of the page Look up. */
export function lookupText(lang: Lang, key: LookupKey, params: Record<string, string | number> = {}): string {
  const text: string = lang === 'de' ? DE[key] : EN[key];
  return text.replace(/\{(\w+)\}/g, (all, k: string) => (Object.hasOwn(params, k) ? String(params[k]) : all));
}

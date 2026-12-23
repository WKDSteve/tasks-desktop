// The words of the dialog "Path from a draft" (`views/PathDraftDialog.svelte`) and its button in the view of the paths,
// English and German. They live here and not in `i18n`: the dialog is a chunk of its own, and its words come with it
// (the start of the page has a budget, tools/check-bundle-size.py).

import type { Lang } from './i18n';

const EN = {
  'pathdraft.open': 'From a draft',
  'pathdraft.open_hint': 'Make a whole learning path from the text of a draft. The engine checks it first and writes nothing while it finds something wrong.',
  'pathdraft.title': 'Learning path from a draft',
  'pathdraft.area': 'Area',
  'pathdraft.file': 'Draft file (.md)',
  'pathdraft.text': 'Text of the draft',
  'pathdraft.hint.area': 'The area the path is made in.',
  'pathdraft.hint.text': 'The whole draft: frontmatter and the points. The engine checks it as it checks a path; a problem is shown with its line.',
  'pathdraft.limit': '{bytes} of {max} bytes',
  'pathdraft.too_large': 'The draft is larger than the {max} bytes the engine takes: it is not sent.',
  'pathdraft.file_large': 'This file is larger than the {max} bytes the engine takes: it is not read.',
  'pathdraft.file_failed': 'The file could not be read.',
  'pathdraft.empty': 'Paste or pick the draft.',
  'pathdraft.checking': 'Checking the draft …',
  'pathdraft.findings': 'The engine found {n} problem(s); nothing is written. Pick one to go to its line.',
  'pathdraft.finding': 'Line {line}, {code}: {message}',
  'pathdraft.hints': 'Hints (they do not stop it)',
  'pathdraft.passed': 'Nothing wrong: this draft can be made into the path {id}.',
  'pathdraft.passed_renamed': ' The name was taken, so it gets another one.',
  'pathdraft.promoted': '{n} point(s) become tasks as it is made.',
  'pathdraft.refused': 'The engine did not take the draft: {why}',
  'pathdraft.no_why': 'no reason given',
  'pathdraft.create': 'Create the path',
  'pathdraft.created': 'The path {id} is made.',
  'pathdraft.open_path': 'Open the path',
  'pathdraft.close': 'Close',
};

type PathDraftKey = keyof typeof EN;

const DE: Record<PathDraftKey, string> = {
  'pathdraft.open': 'Aus einem Entwurf',
  'pathdraft.open_hint': 'Macht aus dem Text eines Entwurfs einen ganzen Lernpfad. Die Engine prüft ihn zuerst und schreibt nichts, solange sie etwas Falsches findet.',
  'pathdraft.title': 'Lernpfad aus einem Entwurf',
  'pathdraft.area': 'Bereich',
  'pathdraft.file': 'Entwurfsdatei (.md)',
  'pathdraft.text': 'Text des Entwurfs',
  'pathdraft.hint.area': 'Der Bereich, in dem der Pfad angelegt wird.',
  'pathdraft.hint.text': 'Der ganze Entwurf: Kopf und Punkte. Die Engine prüft ihn wie einen Pfad; ein Problem steht mit seiner Zeile da.',
  'pathdraft.limit': '{bytes} von {max} Byte',
  'pathdraft.too_large': 'Der Entwurf ist größer als die {max} Byte, die die Engine nimmt: er wird nicht gesendet.',
  'pathdraft.file_large': 'Diese Datei ist größer als die {max} Byte, die die Engine nimmt: sie wird nicht gelesen.',
  'pathdraft.file_failed': 'Die Datei ließ sich nicht lesen.',
  'pathdraft.empty': 'Entwurf einfügen oder wählen.',
  'pathdraft.checking': 'Der Entwurf wird geprüft …',
  'pathdraft.findings': 'Die Engine fand {n} Problem(e); es wird nichts geschrieben. Eines wählen, um zu seiner Zeile zu springen.',
  'pathdraft.finding': 'Zeile {line}, {code}: {message}',
  'pathdraft.hints': 'Hinweise (sie halten ihn nicht auf)',
  'pathdraft.passed': 'Nichts falsch: aus diesem Entwurf kann der Pfad {id} werden.',
  'pathdraft.passed_renamed': ' Der Name war vergeben, er bekommt einen anderen.',
  'pathdraft.promoted': '{n} Punkt(e) werden beim Anlegen zu Tasks.',
  'pathdraft.refused': 'Die Engine nahm den Entwurf nicht: {why}',
  'pathdraft.no_why': 'ohne Grund',
  'pathdraft.create': 'Pfad anlegen',
  'pathdraft.created': 'Der Pfad {id} ist angelegt.',
  'pathdraft.open_path': 'Pfad öffnen',
  'pathdraft.close': 'Schließen',
};

export type { PathDraftKey };

export function isPathDraftKey(key: string): key is PathDraftKey {
  return Object.prototype.hasOwnProperty.call(EN, key);
}

export function pathDraftText(lang: Lang, key: PathDraftKey, params: Record<string, string | number> = {}): string {
  const text = (lang === 'de' ? DE : EN)[key];
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole));
}

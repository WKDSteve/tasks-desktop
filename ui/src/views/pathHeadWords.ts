// The words of the form of a path's head (PathHead.svelte), in both languages. They are here and not in
// `i18n-de`/`i18n-en` because only that form, which is loaded on demand, uses them (tools/check-bundle-size.py; the
// start is at its budget). The words the path view itself shows (the button, the title of the form) stay in the tables.

import type { Lang } from '../lib/i18n';

const WORDS = {
  de: {
    'hint': 'Der Kopf der Pfad-Datei. Die Engine schreibt die Änderung und prüft sie (ein unbekanntes Projekt, ein Icon, das keins ist, werden mit Grund abgelehnt).',
    'title': 'Titel',
    'title_missing': 'Ein Titel ist nötig.',
    'status': 'Stand',
    'project': 'Projekt',
    'no_project': '(keins)',
    'plan': 'Plan',
    'no_plan': '(keiner)',
    'phase': 'Etappe',
    'no_phase': '(keine)',
    'due': 'Zieldatum',
    'areas': 'Bereiche',
    'areas_hint': 'Komma getrennt',
    'tags': 'Tags',
    'tags_hint': 'Wörter, Komma getrennt',
    'links': 'Links',
    'links_hint': 'Webadressen, Komma getrennt',
    'icon': 'Icon',
    'icon_hint': 'Ein Emoji, eine Bilddatei unter assets/ oder ein Icon-Wort',
    'cover': 'Titelbild',
    'no_cover': '(keins)',
    'no_pictures': 'Titelbilder sind Bilder im Ordner assets/ des Pfads; dort liegt noch keins.',
    'save': 'Kopf speichern',
    'cancel': 'Abbrechen',
    'unchanged': 'Nichts geändert.',
    'hint.title': 'Der Name des Pfads, wie er in der Liste steht. Die ID (der Dateiname) bleibt.',
    'hint.status': 'Wo der Pfad als Ganzes steht: in Planung, läuft oder zurückgestellt. Erledigt wird ein Pfad, wenn alle Punkte zu sind.',
    'hint.project': 'Das Projekt, zu dem der Pfad gehört; leer nimmt ihn aus dem Projekt.',
    'hint.plan': 'Der Plan, den der Pfad vorbereitet; leer nimmt ihn aus dem Plan. Ein Pfad darf zugleich zu einem Plan und einem Projekt gehören. Er ist keine Task: Er hält den Plan nicht offen.',
    'hint.phase': 'Die Etappe des Plans, zu der der Pfad gehört, ohne Plan die Etappe des Projekts.',
    'hint.due': 'Der Tag, bis zu dem der Pfad fertig sein soll. Mit geplanten Stunden an den Punkten ({h=N}) steht am Pfad und unter „Lernzeit“, wie viele Stunden je Woche es bis dahin braucht. Leer entfernt ihn.',
    'hint.areas': 'Die Bereiche, die der Pfad berührt, Komma getrennt.',
    'hint.tags': 'Tags des Pfads, Komma getrennt; on-workstation und not-on-workstation gehen an die Tasks, zu denen Lernpunkte befördert werden. Leer entfernt sie.',
    'hint.links': 'Webadressen (http oder https), die oben am Pfad stehen, Komma getrennt.',
    'hint.icon': 'Ein Emoji, eine Bilddatei unter assets/ des Pfads (assets/icon.png) oder ein Icon-Wort; leer entfernt es.',
    'hint.cover': 'Ein Bild aus assets/ des Pfads, groß über dem Pfad; leer entfernt es.',
  },
  en: {
    'hint': 'The head of the path file. The engine writes the change and checks it (an unknown project, an icon that is none, are refused with the reason).',
    'title': 'Title',
    'title_missing': 'A title is needed.',
    'status': 'Status',
    'project': 'Project',
    'no_project': '(none)',
    'plan': 'Plan',
    'no_plan': '(none)',
    'phase': 'Stage',
    'no_phase': '(none)',
    'due': 'Target day',
    'areas': 'Areas',
    'areas_hint': 'Comma separated',
    'tags': 'Tags',
    'tags_hint': 'words, comma separated',
    'links': 'Links',
    'links_hint': 'Web addresses, comma separated',
    'icon': 'Icon',
    'icon_hint': 'An emoji, an image file below assets/ or an icon word',
    'cover': 'Cover',
    'no_cover': '(none)',
    'no_pictures': 'Covers are pictures in the folder assets/ of the path; there is none yet.',
    'save': 'Save head',
    'cancel': 'Cancel',
    'unchanged': 'Nothing changed.',
    'hint.title': 'The name of the path as the list shows it. The id (the file name) stays.',
    'hint.status': 'Where the path stands as a whole: planning, doing or parked. A path is finished when every point is closed.',
    'hint.project': 'The project the path belongs to; empty takes it out of the project.',
    'hint.plan': 'The plan the path prepares; empty takes it out of the plan. A path may be part of a plan and a project at once. It is no task: it does not keep the plan open.',
    'hint.phase': 'The stage of the plan the path belongs to, without a plan the stage of the project.',
    'hint.due': 'The day the path should be done by. With planned hours on the points ({h=N}) the path and the view “Learning time” say how many hours a week it takes until then. Empty removes it.',
    'hint.areas': 'The areas the path touches, comma separated.',
    'hint.tags': 'Tags of the path, comma separated; on-workstation and not-on-workstation go to the tasks its points are promoted to. Empty removes them.',
    'hint.links': 'Web addresses (http or https) shown at the top of the path, comma separated.',
    'hint.icon': 'An emoji, an image file below assets/ of the path (assets/icon.png) or an icon word; empty removes it.',
    'hint.cover': 'A picture from assets/ of the path, shown large above the path; empty removes it.',
  },
} as const;

export type HeadWord = keyof (typeof WORDS)['en'];

/** A word of the form in the language of the page, `{name}` filled from `params`. */
export function headWord(lang: Lang, key: HeadWord, params: Record<string, string | number> = {}): string {
  const table: Record<HeadWord, string> = lang === 'de' ? WORDS.de : WORDS.en;
  return table[key].replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : all));
}

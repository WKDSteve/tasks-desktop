// The hints of the views on their tabs, and of what is made and read in for the contacts. They stand here, not in the
// language files, and the page loads this part after its start (App.svelte), so the start stays within its budget
// (tools/check-bundle-size.py).

const HINTS = {
  en: {
    'family.stats': 'The open tasks in numbers: every card at a glance, or by tab the areas, the history of a figure and the headline numbers.',
    'family.time': 'The tasks on their days: the planning calendar, the task calendar for looking back and the timeline, as tabs of one page.',
    'family.badges': 'The badges of all learning paths, earned and open, and below them the rewards you promised yourself.',
    'family.knowledge': 'What you can prove and what you wrote down: the evidence of all learning paths, and their notes, links and images.',
    'nav.calendar': 'The open tasks on their days: a month or a week, with the bar from start to due. Drag a task onto a day to set its due date.',
    'nav.worktime': 'The hours of your calendar entries per day, week, month and year, the year as a heatmap; a day opens its plan in quarter hours, where a click or a drag makes an entry.',
    'nav.taskcalendar': 'Every task, open and finished, on the day of a date of your choice (made, finished, due, start, changed, reminder): tiles per day, a density for the year, the filter of the list on.',
    'nav.timeline': 'The open tasks as bars from start to due, grouped by plan or area, with a line for today and the dependencies as arrows. Drag a bar or one of its ends to change the dates. In the mode Actual: how long tasks took, made to finished, also the finished ones.',
    'nav.reminders': 'Every reminder, of open and of finished tasks, by day, with a mark on those that are due. Choose some and send them to an e-mail address.',
    'nav.stats': 'The whole vault at a glance: per area how many open tasks, by status, effort, kind, priority or readiness.',
    'nav.abnahme': 'The open live checks: a test sheet that waits for your judgement, one by hand, and the checks without a sheet. Look, tick the points.',
    'nav.decisions': 'What AI sessions decided by themselves, one at a time: say that it fits, or what you want instead.',
    'nav.repostatus': 'A light for each repo of your tiles: its checkout (clean, changed, ahead, behind) and the CI of its newest push (green, red, running, queued, waiting for approval).',
    'nav.repos': 'Your repos as tiles in groups: a click opens the tasks of the area of a repo.',
    'nav.workorder': 'The open tasks of an area in the order to work through them, each with the reason for its place; move a row to set its place by hand.',
    'nav.cross': 'How the areas hang together: the links between the open tasks of different areas.',
    'nav.tree': 'The projects as a tree: its plans, and the open tasks in them. Open and close the nodes in place.',
    'nav.board': 'The tasks as cards in columns by status; drag a card to change its status.',
    'nav.inbox': 'Tasks that are still unsorted: without a priority, an effort or an actor.',
    'nav.contacts': 'The people you work with, one file each: name, organisation, role, mail addresses and phone numbers (a click writes or calls), time zone, tags and notes, with a search and filters.',
    'menu.contact': 'A contact of its own (a file in CONTACTS/ of the area): a name, and if you like an organisation, a role, mail addresses, phone numbers, a time zone, tags and notes.',
    'menu.contacts_import': 'Contacts from a vCard (.vcf) or CSV file (UTF-8) into an area: first a trial run shows what would be made, which are duplicates (a mail a contact already has: never overwritten) and what is not taken over; then you confirm.',
    'menu.contacts_export': 'The contacts as a vCard (3.0 or 4.0) or CSV file to save, all or of an area, a tag or an organisation. In a CSV a cell that a spreadsheet would read as a formula gets a leading apostrophe.',
    'nav.meetings': 'Every meeting of the vault in one list: today, this week, later, the series and the past ones (with a note when the minutes or the result are missing), with a search and filters.',
    'nav.statsareas': 'Per area the open tasks the filter keeps, a bar cut up by one field, and the same numbers as a table.',
    'nav.statshistory': 'How a figure of the vault went over time, per day or week, cut up by the field of the statistics where the engine counts it.',
    'nav.statsfigures': 'The headline numbers of the open tasks as tiles: open, ready, doing, blocked, quick wins, without effort, and the effort in days.',
    'nav.brief': 'What a span of time held: commits by kind, finished and new tasks, and what was written about its hours.',
    'nav.machines': 'What each machine finished today, in 7 and 30 days, and which tasks are claimed on it now.',
  },
  de: {
    'family.stats': 'Die offenen Tasks in Zahlen: alle Karten auf einen Blick, oder je Reiter die Bereiche, der Verlauf einer Zahl und die Kennzahlen.',
    'family.time': 'Die Tasks an ihren Tagen: der Kalender zum Planen, der Tasks-Kalender zum Zurückblicken und die Zeitleiste, als Reiter einer Seite.',
    'family.badges': 'Die Abzeichen aller Lernpfade, verdiente und offene, und darunter die Belohnungen, die du dir versprochen hast.',
    'family.knowledge': 'Was du belegen kannst und was du notiert hast: die Nachweise aller Lernpfade und ihre Notizen, Links und Bilder.',
    'nav.calendar': 'Die offenen Tasks an ihren Tagen: ein Monat oder eine Woche, mit dem Balken von Start bis Fällig. Einen Task auf einen Tag ziehen setzt sein Fälligkeitsdatum.',
    'nav.worktime': 'Die Stunden deiner Kalendereinträge je Tag, Woche, Monat und Jahr, das Jahr als Heatmap; ein Tag öffnet seinen Plan in Viertelstunden, dort legt ein Klick oder Ziehen einen Eintrag an.',
    'nav.taskcalendar': 'Alle Tasks, offene und erledigte, am Tag eines wählbaren Datums (angelegt, erledigt, fällig, Start, geändert, Erinnerung): Kacheln je Tag, eine Dichte fürs Jahr, mit dem Filter der Liste.',
    'nav.timeline': 'Die offenen Tasks als Balken von Start bis Fällig, gruppiert nach Plan oder Bereich, mit einer Linie für heute und den Abhängigkeiten als Pfeilen. Einen Balken oder eines seiner Enden ziehen ändert die Daten. Im Modus Tatsächlich: wie lange Tasks gedauert haben, angelegt bis erledigt, auch die erledigten.',
    'nav.reminders': 'Alle Erinnerungen, von offenen und erledigten Tasks, nach Tag, mit einer Markierung an den fälligen. Einige auswählen und an eine E-Mail-Adresse schicken.',
    'nav.stats': 'Der ganze Vault auf einen Blick: je Bereich wie viele offene Tasks, nach Status, Aufwand, Art, Priorität oder Bereitschaft.',
    'nav.abnahme': 'Die offenen Live-Checks: ein Testblatt, das auf dein Urteil wartet, eines von Hand, und die Checks ohne Blatt. Ansehen, Punkte abhaken.',
    'nav.decisions': 'Was KI-Sitzungen selbst entschieden haben, eine nach der anderen: sag, dass es passt, oder was du stattdessen willst.',
    'nav.repostatus': 'Eine Ampel je Repo deiner Kacheln: sein Checkout (sauber, geändert, voraus, zurück) und die CI seines neuesten Push (grün, rot, läuft, wartet, wartet auf Freigabe).',
    'nav.repos': 'Deine Repos als Kacheln in Gruppen: ein Klick öffnet die Tasks des Bereichs eines Repos.',
    'nav.workorder': 'Die offenen Tasks eines Bereichs in der Reihenfolge, in der sie abzuarbeiten sind, jede mit dem Grund für ihren Platz; eine Zeile verschieben setzt ihren Platz von Hand.',
    'nav.cross': 'Wie die Bereiche zusammenhängen: die Verbindungen zwischen offenen Tasks verschiedener Bereiche.',
    'nav.tree': 'Die Projekte als Baum: ihre Pläne und die offenen Tasks darin. Die Knoten lassen sich an Ort und Stelle auf- und zuklappen.',
    'nav.board': 'Die Tasks als Karten in Spalten nach Status; eine Karte ziehen ändert den Status.',
    'nav.inbox': 'Tasks, die noch nicht eingeordnet sind: ohne Priorität, Aufwand oder Akteur.',
    'nav.contacts': 'Die Leute, mit denen du arbeitest, eine Datei je Person: Name, Organisation, Rolle, Mail-Adressen und Telefonnummern (ein Klick schreibt oder ruft an), Zeitzone, Tags und Notizen, mit Suche und Filter.',
    'menu.contact': 'Ein Kontakt für sich (eine Datei in CONTACTS/ des Bereichs): ein Name und, wenn du magst, Organisation, Rolle, Mail-Adressen, Telefonnummern, Zeitzone, Tags und Notizen.',
    'menu.contacts_import': 'Kontakte aus einer vCard- (.vcf) oder CSV-Datei (UTF-8) in einen Bereich: erst zeigt ein Probelauf, was angelegt würde, welche Dubletten sind (eine Mail, die schon ein Kontakt hat: nie überschrieben) und was nicht übernommen wird; dann bestätigst du.',
    'menu.contacts_export': 'Die Kontakte als vCard- (3.0 oder 4.0) oder CSV-Datei zum Speichern, alle oder die eines Bereichs, Tags oder einer Organisation. In einer CSV bekommt eine Zelle, die ein Tabellenprogramm als Formel lesen würde, einen Apostroph davor.',
    'nav.meetings': 'Alle Meetings des Vaults in einer Liste: heute, diese Woche, später, die Serien und die vergangenen (mit Hinweis, wenn Protokoll oder Ergebnis fehlt), mit Suche und Filter.',
    'nav.statsareas': 'Je Bereich die offenen Tasks, die der Filter lässt, als Balken nach einem Feld aufgeteilt, und dieselben Zahlen als Tabelle.',
    'nav.statshistory': 'Wie sich eine Zahl des Vaults über die Zeit entwickelt hat, je Tag oder Woche, aufgeteilt nach dem Feld der Statistik, wo die Engine es zählt.',
    'nav.statsfigures': 'Die Kennzahlen der offenen Tasks als Kacheln: offen, bereit, in Arbeit, blockiert, Quick Wins, ohne Aufwand und der Aufwand in Tagen.',
    'nav.brief': 'Was ein Zeitraum gebracht hat: Commits nach Art, erledigte und neue Tasks und was zu seinen Stunden geschrieben wurde.',
    'nav.machines': 'Was jeder Rechner heute, in 7 und 30 Tagen erledigt hat und welche Tasks dort gerade beansprucht sind.',
  },
} as const;

/** The hint of `group` (a view, a family of views, an action) in the language `lang`. */
export function groupHint(lang: string, group: string): string {
  const words: Record<string, string> = lang === 'de' ? HINTS.de : HINTS.en;
  return words[group] ?? '';
}

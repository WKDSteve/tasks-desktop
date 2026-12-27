// The words of the page of the machines and of the choice of a machine: they travel with those parts, not with the
// start of the app.

import type { Lang } from './i18n';

const en = {
  'machines.title': 'Statistics · Machines',
  'machines.intro':
    'What each machine finished, and which tasks are claimed on it now. A machine without a claimed task may still be busy or switched off; that is not known here.',
  'machines.reading': 'Reading …',
  'machines.failed': 'The machines could not be read.',
  'machines.tasks_failed': 'The finished tasks could not be read.',
  'machines.label': 'Name shown here',
  'machines.label_popup': 'A name of your own for this machine; left empty, its own is shown.',
  'machines.label_hint': 'Only on this page of this computer. The task files keep {name}.',
  'machines.finished_only': 'Only the finished tasks follow the chosen machine, the others are of all machines.',
  'machines.activity': 'Finished tasks, their effort and lead time are those of {name}. Created tasks and sessions are of all machines.',
  'machines.again': 'Read again',
  'machines.none': 'No task names a machine yet.',
  'machines.unknown': 'Unknown machine',
  'machines.here': 'this machine',
  'machines.free': 'No task claimed',
  'machines.since': 'by {by}, since {since}',
  'machines.today': 'Today',
  'machines.week': '7 days',
  'machines.month': '30 days',
  'machines.last': 'Last finished',
  'machines.never': 'nothing yet',
  'machines.details': 'Details',
  'machines.close': 'Close details',
  'machines.days': 'Finished per day',
  'machines.day': 'Day',
  'machines.count': 'Tasks',
  'machines.areas': 'Areas',
  'machines.tasks': 'Finished tasks of the last 30 days',
  'machines.no_tasks': 'No task was finished here in the last 30 days.',
  'machines.more': 'Only the newest {shown} of {total} are listed.',
  'machines.total': '{total} tasks finished in 30 days.',
  'machines.twice': 'A task worked on two machines counts on both, so the cards add up to more.',
  'machines.choice': 'Finished on',
  'machines.all': 'All machines',
  'machines.daily': 'Only the finished tasks are narrowed to a machine, not the open ones, created, changed or the balance.',
  'machines.gone': 'No finished task of the last 800 days names the chosen machine {name}.',
  'machines.elsewhere': 'The choice of the machine {name} does not apply here: what this page counts is of all machines.',
} as const;

export type MachinesKey = keyof typeof en;

const de: Record<MachinesKey, string> = {
  'machines.title': 'Statistik · Rechner',
  'machines.intro':
    'Was jeder Rechner erledigt hat und welche Tasks dort gerade beansprucht sind. Ein Rechner ohne beanspruchte Task kann trotzdem ausgelastet oder aus sein; das ist hier nicht bekannt.',
  'machines.reading': 'Lese …',
  'machines.failed': 'Die Rechner konnten nicht gelesen werden.',
  'machines.tasks_failed': 'Die erledigten Tasks konnten nicht gelesen werden.',
  'machines.label': 'Hier angezeigter Name',
  'machines.label_popup': 'Ein eigener Name für diesen Rechner; leer zeigt den echten.',
  'machines.label_hint': 'Nur auf dieser Seite auf diesem Rechner. In den Task-Dateien bleibt {name}.',
  'machines.finished_only': 'Nur die erledigten Tasks folgen der Rechner-Wahl, die anderen sind die aller Rechner.',
  'machines.activity': 'Erledigte Tasks, ihr Aufwand und ihre Durchlaufzeit sind die von {name}. Neue Tasks und Sitzungen sind die aller Rechner.',
  'machines.again': 'Neu lesen',
  'machines.none': 'Noch nennt keine Task einen Rechner.',
  'machines.unknown': 'Unbekannter Rechner',
  'machines.here': 'dieser Rechner',
  'machines.free': 'Keine Task beansprucht',
  'machines.since': 'von {by}, seit {since}',
  'machines.today': 'Heute',
  'machines.week': '7 Tage',
  'machines.month': '30 Tage',
  'machines.last': 'Zuletzt erledigt',
  'machines.never': 'noch nichts',
  'machines.details': 'Einzelheiten',
  'machines.close': 'Einzelheiten schließen',
  'machines.days': 'Erledigt je Tag',
  'machines.day': 'Tag',
  'machines.count': 'Tasks',
  'machines.areas': 'Bereiche',
  'machines.tasks': 'Erledigte Tasks der letzten 30 Tage',
  'machines.no_tasks': 'In den letzten 30 Tagen wurde hier nichts erledigt.',
  'machines.more': 'Nur die neuesten {shown} von {total} stehen hier.',
  'machines.total': '{total} Tasks in 30 Tagen erledigt.',
  'machines.twice': 'Eine Task, an der auf zwei Rechnern gearbeitet wurde, zählt bei beiden; die Karten ergeben zusammen mehr.',
  'machines.choice': 'Erledigt auf',
  'machines.all': 'Alle Rechner',
  'machines.daily': 'Nur die erledigten Tasks sind auf den Rechner eingegrenzt, nicht die offenen, neu, geändert oder der Saldo.',
  'machines.gone': 'Keine erledigte Task der letzten 800 Tage nennt den gewählten Rechner {name}.',
  'machines.elsewhere': 'Die Auswahl des Rechners {name} gilt hier nicht: was diese Seite zählt, ist von allen Rechnern.',
};

export function machinesText(lang: Lang, key: MachinesKey, params: Record<string, string | number> = {}): string {
  return (lang === 'de' ? de : en)[key].replace(/\{(\w+)\}/g, (all, name: string) => String(params[name] ?? all));
}

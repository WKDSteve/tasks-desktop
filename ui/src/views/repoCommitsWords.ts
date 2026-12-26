// The words of the commits of the repos (RepoCommits.svelte), in both languages: loaded with that piece only
// (tools/check-bundle-size.py).
import type { Lang } from '../lib/i18n';

const WORDS = {
  de: {
    'figure': 'Commits in den Repos',
    'before': 'davor {n}',
    'note': 'Deine Commits auf allen lokalen Zweigen, jeder einmal. Gezählte Repos der Ansicht Repos: {n}.',
    'work': 'Ausgelassene Arbeits-Repos: {n}.',
    'failed': 'Nicht gelesen: {names}.',
    'choose': 'Repos wählen',
    'hint.choose': 'Welche Repos mitzählen. Die Wahl bleibt in diesem Browser; ein neues Repo zählt von selbst mit.',
    'why.no_folder': 'Ordner fehlt',
    'why.not_a_repo': 'kein Git-Repo',
    'why.no_author': 'keine Adresse gesetzt',
    'sessions.with': 'Die Sessions zählen die Commits der gezählten Repos mit.',
    'sessions.cut': 'Nicht alle Commits der Repos sind dabei: ein Repo war nicht lesbar, oder es gibt mehr als 2000 je Repo oder 20000 zusammen.',
    'sessions.area': 'Mit gewähltem Bereich zählen die Sessions nur den Vault.',
    'why.no_git': 'git fehlt',
    'why.failed': 'zu langsam oder zu groß',
  },
  en: {
    'figure': 'Commits in the repos',
    'before': 'before {n}',
    'note': 'Your commits on all local branches, each once. Repos of the view Repos counted: {n}.',
    'work': 'Repos of the work left out: {n}.',
    'failed': 'Not read: {names}.',
    'choose': 'Choose repos',
    'hint.choose': 'Which repos are counted. The choice stays in this browser; a new repo counts by itself.',
    'why.no_folder': 'folder is gone',
    'why.not_a_repo': 'no git repo',
    'why.no_author': 'no address set',
    'sessions.with': 'The sessions count the commits of the counted repos too.',
    'sessions.cut': 'Not every commit of the repos is in: a repo could not be read, or there are more than 2000 of one or 20000 together.',
    'sessions.area': 'With an area chosen, the sessions count the vault only.',
    'why.no_git': 'git is missing',
    'why.failed': 'too slow or too large',
  },
} as const;

export function repoCommitsWord(lang: Lang, key: keyof (typeof WORDS)['en'], params: Record<string, string | number> = {}): string {
  return WORDS[lang === 'de' ? 'de' : 'en'][key].replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole));
}

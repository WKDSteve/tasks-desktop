// The folders sync services keep on the PC of the hub, and the files in them a task names (`cloud_refs`:
// `<service>:<path>`, written and checked by the engine). The page names a service and a path below its folder; where that
// folder is differs from device to device and is the hub's to know (`crates/tasks-hub/src/cloud.rs`).

import { megabytesText } from './recording';

/** What a reference or an entry of a folder is on this device. */
export type CloudState = 'file' | 'folder' | 'online_only' | 'missing' | 'no_service';

export interface CloudEntry {
  /** The name in a folder; of a task's reference: the reference as written. */
  name: string;
  state: CloudState;
  /** In bytes, of a file. */
  size?: number;
}

export interface CloudRoot {
  service: string;
  path: string;
  /** Entered by the person, not found by the hub. */
  own: boolean;
  /** The folder is there now (a drive may be unplugged). */
  there: boolean;
}

export interface Cloud {
  roots: CloudRoot[];
  /** The largest file taken as a copy, in MiB. */
  copy_max_mb: number;
}

/** One change of the settings; the folder itself is chosen in the folder dialog of the system, never named here. */
export type CloudChange = { pick: string } | { remove: string } | { copy_max_mb: number };

/** The services the hub looks for and those a person may enter, with the name each gives itself. */
export const SERVICES: ReadonlyMap<string, string> = new Map([
  ['onedrive', 'OneDrive'],
  ['dropbox', 'Dropbox'],
  ['google-drive', 'Google Drive'],
  ['nextcloud', 'Nextcloud'],
  ['icloud', 'iCloud'],
  ['sharepoint', 'SharePoint'],
]);

export const serviceName = (service: string): string => SERVICES.get(service) ?? service;

/** The service and the path of a reference; one without a colon is all path. */
export function refParts(reference: string): { service: string; path: string } {
  const at = reference.indexOf(':');
  return at < 0 ? { service: '', path: reference } : { service: reference.slice(0, at), path: reference.slice(at + 1) };
}

export const lastName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The path of `name` in the folder `path`. */
export const below = (path: string, name: string): string => (path === '' ? name : `${path}/${name}`);

/** A small file is taken as a copy, unless its content is only online; what is large, and a folder, as a reference. */
export function copies(entry: CloudEntry, maxMb: number): boolean {
  return entry.state === 'file' && (entry.size ?? 0) <= maxMb * 1024 * 1024;
}

/** The type of a file by its ending, as a file input of the browser gives it: it names the folder of the asset. */
export function typeOf(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'svg'].includes(ext)) return `image/${ext}`;
  if (['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv', '3gp'].includes(ext)) return `video/${ext}`;
  if (['m4a', 'mp3', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba', 'amr'].includes(ext)) return `audio/${ext}`;
  return '';
}

/** The size of a file: in kB while it is below 1 MB (a small file is not 0.0 MB), never 0 for one that holds something. */
export const sizeText = (lang: 'en' | 'de', bytes: number): string =>
  bytes >= 1024 * 1024 ? megabytesText(lang, bytes) : `${new Intl.NumberFormat(lang).format(Math.ceil(bytes / 1024))} kB`;

/** The words of the dialog and the list: they stand here, in the chunk of both, not in the language files. */
export const WORDS = {
  en: {
    title: 'File from a cloud folder',
    intro: 'The folders OneDrive, Dropbox and others keep on this PC. No service is asked and nothing is uploaded there.',
    services: 'Service',
    none: 'No folder of a cloud service was found on this PC. Enter one below.',
    here: 'You are here',
    top: 'Folder',
    empty: 'This folder is empty.',
    more: 'Only the first 1000 entries are shown.',
    loading: 'Reading the folder …',
    failed: 'The folder could not be read.',
    gone: 'The folder is not there right now.',
    folder: 'Folder',
    online: 'only online',
    chosen: 'Chosen: {name}',
    link: 'Attach as a reference',
    linkHere: 'Attach this folder as a reference',
    linkHint: 'The task names the file, which stays where it is. On another device it is found in the folder of the same service.',
    copy: 'Copy into the vault',
    copyBig: 'Larger than a copy may be ({max} MB).',
    copyOnline: 'The content is only online: a copy would download it. Make the file available on this PC first.',
    settings: 'Folders of this PC',
    own: 'entered',
    found: 'found',
    choose: 'Choose a folder …',
    chooseFor: 'Service',
    chooseHint: 'The service whose folder you choose: the hub remembers it for this PC only.',
    remove: 'Remove {name}',
    limit: 'Largest copy (MB)',
    limitHint: 'A larger file is attached as a reference only. 1 to 200, usually 5.',
    limitBad: 'A number from 1 to 200.',
    close: 'Close',
    list: 'Cloud folders',
    show: 'Show in its folder',
    showOf: 'Show {name} in its folder',
    drop: 'Remove',
    dropOf: 'Remove the reference to {name}',
    missing: 'not found here',
    no_service: 'not reachable: this device has no folder of {service}',
    unread: 'Whether the files are on this device could not be read.',
    copied: 'The file could not be read: {why}',
    twice: 'The task names it already.',
  },
  de: {
    title: 'Datei aus einem Cloud-Ordner',
    intro: 'Die Ordner, die OneDrive, Dropbox und andere auf diesem PC halten. Kein Dienst wird gefragt, nichts wird dorthin hochgeladen.',
    services: 'Dienst',
    none: 'Auf diesem PC wurde kein Ordner eines Cloud-Dienstes gefunden. Trage unten einen ein.',
    here: 'Du bist hier',
    top: 'Ordner',
    empty: 'Dieser Ordner ist leer.',
    more: 'Nur die ersten 1000 Einträge sind zu sehen.',
    loading: 'Der Ordner wird gelesen …',
    failed: 'Der Ordner konnte nicht gelesen werden.',
    gone: 'Der Ordner ist gerade nicht da.',
    folder: 'Ordner',
    online: 'nur online',
    chosen: 'Gewählt: {name}',
    link: 'Als Verweis anhängen',
    linkHere: 'Diesen Ordner als Verweis anhängen',
    linkHint: 'Die Task nennt die Datei, sie bleibt, wo sie ist. Auf einem anderen Gerät wird sie im Ordner desselben Dienstes gefunden.',
    copy: 'In den Vault kopieren',
    copyBig: 'Größer als eine Kopie sein darf ({max} MB).',
    copyOnline: 'Der Inhalt liegt nur online: Eine Kopie würde ihn herunterladen. Mach die Datei zuerst auf diesem PC verfügbar.',
    settings: 'Ordner dieses PCs',
    own: 'eingetragen',
    found: 'gefunden',
    choose: 'Ordner wählen …',
    chooseFor: 'Dienst',
    chooseHint: 'Der Dienst, dessen Ordner du wählst: Der Hub merkt ihn sich nur für diesen PC.',
    remove: '{name} entfernen',
    limit: 'Größte Kopie (MB)',
    limitHint: 'Eine größere Datei wird nur als Verweis angehängt. 1 bis 200, üblich 5.',
    limitBad: 'Eine Zahl von 1 bis 200.',
    close: 'Schließen',
    list: 'Cloud-Ordner',
    show: 'Im Ordner zeigen',
    showOf: '{name} im Ordner zeigen',
    drop: 'Entfernen',
    dropOf: 'Verweis auf {name} entfernen',
    missing: 'hier nicht gefunden',
    no_service: 'nicht erreichbar: Dieses Gerät hat keinen Ordner von {service}',
    unread: 'Ob die Dateien auf diesem Gerät liegen, konnte nicht gelesen werden.',
    copied: 'Die Datei konnte nicht gelesen werden: {why}',
    twice: 'Die Task nennt sie schon.',
  },
} as const;

/** A sentence of `WORDS` with its values. */
export const fill = (text: string, params: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => (Object.hasOwn(params, key) ? String(params[key]) : all));

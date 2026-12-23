// The text the page Look up shows from the build: the engine's command list and two of its public documents (frozen by
// tools/gen-reference.py at the commit of engine.lock) and the documents of this app. A module of its own, imported
// only by the view, so the texts (240 kB) come with the page and never with the start.

import { loadDocs } from './docs';
import { commandItems, documentTitle, lookupSources, sections, type LookupItem, type LookupSource } from './lookup';

/** The words the sources need from the page's language (the labels are the page's, the file names are not). */
export interface SourceLabels {
  commands: string;
  editor: string;
  workflows: string;
  app: string;
  usage: string;
  globals: string;
}

const REFERENCE_DOCS = import.meta.glob('../reference/docs/*.md', { query: '?raw', import: 'default' }) as Record<
  string,
  () => Promise<string>
>;

/** The text read from the build, before it is cut into entries (so a change of language does not read it again). */
export interface Reference {
  help: string;
  commit: string;
  editor: string;
  workflows: string;
  app: { id: string; title: string; text: string }[];
}

export async function loadReference(): Promise<Reference> {
  const doc = async (name: string): Promise<string> => {
    const load = REFERENCE_DOCS[`../reference/docs/${name}`];
    return load ? load() : '';
  };
  const [help, commit, editor, workflows, app] = await Promise.all([
    import('../reference/commands.txt?raw').then((m) => m.default),
    import('../reference/engine-commit.txt?raw').then((m) => m.default.trim()),
    doc('COMMANDS.md'),
    doc('WORKFLOWS.md'),
    loadDocs(),
  ]);
  return { help, commit, editor, workflows, app };
}

/** The sources in the order of the outline, with the words of the page's language. */
export function sourcesOf(ref: Reference, labels: SourceLabels, folder?: { label: string; items: LookupItem[] }): LookupSource[] {
  return lookupSources([
    { id: 'commands', label: labels.commands, items: commandItems(ref.help, { usage: labels.usage, globals: labels.globals }) },
    { id: 'editor', label: labels.editor, items: sections(ref.editor, 'editor', documentTitle(ref.editor, 'COMMANDS')) },
    { id: 'workflows', label: labels.workflows, items: sections(ref.workflows, 'workflows', documentTitle(ref.workflows, 'WORKFLOWS')) },
    { id: 'app', label: labels.app, items: ref.app.flatMap((d) => sections(d.text, 'app', d.title).map((s) => ({ ...s, id: `app:${d.id}:${s.id.slice(4)}` }))) },
    ...(folder ? [{ id: 'folder', label: folder.label, items: folder.items }] : []),
  ]);
}

// How a text goes to the clipboard: rich text (HTML beside the Markdown), the links written out, or as it is. The
// conversion is the kit's (`appkit-ui/copy`, loaded when a copy is asked for: it brings the Markdown parser); this file
// holds what the page decides: the order of the choices, their words, and the choice read back from the browser.
// The same three formats as `:Markdown copy html|plain|raw` of markdown.nvim and the copy of casedesk-web.

import type { CopyFormat } from 'appkit-ui/copy';
import type { Key } from './i18n';

/** The choices of a copy of a text, the default first (only the types come from the kit: it is not loaded here). */
export const COPY_CHOICES: readonly CopyFormat[] = ['html', 'plain', 'raw'];

/** The choice kept in the browser, rich text when there is none or it is unknown. */
export function readCopyFormat(raw: string | null): CopyFormat {
  return COPY_CHOICES.find((format) => format === raw) ?? 'html';
}

/** The name of a choice beside a copy button ("Rich text"), and its hint. */
export const COPY_NAMES: Readonly<Record<CopyFormat, { name: Key; hint: Key }>> = {
  html: { name: 'copyas.name.html', hint: 'copyas.hint.html' },
  plain: { name: 'copyas.name.plain', hint: 'copyas.hint.plain' },
  raw: { name: 'copyas.name.raw', hint: 'copyas.hint.raw' },
};

/**
 * The copies of an export as Markdown in the order a menu offers them: as it is first (the entry that was there),
 * then rich text and the links written out. `format` is the word in "Copy as {format}".
 */
export const MARKDOWN_COPIES: readonly { as: CopyFormat; format: Key }[] = [
  { as: 'raw', format: 'copyas.export.raw' },
  { as: 'html', format: 'copyas.export.html' },
  { as: 'plain', format: 'copyas.export.plain' },
];

// The highlighter of the kit (`appkit-ui/highlight`: the colours of a code block as runs, no HTML) as a chunk of its
// own: a text with a code block (the detail of a task, a report) and the file view take it, the start of the page does
// not (its budget, tools/check-bundle-size.py). A text whose code blocks are drawn before the chunk has come shows them
// plain and colours them once it is there.
import { loader } from './loader';

export const loadHighlight = loader(() => import('appkit-ui/highlight'));

/** Whether a Markdown text has a fenced code block (a line that starts with ``` or ~~~, up to three spaces in). */
export function hasFence(text: string): boolean {
  return /^ {0,3}(?:```|~~~)/m.test(text);
}

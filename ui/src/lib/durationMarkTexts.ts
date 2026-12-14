// The words of the mark before the length in the dialog Options (`views/OptionsDurationMark.svelte`), English and
// German; they come with the chunk of the dialog (lib/chunkTexts.ts), not with the start.

import { chunkTexts } from './chunkTexts';

const EN = {
  'mark.legend': 'Mark before the length (calendar)',
  'mark.preview': 'A block shows:',
  'mark.builtin': 'Hourglass',
  'mark.builtin.hint': 'The hourglass of the page before the length of a block in the week and the day; for this vault.',
  'mark.char': 'Characters',
  'mark.char.hint': 'Up to {n} characters of your own (an emoji counts as one) before the length of a block; for this vault.',
  'mark.char.label': 'Characters (at most {n})',
  'mark.svg': 'An SVG of your own',
  'mark.svg.hint': 'A picture of your own as an SVG file of at most {kb} kB before the length of a block; for this vault. It is drawn in the colour of the text.',
  'mark.svg.label': 'SVG file (at most {kb} kB)',
  'mark.svg.mono': 'A multi-coloured SVG is shown in one colour, the colour of the text: only where it is opaque counts.',
  'mark.svg.kept': 'An SVG of your own is chosen; another file replaces it.',
  'mark.svg.failed': 'The picture did not load; the hourglass stands in its place.',
  'mark.problem.empty': 'Nothing given: the mark stays as it was.',
  'mark.problem.chars': 'At most {n} characters, and no control characters (nor any that turn the direction of the text).',
  'mark.problem.size': 'The file is larger than {kb} kB.',
  'mark.problem.svg': 'This is no SVG picture: it needs an <svg> on top and must be well formed.',
};

const DE: Record<keyof typeof EN, string> = {
  'mark.legend': 'Zeichen vor der Dauer (Kalender)',
  'mark.preview': 'Ein Block zeigt:',
  'mark.builtin': 'Sanduhr',
  'mark.builtin.hint': 'Die Sanduhr der Seite vor der Dauer eines Blocks in Woche und Tag; für diesen Vault.',
  'mark.char': 'Zeichen',
  'mark.char.hint': 'Bis zu {n} eigene Zeichen (ein Emoji zählt als eines) vor der Dauer eines Blocks; für diesen Vault.',
  'mark.char.label': 'Zeichen (höchstens {n})',
  'mark.svg': 'Eigenes SVG',
  'mark.svg.hint': 'Ein eigenes Bild als SVG-Datei von höchstens {kb} kB vor der Dauer eines Blocks; für diesen Vault. Es wird in der Textfarbe gezeichnet.',
  'mark.svg.label': 'SVG-Datei (höchstens {kb} kB)',
  'mark.svg.mono': 'Ein mehrfarbiges SVG wird einfarbig in der Textfarbe gezeigt: es zählt nur, wo es deckt.',
  'mark.svg.kept': 'Ein eigenes SVG ist gewählt; eine andere Datei ersetzt es.',
  'mark.svg.failed': 'Das Bild hat nicht geladen; an seiner Stelle steht die Sanduhr.',
  'mark.problem.empty': 'Nichts angegeben: das Zeichen bleibt, wie es war.',
  'mark.problem.chars': 'Höchstens {n} Zeichen und keine Steuerzeichen (auch keine, die die Schreibrichtung umdrehen).',
  'mark.problem.size': 'Die Datei ist größer als {kb} kB.',
  'mark.problem.svg': 'Das ist kein SVG-Bild: es braucht ein <svg> oben und muss wohlgeformt sein.',
};

export type DurationMarkKey = keyof typeof EN;
export const durationMarkTexts = chunkTexts<DurationMarkKey>(EN, DE);

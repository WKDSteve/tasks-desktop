/** What a key press adds to the title of a dialog that was asked for and is not drawn yet. */
export interface TypedKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  getModifierState(name: string): boolean;
}

/**
 * New task is a chunk of its own: until it is there, the letters after `c` have no field to go to, and the page must not
 * take them for its shortcuts. Gives the title with the key in it, or `null` for a key that is none of a text (a
 * shortcut with Ctrl, a key of the keyboard's input method): the page handles that one as ever.
 */
export function typedAhead(title: string, event: TypedKey): string | null {
  // AltGr is Ctrl and Alt on Windows, and types a letter (`@`, `ł`).
  const types = event.getModifierState('AltGraph') || !(event.ctrlKey || event.metaKey || event.altKey);
  if (!types || event.isComposing) return null;
  if (event.key === 'Backspace') return [...title].slice(0, -1).join('');
  if ([...event.key].length === 1) return event.repeat ? title : title + event.key;
  // Enter would send a form that nobody saw yet, Tab would leave it: neither does anything.
  return event.key === 'Enter' || event.key === 'Tab' ? title : null;
}

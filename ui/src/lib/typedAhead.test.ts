import { describe, expect, it } from 'vitest';
import { typedAhead, type TypedKey } from './typedAhead';

const press = (key: string, more: Partial<TypedKey> & { altGraph?: boolean } = {}): TypedKey => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
  getModifierState: (name) => name === 'AltGraph' && more.altGraph === true,
  ...more,
});
const typed = (...keys: string[]) => keys.reduce((title, key) => typedAhead(title, press(key)) ?? title, '');

describe('what is typed before New task is drawn', () => {
  it('goes to the title: letters in their case, spaces, a letter of two code units, and Backspace', () => {
    expect(typed('F', 'i', 'x', ' ', 'ü', '😀', 'y', 'Backspace')).toBe('Fix ü😀');
    expect(typed('a', '😀', 'Backspace')).toBe('a');
    expect(typed('Backspace')).toBe('');
  });

  it('takes a letter of AltGr, and leaves a shortcut and the input method to the page', () => {
    expect(typedAhead('a', press('@', { ctrlKey: true, altKey: true, altGraph: true }))).toBe('a@');
    expect(typedAhead('a', press('k', { ctrlKey: true }))).toBeNull();
    expect(typedAhead('a', press('k', { metaKey: true }))).toBeNull();
    expect(typedAhead('a', press('k', { isComposing: true }))).toBeNull();
    expect(typedAhead('a', press('Escape'))).toBeNull();
    expect(typedAhead('a', press('ArrowDown'))).toBeNull();
  });

  it('sends nothing with Enter, and does not count a key that is held', () => {
    expect(typedAhead('a', press('Enter'))).toBe('a');
    expect(typedAhead('a', press('Tab'))).toBe('a');
    expect(typedAhead('', press('c', { repeat: true }))).toBe('');
  });
});

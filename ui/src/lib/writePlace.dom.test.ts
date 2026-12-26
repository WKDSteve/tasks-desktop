// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { insertAtPlace, watchWriting, writePlaceIn } from './writePlace';

let stop: () => void = () => undefined;
afterEach(() => {
  stop();
  document.body.replaceChildren();
});

function page(): { root: HTMLElement; a: HTMLTextAreaElement; b: HTMLTextAreaElement; search: HTMLInputElement; own: HTMLTextAreaElement; outside: HTMLTextAreaElement } {
  document.body.innerHTML =
    '<textarea id="outside"></textarea><div id="root"><textarea id="a"></textarea><textarea id="b"></textarea><input id="search"><div data-own><textarea id="own"></textarea><button id="go">go</button></div></div>';
  const q = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  return { root: q('root'), a: q('a'), b: q('b'), search: q('search'), own: q('own'), outside: q('outside') };
}
const skip = (el: Element) => el.closest('[data-own]') !== null;

describe('the place somebody writes at', () => {
  it('is the text field within the root that last had the focus, not a field of another kind, of the asker or outside', () => {
    const { root, a, b, search, own, outside } = page();
    stop = watchWriting(document);
    expect(writePlaceIn(root, skip)).toBeNull();
    a.focus();
    expect(writePlaceIn(root, skip)).toBe(a);
    b.focus();
    search.focus();
    own.focus();
    outside.focus();
    document.getElementById('go')!.focus();
    expect(writePlaceIn(root, skip)).toBe(b);
    a.focus();
    expect(writePlaceIn(root, skip)).toBe(a);
  });

  it('knows a field that had the focus before the watching began, and none that only comes after it ended', () => {
    const { root, a, b } = page();
    a.focus();
    stop = watchWriting(document);
    expect(writePlaceIn(root, skip)).toBe(a);
    stop();
    b.focus();
    expect(writePlaceIn(root, skip)).toBe(a);
  });

  it('is none once the field is gone, read-only or disabled', () => {
    const { root, a, b } = page();
    stop = watchWriting(document);
    a.focus();
    a.readOnly = true;
    expect(writePlaceIn(root, skip)).toBeNull();
    a.readOnly = false;
    a.disabled = true;
    expect(writePlaceIn(root, skip)).toBeNull();
    b.focus();
    b.remove();
    expect(writePlaceIn(root, skip)).toBeNull();
  });
});

describe('text put at the place', () => {
  function field(value: string, from: number, to = from): HTMLTextAreaElement {
    const f = document.createElement('textarea');
    document.body.append(f);
    f.value = value;
    f.setSelectionRange(from, to);
    return f;
  }

  it('goes to the caret, with a blank where it would touch a word, and tells the page', () => {
    const heard: string[] = [];
    const f = field('We agreed. Next', 10);
    f.addEventListener('input', () => heard.push(f.value));
    expect(insertAtPlace(f, '[05:12](a.webm#t=312)')).toBe(true);
    expect(f.value).toBe('We agreed. [05:12](a.webm#t=312) Next');
    expect(heard).toEqual([f.value]);
    expect(document.activeElement).toBe(f);
    // the caret stands behind the link
    expect(f.selectionStart).toBe('We agreed. [05:12](a.webm#t=312)'.length);

    const empty = field('', 0);
    insertAtPlace(empty, '[00:07](a.webm#t=7)');
    expect(empty.value).toBe('[00:07](a.webm#t=7)');
  });

  it('replaces no text: what was selected in the field when it was left stays, and the text goes behind it', () => {
    const f = field('at XX.', 3, 5);
    expect(insertAtPlace(f, '[00:07](a.webm#t=7)')).toBe(true);
    expect(f.value).toBe('at XX [00:07](a.webm#t=7).');
    expect([f.selectionStart, f.selectionEnd]).toEqual(Array(2).fill('at XX [00:07](a.webm#t=7)'.length));

    const all = field('Keep every word', 0, 15);
    insertAtPlace(all, '[00:07](a.webm#t=7)');
    expect(all.value).toBe('Keep every word [00:07](a.webm#t=7)');
  });

  it('changes nothing in a field that takes no text', () => {
    const f = field('kept', 4);
    f.readOnly = true;
    expect(insertAtPlace(f, 'x')).toBe(false);
    expect(f.value).toBe('kept');
  });
});

// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReportTools from './ReportTools.svelte';

// jsdom has neither a layout nor the highlights of CSS: what is held here is the way of a browser without them, and
// what the bar offers. The highlights, the scrolling and axe are held in the browser (e2e/reports.spec.ts).

let bar: ReturnType<typeof mount> | undefined;
let text: HTMLElement;

beforeEach(() => {
  const box = { top: 0, bottom: 10 } as DOMRect;
  Range.prototype.getBoundingClientRect = () => box;
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollBy = vi.fn();
  text = document.createElement('div');
  document.body.append(text);
});

afterEach(async () => {
  if (bar) await unmount(bar);
  bar = undefined;
  document.body.replaceChildren();
});

function show(html: string): { field: HTMLInputElement; told: () => string } {
  text.innerHTML = html;
  bar = mount(ReportTools, { target: document.body, props: { lang: 'en', text, drawn: 0 } });
  flushSync();
  const field = document.querySelector<HTMLInputElement>('[data-report-find]')!;
  return { field, told: () => document.querySelector('[data-report-found]')!.textContent };
}

function type(field: HTMLInputElement, value: string): void {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

const press = (field: HTMLInputElement, key: string, shiftKey = false): void => {
  field.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
  flushSync();
};
const framed = (): string[] => [...text.querySelectorAll('.report-find-now')].map((el) => el.id);

describe('the bar above the text of a document', () => {
  it('frames the hit in a browser without highlights, one at a time, and leaves selection and focus alone', () => {
    const { field, told } = show('<p id="a">word</p><p id="b">a word</p>');
    field.focus();
    type(field, 'word');
    expect([told(), framed()]).toEqual(['1 of 2', ['a']]);
    press(field, 'Enter');
    expect([told(), framed()]).toEqual(['2 of 2', ['b']]);
    press(field, 'Enter');
    expect([told(), framed()]).toEqual(['1 of 2', ['a']]);
    press(field, 'Enter', true);
    expect([told(), framed()]).toEqual(['2 of 2', ['b']]);
    expect(document.activeElement).toBe(field);
    expect(String(document.getSelection())).toBe('');
    press(field, 'Escape');
    expect([field.value, told(), framed()]).toEqual(['', '', []]);
  });

  it('lists the headings without the title and without those in a quote; a single one needs no contents', () => {
    show('<h3 class="md-h">Title</h3><h4 class="md-h">One</h4><h5 class="md-h">Two</h5><blockquote><h4 class="md-h">No</h4></blockquote>');
    expect([...document.querySelectorAll('[data-report-contents] li')].map((el) => el.textContent.trim())).toEqual(['One', 'Two']);
  });

  it('has no contents for one heading', () => {
    show('<h3 class="md-h">Title</h3><h4 class="md-h">One</h4>');
    expect(document.querySelector('[data-report-contents]')).toBeNull();
  });
});

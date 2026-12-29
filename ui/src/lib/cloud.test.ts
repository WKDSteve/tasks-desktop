import { describe, expect, it } from 'vitest';
import { below, copies, fill, lastName, refParts, serviceName, sizeText, typeOf, WORDS } from './cloud';

describe('a reference to a file of a cloud folder', () => {
  it('is a service and a path', () => {
    expect(refParts('google-drive:Pläne/a b.pdf')).toEqual({ service: 'google-drive', path: 'Pläne/a b.pdf' });
    expect(refParts('odd')).toEqual({ service: '', path: 'odd' });
    expect([lastName('a/b.pdf'), lastName('b.pdf'), below('', 'a'), below('a', 'b')]).toEqual(['b.pdf', 'b.pdf', 'a', 'a/b']);
    expect([serviceName('onedrive'), serviceName('my-box')]).toEqual(['OneDrive', 'my-box']);
  });

  it('a file up to the limit is a copy; a larger one, one only online and a folder are not', () => {
    const mb = 1024 * 1024;
    expect(copies({ name: 'a', state: 'file', size: 5 * mb }, 5)).toBe(true);
    expect(copies({ name: 'a', state: 'file', size: 5 * mb + 1 }, 5)).toBe(false);
    expect(copies({ name: 'a', state: 'online_only', size: 1 }, 5)).toBe(false);
    expect(copies({ name: 'a', state: 'folder' }, 5)).toBe(false);
  });

  it('a copy gets the type its folder of the task hangs on', () => {
    expect([typeOf('a.PNG'), typeOf('a.mp4'), typeOf('a.mp3'), typeOf('a.pdf'), typeOf('png')]).toEqual(['image/png', 'video/mp4', 'audio/mp3', '', 'image/png']);
  });

  it('a small file has its size in kB', () => {
    expect([sizeText('en', 0), sizeText('en', 8), sizeText('de', 1025), sizeText('en', 1024 * 1024)]).toEqual(['0 kB', '1 kB', '2 kB', '1.0 MB']);
  });

  it('both languages have the same words and the same places', () => {
    const places = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).toSorted();
    expect(Object.keys(WORDS.de)).toEqual(Object.keys(WORDS.en));
    for (const key of Object.keys(WORDS.en) as (keyof typeof WORDS.en)[]) expect(places(WORDS.de[key]), key).toEqual(places(WORDS.en[key]));
    expect(fill('{a} {b} {toString}', { a: '{b}', b: 1 })).toBe('{b} 1 {toString}');
  });
});

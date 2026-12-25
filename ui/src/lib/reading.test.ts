import { describe, expect, it } from 'vitest';
import { make } from './appDouble';
import { ApiError } from './api';
import { isPdf, parseReading } from './reading';

const PLACE = { kind: 'path', id: 'a/b', point: 3, link: 1, etag: 'sha256:1' } as const;

describe('the reading places', () => {
  it('reads what the hub answers and nothing else', () => {
    const doc = { folders: [{ path: 'E:/books', there: false }], viewer: 'sumatra', viewers: ['system', 'later'], max: 16 };
    expect(parseReading(doc)).toEqual({ ...doc, viewers: ['system'] });
    for (const bad of [null, [], {}, { ...doc, viewer: 'calc' }, { ...doc, folders: ['E:/books'] }, { ...doc, max: '16' }]) {
      expect(parseReading(bad)).toBeNull();
    }
  });

  it('asks only for a PDF beside the vault', () => {
    expect(isPdf('../a/B.PDF#page=7')).toBe(true);
    expect(isPdf('../a%20b.pdf?x=1')).toBe(true);
    for (const other of ['a.exe', 'a.pdf.exe', '#page=3', 'https://x.org/a.pdf', 'mailto:a.pdf', 'a.md#x.pdf']) expect(isPdf(other), other).toBe(false);
  });

  it('says where to read, and why nothing opened', async () => {
    const { app, hub } = make();
    app.setLang('en');
    const said = async (answer: typeof hub.linkAnswer | Error): Promise<string> => {
      hub.readingRefusal = answer instanceof Error ? answer : null;
      if (!(answer instanceof Error)) hub.linkAnswer = answer;
      app.toast = null;
      await app.openReadingPlace(PLACE);
      return `${app.toast!.kind}: ${app.toast!.text}`;
    };
    expect(await said({ instead: false, page: 7, at_page: true })).toBe('ok: Opened in the viewer.');
    expect(await said({ instead: false, page: 7, at_page: false })).toContain('Turn to page 7');
    expect(await said({ instead: false, page: null, at_page: false })).toBe('ok: Opened in the viewer.');
    expect(await said({ instead: true, page: 7, at_page: false })).toMatch(/not there any more.*Turn to page 7/);
    expect(await said({ instead: true, page: null, at_page: false })).toMatch(/not there any more.*standard viewer\.$/);
    expect(hub.linksOpened.at(-1)).toEqual(PLACE);
    expect(await said(new ApiError(409, 'no_reading_folder', 'x'))).toMatch(/^error: No folder is entered/);
    expect(await said(new ApiError(409, 'link_changed', 'x'))).toMatch(/^error: The file changed/);
    expect(await said(new ApiError(400, 'open_refused', 'x'))).toMatch(/^error: The PDF was not opened/);
  });

  it('does not ask for a file while no folder is entered, and sees one entered in another tab', async () => {
    const { app, hub } = make();
    app.setLang('en');
    await app.readReading();
    await app.openReadingPlace(PLACE);
    expect(hub.linksOpened).toEqual([]);
    expect(app.toast!.text).toMatch(/^No folder is entered/);
    hub.readingDoc = { ...hub.readingDoc!, folders: [{ path: 'E:/books', there: true }] };
    await app.openReadingPlace(PLACE);
    expect(hub.linksOpened).toEqual([PLACE]);
    expect(app.reading!.folders).toHaveLength(1);
  });
});

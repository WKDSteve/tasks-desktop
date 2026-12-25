import { describe, expect, it } from 'vitest';
import { make } from './appDouble';
import { ApiError, Hub } from './api';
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

  it('takes a hub without the route for one that opens nothing, and no other failure', async () => {
    const answers = (status: number, doc: unknown) =>
      new Hub((async () => new Response(JSON.stringify(doc), { status, headers: { 'Content-Type': 'application/json' } })) as typeof fetch);
    const refused = { error: { code: 'x', message: 'x' } };
    expect(await answers(404, refused).reading()).toBeNull();
    expect(await answers(403, refused).reading()).toBeNull();
    await expect(answers(502, refused).reading()).rejects.toThrow();
    const offline = new Hub((() => Promise.reject(new TypeError('offline'))) as typeof fetch);
    await expect(offline.reading()).rejects.toThrow('offline');
  });

  it('opens the dialog only on settings that were read, and keeps the known ones when the read fails', async () => {
    const { app, hub } = make();
    app.setLang('en');
    hub.readingDoc = { ...hub.readingDoc!, folders: [{ path: 'E:/books', there: true }], viewer: 'sumatra' };
    expect(await app.readyForReadingDialog()).toBe(true);
    expect(app.toast).toBeNull();
    hub.readingError = new ApiError(502, 'reading_failed', 'the settings file cannot be read');
    expect(await app.readyForReadingDialog()).toBe(false);
    expect(app.toast).toMatchObject({ kind: 'error', text: expect.stringMatching(/^The reading places could not be read/) as string });
    expect(app.reading).toEqual(hub.readingDoc);
    hub.readingError = null;
    hub.readingDoc = null;
    expect(await app.readyForReadingDialog()).toBe(false);
  });

  it('does not say that no folder is entered when it could not ask', async () => {
    const { app, hub } = make();
    app.setLang('en');
    await app.readReading();
    hub.readingError = new ApiError(502, 'reading_failed', 'x');
    await app.openReadingPlace(PLACE);
    expect(app.toast!.text).toMatch(/^The reading places could not be read/);
    expect(hub.linksOpened).toEqual([]);
  });

  it('starts the viewer once while the hub is still opening the same link', async () => {
    const { app, hub } = make();
    let settle = (): void => undefined;
    hub.holdLink = new Promise((resolve) => (settle = resolve));
    const first = app.openReadingPlace(PLACE);
    const again = app.openReadingPlace({ ...PLACE });
    const other = app.openReadingPlace({ ...PLACE, link: 2 });
    settle();
    await Promise.all([first, again, other]);
    expect(hub.linksOpened).toEqual([PLACE, { ...PLACE, link: 2 }]);
    // answered, or refused: the next click asks again
    hub.readingRefusal = new ApiError(400, 'open_refused', 'x');
    await app.openReadingPlace(PLACE);
    hub.readingRefusal = null;
    await app.openReadingPlace(PLACE);
    expect(hub.linksOpened).toHaveLength(3);
  });

  it('names the folder the hub does not take, in the language of the page', async () => {
    const answer = (error: Record<string, unknown>) =>
      new Hub((async () => new Response(JSON.stringify({ error }), { status: 400, headers: { 'Content-Type': 'application/json' } })) as typeof fetch);
    const { app, hub } = make();
    const save = async (error: Record<string, unknown>): Promise<string | null> => {
      hub.setReading = (folders, viewer) => answer(error).setReading(folders, viewer);
      return app.saveReading(['E:/books', 'Q:/no'], 'system');
    };
    const refused = { code: 'bad_folder', message: 'there is no such folder', folder: 1 };
    app.setLang('de');
    expect(await save(refused)).toMatch(/^Der Ordner Q:\/no wird nicht angenommen/);
    app.setLang('en');
    expect(await save(refused)).toMatch(/^The folder Q:\/no is not accepted/);
    // a number that names no folder of the request, or another refusal: the words of the hub
    for (const folder of [2, -1, 0.5, '1', undefined]) expect(await save({ ...refused, folder }), String(folder)).toBe('there is no such folder');
    expect(await save({ code: 'bad_reading', message: 'too many folders', folder: 1 })).toBe('too many folders');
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

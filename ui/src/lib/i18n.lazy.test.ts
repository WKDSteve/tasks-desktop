import { beforeEach, describe, expect, it, vi } from 'vitest';

// The setup of the tests loads both languages (src/test-setup.ts); these cases need the module as the page has it at
// its start, with no language loaded: a fresh copy of it each.
type I18n = typeof import('./i18n');
let i18n: I18n;

beforeEach(async () => {
  vi.resetModules();
  vi.doUnmock('./i18n-de');
  vi.doUnmock('./i18n-hints-de');
  vi.doUnmock('./i18n-views-de');
  vi.doUnmock('appkit-ui/kit-words-de');
  i18n = await import('./i18n');
});

describe('i18n, a language on demand', () => {
  it('has no words before a language is loaded, and the words of the one loaded after', async () => {
    expect(i18n.isLoaded('de')).toBe(false);
    expect(i18n.isLoaded('en')).toBe(false);
    expect(i18n.translate('de', 'nav.today')).toBe('nav.today');
    await i18n.loadLang('de');
    expect(i18n.isLoaded('de')).toBe(true);
    expect(i18n.isLoaded('en')).toBe(false);
    expect(i18n.translate('de', 'nav.today')).toBe('Heute');
    expect(i18n.labelOf('de', 'status', 'done')).not.toBe('done');
    expect(i18n.hasKey('de', 'setup.unknown.title')).toBe(true);
    expect(i18n.hasKey('de', 'setup.no-such-code.title')).toBe(false);
  });

  it('loads a language once, however often it is asked for', async () => {
    let imports = 0;
    vi.doMock('./i18n-de', async (original) => {
      imports += 1;
      return await original();
    });
    vi.resetModules();
    const fresh: I18n = await import('./i18n');
    await Promise.all([fresh.loadLang('de'), fresh.loadLang('de')]);
    await fresh.loadLang('de');
    expect(imports).toBe(1);
  });

  it('switches at once to a language that is there, and only after loading to one that is not', async () => {
    await i18n.loadLang('en');
    const applied: string[] = [];
    const switchTo = i18n.langSwitcher((lang) => applied.push(lang));
    void switchTo('en');
    // Synchronous: no tick in between.
    expect(applied).toEqual(['en']);
    const german = switchTo('de');
    expect(applied).toEqual(['en']);
    await german;
    expect(applied).toEqual(['en', 'de']);
    // Shown only now, and with its words: never a key.
    expect(i18n.translate('de', 'nav.today')).toBe('Heute');
  });

  it('keeps the later choice when an earlier language arrives after it', async () => {
    await i18n.loadLang('en');
    const applied: string[] = [];
    const switchTo = i18n.langSwitcher((lang) => applied.push(lang));
    const german = switchTo('de');
    void switchTo('en');
    await german;
    expect(applied).toEqual(['en']);
  });

  it('keeps the language when the other cannot be loaded, and tries again on the next switch', async () => {
    let fail = true;
    vi.doMock('./i18n-de', async (original) => {
      if (fail) throw new Error('the hub went away');
      return await original();
    });
    vi.resetModules();
    const fresh: I18n = await import('./i18n');
    await fresh.loadLang('en');
    const applied: string[] = [];
    const switchTo = fresh.langSwitcher((lang) => applied.push(lang));
    await expect(switchTo('de')).rejects.toThrow();
    expect(applied).toEqual([]);
    expect(fresh.isLoaded('de')).toBe(false);
    fail = false;
    await switchTo('de');
    expect(applied).toEqual(['de']);
  });
});

describe('i18n, the explanations after the first paint', () => {
  it('has an empty explanation before they are loaded, never the key, and the text after', async () => {
    await i18n.loadLang('de');
    expect(i18n.hintsLoaded('de')).toBe(false);
    expect(i18n.translate('de', 'hint.ui.menu.project')).toBe('');
    expect(i18n.hintOf('de', 'hint.status', 'done')).toBe('');
    // the hints that stay in the start are there at once
    expect(i18n.translate('de', 'hint.about', { what: 'x' })).not.toBe('');
    await i18n.loadHints('de');
    expect(i18n.hintsLoaded('de')).toBe(true);
    expect(i18n.translate('de', 'hint.ui.menu.project').length).toBeGreaterThan(10);
    expect(i18n.hintOf('de', 'hint.status', 'done')).not.toBe('');
    // a word of the start is not lost
    expect(i18n.translate('de', 'nav.today')).toBe('Heute');
  });

  it('keeps the explanations that came before the words of the language', async () => {
    await i18n.loadHints('de');
    await i18n.loadLang('de');
    expect(i18n.translate('de', 'hint.ui.menu.project').length).toBeGreaterThan(10);
  });

  it('tries again after a failed load (a slow or broken connection), until then empty', async () => {
    let fail = true;
    vi.doMock('./i18n-hints-de', async (original) => {
      if (fail) throw new Error('the connection went away');
      return await original();
    });
    vi.resetModules();
    const fresh: I18n = await import('./i18n');
    await fresh.loadLang('de');
    await expect(fresh.loadHints('de')).rejects.toThrow();
    expect(fresh.translate('de', 'hint.ui.menu.project')).toBe('');
    fail = false;
    await fresh.loadHints('de');
    expect(fresh.translate('de', 'hint.ui.menu.project').length).toBeGreaterThan(10);
  });
});

describe('i18n, the words of the views that load on demand', () => {
  it('has the key of a word of the views until they are loaded (Lazy waits for them), and the word after', async () => {
    await i18n.loadLang('de');
    expect(i18n.viewWordsLoaded('de')).toBe(false);
    expect(i18n.translate('de', 'timeline.zoom.week')).toBe('timeline.zoom.week');
    await i18n.loadViewWords('de');
    expect(i18n.viewWordsLoaded('de')).toBe(true);
    expect(i18n.translate('de', 'timeline.zoom.week')).toBe('Woche');
    // a word of the start is not lost, and words that came before the language stay
    expect(i18n.translate('de', 'nav.today')).toBe('Heute');
    await i18n.loadViewWords('en');
    await i18n.loadLang('en');
    expect(i18n.translate('en', 'timeline.zoom.week')).toBe('Week');
  });

  it('switches without them while no view asked for them, and with them once one did', async () => {
    await i18n.loadLang('en');
    const applied: string[] = [];
    const switchTo = i18n.langSwitcher((lang) => applied.push(lang));
    await switchTo('de');
    expect(applied).toEqual(['de']);
    expect(i18n.viewWordsLoaded('de')).toBe(false);
    await switchTo('en');
    // a view opens in English: from now on a switch brings the words of the views of the new language before it shows
    await i18n.loadViewWords('en');
    const german = switchTo('de');
    await german;
    expect(applied).toEqual(['de', 'en', 'de']);
    expect(i18n.viewWordsLoaded('de')).toBe(true);
    expect(i18n.translate('de', 'timeline.zoom.week')).toBe('Woche');
  });

  it('shows a switch only once the words of the views of the new language are there', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.doMock('./i18n-views-de', async (original) => {
      await held;
      return await original();
    });
    vi.resetModules();
    const fresh: I18n = await import('./i18n');
    await fresh.loadLang('en');
    await fresh.loadLang('de');
    await fresh.loadViewWords('en');
    const applied: string[] = [];
    const switchTo = fresh.langSwitcher((lang) => applied.push(lang));
    const german = switchTo('de');
    await Promise.resolve();
    // German itself is there, its words of the views are not: the page stays English
    expect(applied).toEqual([]);
    release();
    await german;
    expect(applied).toEqual(['de']);
  });

  it('brings the words of the views of the new language when a view asks for them while the language is on its way', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.doMock('./i18n-de', async (original) => {
      await held;
      return await original();
    });
    vi.resetModules();
    const fresh: I18n = await import('./i18n');
    await fresh.loadLang('en');
    const applied: string[] = [];
    const switchTo = fresh.langSwitcher((lang) => applied.push(lang));
    // no view has asked yet: the switch waits for German alone
    const german = switchTo('de');
    await Promise.resolve();
    // meanwhile a view opens in the language still shown and asks for its words in English
    await fresh.loadViewWords('en');
    release();
    await german;
    expect(applied).toEqual(['de']);
    // shown in German only with the German words of the views, or the open view would show keys
    expect(fresh.viewWordsLoaded('de')).toBe(true);
    expect(fresh.translate('de', 'timeline.zoom.week')).toBe('Woche');
  });

  it('tries again after a failed load, until then the view is not drawn', async () => {
    let fail = true;
    vi.doMock('./i18n-views-de', async (original) => {
      if (fail) throw new Error('the connection went away');
      return await original();
    });
    vi.resetModules();
    const fresh: I18n = await import('./i18n');
    await expect(fresh.loadViewWords('de')).rejects.toThrow();
    expect(fresh.viewWordsLoaded('de')).toBe(false);
    fail = false;
    await fresh.loadViewWords('de');
    expect(fresh.viewWordsLoaded('de')).toBe(true);
  });
});

describe('i18n, the words of the kit', () => {
  it('come with the language, before anything is drawn', async () => {
    await i18n.loadLang('de');
    expect(i18n.translate('de', 'kit.dismiss')).toBe('Schließen');
  });

  it('that do not arrive at the start leave the page in the other language, never with keys', async () => {
    // Not a factory that throws: the kit's own `i18n` imports the same module, which only the tests keep whole.
    vi.doMock('appkit-ui/kit-words-de', async (original) => ({
      ...(await original<object>()),
      get default(): never {
        throw new Error('the hub went away');
      },
    }));
    vi.resetModules();
    const fresh: I18n = await import('./i18n');
    await fresh.loadStartLang('de');
    expect(fresh.isLoaded('de')).toBe(false);
    expect(fresh.translate('de', 'nav.today')).toBe('Today');
    expect(fresh.translate('de', 'kit.dismiss')).toBe('Close');
  });
});

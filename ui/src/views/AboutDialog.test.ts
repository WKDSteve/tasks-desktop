// The Info dialog, rendered on the server side of Svelte: what it says about the build and the engine, for the page
// of the hub and for the web variant. Opening, closing and copying are the state's (app.test.ts) and the browser's.
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { About } from '../lib/about';
import AboutDialog from './AboutDialog.svelte';

const hub: About = {
  app: 'tasks-desktop',
  version: '0.4.1',
  build: null,
  os: 'windows',
  arch: 'x86_64',
  mode: null,
  engine: { version: '0.9.0', git: 'faf2078', nvim: '0.12.2' },
  engineProblem: null,
  marker: null,
  pinned: { engine: 'faf2078d08ee7632a884bde2b2dee95fef7dfe25', lib: null },
};
const web: About = { ...hub, os: 'web', arch: 'wasm', mode: 'web', engine: { version: '0.9.0', git: 'faf2078', nvim: 'web+Lua5.4' } };

/** The dialog over a page whose `about` answered `doc`. */
const html = (doc: About, lang: 'en' | 'de' = 'en', focus: 'info' | 'report' = 'info') =>
  render(AboutDialog, {
    props: { app: { lang, mode: doc.mode, about: { state: 'ok', doc, focus }, closeAbout() {}, tell() {} } } as never,
  }).body.replace(/<!--.*?-->/g, '');

describe('the Info dialog', () => {
  const titleOf = (out: string) => /<h2 id="about-title"[^>]*>([^<]*)<\/h2>/.exec(out)?.[1];

  it('is named after the variant, also while it still loads', () => {
    expect(titleOf(html(hub))).toBe('About tasks-desktop');
    expect(titleOf(html(web))).toBe('About tasks-web');
    expect(titleOf(html(web, 'de'))).toBe('Über tasks-web');
    expect(titleOf(html(web, 'en', 'report'))).toBe('Report a problem');
    const loading = (mode: 'web' | null) =>
      titleOf(render(AboutDialog, { props: { app: { lang: 'en', mode, about: { state: 'loading', focus: 'info' }, closeAbout() {}, tell() {} } } as never }).body.replace(/<!--.*?-->/g, ''));
    expect(loading(null)).toBe('About tasks-desktop');
    expect(loading('web')).toBe('About tasks-web');
  });

  it('leaves a version that was never given out in the web variant, and names one that was', () => {
    const none = { version: '0.0.0' };
    expect(html({ ...web, ...none })).not.toContain('0.0.0');
    expect(html(web)).toContain('0.4.1');
    expect(html({ ...hub, ...none })).toContain('0.0.0');
  });

  it('says what the engine tells of the marker file, and nothing when it does not tell', () => {
    expect(html(hub)).not.toContain('Marker file');
    const marker = { present: true, layoutVersion: 1, problem: null };
    expect(html({ ...hub, marker })).toContain('tasks-Vault, layout 1');
    expect(html({ ...hub, marker: { present: false, layoutVersion: null, problem: null } })).toContain('none (tasks-vault.json is optional)');
    const refused = html({ ...hub, marker: { ...marker, layoutVersion: null, problem: 'tasks-vault.json: a <b>\u202e' } });
    expect(refused).toContain('tasks-vault.json: a &lt;b');
    expect(refused).not.toContain('\u202e');
  });

  it('names the Neovim the engine runs in, with the hub', () => {
    const out = html(hub);
    expect(out).toContain('Neovim 0.12.2');
    expect(out).toContain('data-mode="hub"');
    expect(out).toContain('with the hub (tasks-hub)');
  });

  it('lets the keyboard reach every word that has an explanation (the hint shows on focus)', () => {
    const out = html(hub);
    const hinted = out.match(/<span[^>]*data-hint=[^>]*>/g) ?? [];
    expect(hinted.length).toBeGreaterThanOrEqual(3);
    for (const span of hinted) expect(span, span).toContain('tabindex="0"');
  });

  it('in the web variant says so and names the runtime of the browser, never a Neovim', () => {
    const out = html(web);
    expect(out).toContain('data-mode="web"');
    expect(out).toContain('web variant: the page alone in the browser');
    expect(out).toContain('in the browser (web+Lua5.4)');
    expect(out).not.toContain('Neovim');
    expect(html(web, 'de')).toContain('Web-Variante');
    expect(html(web, 'de')).not.toContain('Neovim');
  });

  it('in the web variant writes the same into the report', () => {
    const out = html(web, 'en', 'report');
    expect(out).toContain('Mode: web variant (in the browser, no hub)');
    expect(out).toContain('Engine: tasks.nvim 0.9.0, commit faf2078, in the browser (web+Lua5.4)');
    expect(out).not.toContain('Neovim');
  });
});

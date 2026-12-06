// @vitest-environment jsdom
// The conflict center in a DOM for a refused change of a contact: the column Field names each key of the contact as the
// form does (in German and English), never by an address or a number; a key this version does not know stays as it is.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { contactKeyLabel } from '../lib/contactConflicts';
import type { Conflict } from '../lib/conflicts';
import type { ContactEntry } from '../lib/contract';
import ConflictCenter from './ConflictCenter.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;

const MAIL = 'rick.secret@example.org';
const PHONE = '+43 1 2345678';
const RICK = {
  id: 'pub/rick',
  area: 'pub',
  slug: 'rick',
  name: 'Rick Beispiel',
  org: 'Alt GmbH',
  role: 'Support',
  tz: 'Europe/Vienna',
  emails: [MAIL],
  phones: [PHONE],
  tags: ['t2'],
  summary: '',
  file: 'pub/CONTACTS/rick.md',
  etag: 'sha256:now',
  valid: true,
  problems: [],
} as unknown as ContactEntry;

const PATCH = {
  name: 'Rick Neu',
  org: 'Neu GmbH',
  role: 'Lead',
  tz: 'Europe/Berlin',
  emails: ['other.secret@example.org'],
  phones: ['+49 30 999'],
  tags: ['t3'],
  futurekey: 'x',
};

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

async function fieldColumn(lang: 'de' | 'en'): Promise<string[]> {
  const m = make({ token: 't', now: new Date('2026-12-06T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = ['contacts', 'contact'];
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  m.app.prefs.lang = lang;
  const conflict: Conflict = {
    key: 'contact_set:pub/rick',
    id: 'pub/rick',
    op: { op: 'contact_set', id: 'pub/rick', patch: PATCH, if_match: 'sha256:old' },
    code: 'conflict',
    at: Date.now(),
  } as unknown as Conflict;
  m.app.conflictContacts = { 'pub/rick': RICK };
  m.app.conflictsState.add([conflict]);
  m.app.conflictsState.show();
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(ConflictCenter, { target: root, props: { app: m.app } }));
  await settle();
  const labels = Object.keys(PATCH).map((key) => contactKeyLabel(lang, key));
  const text = root.textContent ?? '';
  return labels.filter((l) => text.includes(l));
}

describe('the conflict center for a contact', () => {
  it('names the keys of a contact as the form does, in German', async () => {
    expect(await fieldColumn('de')).toEqual(['Name', 'Organisation', 'Rolle', 'Zeitzone', 'Mail', 'Telefon', 'Tags', 'futurekey']);
  });

  it('names the keys of a contact as the form does, in English', async () => {
    expect(await fieldColumn('en')).toEqual(['Name', 'Organisation', 'Role', 'Time zone', 'Mail', 'Phone', 'Tags', 'futurekey']);
  });

  it('keeps a key it does not know as it is, and never puts an address or a number into a label', () => {
    expect(contactKeyLabel('de', 'futurekey')).toBe('futurekey');
    expect(contactKeyLabel('de', '__proto__')).toBe('__proto__');
    expect(contactKeyLabel('en', 'role')).toBe('Role');
    for (const key of Object.keys(PATCH)) {
      for (const lang of ['de', 'en'] as const) {
        const label = contactKeyLabel(lang, key);
        expect(label).not.toContain('@');
        expect(label).not.toMatch(/\d{3}/);
      }
    }
  });
});

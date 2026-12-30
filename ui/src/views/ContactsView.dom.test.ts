// @vitest-environment jsdom
// The contacts in a DOM: the list view (rows, search, the filters, the key n, a click that opens the page), the page
// (links that write and call, Delete with its question), the form (a dry run, Esc that does not throw a changed form
// away, the operation that goes out) and the way back. A contact is a person of a third party: what the page says in
// toasts never holds an address or a number. The engine's reading is the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import { formOfContact } from '../lib/contacts';
import type { ContactEntry, Result } from '../lib/contract';
import ContactForm from './ContactForm.svelte';
import ContactPage from './ContactPage.svelte';
import ContactsView from './ContactsView.svelte';
import OfficeDouble from './OfficeDouble.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;

const MAIL = 'rick.secret@example.org';
const PHONE = '+43 1 2345678';

function contact(id: string, more: Partial<ContactEntry> = {}): ContactEntry {
  const [area, slug] = id.split('/') as [string, string];
  return {
    id,
    area,
    slug,
    name: `Person ${slug}`,
    emails: [],
    phones: [],
    tags: [],
    summary: '',
    file: `${area}/CONTACTS/${slug}.md`,
    etag: `sha256:${slug}`,
    valid: true,
    problems: [],
    ...more,
  } as ContactEntry;
}

const RICK = contact('pub/rick', { name: 'Rick Beispiel', org: 'Beispiel GmbH', role: 'Support', emails: [MAIL], phones: [PHONE], tags: ['t2'], tz: 'Europe/Vienna' });
const ANNA = contact('pub/anna', { name: 'Anna Muster', tags: ['family'] });

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

/** What is due now runs on the false clock; the clock does not move. */
async function flushFalse(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await vi.advanceTimersByTimeAsync(0);
    flushSync();
  }
}

/**
 * Types on a false clock (only setTimeout and clearTimeout) and lets the pause before the dry run (250 ms after the
 * last key) run out: `before` is checked 1 ms short of it. The test waits for no clock of the machine.
 */
async function typeThenPause(typing: () => void, before: () => void): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    typing();
    await flushFalse();
    await vi.advanceTimersByTimeAsync(249);
    await flushFalse();
    before();
    await vi.advanceTimersByTimeAsync(1);
    await flushFalse();
  } finally {
    vi.useRealTimers();
  }
}

async function boot(items: ContactEntry[], caps: string[] = ['contacts', 'contact']): Promise<Made> {
  const m = make({ token: 't', now: new Date('2026-11-24T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = caps;
  m.hub.contactItems = items;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  return m;
}

async function show(component: typeof ContactsView | typeof ContactPage | typeof ContactForm | typeof OfficeDouble, m: Made, more: object = {}): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(component as typeof ContactsView, { target: root, props: { app: m.app, ...more } }));
  await settle();
  return root;
}

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const rows = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-contact]')].map((b) => b.dataset.contact!);
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
};
/** What the toast says (its way back, `undo`, holds the data it would bring back: that is not a message). */
const toastText = (m: Made): string => m.app.toast?.text ?? '';

describe('the view Contacts', () => {
  it('lists the contacts by what the person is, never by an address or a number', async () => {
    const m = await boot([RICK, ANNA]);
    const root = await show(ContactsView, m);
    expect(rows(root)).toEqual(['pub/rick', 'pub/anna']);
    expect(root.textContent).toContain('Rick Beispiel');
    expect(root.textContent).toContain('Beispiel GmbH · Support');
    expect(root.textContent).not.toContain(MAIL);
    expect(root.textContent).not.toContain('2345678');
  });

  it('searches and filters', async () => {
    const m = await boot([RICK, ANNA]);
    const root = await show(OfficeDouble, m, { view: ContactsView, name: 'contacts', sections: ['narrow'] });
    type(root.querySelector<HTMLInputElement>('[data-contacts-search]')!, 'beispiel');
    expect(rows(root)).toEqual(['pub/rick']);
    type(root.querySelector<HTMLInputElement>('[data-contacts-search]')!, 'zzz');
    expect(root.querySelector('[data-contacts-empty]')).not.toBeNull();
    type(root.querySelector<HTMLInputElement>('[data-contacts-search]')!, '');
    const tag = root.querySelector<HTMLSelectElement>('[data-office-choice="tag"]')!;
    tag.value = 'family';
    tag.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    expect(rows(root)).toEqual(['pub/anna']);
    // The side bar may be folded away: the view says what narrows it, and takes it off.
    expect(root.querySelector('[data-contacts-shown]')?.textContent).toContain('family');
    root.querySelector<HTMLButtonElement>('[data-contacts-shown] button')!.click();
    flushSync();
    expect(rows(root)).toHaveLength(2);
    expect(root.querySelector('[data-contacts-shown]')).toBeNull();
  });

  it('reads all pages and says when the list is cut', async () => {
    const m = await boot([RICK, ANNA, contact('pub/c')]);
    m.hub.contactPageSize = 2;
    const root = await show(ContactsView, m);
    expect(rows(root)).toHaveLength(3);
    expect(m.hub.contactQueries.map((q) => q.offset)).toEqual([0, 2]);
  });

  it('opens the page on a click, and n makes a new contact', async () => {
    const m = await boot([RICK]);
    const root = await show(ContactsView, m);
    root.querySelector<HTMLButtonElement>('[data-contact="pub/rick"]')!.click();
    expect(m.app.contactOpen).toBe('pub/rick');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    expect(m.app.contactDraft).not.toBeNull();
    expect(m.app.contactDraft?.id).toBeUndefined();
  });

  it('is empty, and offers nothing, without the engine capability', async () => {
    const m = await boot([RICK], []);
    const root = await show(ContactsView, m);
    expect(rows(root)).toEqual([]);
    expect(root.querySelector('[data-contacts-new]')).toBeNull();
    expect(m.hub.contactQueries).toEqual([]);
  });

  it('says so when the engine cannot be read', async () => {
    const m = await boot([RICK]);
    m.hub.contactsError = new (await import('../lib/api')).ApiError(502, 'engine_failed', 'x');
    const root = await show(ContactsView, m);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe('the page of a contact', () => {
  it('writes and calls through links, named by the person, and keeps the data out of the labels', async () => {
    const m = await boot([RICK]);
    m.app.openContact('pub/rick');
    const root = await show(ContactPage, m);
    const mail = root.querySelector<HTMLAnchorElement>('[data-contact-mail]')!;
    expect(mail.getAttribute('href')).toBe(`mailto:${MAIL}`);
    expect(mail.getAttribute('aria-label')).toBe('Rick Beispiel schreiben');
    const phone = root.querySelector<HTMLAnchorElement>('[data-contact-phone]')!;
    expect(phone.getAttribute('href')).toBe('tel:+4312345678');
    expect(phone.getAttribute('aria-label')).not.toContain('2345678');
  });

  it('shows a file edited by hand with the same address, number and problem twice', async () => {
    const twice = { code: 'email', msg: 'an email address is invalid' };
    const m = await boot([
      contact('pub/twin', { name: 'Twin', emails: [MAIL, MAIL], phones: [PHONE, PHONE], valid: false, problems: [twice, twice] } as Partial<ContactEntry>),
    ]);
    m.app.openContact('pub/twin');
    const root = await show(ContactPage, m);
    expect(root.querySelectorAll('[data-contact-mail]')).toHaveLength(2);
    expect(root.querySelectorAll('[data-contact-phone]')).toHaveLength(2);
    expect(root.querySelectorAll('[data-contact-problems] li')).toHaveLength(2);
  });

  it('shows the meetings that name the person, the latest first, and opens one', async () => {
    const m = await boot([RICK], ['contacts', 'contact', 'meetings', 'meeting']);
    m.hub.contactBodies.set('pub/rick', {
      history: [
        { id: 'pub/sync', title: 'Sync', date: '2026-11-10', participant: 1, role: 'Lead', present: true },
        { id: 'pub/old', title: 'Old', date: '2026-09-01', participant: 2, present: false },
      ],
    });
    m.app.openContact('pub/rick');
    const root = await show(ContactPage, m);
    const rows = [...root.querySelectorAll('[data-contact-history] li')];
    expect(rows.map((r) => r.querySelector('button')!.textContent)).toEqual(['Sync', 'Old']);
    expect(rows[0]!.textContent).toContain('Lead');
    expect(root.querySelector('[data-contact-history-none]')).toBeNull();
    rows[0]!.querySelector('button')!.click();
    expect(m.app.meetingOpen).toBe('pub/sync');
    expect(m.app.contactOpen).toBeNull();
  });

  it('says so when no meeting names the person, and shows nothing for an engine that has no history', async () => {
    const m = await boot([RICK, ANNA]);
    m.hub.contactBodies.set('pub/rick', { history: [] });
    m.app.openContact('pub/rick');
    const root = await show(ContactPage, m);
    expect(root.querySelector('[data-contact-history-none]')).not.toBeNull();
    m.app.openContact('pub/anna');
    await settle();
    expect(root.querySelector('[data-contact-history]')).toBeNull();
    expect(root.querySelector('[data-contact-history-none]')).toBeNull();
  });

  it('asks before it deletes, then removes the file on the version shown and offers the way back', async () => {
    const m = await boot([RICK]);
    m.app.openContact('pub/rick');
    const root = await show(ContactPage, m);
    root.querySelector<HTMLButtonElement>('[data-contact-delete]')!.click();
    await settle();
    expect(m.hub.sent).toEqual([]);
    expect(root.querySelector('[data-contact-ask]')?.textContent).toContain('Rick Beispiel');
    root.querySelector<HTMLButtonElement>('[data-contact-delete-yes]')!.click();
    await settle();
    expect(m.hub.sent[0]?.ops).toEqual([{ op: 'contact_delete', id: 'pub/rick', if_match: 'sha256:rick' }]);
    // the inverse makes it again, with what the engine kept
    expect(m.app.toast?.undo).toEqual([
      { op: 'contact_new', id: 'pub/rick', name: 'Gone Person', fields: { emails: ['gone@example.org'] }, body: '\n## Notes\nkept\n' },
    ]);
    expect(toastText(m)).not.toContain(MAIL);
    expect(toastText(m)).not.toContain('gone@example.org');
  });

  it('does not read a contact again while it is being deleted, and does after a refusal', async () => {
    const m = await boot([RICK]);
    m.app.openContact('pub/rick');
    const root = await show(ContactPage, m);
    const reads = m.hub.contactReads.length;
    const held = Promise.withResolvers<void>();
    m.hub.holdOps = held.promise;
    root.querySelector<HTMLButtonElement>('[data-contact-delete]')!.click();
    await settle();
    root.querySelector<HTMLButtonElement>('[data-contact-delete-yes]')!.click();
    await settle();
    // the file is gone and the vault says so, the answer of the write is still on its way
    m.hub.contactItems = [];
    m.app.snapshot = { ...m.app.snapshot!, rev: 'rev:deleted' };
    await settle();
    expect(m.hub.contactReads.length).toBe(reads);
    expect(root.querySelector('[data-contact-failed]')).toBeNull();
    m.hub.contactItems = [RICK];
    m.hub.next_ops = new ApiError(500, 'internal', 'no');
    held.resolve();
    await settle();
    expect(m.app.contactOpen).toBe('pub/rick');
    expect(m.hub.contactReads.length).toBeGreaterThan(reads);
  });

  it('says that a contact is gone', async () => {
    const m = await boot([]);
    m.app.openContact('pub/ghost');
    const root = await show(ContactPage, m);
    expect(root.querySelector('[data-contact-failed]')).not.toBeNull();
  });
});

describe('the form of a contact', () => {
  it('makes a contact with the fields it has, and the engine is asked first (dry run)', async () => {
    const m = await boot([]);
    m.app.openContactForm({ area: 'pub' });
    const root = await show(ContactForm, m);
    await typeThenPause(
      () => {
        type(root.querySelector<HTMLInputElement>('[data-contact-name]')!, 'Rick');
        type(root.querySelector<HTMLInputElement>('[data-contact-emails]')!, `${MAIL}, b@example.org`);
      },
      () => expect(m.hub.sent).toHaveLength(0),
    );
    await settle();
    expect(m.hub.sent[0]?.dry_run).toBe(true);
    expect(root.textContent).toContain('pub/made-contact');
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(m.hub.sent[1]?.ops).toEqual([
      { op: 'contact_new', area: 'pub', name: 'Rick', fields: { emails: [MAIL, 'b@example.org'] }, lang: 'de' },
    ]);
    // made: the dialogs are closed (they would cover the toast), the toast offers the way back and names no address
    expect(m.app.contactDraft).toBeNull();
    expect(m.app.contactOpen).toBeNull();
    expect(m.app.toast?.undo).toEqual([{ op: 'contact_delete', id: 'pub/made-contact', if_match: 'c-made' }]);
    expect(toastText(m)).not.toContain('example.org');
  });

  it('changes only what was changed, on the version the form was opened on', async () => {
    const m = await boot([RICK]);
    m.app.openContactDraft(formOfContact(RICK));
    const root = await show(ContactForm, m);
    const asked = m.hub.sent.length;
    await typeThenPause(
      () => type(root.querySelector<HTMLInputElement>('[data-contact-role]')!, 'Lead'),
      () => expect(m.hub.sent).toHaveLength(asked),
    );
    await settle();
    expect(m.hub.sent.at(-1)?.dry_run).toBe(true);
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    const op = m.hub.sent.at(-1)?.ops[0];
    expect(op).toEqual({ op: 'contact_set', id: 'pub/rick', patch: { role: 'Lead' }, if_match: 'sha256:rick' });
    expect(m.app.toast?.undo).toEqual([{ op: 'contact_set', id: 'pub/rick', patch: { role: 'Before' }, if_match: 'c-after' }]);
  });

  it('shows and saves the text and the notes of a contact where the engine changes them, else says to use the file', async () => {
    const body = '\nWorks on the hub.\n\n## Notizen\n\n- 2026-12-01: met at the fair\n';
    const m = await boot([RICK], ['contacts', 'contact', 'contact_text']);
    m.hub.contactBodies.set('pub/rick', { body, notes: '- 2026-12-01: met at the fair' });
    m.app.openContact('pub/rick');
    const page = await show(ContactPage, m);
    expect(page.querySelector('[data-contact-notes-file]')).toBeNull();
    m.app.openContactDraft(formOfContact(RICK));
    const root = await show(ContactForm, m);
    const text = root.querySelector<HTMLTextAreaElement>('[data-contact-body]')!;
    expect(text.value).toBe(body.trim());
    // only the text changed: the dry run of the fields says nothing, the form still says it will save
    const asked = m.hub.sent.length;
    await typeThenPause(
      () => type(text, `${body.trim()}\n- 2026-12-06: called back`),
      () => expect(m.hub.sent).toHaveLength(asked),
    );
    await settle();
    expect(root.querySelector('.preview')!.textContent).toContain('pub/rick');
    // a changed text is a changed form: Esc asks
    const esc = new Event('cancel', { cancelable: true });
    root.querySelector<HTMLDialogElement>('dialog')!.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(m.hub.sent.at(-1)?.ops).toEqual([
      { op: 'set_body', id: 'pub/rick', body: `${body.trim()}\n- 2026-12-06: called back`, if_match: 'sha256:rick' },
    ]);
    expect(m.app.contactDraft).toBeNull();
  });

  it('keeps the typed text when the fields were written and the text was not, and then writes only the text', async () => {
    const m = await boot([RICK], ['contacts', 'contact', 'contact_text']);
    m.hub.contactBodies.set('pub/rick', { body: 'Old', notes: '' });
    m.app.openContactDraft(formOfContact(RICK));
    const root = await show(ContactForm, m);
    const text = root.querySelector<HTMLTextAreaElement>('[data-contact-body]')!;
    type(text, 'New text');
    type(root.querySelector<HTMLInputElement>('[data-contact-role]')!, 'Lead');
    const fieldsOk = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [{ n: 1, op: 'contact_set', ok: true, outcome: 'changed', id: 'pub/rick', etag_after: 'sha256:fields' }],
    } as unknown as Result;
    const textRefused = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [{ n: 1, op: 'set_body', ok: false, error: { code: 'conflict', message: 'moved on' } }],
    } as unknown as Result;
    m.hub.ops_queue = [fieldsOk, textRefused];
    // what the engine has after the fields were written (and somebody else's text)
    m.hub.contactItems = [{ ...RICK, role: 'Lead', etag: 'sha256:other' } as ContactEntry];
    m.hub.contactBodies.set('pub/rick', { body: 'Other', notes: '' });
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(m.app.contactDraft).not.toBeNull();
    expect(root.querySelector<HTMLTextAreaElement>('[data-contact-body]')!.value).toBe('New text');
    const sent = m.hub.sent.length;
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(m.hub.sent.slice(sent).map((r) => r.ops)).toEqual([[{ op: 'set_body', id: 'pub/rick', body: 'New text', if_match: 'sha256:other' }]]);
  });

  it('has no text field and keeps the word about the file for an engine without contact_text', async () => {
    const m = await boot([RICK]);
    m.hub.contactBodies.set('pub/rick', { body: 'Text', notes: '' });
    m.app.openContact('pub/rick');
    const page = await show(ContactPage, m);
    expect(page.querySelector('[data-contact-notes-file]')).not.toBeNull();
    m.app.openContactDraft(formOfContact(RICK));
    const root = await show(ContactForm, m);
    expect(root.querySelector('[data-contact-body]')).toBeNull();
  });

  it('has no text field for a text the engine sent cut: it would be written short', async () => {
    const m = await boot([RICK], ['contacts', 'contact', 'contact_text']);
    m.hub.contactBodies.set('pub/rick', { body: 'Text, cut', body_truncated: true, notes: '' });
    m.app.openContact('pub/rick');
    const page = await show(ContactPage, m);
    expect(page.querySelector('[data-contact-notes-file]')).not.toBeNull();
    m.app.openContactDraft(formOfContact(RICK));
    const root = await show(ContactForm, m);
    expect(root.querySelector('[data-contact-body]')).toBeNull();
  });

  it('does not throw a changed form away on Esc, and asks; an untouched form closes at once', async () => {
    const m = await boot([]);
    m.app.openContactForm({ area: 'pub' });
    const root = await show(ContactForm, m);
    const dialog = root.querySelector<HTMLDialogElement>('dialog')!;
    // untouched: Esc is not stopped
    const calm = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(calm);
    expect(calm.defaultPrevented).toBe(false);
    type(root.querySelector<HTMLInputElement>('[data-contact-name]')!, 'Rick');
    const esc = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(esc);
    flushSync();
    expect(esc.defaultPrevented).toBe(true);
    expect(root.querySelector('[data-contact-discard-ask]')).not.toBeNull();
    expect(m.app.contactDraft).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-contact-keep]')!.click();
    flushSync();
    expect(root.querySelector('[data-contact-discard-ask]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-contact-cancel]')!.click();
    flushSync();
    root.querySelector<HTMLButtonElement>('[data-contact-discard]')!.click();
    flushSync();
    expect(m.app.contactDraft).toBeNull();
  });
});

// The marks of a row of the list, rendered on the server side of Svelte.
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { TaskEntry } from '../lib/contract';
import { make } from '../lib/appDouble';
import { withCategoryIcon } from '../lib/icons';
import TaskRow from './TaskRow.svelte';

const row = (task: Partial<TaskEntry>, extra: Record<string, unknown> = {}) =>
  render(TaskRow, {
    props: {
      ...extra,
      task: { id: 'a/one', area: 'a', title: 'One', valid: true, ...task } as unknown as TaskEntry,
      lang: 'de',
      today: '2026-10-30',
      onselect: () => undefined,
      onmark: () => false,
      markLabel: 'mark', marker: { markClick: () => false },
    },
  }).body.replace(/<!--.*?-->/g, '');

describe('the status and the state of a row', () => {
  it('shows "geparkt" once for a parked task', () => {
    const out = row({ status: 'parked', readiness: { state: 'parked' } as TaskEntry['readiness'] });
    expect(out.match(/>geparkt</g)).toHaveLength(1);
  });

  it('shows both marks when they differ', () => {
    const out = row({ status: 'open', readiness: { state: 'ready' } as TaskEntry['readiness'] });
    expect(out).toContain('>offen<');
    expect(out).toContain('>startbar<');
  });
});

describe('the unsaved changes of a row', () => {
  it('names how many fields are held, for the eye and for a screen reader; none, no mark', () => {
    const out = row({ status: 'open' }, { drafted: 2 });
    expect(out).toContain('✎ 2');
    expect(out).toContain('ungespeicherte Änderungen: 2');
    expect(row({ status: 'open' })).not.toContain('✎');
  });
});

describe('the icon of a row', () => {
  it('is the one of its category by the setting "Icons of the categories", and none while it is off', () => {
    const m = make({ token: 't' });
    const bug = { status: 'open', category: ['bug'] } as Partial<TaskEntry>;
    expect(row(bug, { app: m.app })).toContain('🐞');
    m.app.setCategoryIcons(withCategoryIcon(m.app.categoryIconPrefs, 'bug', '🪲'));
    expect(row(bug, { app: m.app })).toContain('🪲');
    m.app.setCategoryIcons({ ...m.app.categoryIconPrefs, on: false });
    expect(row(bug, { app: m.app })).not.toContain('data-icon');
    m.app.stop();
  });
});

describe('the dates of a row, as the person chose to see them', () => {
  const late = { status: 'open', due: '2026-10-28', remind: '2026-10-29' } as Partial<TaskEntry>;
  const withFormat = (format: 'iso' | 'dmy' | 'relative') => {
    const app = make({ prefs: new Map([['tasks-desktop.date-format', format], ['tasks-desktop.lang', 'en']]) }).app;
    app.today = '2026-10-30';
    return app;
  };

  it('shows the date as written without the app, and in ISO', () => {
    expect(row(late)).toContain('⚑ 2026-10-28');
    expect(row(late, { app: withFormat('iso') })).toContain('⚑ 2026-10-28');
  });

  it('shows day, month and year, or the days from today; the words for a screen reader keep the date', () => {
    const dmy = row(late, { app: withFormat('dmy') });
    expect(dmy).toContain('⚑ 28.10.2026');
    expect(dmy).toContain('⏰ 29.10.2026');
    expect(dmy).toContain('2026-10-28');
    const relative = row(late, { app: withFormat('relative') });
    expect(relative).toContain('⚑ 2 days ago');
    expect(relative).toContain('⏰ yesterday');
  });

  it('says the date of the order in the chosen form, with the date itself in its hint', () => {
    const html = row({ created: '2026-10-27' } as Partial<TaskEntry>, { app: withFormat('relative'), stamp: { kind: 'created', date: '2026-10-27' } });
    expect(html).toMatch(/data-stamp="created" data-hint="2026-10-27"[^>]*>[^<]*3 days ago/);
  });
});

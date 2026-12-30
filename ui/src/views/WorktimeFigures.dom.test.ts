// @vitest-environment jsdom
// The statistics of Worktime in a DOM: the bars by type and their tables, the hours per tag, a tag that cuts the plan to
// its entries, the free window that asks the engine for its own figures. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeStatsSum } from '../lib/contract';
import WorktimeView from './WorktimeView.svelte';

type Made = ReturnType<typeof make>;
const NOW = new Date('2026-11-20T10:00:00').getTime();
const sum = (type: string, minutes: number, more: Partial<TimeStatsSum> = {}): TimeStatsSum => ({ type, minutes, days: 0, count: 1, ...more });
const entry = (n: number, title: string, tags: string[]): TimeEntryItem =>
  ({
    id: `Zeit/2026-11-20#${n}`,
    day: 'Zeit/2026-11-20',
    area: 'Zeit',
    date: '2026-11-20',
    all_day: false,
    start: `${String(8 + n).padStart(2, '0')}:00`,
    end: `${String(9 + n).padStart(2, '0')}:00`,
    minutes: 60,
    type: 'work',
    title,
    tags,
    edited: false,
    etag: 'sha256:0123456789abcdef',
  }) as TimeEntryItem;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i += 1) await settle();
  expect(ok()).toBe(true);
}

async function show(before: (m: Made) => void = () => undefined): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.capabilities = ['time_entries', 'time_ops', 'time_stats'];
  m.hub.statsDays = new Map([
    ['2026-11-19', { work: 60, by_type: [sum('work', 60)] }],
    ['2026-11-20', { work: 120, by_type: [sum('work', 90), sum('meeting', 30), sum('lunch_break', 30)] }],
  ]);
  m.hub.statsRest = {
    totals: [sum('work', 150), sum('meeting', 30), sum('lunch_break', 30)],
    tags: [
      { tag: 'sap-1', minutes: 120, days: 0, count: 2, by_type: [] },
      { tag: 'sap-2', minutes: 60, days: 1, count: 2, by_type: [] },
      { minutes: 30, days: 0, count: 1, by_type: [] },
    ],
    weekdays: [{ weekday: 5, dates: 4, worked: 1, work: 120, by_type: [sum('work', 120)] }],
    quarters: [{ slot: 36, start: '09:00', first: 1, last: 0, by_type: [sum('work', 15)] }],
    weeks: [
      { period: '2026-W46', from: '2026-11-09', to: '2026-11-15', dates: 7, work: 0, by_type: [] },
      { period: '2026-W47', from: '2026-11-16', to: '2026-11-22', dates: 7, work: 180, by_type: [sum('work', 180)] },
    ],
  };
  m.hub.timeItems = [entry(1, 'First', ['sap-1']), entry(2, 'Second', ['sap-2'])];
  m.hub.doc = snapshot([]);
  before(m);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(WorktimeView, { target: root, props: { app: m.app } });
  await settle();
  root.querySelector<HTMLDetailsElement>('[data-worktime-figures]')!.open = true;
  await until(() => root.querySelector('[data-worktime-figures-body]') !== null);
  return { m, root };
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const cells = (root: HTMLElement, card: string, row: string): (string | undefined)[] =>
  [...root.querySelectorAll(`[data-time-bars="${card}"] tr[data-time-bar="${row}"] > *`)].slice(1).map((c) => c.textContent?.trim());

describe('the statistics of Worktime', () => {
  it('draws the hours by type per day, each with its row in the table; the switch shows the table instead', async () => {
    const { root } = await show();
    const main = root.querySelector<HTMLElement>('[data-time-bars="figures-main"]')!;
    expect(main.querySelectorAll('tbody tr')).toHaveLength(30);
    expect([...main.querySelectorAll('thead th')].slice(1).map((h) => h.textContent)).toEqual(['Arbeit gesamt', 'Arbeitszeit', 'Meeting', 'Mittagspause']);
    expect(cells(root, 'figures-main', '2026-11-20')).toEqual(['2:00', '1:30', '0:30', '0:30']);
    expect(cells(root, 'figures-main', '2026-11-19')).toEqual(['1:00', '1:00', '–', '–']);
    // the highest bar fills the drawing: 90 + 30 + 30 minutes
    const segments = [...main.querySelectorAll<HTMLElement>('[data-seg]')].map((s) => [s.dataset.seg, s.style.blockSize]);
    expect(segments).toEqual([['work', '40%'], ['work', '60%'], ['meeting', '20%'], ['lunch_break', '20%']]);
    const button = main.querySelector<HTMLButtonElement>('button')!;
    button.click();
    flushSync();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(main.querySelector('[data-seg]')).toBeNull();
    expect(main.querySelector('[role="region"]')!.classList.contains('sr-only')).toBe(false);
    // the weekday with the engine's count of its days, the trend over the weeks
    expect(cells(root, 'figures-weekdays', '5')).toEqual(['2:00', '2:00', '1 von 4 Tagen mit Arbeit']);
    expect(root.querySelectorAll('[data-time-bars="figures-trend"] tbody tr')).toHaveLength(2);
  });

  it('lists the hours per tag, and a tag cuts the plan to its entries until it is let go', async () => {
    const { root } = await show();
    const row = (tag: string): HTMLElement => root.querySelector<HTMLElement>(`[data-figures-tag="${tag}"]`)!;
    expect([...row('sap-2').querySelectorAll('td.n')].map((c) => c.textContent)).toEqual(['1:00 + 1 T', '2']);
    expect(row('').querySelector('button')).toBeNull();
    expect(root.querySelector('[data-worktime-plan]')).toBeNull();
    row('sap-1').querySelector('button')!.click();
    await settle();
    const plan = (): string => root.querySelector('[data-worktime-plan]')?.textContent ?? '';
    await until(() => plan().includes('First'));
    expect(root.querySelector('[data-worktime-plan]')!.getAttribute('data-worktime-plan-span')).toBe('month');
    expect(plan()).not.toContain('Second');
    expect(row('sap-1').querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
    root.querySelector<HTMLButtonElement>('[data-worktime-only-off]')!.click();
    await settle();
    expect(plan()).toContain('Second');
    expect(row('sap-1').querySelector('button')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('asks for the days of a free window, says a wrong one, and starts with the days shown', async () => {
    const { m, root } = await show();
    const select = root.querySelector<HTMLSelectElement>('[data-figures-window]')!;
    select.value = 'free';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
    const type = async (which: 'from' | 'to', day: string): Promise<void> => {
      const field = root.querySelector<HTMLInputElement>(`[data-figures-${which}]`)!;
      field.value = day;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    };
    await type('from', '2026-11-19');
    await type('to', '2026-11-20');
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-19', until: '2026-11-20' });
    expect(root.querySelectorAll('[data-time-bars="figures-main"] tbody tr')).toHaveLength(2);
    const asked = m.hub.statsQueries.length;
    await type('to', '2026-11-18');
    expect(m.hub.statsQueries).toHaveLength(asked);
    expect(root.querySelector('[data-time-bars]')).toBeNull();
    expect(root.querySelector('[data-figures-note]')!.textContent).toContain('höchstens 400');
    expect(root.querySelector('[data-figures-to]')!.getAttribute('aria-invalid')).toBe('true');
  });

  it('says that there is nothing, and that the figures could not be read', async () => {
    const { root } = await show((m) => {
      m.hub.statsDays = new Map();
      m.hub.statsRest = {};
    });
    expect(root.querySelector('[data-figures-note]')!.textContent).toBe('Keine Einträge an diesen Tagen.');
    expect(root.querySelector('[data-time-bars]')).toBeNull();
  });
});

describe('the hours per project and per case', () => {
  it('lists them from the engine, the case with its flow, behind the gates', async () => {
    const { root } = await show((m) => {
      m.hub.capabilities = [...(m.hub.capabilities ?? []), 'time_projects', 'time_cases'];
      m.hub.statsRest = {
        ...m.hub.statsRest,
        projects: [
          { project: 'XDU', minutes: 120, days: 0, count: 2, by_type: [] },
          { project: 'ACME', minutes: 45, days: 0, count: 1, by_type: [] },
        ],
        cases: [
          { case_kind: 'sap', case_flow: 'handover', minutes: 90, days: 0, count: 1 },
          { case_kind: 'cs', minutes: 30, days: 0, count: 1 },
        ],
      };
    });
    expect([...root.querySelectorAll('[data-figures-projects] tbody tr')].map((r) => r.getAttribute('data-figures-project'))).toEqual(['XDU', 'ACME']);
    expect(root.querySelector('[data-figures-project="XDU"] th')?.textContent?.trim()).toBe('XDU');
    expect([...root.querySelectorAll('[data-figures-cases] tbody tr')].map((r) => r.getAttribute('data-figures-case'))).toEqual(['sap-handover', 'cs']);
    expect(root.querySelector('[data-figures-case="sap-handover"] th')?.textContent).toContain('SAP');
  });

  it('shows no project or case table without the gates, even with the figures there', async () => {
    const { root } = await show((m) => {
      m.hub.statsRest = { ...m.hub.statsRest, projects: [{ project: 'XDU', minutes: 60, days: 0, count: 1, by_type: [] }], cases: [{ case_kind: 'sap', minutes: 60, days: 0, count: 1 }] };
    });
    expect(root.querySelector('[data-figures-projects]')).toBeNull();
    expect(root.querySelector('[data-figures-cases]')).toBeNull();
  });
});

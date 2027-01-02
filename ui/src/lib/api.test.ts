import { describe, expect, it } from 'vitest';
import { Hub, learnQuery } from './api';

/** A fetch that answers each call with the next response, after the next gate. */
function scripted(steps: { status: number; gate?: Promise<void> }[], sent: (auth: string | null) => void): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    sent(new Headers(init?.headers).get('Authorization'));
    const step = steps.shift() ?? { status: 200 };
    if (step.gate) await step.gate;
    return new Response('{}', { status: step.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

describe('the hub client and a refusal', () => {
  it('tells the page the session is gone when the token that was sent is the one it holds', async () => {
    const hub = new Hub(scripted([{ status: 401 }], () => undefined));
    hub.setToken('old');
    let told = 0;
    hub.onUnauthorized = () => (told += 1);
    await expect(hub.areas()).rejects.toBeDefined();
    expect(told).toBe(1);
  });

  it('ignores a late refusal of a question asked with a token that is no longer the one held', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const seen: (string | null)[] = [];
    const hub = new Hub(scripted([{ status: 401, gate }], (a) => seen.push(a)));
    hub.setToken('old');
    let told = 0;
    hub.onUnauthorized = () => (told += 1);
    const late = hub.areas().catch(() => undefined);
    // The page got a fresh session while the old question was on its way.
    hub.setToken('fresh');
    release();
    await late;
    expect(seen).toEqual(['Bearer old']);
    expect(told).toBe(0);
  });
});

describe('the finished tasks', () => {
  it('asks for the CI states as words joined by dots: a query value of the hub is plain text, without a comma', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: unknown) => {
      urls.push(String(url));
      const doc = { kind: 'tasks.finished', total: 0, offset: 0, limit: 1, items: [], undated: 0 };
      return new Response(JSON.stringify(doc), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hub = new Hub(fetchFn);
    await hub.finished({ ci: ['pending', 'red'], limit: 1 });
    await hub.finished({ area: 'lib.nvim', plan: 'a/p', since: '2026-01-01' });
    expect(urls).toEqual(['/api/tasks/finished?ci=pending.red&limit=1', '/api/tasks/finished?area=lib.nvim&plan=a/p&since=2026-01-01']);
    // what the hub refuses as not plain: no character outside letters, digits and . _ - /
    expect(urls[0]).toMatch(/^[^?]*\?([A-Za-z0-9._/-]+=[A-Za-z0-9._/-]+&?)+$/);
  });
});

describe('the reads of the tab Lernpläne', () => {
  it('escape the search text as a whole and keep the slash of an id, a flag as 1, nothing for an empty value', () => {
    expect(learnQuery({})).toBe('');
    expect(learnQuery({ q: 'a/b & c?', kind: 'note', path: 'lib.nvim/lua', include_done: true, limit: 50 })).toBe(
      '?q=a%2Fb%20%26%20c%3F&kind=note&path=lib.nvim/lua&include_done=1&limit=50',
    );
    expect(learnQuery({ q: '', include_done: false, area: undefined })).toBe('');
  });

  it('ask the routes of their name', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: unknown) => {
      urls.push(String(url));
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hub = new Hub(fetchFn);
    await hub.learnNext({ machine: 'wsl', n: 3 });
    await hub.learnNotes({ q: 'shell' });
    await hub.learnEvidence();
    await hub.learnQuestions({ path: 'lib/lua', all: true });
    await hub.learnHistory({ step: 'week' });
    await hub.competences({ area: 'ALL' });
    await hub.pathsWithLevels();
    expect(urls).toEqual([
      '/api/tasks/learn_next?machine=wsl&n=3',
      '/api/tasks/learn_notes?q=shell',
      '/api/tasks/learn_evidence',
      '/api/tasks/learn_questions?path=lib/lua&all=1',
      '/api/tasks/learn_history?step=week',
      '/api/tasks/competences?area=ALL',
      '/api/tasks/paths?levels=1',
    ]);
  });
});

describe('the sums by area', () => {
  it('ask with the lists joined by / and a bound of the effort by its own word: a query value holds no comma', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: unknown) => {
      urls.push(String(url));
      const doc = { kind: 'tasks.list', total: 0, offset: 0, limit: 1, items: [], groups: [{ area: 'a', count: 1, days: 2, with_effort: 1 }], incomplete: [] };
      return new Response(JSON.stringify(doc), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hub = new Hub(fetchFn);
    expect((await hub.listGroups({ area: 'lib.nvim,web', status: 'open,doing', effort: '>=XL', missing: 'prio,value' })).groups).toHaveLength(1);
    await hub.listGroups({ effort: '<=0.5d' });
    await hub.listGroups({ effort: 'S,M' });
    await hub.listGroups({});
    expect(urls).toEqual([
      '/api/tasks/list_groups?area=lib.nvim/web&status=open/doing&effort_min=XL&missing=prio/value',
      '/api/tasks/list_groups?effort_max=0.5d',
      '/api/tasks/list_groups?effort=S/M',
      '/api/tasks/list_groups',
    ]);
  });
});

describe('the order of the list', () => {
  it('asks the hub once and gives the ids in the order the engine named them', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: unknown) => {
      urls.push(String(url));
      const doc = { kind: 'tasks.order', sort: 'roi', total: 3, ids: ['a/3', 'a/1', 'a/2'], incomplete: [] };
      return new Response(JSON.stringify(doc), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hub = new Hub(fetchFn);
    expect((await hub.order('roi')).ids).toEqual(['a/3', 'a/1', 'a/2']);
    expect(urls).toEqual(['/api/tasks/order?sort=roi']);
  });

  it('passes a refusal of the hub on', async () => {
    const hub = new Hub((async () => new Response('{}', { status: 400 })) as typeof fetch);
    await expect(hub.order('roi')).rejects.toBeDefined();
  });
});

describe('what the hub says about itself', () => {
  const answering = (doc: unknown): typeof fetch =>
    (async () => new Response(JSON.stringify(doc), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;

  it('takes the mode of the web variant over, and has none when the hub names none', async () => {
    const web = await new Hub(answering({ version: '1', os: 'web', arch: 'wasm', mode: 'web', engine: { nvim: 'web+Lua5.4' } })).about();
    expect(web.mode).toBe('web');
    expect(web.engine?.nvim).toBe('web+Lua5.4');
    expect((await new Hub(answering({ version: '1', os: 'windows', arch: 'x86_64' })).about()).mode).toBeNull();
    expect((await new Hub(answering({ version: '1', mode: 3 })).about()).mode).toBeNull();
  });
});

describe('the images of a container', () => {
  it('asks for a file with a space or a letter of any language percent-encoded, its folders as they are', async () => {
    const urls: string[] = [];
    const hub = new Hub((async (url: unknown) => {
      urls.push(String(url));
      return new Response('png', { status: 200, headers: { 'Content-Type': 'image/png' } });
    }) as typeof fetch);
    expect(await hub.asset('task', 'a/t', 'assets/mein bild.png')).not.toBeNull();
    await hub.asset('path', 'a/p', 'assets/images/übersicht.svg');
    // the hub takes no such character plain (`decoded_file`)
    await hub.asset('time', 'a/STUDY/2026-11-24', "assets/abc123/images/it's (1).png");
    expect(urls.map((u) => u.slice(u.indexOf('/api/')))).toEqual([
      '/api/tasks/asset?kind=task&id=a/t&file=assets/mein%20bild.png',
      '/api/tasks/asset?kind=path&id=a/p&file=assets/images/%C3%BCbersicht.svg',
      '/api/tasks/asset?kind=time&id=a/STUDY/2026-11-24&file=assets/abc123/images/it%27s%20%281%29.png',
    ]);
  });
});

describe('an entry made a task of another vault', () => {
  const answering = (status: number, doc: unknown) =>
    (async () => new Response(JSON.stringify(doc), { status, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  const request = { id: '_list-l/e', if_match: 'e-1', vault: 'tools', area: 'ALL' };

  it('reads the task made, and the task made before a later step failed with that step', async () => {
    const ok = await new Hub(answering(200, { task: 'ALL/e', moved: 2, vault: 'tools' })).promoteAcross(request);
    expect(ok).toEqual({ done: true, task: 'ALL/e', moved: 2, vault: 'tools' });
    const partly = await new Hub(
      answering(500, { error: { code: 'partly_done', message: 'disk full', task: 'ALL/e', vault: 'tools', step: 'entry_add', entry_gone: true } }),
    ).promoteAcross(request);
    expect(partly).toEqual({ done: false, task: 'ALL/e', vault: 'tools', step: 'entry_add', entryGone: true, message: 'disk full' });
  });

  it('throws a refusal that wrote nothing with its status and code', async () => {
    const refused = new Hub(answering(409, { error: { code: 'conflict', message: 'changed' } })).promoteAcross(request);
    await expect(refused).rejects.toMatchObject({ status: 409, code: 'conflict', message: 'changed' });
    const broken = new Hub(answering(500, { error: { code: 'boom' } })).promoteAcross(request);
    await expect(broken).rejects.toMatchObject({ status: 500, code: 'boom' });
  });

  it('has no other vaults where the hub has no such route (the web variant) or names none', async () => {
    expect(await new Hub(answering(404, { error: { code: 'not_found' } })).promoteTargets()).toBeNull();
    expect(await new Hub(answering(200, { vaults: [] })).promoteTargets()).toBeNull();
    const doc = { vaults: [{ name: 'tools', label: 't', areas: ['ALL'] }] };
    expect(await new Hub(answering(200, doc)).promoteTargets()).toEqual(doc);
  });

  it('throws a read of the other vaults that failed, so that it is asked again', async () => {
    await expect(new Hub(answering(503, { error: { code: 'starting' } })).promoteTargets()).rejects.toMatchObject({ status: 503 });
    await expect(new Hub(answering(500, { error: { code: 'boom' } })).promoteTargets()).rejects.toMatchObject({ status: 500 });
  });
});

describe('the ticket of the dashboard of ai-desktop', () => {
  const reply = (status: number, doc: unknown): typeof fetch =>
    (async () => new Response(JSON.stringify(doc), { status, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;

  it('takes hex only and none from a refusal, an old ai-desktop or a value that would break the address', async () => {
    expect(await new Hub(reply(200, { ticket: '0a1b2c' })).agentTicket()).toBe('0a1b2c');
    for (const doc of [{ ticket: null }, { ticket: 'a b' }, { ticket: 'x#y' }, { ticket: '' }, { ticket: 12 }, {}]) {
      expect(await new Hub(reply(200, doc)).agentTicket()).toBeNull();
    }
    expect(await new Hub(reply(409, { error: { code: 'ai_desktop_not_running' } })).agentTicket()).toBeNull();
  });
});

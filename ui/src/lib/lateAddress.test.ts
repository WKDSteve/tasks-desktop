import { describe, expect, it } from 'vitest';
import { LATE_KEY, leaveAddress, takeLateAddress, wasReloaded, watchReplaced, type NoteStorage } from './lateAddress';

/** A tab: its storage outlives a page, its address is what the browser says. */
function tab(hash: string) {
  const kept = new Map<string, string>();
  const sessionStorage: NoteStorage = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => void kept.set(k, v),
    removeItem: (k) => void kept.delete(k),
  };
  const location = { pathname: '/', search: '', hash };
  const history = {
    state: null as unknown,
    replaceState(data: unknown, _unused: string, url?: string | URL | null) {
      this.state = data;
      if (url) location.hash = String(url).slice(String(url).indexOf('#'));
    },
    pushState(data: unknown, unused: string, url?: string | URL | null) {
      this.replaceState(data, unused, url);
    },
  };
  return { kept, sessionStorage, location, history };
}

const OLD = '#view=list&filter=old';
const NEW = '#view=list';

describe('the address of a page left before its filter was written', () => {
  it('is the last one after a reload that came to the one of before', () => {
    const t = tab(OLD);
    leaveAddress(t, () => (t.location.hash = NEW));
    t.location.hash = OLD;
    takeLateAddress(t, true);
    expect(t.location.hash).toBe(NEW);
    expect(t.kept.size).toBe(0);
  });

  it('is the last one after a reload that began just before the address was written', () => {
    const t = tab(OLD);
    const watched = watchReplaced(t);
    watched.replaceState(null, '', `/${NEW}`);
    // the same address again, as the page writes it for its place: the one of before is still the one replaced
    watched.replaceState(null, '', `/${NEW}`);
    leaveAddress(t, () => undefined, watched.replaced);
    t.location.hash = OLD;
    takeLateAddress(t, true);
    expect(t.location.hash).toBe(NEW);
  });

  it('is the last one also when more was written as the page went', () => {
    for (const at of [OLD, NEW]) {
      const t = tab(OLD);
      const watched = watchReplaced(t);
      watched.replaceState(null, '', `/${NEW}`);
      leaveAddress(t, () => watched.replaceState(null, '', '/#view=list&filter=last'), watched.replaced);
      t.location.hash = at;
      takeLateAddress(t, true);
      expect(t.location.hash).toBe('#view=list&filter=last');
    }
  });

  it('is left alone for a link: the note is for the reload only, and for one', () => {
    const t = tab(OLD);
    leaveAddress(t, () => (t.location.hash = NEW));
    t.location.hash = OLD;
    takeLateAddress(t, false);
    expect(t.location.hash).toBe(OLD);
    takeLateAddress(t, true);
    expect(t.location.hash).toBe(OLD);
  });

  it('is left alone where the reload came to another address, or to the new one', () => {
    for (const at of ['#view=board', NEW]) {
      const t = tab(OLD);
      leaveAddress(t, () => (t.location.hash = NEW));
      t.location.hash = at;
      takeLateAddress(t, true);
      expect(t.location.hash).toBe(at);
    }
  });

  it('leaves no note when nothing waited, and takes back one of a page that was shown again', () => {
    const t = tab(OLD);
    leaveAddress(t, () => (t.location.hash = NEW));
    expect(t.kept.has(LATE_KEY)).toBe(true);
    leaveAddress(t, () => undefined);
    expect(t.kept.size).toBe(0);
  });

  it('does without a storage, and without a note it can read', () => {
    const t = tab(OLD);
    const none = {
      ...t,
      get sessionStorage(): NoteStorage {
        throw new Error('denied');
      },
    };
    expect(() => leaveAddress(none, () => undefined)).not.toThrow();
    expect(() => takeLateAddress(none, true)).not.toThrow();
    for (const broken of ['{', '7', '["#view=list&filter=old"]', '["#view=list&filter=old","https://example.org/"]']) {
      t.kept.set(LATE_KEY, broken);
      takeLateAddress(t, true);
      expect(t.location.hash).toBe(OLD);
    }
  });

  it('knows a reload from a link', () => {
    const says = (type?: string) => ({ getEntriesByType: () => (type ? [{ type }] : []) as unknown as PerformanceEntryList });
    expect([says('reload'), says('navigate'), says('back_forward'), says()].map(wasReloaded)).toEqual([true, false, false, false]);
  });
});

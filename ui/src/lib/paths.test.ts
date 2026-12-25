// The learning paths as the view draws them (lib/paths.ts): only the turning of the engine's list into what is shown
// and of a choice into the operation; no rule of the engine is tested (or made) here.
import { describe, expect, it } from 'vitest';
import {
  cleanNote,
  cleanReason,
  clickedState,
  hasLearnSection,
  indicesOf,
  isMarkable,
  labelText,
  localTarget,
  needsReason,
  noteOp,
  openableLink,
  optionalFigures,
  optionalRoots,
  parentIndices,
  pointIds,
  pointLinks,
  pointRef,
  progressParts,
  promoteOp,
  parseXp,
  pathProse,
  REASON_MAX,
  rewardOp,
  stateOp,
  closesSafety,
  visiblePoints,
  XP_MAX,
  xpOp,
  xpPercent,
} from './paths';
import cases from './point-links.cases.json';

describe('paths: XP and rewards', () => {
  it('reads the XP field: a whole number up to the most the engine takes, empty for none, nothing else', () => {
    expect(parseXp(' 25 ')).toBe(25);
    expect(parseXp('0')).toBe(0);
    expect(parseXp(String(XP_MAX))).toBe(XP_MAX);
    expect(parseXp('')).toBe('clear');
    expect(parseXp('   ')).toBe('clear');
    for (const bad of ['100001', '-1', '2.5', '1e3', 'abc', '1 2', '0x10', '1234567']) expect(parseXp(bad), bad).toBeNull();
  });
  it('writes the XP of a point, or takes them away, on the version read', () => {
    expect(xpOp('lib/lua', 'e1', { key: 'meta', index: 3 }, 35)).toEqual({ op: 'node_set', id: 'lib/lua', point: 'meta', xp: 35, if_match: 'e1' });
    expect(xpOp('lib/lua', undefined, { index: 4 }, 'clear')).toEqual({ op: 'node_set', id: 'lib/lua', point: '#4', xp_clear: true });
  });
  it('grants the reward of a level by its number or done', () => {
    expect(rewardOp('lib/lua', 'e1', '2', true)).toEqual({ op: 'path_reward', id: 'lib/lua', level: '2', given: true, if_match: 'e1' });
    expect(rewardOp('lib/lua', undefined, 'done', false)).toEqual({ op: 'path_reward', id: 'lib/lua', level: 'done', given: false });
  });
  it('fills the bar by the share earned, never past its ends', () => {
    expect(xpPercent({ earned: 20, possible: 90 })).toBe(22);
    expect(xpPercent({ earned: 0, possible: 0 })).toBe(0);
    expect(xpPercent({ earned: 120, possible: 100 })).toBe(100);
    expect(xpPercent(undefined)).toBe(0);
  });
});

const tree = [
  { index: 1, children: 2 },
  { index: 2, parent: 1, children: 1 },
  { index: 3, parent: 2, children: 0 },
  { index: 4, parent: 1, children: 0 },
  { index: 5, children: 0 },
];

describe('paths: whether a task text has the section of the learning points', () => {
  it('is the heading in German or English, any case, on a line of its own', () => {
    expect(hasLearnSection('Text.\n\n## Lernpunkte\n\n- [ ] a\n')).toBe(true);
    expect(hasLearnSection('## Learning points\n- [ ] a')).toBe(true);
    expect(hasLearnSection('## lernpunkte  \r\n- [ ] a')).toBe(true);
  });

  it('is not a heading of another level, one with more words, or the word in a sentence', () => {
    expect(hasLearnSection('### Lernpunkte\n- [ ] a')).toBe(false);
    expect(hasLearnSection('# Lernpunkte\n- [ ] a')).toBe(false);
    expect(hasLearnSection('## Lernpunkte der Woche\n')).toBe(false);
    expect(hasLearnSection('Die Lernpunkte stehen unten.\n')).toBe(false);
    expect(hasLearnSection('')).toBe(false);
  });
});

describe('paths: the text above the tree', () => {
  it('is what stands before the heading of the points, in German or English', () => {
    expect(pathProse('Why this path.\n\n## Selbstcheck\n\nWhat is a table?\n\n## Lernpunkte\n\n- [ ] one\n')).toEqual({
      text: 'Why this path.\n\n## Selbstcheck\n\nWhat is a table?',
      cut: true,
    });
    expect(pathProse('Why.\n## Learning points\n- [ ] one')).toEqual({ text: 'Why.', cut: true });
  });

  it('keeps checkboxes of a self check above the heading: only the heading starts the tree, as in the engine', () => {
    expect(pathProse('Self check:\n- [ ] Can I explain a table?\n- [ ] And a metatable?\n\n## Lernpunkte\n- [ ] one\n')).toEqual({
      text: 'Self check:\n- [ ] Can I explain a table?\n- [ ] And a metatable?',
      cut: true,
    });
  });

  it('keeps what stands in a code fence, a heading too, whatever it looks like', () => {
    const fenced = 'Why.\n\n```md\n## Lernpunkte\n- [ ] an example\n```\n\nMore text.\n\n## Lernpunkte\n- [ ] real\n';
    expect(pathProse(fenced)).toEqual({ text: 'Why.\n\n```md\n## Lernpunkte\n- [ ] an example\n```\n\nMore text.', cut: true });
    expect(pathProse('~~~\n## Learning points\n~~~\ntext')).toEqual({ text: '~~~\n## Learning points\n~~~\ntext', cut: false });
  });

  it('has no tree without the heading: the whole body is text and not cut', () => {
    expect(pathProse('Why.\n\n- [ ] one\n  - [x] two\n')).toEqual({ text: 'Why.\n\n- [ ] one\n  - [x] two', cut: false });
  });

  it('is the whole body (not cut) when no tree follows, and keeps a list that is no tree', () => {
    expect(pathProse('Only text.\n\n- a list\n- of things\n')).toEqual({ text: 'Only text.\n\n- a list\n- of things', cut: false });
    expect(pathProse('')).toEqual({ text: '', cut: false });
  });

  it('reads a body of Windows line ends', () => {
    expect(pathProse('Why.\r\n\r\n## Lernpunkte\r\n- [ ] one\r\n').text).toBe('Why.');
  });
});

describe('paths: the tree', () => {
  it('hides every point below a folded parent, however deep, and keeps the rest in document order', () => {
    expect(visiblePoints(tree, new Set()).map((n) => n.index)).toEqual([1, 2, 3, 4, 5]);
    expect(visiblePoints(tree, new Set([2])).map((n) => n.index)).toEqual([1, 2, 4, 5]);
    // A folded root takes its grandchildren with it, even where their own parent is unfolded.
    expect(visiblePoints(tree, new Set([1])).map((n) => n.index)).toEqual([1, 5]);
  });
  it('folds all: the parents only', () => {
    expect(parentIndices(tree)).toEqual([1, 2]);
  });
  it('a point is named by its key, or by #index without one', () => {
    expect(pointRef({ key: 'syntax', index: 2 })).toBe('syntax');
    expect(pointRef({ index: 7 })).toBe('#7');
    expect(pointRef({ key: '', index: 7 })).toBe('#7');
  });
  it('names each point so that a point added above does not rename the others (key, else label and its count)', () => {
    const before = [
      { index: 1, key: 'lua', label: 'Lua' },
      { index: 2, label: 'Read' },
      { index: 3, label: 'Read' },
    ];
    const after = [{ index: 1, label: 'New' }, ...before.map((n) => ({ ...n, index: n.index + 1 }))];
    const a = pointIds(before);
    const b = pointIds(after);
    expect([...a.values()]).toEqual(['key:lua', 'label:0:Read', 'label:1:Read']);
    expect([2, 3, 4].map((i) => b.get(i))).toEqual([...a.values()]);
    // Held by name, the folded parent is found again at its new index; a name no point has any more is dropped.
    expect([...indicesOf(b, new Set(['key:lua', 'label:0:Gone']))]).toEqual([2]);
  });
  it('only a leaf that is not promoted and has a known state has a mark to click', () => {
    expect(isMarkable({ children: 0, state: 'open' })).toBe(true);
    expect(isMarkable({ children: 2, state: 'open' })).toBe(false);
    expect(isMarkable({ children: 0, state: 'open', promoted: 'pub/t' })).toBe(false);
    expect(isMarkable({ children: 0 })).toBe(false);
  });
});

describe('paths: labels and links', () => {
  it('a label that is one link shows its text, an image its alternative text or file name, anything else as written', () => {
    expect(labelText({ label: '[Manual](https://www.lua.org/manual/5.4/)' })).toBe('Manual');
    expect(labelText({ label: '![Syntax](assets/images/lua.svg)' })).toBe('Syntax');
    expect(labelText({ label: '![](assets/images/lua.svg)' })).toBe('lua.svg');
    expect(labelText({ label: '  Metatables <b>x</b> ' })).toBe('Metatables <b>x</b>');
  });
  it('opens http and https only', () => {
    expect(openableLink('https://www.lua.org/pil/')).toBe('https://www.lua.org/pil/');
    expect(openableLink('http://example.org')).toBe('http://example.org/');
    expect(openableLink('javascript:alert(1)')).toBeNull();
    expect(openableLink('file:///C:/x')).toBeNull();
    expect(openableLink('assets/x.svg')).toBeNull();
    expect(openableLink(undefined)).toBeNull();
  });
});

describe('paths: progress', () => {
  it('the engine counts apart, the bar leaves out empty parts and shares by the leaves', () => {
    const parts = progressParts({ learned: 1, seen: 1, dropped: 0, open: 2, blocked: 1, total: 4 });
    expect(parts).toEqual([
      { kind: 'learned', n: 1, share: 0.25 },
      { kind: 'seen', n: 1, share: 0.25 },
      { kind: 'open', n: 2, share: 0.5 },
    ]);
    expect(progressParts({ learned: 0, seen: 0, dropped: 0, open: 0, blocked: 0, total: 0 })).toEqual([]);
  });
});

describe('paths: what is sent', () => {
  it('a click ticks an open point learned and sets any other open again', () => {
    expect(clickedState('open')).toBe('learned');
    expect(clickedState('learned')).toBe('open');
    expect(clickedState('seen')).toBe('open');
    expect(clickedState('blocked')).toBe('open');
  });
  it('seen, dropped and blocked ask for a reason first, learned and open do not', () => {
    expect(['open', 'learned', 'seen', 'dropped', 'blocked'].filter((s) => needsReason(s as never))).toEqual(['seen', 'dropped', 'blocked']);
  });
  it('a reason is one line, trimmed and cut; nothing left is none', () => {
    expect(cleanReason('  nur\nKap. 1\t gebraucht ')).toBe('nur Kap. 1 gebraucht');
    expect(cleanReason(' \n ')).toBeNull();
    expect([...(cleanReason('x'.repeat(REASON_MAX + 20)) ?? '')].length).toBe(REASON_MAX);
  });
  it('a note keeps its lines and loses carriage returns and control characters', () => {
    expect(cleanNote(' a\r\nb\rc\u0007 ')).toBe('a\nb\nc');
  });
  it('the operations name the point, the version read, and only what was chosen', () => {
    expect(stateOp('lib/lua', 'e1', { key: 'pil', index: 4 }, 'seen', 'nur Kap. 1')).toEqual({
      op: 'node_set',
      id: 'lib/lua',
      point: 'pil',
      state: 'seen',
      reason: 'nur Kap. 1',
      if_match: 'e1',
    });
    expect(stateOp('lib/lua', undefined, { index: 4 }, 'learned')).toEqual({ op: 'node_set', id: 'lib/lua', point: '#4', state: 'learned' });
    expect(stateOp('lib/lua', 'e1', { key: 'drv', index: 2 }, 'learned', undefined, true)).toEqual({
      op: 'node_set',
      id: 'lib/lua',
      point: 'drv',
      state: 'learned',
      ack: true,
      if_match: 'e1',
    });
    // Closing (learned, seen) a point under {safety} wants the yes; dropping, blocking, opening it does not.
    expect(closesSafety({ safety: true }, 'learned')).toBe(true);
    expect(closesSafety({ safety: true }, 'seen')).toBe(true);
    expect(closesSafety({ safety: true }, 'dropped')).toBe(false);
    expect(closesSafety({ safety: true }, 'open')).toBe(false);
    expect(closesSafety({}, 'learned')).toBe(false);
    expect(noteOp('lib/lua', 'e1', { key: 'pil', index: 4 }, '')).toEqual({ op: 'node_set', id: 'lib/lua', point: 'pil', note: '', if_match: 'e1' });
    expect(promoteOp('lib/lua', 'e1', { key: 'cc', index: 6 })).toEqual({ op: 'promote', container: 'lib/lua', point: 'cc', if_match: 'e1' });
  });
});

describe('paths: optional subtrees (optional_points)', () => {
  it('names the points that begin an optional subtree: optional, and the parent is not', () => {
    const nodes = [
      { index: 1 },
      { index: 2, parent: 1, optional: true as const },
      { index: 3, parent: 2, optional: true as const },
      { index: 4, optional: true as const },
      { index: 5, parent: 1 },
    ];
    expect([...optionalRoots(nodes)]).toEqual([2, 4]);
    expect(optionalRoots([{ index: 1 }, { index: 2, parent: 1 }]).size).toBe(0);
  });

  it('counts the learned optional points of the ones that count (not dropped), with the XP earned when the tree has XP', () => {
    const progress = { learned: 2, seen: 1, dropped: 1, open: 4, blocked: 0, total: 8 };
    expect(optionalFigures({ progress })).toEqual({ learned: 2, of: 7 });
    expect(optionalFigures({ progress, xp: { earned: 10, possible: 70, open: 60, points: 7, missing: 0 } })).toEqual({ learned: 2, of: 7, xp: 10 });
  });
});

describe('paths: a point with links inside its text', () => {
  const pdf = '../../../../Literatur/OS/Stallings.pdf';
  const reading = `Lesen: [3.1 Prozess](${pdf}#page=132) · [3.2 Zustände](${pdf}#page=134) · [Notes](https://example.org/os)`;

  it('shows the text of the links, never their targets', () => {
    expect(labelText({ label: reading })).toBe('Lesen: 3.1 Prozess · 3.2 Zustände · Notes');
    // an image inside is not taken for a link: it stands as its alternative text, as the engine takes it out (`links_of`)
    expect(labelText({ label: 'Bild ![a](assets/a.png) und [b](x.md)' })).toBe('Bild a und b');
    expect(pointLinks({ label: 'Bild ![a](assets/a.png) und [b](x.md)' })?.links.map((l) => l.target)).toEqual(['x.md']);
  });

  it('splits the label into its text and its links; only web addresses are opened', () => {
    expect(pointLinks({ label: reading })).toEqual({
      text: 'Lesen:',
      links: [
        { text: '3.1 Prozess', target: `${pdf}#page=132`, href: null },
        { text: '3.2 Zustände', target: `${pdf}#page=134`, href: null },
        { text: 'Notes', target: 'https://example.org/os', href: 'https://example.org/os' },
      ],
    });
    expect(pointLinks({ label: '[a](x.md) · [b](y.md)' })?.text).toBe('');
    expect(pointLinks({ label: 'Read [a](x.md) and then [b](y.md) twice' })?.text).toBe('Read and then twice');
  });

  it('leaves a label without links, a single link and a single image to labelText and link', () => {
    expect(pointLinks({ label: 'Metatables' })).toBeNull();
    expect(pointLinks({ label: '[Manual](https://www.lua.org/manual/5.4/)' })).toBeNull();
    expect(pointLinks({ label: '![Syntax](assets/images/lua.svg)' })).toBeNull();
  });

  it('keeps a target with balanced parentheses whole', () => {
    const wiki = 'https://de.wikipedia.org/wiki/Prozess_(Informatik)';
    expect(pointLinks({ label: `Lesen: [Prozess](${wiki}) · [Notes](https://example.org/os)` })).toEqual({
      text: 'Lesen:',
      links: [
        { text: 'Prozess', target: wiki, href: wiki },
        { text: 'Notes', target: 'https://example.org/os', href: 'https://example.org/os' },
      ],
    });
    expect(labelText({ label: `Lesen: [Prozess](${wiki}) dann weiter` })).toBe('Lesen: Prozess dann weiter');
    // a label that is one such link as a whole stays the link's text, without a stray `)`
    expect(labelText({ label: `[Prozess](${wiki})` })).toBe('Prozess');
    expect(pointLinks({ label: `[Prozess](${wiki})` })).toBeNull();
    expect(labelText({ label: '![Plan](assets/plan_(v2).png)' })).toBe('Plan');
  });

  it('numbers the links as the hub does, which is told the number only (point-links.cases.json, held by reading.rs too)', () => {
    for (const { label, targets } of cases.labels) {
      const inner = pointLinks({ label });
      // a label that is one link as a whole has the number 0 for it
      const whole = inner === null && targets.length === 1;
      if (whole) expect(labelText({ label }), label).not.toContain('](');
      else expect(inner?.links.map((l) => l.target) ?? [], label).toEqual(targets);
    }
    for (const { target, file, page } of cases.files) {
      const to = localTarget(target);
      expect(to.kind === 'file' ? to.file : undefined, target).toBe(file?.split(/[\\/]/).pop());
      if (file !== null) expect(to.kind === 'file' ? to.page : undefined, target).toBe(page);
    }
  });

  it('gives an inner link that is no web address no href', () => {
    expect(pointLinks({ label: 'Siehe [x](javascript:alert(1)) und [y](https://example.org)' })).toEqual({
      text: 'Siehe und',
      links: [
        { text: 'x', target: 'javascript:alert(1)', href: null },
        { text: 'y', target: 'https://example.org', href: 'https://example.org/' },
      ],
    });
  });

  it('names the file and the page of a target the page does not open', () => {
    expect(localTarget('../../../../Literatur/OS/Stallings.pdf#page=132')).toEqual({ kind: 'file', file: 'Stallings.pdf', page: 132 });
    expect(localTarget('notes/Kapitel%203.md')).toEqual({ kind: 'file', file: 'Kapitel 3.md' });
    expect(localTarget('C:\\Books\\os.pdf#chapter=2')).toEqual({ kind: 'file', file: 'os.pdf' });
    expect(localTarget('a%zz.pdf')).toEqual({ kind: 'file', file: 'a%zz.pdf' });
    // a target of the page alone names the page, no file
    expect(localTarget('#page=3')).toEqual({ kind: 'file', page: 3 });
    // the query is no part of the name; the page among other parameters
    expect(localTarget('a.pdf?x=1')).toEqual({ kind: 'file', file: 'a.pdf' });
    expect(localTarget('book.pdf?dl=1#page=12&zoom=50')).toEqual({ kind: 'file', file: 'book.pdf', page: 12 });
    expect(localTarget('book.pdf#page=x')).toEqual({ kind: 'file', file: 'book.pdf' });
    // a scheme is an address, no file
    expect(localTarget('mailto:someone@example.org')).toEqual({ kind: 'address', address: 'mailto:someone@example.org' });
    expect(localTarget('ftp://example.org/a.pdf')).toEqual({ kind: 'address', address: 'ftp://example.org/a.pdf' });
  });

  it('reads a link by the rule of the engine: a text, the target, an optional title in quotes', () => {
    // the same cases as tasks.nvim's TESTS/tasks_lernbaum_spec.lua (target_at)
    expect(pointLinks({ label: 'Lesen: [a](https://example.org/a "Titel") und mehr' })?.links).toEqual([
      { text: 'a', target: 'https://example.org/a', href: 'https://example.org/a' },
    ]);
    expect(pointLinks({ label: "Lesen: [a](x.md 'Titel' ) und mehr" })?.links.map((l) => l.target)).toEqual(['x.md']);
    expect(labelText({ label: '[Manual](https://www.lua.org/manual/5.4/ "Lua")' })).toBe('Manual');
    // a title not in quotes or not closed, a link without a text, brackets in the text: no link
    expect(pointLinks({ label: 'Lesen: [a](https://example.org/a Titel)' })).toBeNull();
    expect(pointLinks({ label: 'Lesen: [a](https://example.org/a "Titel)' })).toBeNull();
    expect(pointLinks({ label: 'Lesen: [](x.md) und [b](y.md)' })?.links.map((l) => l.target)).toEqual(['y.md']);
    expect(pointLinks({ label: 'Lesen: [a [b]](x.md)' })).toBeNull();
    // a `[` before a link is text, the link begins at the last `[` (the engine's `link` is `x.md`)
    expect(pointLinks({ label: 'Lesen: [a [b](x.md)' })?.links).toEqual([{ text: 'b', target: 'x.md', href: null }]);
    expect(labelText({ label: 'Lesen: [a [b](x.md)' })).toBe('Lesen: [a b');
    // an image may have no text
    expect(labelText({ label: '![](assets/a.png)' })).toBe('a.png');
  });

  it('reads a link around an image and an image in the text of a link as the engine does (images taken out first)', () => {
    // the engine: link `https://example.org/a_(b)`, image `assets/logo.png`
    const linked = '[![Logo](assets/logo.png)](https://example.org/a_(b))';
    expect(labelText({ label: linked })).toBe('Logo');
    expect(pointLinks({ label: linked })).toBeNull();
    // an image without a text: its file's name (the engine gives the link a text of its own there too)
    expect(labelText({ label: '[![](assets/logo.png)](https://x)' })).toBe('logo.png');
    // the engine: link `https://x`, image `a.png`
    const inside = 'Lesen [siehe ![x](a.png) hier](https://x)';
    expect(labelText({ label: inside })).toBe('Lesen siehe x hier');
    expect(pointLinks({ label: inside })).toEqual({ text: 'Lesen', links: [{ text: 'siehe x hier', target: 'https://x', href: 'https://x/' }] });
  });

  it('takes only the blanks of the engine for blanks: a no-break space is part of a target', () => {
    // Lua's `%s` is ASCII only; the engine's link of this point is `https://x.org/a b`
    expect(pointLinks({ label: 'Lesen: [a](https://x.org/a b) mehr' })?.links.map((l) => l.target)).toEqual(['https://x.org/a b']);
    expect(labelText({ label: '[a](https://x.org/a b)' })).toBe('a');
  });

  it('takes a link without its closing parenthesis for text', () => {
    expect(pointLinks({ label: 'Lesen: [Prozess](https://de.wikipedia.org/wiki/Prozess_(Informatik)' })).toBeNull();
    expect(labelText({ label: 'Lesen: [a](https://example.org/a und mehr' })).toBe('Lesen: [a](https://example.org/a und mehr');
  });
});

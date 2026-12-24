import { describe, expect, it } from 'vitest';
import {
  beatMs,
  createPlayer,
  dateAt,
  easeOut,
  first,
  glideMs,
  jump,
  pause,
  play,
  seek,
  setLoop,
  setMode,
  setReduced,
  setSpan,
  setSpeed,
  setWidth,
  step,
  target,
  tick,
  today,
  toggle,
  windowAt,
  GLIDE_MAX_MS,
  LOOP_PAUSE_MS,
  MAX_FRAME_MS,
  WIDTHS,
  type Player,
} from './timeTravel';

/** Runs `ms` of frames of 16 ms each. */
function run(p: Player, ms: number, frame = 16): Player {
  let next = p;
  for (let t = 0; t < ms; t += frame) next = tick(next, Math.min(frame, ms - t));
  return next;
}

describe('a new player', () => {
  it('holds at today with a week, 1x and mode smooth (D7: nothing starts on its own)', () => {
    const p = createPlayer({ span: 120 });
    expect(p).toMatchObject({ pos: 120, playing: false, speed: 1, width: WIDTHS.week, mode: 'smooth', loop: false, glide: null });
    expect(tick(p, 16)).toEqual(p);
  });

  it('cuts the start position into the series and takes steps under reduced motion', () => {
    expect(createPlayer({ span: 10, pos: 50 }).pos).toBe(10);
    expect(createPlayer({ span: 10, pos: -3 }).pos).toBe(0);
    expect(createPlayer({ span: 10, reduced: true, mode: 'smooth' }).mode).toBe('steps');
    expect(createPlayer({ span: 10, speed: 0, width: 2.5 })).toMatchObject({ speed: 1, width: 7 });
  });
});

describe('the window of a day', () => {
  it('ends on the day of the position and is cut at the first day', () => {
    expect(windowAt(20, 7)).toEqual({ from: 14, to: 20 });
    expect(windowAt(20.9, 7)).toEqual({ from: 14, to: 20 });
    expect(windowAt(3, 7)).toEqual({ from: 0, to: 3 });
    expect(windowAt(5, 1)).toEqual({ from: 5, to: 5 });
  });

  it('names the date of a fractional position, across a month and a year', () => {
    expect(dateAt('2026-11-01', 0)).toBe('2026-11-01');
    expect(dateAt('2026-11-01', 29.99)).toBe('2026-11-30');
    expect(dateAt('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('step, jump, today and the scrubber', () => {
  it('a step glides one window forward or back and holds', () => {
    const p = step(play(createPlayer({ span: 100, pos: 50 })), 1);
    expect(p.playing).toBe(false);
    expect(p.glide).toMatchObject({ from: 50, to: 57 });
    expect(run(p, 500).pos).toBe(57);
    expect(run(step(p, -2), 500).pos).toBe(43);
  });

  it('stops at the first day and at today (the edges)', () => {
    const back = step(createPlayer({ span: 100, pos: 3 }), -1);
    expect(target(back)).toBe(0);
    expect(run(back, 500).pos).toBe(0);
    const fwd = step(createPlayer({ span: 100, pos: 97 }), 1);
    expect(target(fwd)).toBe(100);
    expect(run(fwd, 500).pos).toBe(100);
    expect(step(createPlayer({ span: 100 }), 1)).toMatchObject({ pos: 100, glide: null });
  });

  it('steps in a row add up from the target, not from where the glide is', () => {
    const p = step(step(createPlayer({ span: 100, pos: 50 }), 1), 1);
    expect(target(p)).toBe(64);
  });

  it('today and the first day glide there; the scrubber goes straight there', () => {
    const p = createPlayer({ span: 100, pos: 40 });
    expect(run(today(p), 500).pos).toBe(100);
    expect(run(first(p), 500).pos).toBe(0);
    expect(run(jump(p, 300), 500).pos).toBe(100);
    expect(seek(play(p), 12.5)).toMatchObject({ pos: 12.5, playing: false, glide: null });
    expect(seek(p, -4).pos).toBe(0);
  });

  it('a day that is not a number (an empty scrubber) leaves the position alone', () => {
    const p = createPlayer({ span: 100, pos: 40 });
    expect(seek(p, Number.NaN).pos).toBe(40);
    expect(run(jump(p, Number.NaN), 500).pos).toBe(40);
    expect(run(play(seek(p, Number.POSITIVE_INFINITY)), 1000).pos).toBeCloseTo(43);
  });
});

describe('the glide of a step (D8)', () => {
  it('lasts at most 0.4 s, shorter at higher speed, eases out and lands exactly', () => {
    expect(glideMs(0.5)).toBe(GLIDE_MAX_MS);
    expect(glideMs(1)).toBe(GLIDE_MAX_MS);
    expect(glideMs(8)).toBeCloseTo(112.5);
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
    const p = step(createPlayer({ span: 100, pos: 0 }), 1);
    const half = run(p, 200);
    expect(half.pos).toBeCloseTo(7 * easeOut(0.5));
    expect(half.pos).toBeGreaterThan(3.5);
    const end = run(half, 200);
    expect(end).toMatchObject({ pos: 7, glide: null });
  });

  it('a hold in the middle of a glide stays where it is', () => {
    const mid = tick(step(createPlayer({ span: 100, pos: 0 }), 1), 100);
    const held = pause(mid);
    expect(held.glide).toBeNull();
    expect(held.pos).toBe(mid.pos);
    expect(run(held, 1000).pos).toBe(mid.pos);
  });

  it('does not glide under reduced motion', () => {
    const p = step(createPlayer({ span: 100, pos: 50, reduced: true }), 1);
    expect(p).toMatchObject({ pos: 57, glide: null });
  });
});

describe('mode smooth (D8)', () => {
  it('moves dt x speed, 1x = 3 days per second', () => {
    const p = play(createPlayer({ span: 120, pos: 0 }));
    expect(tick(p, 100).pos).toBeCloseTo(0.3);
    expect(run(p, 1000).pos).toBeCloseTo(3);
    expect(run(setSpeed(p, 4), 1000).pos).toBeCloseTo(12);
  });

  it('a speed change in the middle of a run takes effect from the next frame', () => {
    let p = run(play(createPlayer({ span: 120, pos: 0 })), 1000);
    p = run(setSpeed(p, 2), 1000);
    expect(p.pos).toBeCloseTo(9);
    expect(p.playing).toBe(true);
  });

  it('ignores a long frame beyond the cap (a tab in the background does not leap)', () => {
    const p = play(createPlayer({ span: 120, pos: 0 }));
    expect(tick(p, 5000).pos).toBeCloseTo(tick(p, MAX_FRAME_MS).pos);
    expect(tick(p, -20).pos).toBe(0);
    expect(tick(p, Number.NaN).pos).toBe(0);
  });

  it('holds at today, and starts again from the first day on the next play', () => {
    const end = run(play(createPlayer({ span: 6, pos: 0 })), 3000);
    expect(end).toMatchObject({ pos: 6, playing: false });
    expect(play(end)).toMatchObject({ pos: 0, playing: true });
  });

  it('with loop on it starts again from the first day at the end', () => {
    const p = run(play(setLoop(createPlayer({ span: 6, pos: 5 }), true)), 400);
    expect(p.playing).toBe(true);
    expect(p.pos).toBeLessThan(1);
  });
});

describe('mode steps (D2, D3, D8)', () => {
  const steps = (pos = 0, span = 100) => setMode(createPlayer({ span, pos }), 'steps');

  it('steps one window at once on play, then one per beat (1x = 1 s)', () => {
    expect(beatMs(1)).toBe(1000);
    expect(beatMs(4)).toBe(250);
    const p = run(play(steps()), 16);
    expect(target(p)).toBe(7);
    expect(run(p, 600).pos).toBe(7);
    expect(target(run(p, 1000))).toBe(14);
  });

  it('a faster speed in the middle of a run does not wait for the old beat', () => {
    const p = run(play(setSpeed(steps(), 0.5)), 500); // next step in 1.5 s at 0.5x
    const fast = setSpeed(p, 8); // one beat at 8x is 125 ms
    expect(fast.untilStep).toBeLessThanOrEqual(125);
    expect(target(run(fast, 130))).toBe(14);
  });

  it('holds at today, or with loop starts again from the first day after a pause', () => {
    const end = run(play(steps(95)), 3000);
    expect(end).toMatchObject({ pos: 100, playing: false });
    const loop = run(play(setLoop(steps(95), true)), 420); // the glide to today lasts 400 ms
    expect(loop).toMatchObject({ pos: 0, playing: true });
    expect(loop.untilStep).toBeLessThanOrEqual(LOOP_PAUSE_MS);
    expect(target(run(loop, LOOP_PAUSE_MS))).toBe(7);
  });
});

describe('the window width', () => {
  it('changes without moving the date, also while playing', () => {
    const p = run(play(createPlayer({ span: 120, pos: 10 })), 500);
    const wide = setWidth(p, WIDTHS.month);
    expect(wide.pos).toBe(p.pos);
    expect(wide.playing).toBe(true);
    expect(windowAt(wide.pos, wide.width).to).toBe(windowAt(p.pos, p.width).to);
    expect(setWidth(p, 0).width).toBe(p.width);
  });

  it('a step after the change goes one new window', () => {
    const p = setWidth(createPlayer({ span: 120, pos: 10 }), WIDTHS.month);
    expect(target(step(p, 1))).toBe(40);
  });
});

describe('reduced motion (D7)', () => {
  it('play is one step and never runs on its own', () => {
    const p = play(createPlayer({ span: 100, pos: 10, reduced: true }));
    expect(p).toMatchObject({ pos: 17, playing: false, glide: null });
    expect(run(p, 3000).pos).toBe(17);
  });

  it('refuses mode smooth', () => {
    const p = createPlayer({ span: 100, reduced: true });
    expect(setMode(p, 'smooth').mode).toBe('steps');
  });

  it('switched on while running: holds, lands the glide and takes steps', () => {
    const p = step(createPlayer({ span: 100, pos: 0 }), 1);
    const r = setReduced(play(tick(p, 50)), true);
    expect(r).toMatchObject({ reduced: true, mode: 'steps', playing: false, glide: null });
    expect(setReduced(r, false)).toMatchObject({ reduced: false, mode: 'steps' });
    const g = setReduced(tick(step(createPlayer({ span: 100, pos: 0 }), 1), 50), true);
    expect(g.pos).toBe(7);
  });
});

describe('toggle and the series', () => {
  it('toggle plays and holds', () => {
    const p = toggle(createPlayer({ span: 100, pos: 0 }));
    expect(p.playing).toBe(true);
    expect(toggle(p).playing).toBe(false);
  });

  it('an empty series does not play', () => {
    expect(play(createPlayer({ span: 0 })).playing).toBe(false);
  });

  it('a new series keeps the position, cut at the new end', () => {
    const p = step(createPlayer({ span: 100, pos: 80 }), 1);
    const short = setSpan(p, 50);
    expect(short.pos).toBe(50);
    expect(short.glide).toMatchObject({ from: 50, to: 50 });
    expect(setSpan(createPlayer({ span: 100, pos: 30 }), 200).pos).toBe(30);
  });
});

describe('stops while it plays (a milestone)', () => {
  const stops = (...at: number[]) => ({ at, ms: 500 });
  /** Play to the end (or `max` frames) and note, per day the player stays at, for how many ms. */
  function stays(p: Player, s: { at: number[]; ms: number }, max = 4000): Map<number, number> {
    const out = new Map<number, number>();
    for (let i = 0; i < max && p.playing; i += 1) {
      p = tick(p, 20, s);
      if (p.stay > 0) out.set(p.pos, (out.get(p.pos) ?? 0) + 20);
    }
    return out;
  }

  it('stays at each for its time and runs on to the end, smooth and in steps', () => {
    for (const mode of ['smooth', 'steps'] as const) {
      const p = play(createPlayer({ span: 20, pos: 0, speed: 8, mode }));
      expect([...stays(p, stops(0, 5, 14, 20))], mode).toEqual([[0, 500], [5, 500], [14, 500], [20, 500]]);
    }
  });

  it('is on the very day while it stays, though a step glides across it, and lands where the step goes', () => {
    let p = play(createPlayer({ span: 100, pos: 10, width: 7, mode: 'steps' }));
    while (p.stay === 0) p = tick(p, 20, stops(13));
    expect(p.pos).toBe(13);
    while (p.stay > 0 || p.glide) p = tick(p, 20, stops(13));
    expect(p.pos).toBe(17);
    expect(p.playing).toBe(true);
  });

  it('does not stay again where it was held and played on', () => {
    let p = play(createPlayer({ span: 100, pos: 10 }));
    while (p.stay === 0) p = tick(p, 20, stops(13));
    p = pause(p);
    expect(p.stay).toBe(0);
    p = tick(play(p), 20, stops(13));
    expect(p.stay).toBe(0);
    expect(p.pos).toBeGreaterThan(13);
  });

  it('meets the first and the last day again in every round of a loop', () => {
    let p = play(createPlayer({ span: 6, pos: 5, speed: 8, loop: true }));
    const seen: number[] = [];
    for (let i = 0; i < 1000 && seen.length < 5; i += 1) {
      p = tick(p, 20, stops(0, 6));
      if (p.stay > 0 && seen.at(-1) !== p.pos) seen.push(p.pos);
    }
    expect(seen).toEqual([6, 0, 6, 0, 6]);
  });

  it('holds nothing up that the person does by hand', () => {
    let p = step(createPlayer({ span: 100, pos: 10 }), 1);
    while (p.glide) {
      p = tick(p, 20, stops(13));
      expect(p.stay).toBe(0);
    }
    expect(p.pos).toBe(17);
  });
});

// The work a function does, counted, for tests that bound it: a bound on the wall clock measures the machine (it broke
// under full load, `tasks-desktop/pathmap-zeittest-200-pfade-unter-50-ms-reisst-unter-volllast`), a count of steps is
// the same on every machine and in every run. For tests only: the built-ins are wrapped while `fn` runs.
//
// Its limit: only what goes through those built-ins is counted. A loop with an index (`for (let i ...)` with `a[i]`),
// a property read, string methods (`startsWith`, `slice`, `localeCompare` outside a sort) count nothing: work that
// grows in such a loop is not seen.
type Fn = (...args: never[]) => unknown;

/** Runs `fn` and counts its steps: every element an array method or an iterator of Array, Map or Set visits, every
 *  lookup in a Map or Set, every comparison of a sort. */
export function countSteps<T>(fn: () => T): { value: T; steps: number } {
  let steps = 0;
  // Only while `fn` runs: the loops that wrap and unwrap the built-ins here would count themselves.
  let on = false;
  const undo: (() => void)[] = [];
  const patch = (proto: object, key: PropertyKey, wrap: (original: Fn) => Fn) => {
    const original = (proto as Record<PropertyKey, Fn>)[key]!;
    Object.defineProperty(proto, key, { value: wrap(original), writable: true, configurable: true });
    undo.push(() => Object.defineProperty(proto, key, { value: original, writable: true, configurable: true }));
  };
  const perElement = (original: Fn) =>
    function (this: unknown[], ...args: never[]) {
      if (on) steps += this.length;
      return original.apply(this, args);
    };
  const perCall = (original: Fn) =>
    function (this: unknown, ...args: never[]) {
      if (on) steps += 1;
      return original.apply(this, args);
    };
  const counted = (original: Fn) =>
    function (this: unknown, ...args: never[]) {
      const it = original.apply(this, args) as Iterator<unknown>;
      return {
        next: () => {
          if (on) steps += 1;
          return it.next();
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };
  const sorted = (original: Fn) =>
    function (this: unknown[], compare?: (a: unknown, b: unknown) => number) {
      const by = compare ?? ((a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
      return original.call(this, ((a: unknown, b: unknown) => {
        if (on) steps += 1;
        return by(a, b);
      }) as never);
    };
  try {
    for (const key of ['map', 'filter', 'flatMap', 'flat', 'find', 'findIndex', 'findLast', 'some', 'every', 'forEach', 'reduce', 'includes', 'indexOf', 'slice', 'concat', 'join']) patch(Array.prototype, key, perElement);
    for (const key of ['sort', 'toSorted']) patch(Array.prototype, key, sorted);
    for (const key of [Symbol.iterator, 'values', 'keys', 'entries']) patch(Array.prototype, key, counted);
    for (const proto of [Map.prototype, Set.prototype]) {
      for (const key of [Symbol.iterator, 'values', 'keys', 'entries']) patch(proto, key, counted);
      for (const key of ['get', 'has', 'set', 'add', 'delete']) if (Object.hasOwn(proto, key)) patch(proto, key, perCall);
    }
    on = true;
    const value = fn();
    on = false;
    return { value, steps };
  } finally {
    on = false;
    for (const u of undo.reverse()) u();
  }
}

// The display names a person gave their machines, kept by this page only: the task files, the claims and every question
// to the engine keep the real name. A `Map` by the lower-case name (the engine compares names without case). Pure.

/** The longest display name. */
export const LABEL_MAX = 40;

export type MachineLabels = ReadonlyMap<string, string>;

/** What is stored: a list of pairs. Anything else is no name at all. */
export function parseLabels(text: string | null | undefined): Map<string, string> {
  let pairs: unknown;
  try {
    pairs = JSON.parse(text ?? '[]');
  } catch {
    return new Map();
  }
  if (!Array.isArray(pairs)) return new Map();
  const out = new Map<string, string>();
  for (const pair of pairs as unknown[]) {
    if (!Array.isArray(pair)) continue;
    const [name, label] = pair as unknown[];
    if (typeof name === 'string' && typeof label === 'string' && label !== '') out.set(name.toLowerCase(), label.slice(0, LABEL_MAX));
  }
  return out;
}

export function serializeLabels(labels: MachineLabels): string {
  return JSON.stringify([...labels]);
}

/** A new map with the display name of one machine; an empty one takes it off. */
export function withLabel(labels: MachineLabels, name: string, label: string): Map<string, string> {
  const out = new Map(labels);
  const clean = label.trim().slice(0, LABEL_MAX);
  if (clean === '' || clean === name) out.delete(name.toLowerCase());
  else out.set(name.toLowerCase(), clean);
  return out;
}

/** What the page calls a machine. */
export function labelFor(labels: MachineLabels, name: string): string {
  return labels.get(name.toLowerCase()) ?? name;
}

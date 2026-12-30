// The latest writes: which notes, and how long ago. No DOM here, so that tests can run it.

const UNITS = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];
const relative = new Intl.RelativeTimeFormat('en');

/** The notes written last, the latest first. */
export const latest = (notes, count) => [...notes].sort((a, b) => b.written - a.written).slice(0, count);

/** The notes added or written between two reads of the vault. */
export function writtenSince(before, after) {
  const known = new Map(before.map(({path, written}) => [path, written]));
  return after.filter(({path, written}) => known.get(path) !== written);
}

export function ago(written, now) {
  const [unit, length] = UNITS.find(([, ms]) => now - written >= ms) ?? [];
  return unit ? relative.format(-Math.floor((now - written) / length), unit) : 'just now';
}

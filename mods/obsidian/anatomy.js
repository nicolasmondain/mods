// The shape of a brain, its six regions, and where notes go in it. No DOM here, so that tests can run it.
// The shape and the regions come from Brain Atlas, by colorpulse6, under the MIT license: vendor/LICENSE-brain-atlas.txt.
import {holdersOf} from './groups.js';

/** The brain is about 250 units long. x goes to its left, y to its front and z up. */
const UNIT = 100;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
// shortcut: past this number, only the threads of the rarest tags are drawn. Raise it if a larger vault looks bare.
const THREADS = 3000;

/**
 * `words` are the names of folders and tags whose notes go there. Notes fill a ball around `middle`, stretched by `reach`. A `twin`
 * has one on each side.
 */
export const REGIONS = [
  {name: 'Frontal', holds: 'Decisions, projects', words: /^(decision|project|question|plan|goal|idea|task)s?$/, middle: [0, 0.74, 0.2], reach: [0.56, 0.36, 0.42]},
  {name: 'Parietal', holds: 'Rules, concepts', words: /^(rule|concept|tool|topic|thread|guide|moc|map)s?$/, middle: [0, -0.12, 0.52], reach: [0.62, 0.42, 0.27]},
  {name: 'Temporal', holds: 'Feedback, people', words: /^(feedback|person|people|team|meeting|contact|client|organi[sz]ation|compan(y|ies))s?$/, middle: [0.64, 0.1, -0.14], reach: [0.2, 0.46, 0.2], twin: true},
  {name: 'Occipital', holds: 'Principles, sources', words: /^(source|repo|repositor(y|ies)|reference|book|article|principle|architecture|doc)s?$/, middle: [0, -0.96, 0.1], reach: [0.44, 0.22, 0.34]},
  {name: 'Cerebellum', holds: 'Practices, daily notes', words: /^(daily|journal|diary|profile|practice|process|habit|incident)s?$/, middle: [0, -0.78, -0.55], reach: [0.32, 0.24, 0.18]},
  {name: 'Brain stem', holds: 'Indexes', words: /^(index|inbox|template|archive)s?$/, middle: [0, -0.46, -0.84], reach: [0.04, 0.04, 0.16]},
];
const [PARIETAL, CEREBELLUM, STEM] = [1, 4, 5];

const placed = (x, y, z) => ({x: x * UNIT, y: y * UNIT, z: z * UNIT});
export const middleOf = ({middle: [x, y, z]}, side = 1) => placed(x * side, y, z);

// --- The shape ---

/** As many directions, evenly spread: around, and up. */
const directions = count => Array.from({length: count}, (_, i) => [i * GOLDEN_ANGLE, Math.asin((2 * i + 1) / count - 1)]);

function regionAt(y, z) {
  if (y < -0.45 && z < -0.3) return CEREBELLUM;
  if (y > 0.3) return 0;
  if (y < -0.55) return 3;
  return z > 0.2 ? PARIETAL : 2;
}

/** Faint points that give the shape. `share` is how visible each is: the folds of the cortex are brighter on top. */
export const DUST = [
  ...directions(3400).map(([around, up]) => {
    let x = 0.95 * Math.cos(up) * Math.sin(around);
    let y = 1.25 * Math.cos(up) * Math.cos(around);
    let z = 0.92 * Math.sin(up);
    if (y < -0.4) y -= 0.06 * (-y - 0.4);
    if (y > 0.4 && z > -0.1) x *= 1 + 0.05 * Math.min(0.6, y * (z + 0.4));
    if (z < -0.4) z = -0.4 + (z + 0.4) * 0.55;
    // The groove between the two sides.
    const aside = Math.abs(x);
    if (z > 0) z -= 0.16 * z * Math.max(0, 1 - aside / 0.16);
    // Both sides fold the same way.
    const fold = Math.sin(9 * y + 3 * Math.sin(5 * z + 2 * aside)) * Math.sin(8 * z + 3 * Math.sin(4 * y + 3 * aside));
    const out = 1 + 0.035 * fold;
    return {...placed(x * out, y * out, z * out), region: regionAt(y, z), share: 0.25 + 0.75 * Math.max(0, fold)};
  }),
  ...directions(420).map(([around, up]) => {
    const fold = Math.cos(up * 18);
    const out = 1 + 0.03 * fold;
    return {...placed(0.4 * out * Math.cos(up) * Math.sin(around), -0.78 + 0.32 * out * Math.cos(up) * Math.cos(around), -0.55 + 0.26 * Math.sin(up)), region: CEREBELLUM, share: 0.35 + 0.65 * Math.max(0, fold)};
  }),
  ...Array.from({length: 90}, (_, i) => {
    const down = i / 90;
    const radius = 0.09 - 0.03 * down;
    return {...placed(radius * Math.cos(i * GOLDEN_ANGLE), -0.42 - 0.08 * down + radius * Math.sin(i * GOLDEN_ANGLE), -0.52 - 0.52 * down), region: STEM, share: 0.7};
  }),
];

// --- The notes ---

/** The region of a note, by its number: its name tells an index, then come its folders, the closest first, its tags and its date. */
export function regionOf({path, tags}) {
  const folders = path.toLowerCase().split('/');
  const name = folders.pop().slice(0, -3);
  if (/^_?(readme|index|home)$/.test(name)) return STEM;
  for (const word of [...folders.reverse(), ...tags]) {
    const found = REGIONS.findIndex(({words}) => words.test(word));
    if (found >= 0) return found;
  }
  return /^\d{4}-\d{2}-\d{2}/.test(name) ? CEREBELLUM : PARIETAL;
}

/** Gives numbers from 0 to 1 that only depend on a text. */
function numbersFrom(text) {
  let state = 2_166_136_261;
  for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 16_777_619);
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function onBall(next) {
  const around = 2 * Math.PI * next();
  const up = 2 * next() - 1;
  const flat = Math.sqrt(1 - up * up);
  return [flat * Math.cos(around), flat * Math.sin(around), up];
}

/**
 * The place of a note only depends on its path, and on how much of its region its project takes: a project that is alone there fills
 * it, a small one makes a small ball at its edge.
 */
function placeIn(region, path, project, share) {
  const {middle, reach, twin} = REGIONS[region];
  const spread = Math.max(0.25, Math.cbrt(share));
  const toward = onBall(numbersFrom(`${region} ${project}`));
  const next = numbersFrom(path);
  const inside = onBall(next);
  const away = Math.cbrt(next());
  const [x, y, z] = middle.map((value, axis) => value + reach[axis] * (toward[axis] * (1 - spread) + inside[axis] * away * spread));
  return placed(twin && next() < 0.5 ? -x : x, y, z);
}

/**
 * `links` is the number of links of a note, `linked` the notes that they join it to, and `near` those that a thread does too.
 * @typedef {{path: string, note: import('./groups.js').Note, region: number, project: string, place: {x: number, y: number, z: number}, links: number, linked: Set<Point>, near: Set<Point>}} Point
 *
 * What joins two notes: a link, or a thread between two notes that have the same tag.
 * @typedef {{from: Point, to: Point, tag?: string}} Way
 */

/**
 * @param {import('./groups.js').Note[]} notes
 * @param {import('./groups.js').Grouping} projects
 * @returns {{points: Point[], ways: Way[]}}
 */
export function brainOf(notes, projects) {
  const sizes = new Map();
  const add = key => sizes.set(key, (sizes.get(key) ?? 0) + 1);
  const found = notes.map(note => ({path: note.path, note, region: regionOf(note), project: projects.of(note)}));
  for (const {region, project} of found) {
    add(region);
    add(`${region} ${project}`);
  }
  const points = found.map(point => {
    const share = sizes.get(`${point.region} ${point.project}`) / sizes.get(point.region);
    return {...point, place: placeIn(point.region, point.path, point.project, share), links: 0, linked: new Set(), near: new Set()};
  });

  const ways = [];
  const join = (from, to, tag) => {
    if (!to || from === to || from.near.has(to)) return;
    from.near.add(to);
    to.near.add(from);
    ways.push({from, to, tag});
  };
  const at = new Map(points.map(point => [point.path, point]));
  for (const from of points) for (const path of from.note.links) join(from, at.get(path));
  for (const point of points) Object.assign(point, {links: point.near.size, linked: new Set(point.near)});

  // The notes of a tag hang on one thread, region after region.
  const holders = holdersOf(points.toSorted((a, b) => a.region - b.region));
  const rarest = [...holders].sort(([, a], [, b]) => a.length - b.length);
  const most = ways.length + THREADS;
  for (const [tag, held] of rarest) for (let i = 1; i < held.length && ways.length < most; i++) join(held[i - 1], held[i], tag);
  return {points, ways};
}

/** A place on the way from a note to another, from 0 to 1: a curve drawn toward the middle of the brain. */
export function wayAt(from, to, part) {
  const left = 1 - part;
  const [a, b] = [left * (left + 0.7 * part), part * (part + 0.7 * left)];
  return {x: a * from.x + b * to.x, y: a * from.y + b * to.y, z: a * from.z + b * to.z};
}

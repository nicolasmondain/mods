// Where the points go. No DOM here, so that tests can run it.
// Every layout keeps each group in a circle of its own, side by side: all of them are in sight at once. The force-directed one has no
// circle: lines alone place its points.
import {lensOf} from './camera.js';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** The radius of a group of one note. */
const UNIT = 10;
const GAP = 14;
/** In 3D, how large the ball of a group is in its circle. */
export const BALL = 0.7;

// How strongly points push each other away, and are drawn to the middle.
const PUSH = 30;
const GATHER = 0.08;
const SAMPLES = 24;
/** The radius of what they fill without lines, for the square root of their number. */
const SPREAD = 19;

// The force-directed layout goes by steps of the same length, whatever the pace of the frames: the same notes give the same graph.
const STEP_MS = 8;
/** Under this heat, nothing is seen to move. From 1, it takes two seconds. */
const COLD = 0.002;
const FADE = COLD ** (STEP_MS / 1900);
/**
 * How many pairs of points are compared at each step, and how many numbers are kept from the former ones, at most.
 * shortcut: past 14,000 points, only some of the pairs are compared, group the far ones (Barnes-Hut) for a vault that large.
 */
const [PAIRS, KEPT] = [500_000, 8_000_000];
/** In pixels for one unit, at most: a few points don't fill the whole view. In circles, each note of a small vault has room for its name. */
const [CLOSEST, CLOSEST_IN_CIRCLES] = [3, 10];

/** Less than its share, so that a project of two notes is still seen beside one of a thousand. */
const radiusOf = size => UNIT * Math.cbrt(size);

/** The most joined points are the largest. */
const weightOf = ({near}) => Math.min(2.5, 0.6 + 0.2 * Math.sqrt(near.size));

/** By subject, then by project, always in the same order. */
function bySlice(a, b) {
  for (const key of ['slice', 'home', 'id']) if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  return 0;
}

/** The nth place of a spiral that fills a disc evenly. */
const spiral = (n, step) => ({x: step * Math.sqrt(n) * Math.cos(n * GOLDEN_ANGLE), y: step * Math.sqrt(n) * Math.sin(n * GOLDEN_ANGLE)});

/**
 * A circle for each group: the largest in the middle, the others around it. Those that had one stay there.
 * @param {{id: string, name: string, size: number}[]} groups
 * @param {Map<string, {x: number, y: number}>} known
 */
export function circlesOf(groups, known = new Map()) {
  const circles = [];
  const isFree = (place, room, gap) => circles.every(other => Math.hypot(place.x - other.x, place.y - other.y) >= room + other.room + gap);
  let n = 0;
  // Those that have a place choose first: a new group never takes it.
  for (const {id, name, size} of groups.toSorted((a, b) => Number(known.has(b.id)) - Number(known.has(a.id)) || b.size - a.size)) {
    const radius = radiusOf(size);
    // Its name is written above it.
    const room = Math.max(radius, name.length * 2);
    let place = known.get(id);
    if (!place || !isFree(place, room, 0)) {
      do place = spiral(n++, UNIT / 2);
      while (!isFree(place, room, GAP));
    }
    circles.push({id, name, radius, room, x: place.x, y: place.y});
  }
  return circles;
}

/** As many places in a circle of radius 1: a disc, or the surface of a ball. By angle, so that points that follow each other make a slice. */
function slicesOf(count, flat) {
  if (count === 1) return [{x: 0, y: 0, z: 0}];
  const places = Array.from({length: count}, (_, i) => {
    const z = flat ? 0 : 1 - (2 * i + 1) / count;
    const radius = flat ? 0.94 * Math.sqrt((i + 0.5) / count) : Math.sqrt(1 - z * z);
    return {x: radius * Math.cos(i * GOLDEN_ANGLE), y: radius * Math.sin(i * GOLDEN_ANGLE), z};
  });
  return places.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
}

/** Each point and the one `shift` places after it push each other away. */
function pushApart(places, speeds, shift, strength) {
  const end = places.length;
  for (let a = 0, b = shift * 3; a < end; a += 3, b += 3) {
    if (b === end) b = 0;
    const dx = places[b] - places[a];
    const dy = places[b + 1] - places[a + 1];
    const dz = places[b + 2] - places[a + 2];
    const force = strength / Math.max(36, dx * dx + dy * dy + dz * dz);
    speeds[a] -= dx * force;
    speeds[a + 1] -= dy * force;
    speeds[a + 2] -= dz * force;
    speeds[b] += dx * force;
    speeds[b + 1] += dy * force;
    speeds[b + 2] += dz * force;
  }
}

/** Compares each point with a sample of the others: at rest it looks as good as with all of them, and takes a small part of the time. */
function bySamples(places) {
  const count = places.length / 3;
  const isSmall = count - 1 <= SAMPLES;
  const samples = isSmall ? count - 1 : SAMPLES;
  const push = (PUSH * (count - 1)) / samples / 2;
  // Always the same numbers: the same notes give the same graph.
  let seed = 1;
  return (speeds, alpha) => {
    for (let n = 1; n <= samples; n++) {
      seed = (seed * 48_271) % 2_147_483_647;
      pushApart(places, speeds, isSmall ? n : 1 + (seed % (count - 1)), push * alpha);
    }
  };
}

/**
 * Compares all the points, in turns when they are many: until its next turn, a pair goes on with the push it had. With a sample that
 * changes at each step, points would tremble.
 */
function byTurns(places) {
  const count = places.length / 3;
  const half = Math.floor(count / 2);
  const all = Math.max(1, Math.ceil((count * half) / PAIRS));
  // Without room for all the turns, those there is room for push as much as all of them.
  const turns = Math.min(all, Math.max(1, Math.floor(KEPT / places.length)));
  const push = (PUSH * all) / turns;
  const pushes = Array.from({length: turns}, () => new Float32Array(places.length));
  const sum = new Float64Array(places.length);
  let turn = 0;
  return (speeds, alpha) => {
    const own = pushes[turn];
    for (let i = 0; i < own.length; i++) sum[i] -= own[i];
    own.fill(0);
    // At half of the round, each pair comes twice.
    for (let shift = Math.floor((turn * all) / turns) + 1; shift <= half; shift += all) pushApart(places, own, shift, shift * 2 === count ? push / 2 : push);
    for (let i = 0; i < own.length; i++) {
      sum[i] += own[i];
      speeds[i] += sum[i] * alpha;
    }
    turn = (turn + 1) % turns;
  };
}

/**
 * Moves points by their lines: those joined come together, and all push the others away.
 * @param {Float32Array} places The x, y and z of each. They are changed.
 * @param {Uint32Array} ends The two points of each line.
 * @param {number} reach The length of a line at rest.
 * @param {(speeds: Float32Array, alpha: number) => void} repel How they push each other away.
 */
function relax(places, ends, reach, repel) {
  const speeds = new Float32Array(places.length);
  const degrees = new Uint32Array(places.length / 3);
  for (const end of ends) degrees[end]++;

  return {
    step(alpha) {
      for (let i = 0; i < ends.length; i += 2) {
        const [a, b] = [ends[i] * 3, ends[i + 1] * 3];
        const dx = places[b] + speeds[b] - places[a] - speeds[a];
        const dy = places[b + 1] + speeds[b + 1] - places[a + 1] - speeds[a + 1];
        const dz = places[b + 2] + speeds[b + 2] - places[a + 2] - speeds[a + 2];
        const length = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const [from, to] = [degrees[ends[i]], degrees[ends[i + 1]]];
        const pull = (((length - reach) / length) * alpha) / Math.min(from, to);
        // The one with fewer lines moves the most.
        const share = from / (from + to);
        speeds[b] -= dx * pull * share;
        speeds[b + 1] -= dy * pull * share;
        speeds[b + 2] -= dz * pull * share;
        speeds[a] += dx * pull * (1 - share);
        speeds[a + 1] += dy * pull * (1 - share);
        speeds[a + 2] += dz * pull * (1 - share);
      }
      repel(speeds, alpha);
      for (let i = 0; i < places.length; i++) {
        speeds[i] = (speeds[i] - places[i] * GATHER * alpha) * 0.6;
        places[i] += speeds[i];
      }
    },
    /** Puts a point at a place, without any speed. */
    put(index, {x, y, z}) {
      places.set([x, y, z], index * 3);
      speeds.fill(0, index * 3, index * 3 + 3);
    },
  };
}

/**
 * By subject, as indexes. The largest project goes all around, and so do the others: with a side of their own, small ones would all end
 * up there.
 */
function evenly(points) {
  const ranks = new Float64Array(points.length);
  const compare = (a, b) => bySlice(points[a], points[b]);
  const [largest = [], ...others] = [...Map.groupBy(points.keys(), i => points[i].home).values()].sort((a, b) => b.length - a.length);
  for (const some of [largest, others.flat()]) for (const [n, i] of some.sort(compare).entries()) ranks[i] = (n + 0.5) / some.length;
  return [...points.keys()].sort((a, b) => ranks[a] - ranks[b] || compare(a, b));
}

/**
 * Where points start from: where they were, or a slice of a disc or of a ball for each subject.
 * @param {number[]} order The indexes of the points, those of the same subject one after the other.
 */
function startOf(points, order, flat, settled) {
  const isSettled = points.filter(({id}) => settled.has(id)).length > points.length / 2;
  const places = new Float32Array(points.length * 3);
  for (const [n, slice] of slicesOf(points.length, flat).entries()) {
    const {id, near} = points[order[n]];
    let start = isSettled ? settled.get(id) : undefined;
    let offset = 0;
    if (!start) {
      // A new note starts beside one it is joined to.
      const friend = isSettled && [...near].find(other => settled.has(other.id));
      start = friend ? settled.get(friend.id) : {x: 0, y: 0, z: 0};
      offset = friend ? 10 : SPREAD * Math.sqrt(points.length);
    }
    places.set([start.x + slice.x * offset, start.y + slice.y * offset, start.z + slice.z * offset], order[n] * 3);
  }
  return {places, isSettled};
}

/** The two ends of each line, as indexes of points. */
function endsOf(points, lines) {
  const indexes = new Map(points.map((point, i) => [point, i]));
  const inside = lines.filter(({source, target}) => indexes.has(source) && indexes.has(target));
  return Uint32Array.from(inside.flatMap(({source, target}) => [indexes.get(source), indexes.get(target)]));
}

/** Places the points of a group by their lines, in a circle of radius 1. */
function linked(points, lines, {flat, reach}, settled) {
  const {places, isSettled} = startOf(points, [...points.keys()], flat, settled);
  if (points.length > 1) {
    const {step} = relax(places, endsOf(points, lines), reach, bySamples(places));
    let [alpha, ticks] = isSettled ? [0.1, 40] : [1, 120];
    const fade = (0.02 / alpha) ** (1 / ticks);
    for (; ticks; ticks--, alpha *= fade) step(alpha);
  }

  const found = points.map((_, i) => ({x: places[i * 3], y: places[i * 3 + 1], z: places[i * 3 + 2]}));
  for (const [i, place] of found.entries()) settled.set(points[i].id, place);
  // A few points far from the others would make all of them small: those go to the edge.
  const lengths = found.map(({x, y, z}) => Math.hypot(x, y, z));
  const edge = lengths.toSorted((a, b) => a - b)[Math.floor(lengths.length * 0.97)];
  return found.map(({x, y, z}, i) => {
    const length = Math.max(1, edge, lengths[i]);
    return {x: x / length, y: y / length, z: z / length};
  });
}

/**
 * Gives each point its place, its radius, and the room it has before the next one.
 * @param {{layout: string, flat: boolean, reach: number}} display
 * @param {ReturnType<typeof circlesOf>} circles
 * @param {Map<string, {x: number, y: number, z: number}>} settled Where links put the points the last time: they stay close to it.
 */
export function arrange(points, lines, display, circles, settled) {
  const {layout, flat} = display;
  const circleOf = new Map(circles.map(circle => [circle.id, circle]));
  for (const [home, all] of Map.groupBy(points, point => point.home)) {
    const circle = circleOf.get(home);
    const spread = circle.radius * (flat ? 1 : BALL);
    // What stands for the whole group is in its middle.
    for (const point of all) Object.assign(point, {place: {x: circle.x, y: circle.y, z: 0}, radius: layout === 'overview' ? spread : 0, room: 2 * spread});
    if (layout === 'overview') continue;

    const members = all.filter(({hidden}) => !hidden).sort(bySlice);
    if (!members.length) continue;
    const places = layout === 'links' ? linked(members, lines, display, settled) : slicesOf(members.length, flat);
    const room = Math.min(2, (flat ? 1.77 : 3.54) / Math.sqrt(members.length)) * spread;
    for (const [i, point] of members.entries()) {
      const {x, y, z} = places[i];
      point.place = {x: circle.x + x * spread, y: circle.y + y * spread, z: z * spread};
      point.radius = Math.min(0.36 * room * (layout === 'links' ? weightOf(point) : 1), 0.45 * UNIT);
      point.room = room;
    }
  }
}

/** Where a group is, for its name and the lines that go to it: in the middle of its points, or at the first one when the middle is empty. */
export function centerOf(places, indexes) {
  const middle = {x: 0, y: 0, z: 0};
  for (const i of indexes) {
    middle.x += places[i * 3] / indexes.length;
    middle.y += places[i * 3 + 1] / indexes.length;
    middle.z += places[i * 3 + 2] / indexes.length;
  }
  if (indexes.some(i => Math.hypot(places[i * 3] - middle.x, places[i * 3 + 1] - middle.y, places[i * 3 + 2] - middle.z) < SPREAD)) return middle;
  const [x, y, z] = places.subarray(indexes[0] * 3, indexes[0] * 3 + 3);
  return {x, y, z};
}

/**
 * The force-directed layout: a single simulation for all the points, that goes on a little at each frame. Gives each point its radius and
 * its room too.
 * @param {{flat: boolean, reach: number}} display
 * @param {Map<string, {x: number, y: number, z: number}>} settled Where points were: they go on from there, unless most of them are new.
 */
export function createForce(points, lines, {flat, reach}, settled) {
  const {places, isSettled} = startOf(points, evenly(points), flat, settled);
  const {step, put} = relax(places, endsOf(points, lines), reach, byTurns(places));
  for (const point of points) Object.assign(point, {radius: 4 * weightOf(point), room: SPREAD});
  const homes = new Map();
  for (const [home, all] of Map.groupBy(points.keys(), i => points[i].home)) {
    const notes = all.filter(i => points[i].path).sort((a, b) => points[b].near.size - points[a].near.size);
    homes.set(home, notes.length ? notes : all);
  }
  // What stands for a cited project is where its notes are, unless they are left out.
  const cited = points.flatMap(({hidden, home}, index) => (hidden && homes.get(home)[0] !== index ? [{index, around: homes.get(home)}] : []));
  let left = 0;

  const force = {
    /** The x, y and z of each point. */
    places,
    /** The indexes of the notes of each project, the most joined first. */
    homes,
    flat,
    /** How much points still move: 1 at first, less when they go on from where they were, 0 once they are settled. */
    heat: isSettled ? 0.1 : 1,
    /**
     * Lets time pass, or all of it with `Infinity`.
     * @param {{index: number, x: number, y: number, z: number}} [held] A point that stays at a place, whatever pulls it.
     */
    advance(ms, held) {
      if (held) put(held.index, held);
      for (left += ms; left >= STEP_MS && force.heat; left -= STEP_MS) {
        step(force.heat);
        if (held) put(held.index, held);
        for (const {index, around} of cited) put(index, centerOf(places, around));
        force.heat = force.heat * FADE < COLD ? 0 : force.heat * FADE;
      }
      if (!force.heat) left = 0;
    },
  };
  return force;
}

/** Eight places on the edge of each circle, one number after the other. */
export const edgesOf = circles =>
  circles.flatMap(({x, y, radius}) => Array.from({length: 8}, (_, i) => [x + radius * Math.cos((i * Math.PI) / 4), y + radius * Math.sin((i * Math.PI) / 4), 0]).flat());

/** The same angle, from where all these places are in the view. */
export function fitAll(camera, places, {width, height}, margin, isInCircles = false) {
  if (!places.length) return camera;
  const {focal, right, down, back} = lensOf(camera, {width, height});
  const along = ([x, y, z], i) => places[i] * x + places[i + 1] * y + places[i + 2] * z;
  const [x, y, z] = [right, down, back].map(axis => {
    let [low, high] = [Infinity, -Infinity];
    for (let i = 0; i < places.length; i += 3) {
      low = Math.min(low, along(axis, i));
      high = Math.max(high, along(axis, i));
    }
    return (low + high) / 2;
  });
  const [across, tall] = [Math.max(20, width / 2 - margin), Math.max(20, height / 2 - margin)];
  let distance = focal / (isInCircles ? CLOSEST_IN_CIRCLES : CLOSEST);
  for (let i = 0; i < places.length; i += 3) {
    const share = Math.max(Math.abs(along(right, i) - x) / across, Math.abs(along(down, i) - y) / tall);
    // Seen at an angle, the nearest points look further from the middle.
    distance = Math.max(distance, along(back, i) - z + focal * share);
  }
  const [i, j, k] = [0, 1, 2].map(axis => right[axis] * x + down[axis] * y + back[axis] * z);
  return {...camera, x: i, y: j, z: k, distance};
}

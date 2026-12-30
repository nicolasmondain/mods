// Arc diagram: every note on one line, one group after the other. Above it, an arc for each link. Below it, fainter ones between notes
// that share a tag.
import {between} from './camera.js';
import {el} from './dom.js';
import {count, firstOf, groupLines, groupsOf, holdersOf, noteLines, pairsOf, TAGS} from './groups.js';
import {caption, cut, FAINT, LETTER, line, NAME_LENGTH, plate, ring, spark} from './ink.js';
import {closest, createStage, LIT} from './stage.js';
import {css} from './theme.js';
import {byName, nameOf} from './tree.js';

// Sizes are in pixels of the screen.
const MARGIN = 24;
/** The least width of a group, and what parts it from the next one. Less when they are many. */
const [LEAST, GAP] = [28, 14];
/** The part of the height that is under the line, and what it can be when all the names of the groups fit in it. */
const [UNDER, MOST_UNDER] = [0.4, 0.7];
/** Under the line: where the bars of groups are, then the first row of their names, and how high a row is. */
const [BAR, NAMES, ROW] = [14, 22, 32];
/** The rows of the names of notes, above the line. They touch: arcs would show as dashes between them. */
const PLATE = 16;
const LONGEST_GROUP = 24;
/** The room a note needs to have its name when zoomed in, and how far down these names go: they lean. */
const [NAMED, LEANING] = [24, 160];
/** How far the pointer can be from a note, and from an arc. */
const [NEAR_NOTE, NEAR_ARC] = [14, 5];
// shortcut: of the notes around the one under the pointer, only the first ones are named. Raise it if a note has more links.
const REACHED = 20;
/** Beyond this number of links, and of threads, each one is paler: they would make a wall. */
const [MANY_LINKS, MANY_THREADS] = [300, 2000];

const mix = (a, b, share) => a + (b - a) * share;
/** How visible each one is when there are many. */
const paleness = (number, many) => Math.min(1, Math.sqrt(many / number));

/**
 * A note on the line. `x` is its place there and `room` the width it has, `near` the notes that a link joins it to.
 * @typedef {{note: import('./groups.js').Note, path: string, name: string, kind: string, group: string, near: Spot[], x: number, room: number}} Spot
 *
 * What joins two notes: a link, or the `tags` that both have.
 * @typedef {{key: string, from: Spot, to: Spot, tags?: string[]}} Arc
 */

// --- Places ---

/**
 * The order of the groups on the line. The largest is in the middle. Then comes the one with the most links to those already there, on
 * the side where these are, else on the side that has the fewest. The notes left over are at the end.
 * @template {{id: string}} Group
 * @param {Group[]} groups The largest first.
 * @param {{from: {group: string}, to: {group: string}}[]} links
 */
export function orderOf(groups, links) {
  const joined = new Map(groups.map(({id}) => [id, []]));
  for (const {from, to} of links) {
    joined.get(from.group).push(to.group);
    joined.get(to.group).push(from.group);
  }
  const waiting = groups.filter(({id}) => id);
  /** For each group, its links to those already in order, and the sum of the places of these. The largest is at 0. */
  const pulls = new Map(waiting.map(({id}) => [id, {links: 0, places: 0}]));
  const order = [];
  let [first, last] = [0, -1];
  // shortcut: it takes the square of the number of groups, a quarter of a second for 2,000. Keep them in a heap past that.
  while (waiting.length) {
    let most = 0;
    for (const [i, {id}] of waiting.entries()) if (pulls.get(id).links > pulls.get(waiting[most].id).links) most = i;
    const [next] = waiting.splice(most, 1);
    const own = pulls.get(next.id);
    const middle = (first + last) / 2;
    const isBefore = (own.places - own.links * middle || -middle) < 0;
    const place = isBefore ? --first : ++last;
    if (isBefore) order.unshift(next);
    else order.push(next);
    for (const id of joined.get(next.id)) {
      const pull = pulls.get(id);
      if (!pull) continue;
      pull.links++;
      pull.places += place;
    }
  }
  return [...order, ...groups.filter(({id}) => !id)];
}

/**
 * Puts names in rows, the first one the closest to the line. Each hangs on a thin line from its place, `at`, and leaves room for the
 * lines that go further: no name covers another one. Those that need more than `most` rows are left out.
 * @template {{at: number, width: number}} Name
 * @param {Name[]} names
 * @returns {(Name & {row: number, start: number})[]}
 */
export function levels(names, left, right, most = Infinity) {
  const placed = [];
  let waiting = names.toSorted((a, b) => a.at - b.at);
  for (let row = 0; waiting.length && row < most; row++) {
    const further = [];
    let end = left;
    for (const [i, name] of waiting.entries()) {
      const from = Math.max(end, further.at(-1)?.at ?? left);
      const to = waiting[i + 1]?.at ?? right;
      if (to - from < name.width) {
        further.push(name);
        continue;
      }
      const start = between(from, name.at - name.width / 2, to - name.width);
      placed.push({...name, row, start});
      end = start + name.width;
    }
    if (further.length === waiting.length) {
      // No room between the lines: this one goes over them.
      const name = further.shift();
      placed.push({...name, row, start: between(left, name.at - name.width / 2, right - name.width)});
    }
    waiting = further;
  }
  return placed;
}

/** The more links a note has, the more room: its arcs part from those beside them. */
const weightOf = ({near}) => 1 + 3 * Math.sqrt(near.length);

/** Gives each group its part of the line, and each note its place in it. */
function layOut(groups, members, free) {
  const tight = Math.min(1, (0.6 * free) / (groups.length * (LEAST + GAP)));
  const sized = groups.map(group => ({...group, weight: members.get(group.id).reduce((sum, spot) => sum + weightOf(spot), 0)}));
  let left = free - GAP * tight * (groups.length - 1);
  let weight = sized.reduce((sum, group) => sum + group.weight, 0);
  // The smallest first: what they take for their least width, the others don't have.
  for (const group of sized.toSorted((a, b) => a.weight - b.weight)) {
    group.width = Math.max(LEAST * tight, (left * group.weight) / weight);
    left -= group.width;
    weight -= group.weight;
  }
  let x = MARGIN;
  for (const group of sized) {
    group.x = x;
    for (const spot of members.get(group.id)) {
      spot.room = (weightOf(spot) * group.width) / group.weight;
      spot.x = x + spot.room / 2;
      x += spot.room;
    }
    x = group.x + group.width + GAP * tight;
  }
  return sized;
}

/** The names of the groups in sight, under the part of them that is, in `most` rows. */
function namesOf(groups, {scale, left, right}, most) {
  const names = groups.flatMap(group => {
    const [from, to] = [Math.max(left, group.x * scale), Math.min(right, (group.x + group.width) * scale)];
    if (from >= to) return [];
    const [title, sub] = [cut(group.name, LONGEST_GROUP), count(group.size, 'note')];
    return [{group, title, sub, at: (from + to) / 2, width: LETTER * Math.max(title.length, sub.length) + 12}];
  });
  names.sort((a, b) => b.group.size - a.group.size);
  // shortcut: without room for all, only the largest groups are named, and the card tells the others. Lean the names if a vault has more than about 30 groups.
  for (let few = names.length; ; few = Math.floor(0.8 * few)) {
    const placed = levels(names.slice(0, few), left + 4, right - 4, most);
    if (placed.length === few) return placed;
  }
}

/** The same, with their places. `lower` leaves room for the names of notes. */
function captionsOf({groups, y, rows}, view, lower = 0) {
  const start = y * view.scale + NAMES + lower;
  return namesOf(groups, view, Math.min(rows, Math.floor((view.bottom - start) / ROW))).map(name => ({...name, top: start + name.row * ROW, bottom: start + (name.row + 1) * ROW}));
}

/** @param {import('./stage.js').Given} given */
export function arrange({notes, display, look: {coloring, kinds}}, {width, height}) {
  const sorted = notes
    .map(note => ({note, path: note.path, name: nameOf(note.path), kind: kinds.of(note), group: coloring.of(note), near: []}))
    .sort((a, b) => byName(a.kind, b.kind) || byName(a.name, b.name) || (a.path < b.path ? -1 : 1));
  const at = new Map(sorted.map(spot => [spot.path, spot]));

  /** @type {Map<string, Arc>} Two notes that link to each other have one. */
  const links = new Map();
  for (const from of sorted) {
    for (const path of from.note.links) {
      const to = at.get(path);
      const key = [from.path, path].sort().join('\n');
      if (!to || to === from || links.has(key)) continue;
      links.set(key, {key, from, to});
      from.near.push(to);
      to.near.push(from);
    }
  }

  // Each note is followed by those it is linked with, then come the next ones by kind and by name.
  const row = new Set();
  for (const waiting = sorted.toReversed(); waiting.length; ) {
    const spot = waiting.pop();
    if (row.has(spot)) continue;
    row.add(spot);
    waiting.push(...spot.near.toReversed());
  }
  const members = Map.groupBy(row, ({group}) => group);
  const groups = layOut(orderOf(groupsOf(notes, coloring), [...links.values()]), members, Math.max(1, width - 2 * MARGIN));
  const spots = new Map(groups.flatMap(({id}) => members.get(id)).map(spot => [spot.path, spot]));

  const holders = holdersOf([...spots.values()]);
  /** @type {Map<string, Arc>} */
  const threads = new Map();
  for (const [tag, held] of holders) {
    for (const [i, to] of held.entries()) {
      const from = held[i - 1];
      if (!from) continue;
      const key = `${from.path}\n${to.path}\n#`;
      if (!threads.has(key)) threads.set(key, {key, from, to, tags: []});
      threads.get(key).tags.push(tag);
    }
  }

  const flat = {scale: 1, left: 0, right: width, bottom: height};
  const [few, most] = [UNDER, MOST_UNDER].map(part => Math.max(1, Math.floor((part * height - NAMES) / ROW)));
  const rows = namesOf(groups, flat, most).length === groups.length ? most : few;
  const named = NAMES + ROW * Math.max(0, ...namesOf(groups, flat, rows).map(({row}) => row + 1));
  const below = Math.max(UNDER * height - MARGIN / 2, named);
  const above = Math.max(1, height - below - 1.5 * MARGIN);
  // All of it is in the middle of the view.
  const highest = arcs => Array.from(arcs.values(), arc => archOf({above, below}, arc).high).reduce((most, high) => Math.max(most, high), 0);
  const y = Math.round((height + highest(links) - Math.max(highest(threads), named)) / 2);
  const {by} = display;
  return {
    label: `Arc diagram of ${count(notes.length, 'note')} in ${count(groups.filter(({id}) => id).length, by)}, with ${count(links.size, 'link')}.`,
    by,
    y,
    above,
    below,
    /** The most rows that the names of the groups can take. */
    rows,
    groups,
    spots,
    links,
    threads,
    holders,
    /** Those of the last frame, in pixels of the screen from the start of the line. */
    captions: captionsOf({groups, y, rows}, flat),
  };
}

/** The arc between two notes: its middle, how far it goes on each side, and how high. Half a circle, flatter when it is wide: all fits in the view. */
export function archOf({above, below}, {from, to, tags}, xOf = ({x}) => x) {
  const [a, b] = [xOf(from), xOf(to)];
  const across = Math.abs(a - b) / 2;
  const most = tags ? below : above;
  return {x: (a + b) / 2, across, high: most * Math.tanh(across / most)};
}

/** The radius of a note on the screen: more with its links, less when it has little room. */
const radiusOf = ({room, near}, {scale, display}) => display.scale * between(1.2, 0.42 * room * scale, 1.9 + 0.8 * Math.sqrt(near.length));

export function placeOf({spots, y}, path, frame) {
  const spot = spots.get(path);
  return spot && {x: spot.x, y, radius: radiusOf(spot, frame) / frame.scale};
}

/** What is in sight, in pixels of the screen from the start of the line. */
const viewOf = ({scale, eye, width, height}) => ({scale, left: -eye.x, right: width - eye.x, top: -eye.y, bottom: height - eye.y});

const lengthOf = name => Math.min(NAME_LENGTH, name.length) * LETTER;

/** Zoomed in, the notes with room for their name below. */
function roomyOf({spots}, {scale, left, right}) {
  const isRoomy = ({x, room, name}) => room * scale >= NAMED && x * scale > left && x * scale + (lengthOf(name) + 8) * Math.SQRT1_2 < right;
  return new Set(scale < 2 ? [] : [...spots.values()].filter(isRoomy));
}

/** The names of the notes that the pointer reaches and of the open one, in rows above the line. `middle` is that of the name. */
function platesOf({spots}, {view: {scale, left, right, top}, motion: {y, xOf}, look: {openPath}, pointed}, lit, roomy) {
  const [first, ...others] = lit && !pointed.group ? lit.spots : [];
  const plates = [...new Set([first, spots.get(openPath), ...others])]
    .filter(spot => spot && !roomy.has(spot) && spot.x * scale >= left && spot.x * scale <= right)
    // No more than there are rows up to the top of the view.
    .slice(0, between(1, Math.floor((y * scale - top - 24) / PLATE), REACHED))
    .map(spot => ({name: spot.name, at: xOf(spot) * scale, width: lengthOf(spot.name) + 14}));
  return levels(plates, left + 4, right - 4).map(plate => ({...plate, middle: y * scale - 24 - plate.row * PLATE}));
}

/** The names of the groups, then those of the notes that the pointer reaches. */
export function boxesOf(shapes, frame) {
  const {eye, pointed, display} = frame;
  const view = viewOf(frame);
  const lit = litOf(shapes, pointed, display);
  const groups = new Set(Array.from(lit.spots, ({group}) => group));
  const boxOf = ({start, width}, top, bottom, weight) => ({left: eye.x + start, right: eye.x + start + width, top: eye.y + top, bottom: eye.y + bottom, weight});
  return [
    ...shapes.captions.map(name => boxOf(name, name.top, name.bottom, groups.has(name.group.id) ? LIT : 1)),
    ...platesOf(shapes, {...frame, view, motion: motionOf(shapes, undefined, 1)}, lit, roomyOf(shapes, view)).map(name => boxOf(name, name.middle - PLATE / 2, name.middle + PLATE / 2, LIT)),
  ];
}

// --- Drawing ---

/** The arc under the pointer, or those of the note there, or the links of the group there, and the notes they reach. */
export function litOf({spots, links, threads}, {spot, arc, group}, {tags}) {
  const isOf = one => one === spot || one.group === group?.id;
  const arcs = arc ? [arc] : [...links.values(), ...(tags && !group ? threads.values() : [])].filter(({from, to}) => isOf(from) || isOf(to));
  const own = spot ? [spot] : group ? [...spots.values()].filter(isOf) : [];
  return {spots: new Set([...own, ...arcs.flatMap(({from, to}) => [from, to])]), arcs};
}

/** While the diagram changes, what was there slides from its former place and stays lit. The rest appears: arcs rise. `share` goes from 0 to 1. */
export function motionOf({y, by}, before, share) {
  // Once there, nothing is compared any more.
  const was = share < 1 ? before : undefined;
  const groups = new Map(was?.by === by ? was.groups.map(group => [group.id, group]) : []);
  return {
    y: mix(was?.y ?? y, y, share),
    xOf: ({path, x}) => mix(was?.spots.get(path)?.x ?? x, x, share),
    groupOf(group) {
      const {x, width} = groups.get(group.id) ?? group;
      return {x: mix(x, group.x, share), width: mix(width, group.width, share)};
    },
    noteShare: ({path}) => (was?.spots.has(path) ? 1 : share),
    arcShare: ({key}) => (was?.links.has(key) || was?.threads.has(key) ? 1 : share),
    groupShare: ({id}) => (groups.has(id) ? 1 : share),
  };
}

/** Draws arcs, then notes. `strengthOf` is how visible each arc is, `shareOf` the same for a note. */
function paint(context, {shapes, arcs, spots, strengthOf, shareOf}, {look, display, motion: {y, xOf, arcShare}, view: {scale, left, right}}) {
  const {colors, colorOf} = look;
  // The arcs of a tag follow each other: those of the same color are drawn at once. There can be thousands.
  const strokes = new Map();
  for (const arc of arcs) {
    const {key, from, to, tags} = arc;
    const {x, across, high} = archOf(shapes, arc, xOf);
    if ((x + across) * scale < left || (x - across) * scale > right) continue;
    const isAcross = from.group !== to.group;
    const share = Math.min(1, display.strength * strengthOf(arc) * (tags ? 0.16 : isAcross ? 0.85 : 0.6));
    const name = tags ? `${tags[0]}\n${isAcross ? '' : from.group}\n${share}` : key;
    if (!strokes.has(name)) {
      let ink = css(isAcross ? colors.line : colorOf(from.group), share);
      if (isAcross && !tags) {
        ink = context.createLinearGradient(xOf(from), 0, xOf(to), 0);
        ink.addColorStop(0, css(colorOf(from.group), share));
        ink.addColorStop(1, css(colorOf(to.group), share));
      }
      strokes.set(name, {ink, path: new Path2D(), thickness: tags ? 0.8 : isAcross ? 1.8 : 1.2});
    }
    const {path} = strokes.get(name);
    path.moveTo(tags ? x + across : x - across, y);
    path.ellipse(x, y, across, high * arcShare(arc), 0, tags ? 0 : Math.PI, tags ? Math.PI : 2 * Math.PI);
  }
  for (const {ink, path, thickness} of strokes.values()) {
    context.strokeStyle = ink;
    context.lineWidth = thickness / scale;
    context.stroke(path);
  }
  for (const spot of spots) {
    const x = xOf(spot);
    if (x * scale < left - 20 || x * scale > right + 20) continue;
    spark(context, {x, y, radius: radiusOf(spot, {scale, display}) / scale, color: colorOf(spot.group), share: shareOf(spot)});
  }
}

/** All the arcs and notes as an image, drawn again only when it changes: the pointer leaves it as it is. */
function sheetOf(shapes, frame, {a, e, f}, {width, height}) {
  const {look, display, share, motion} = frame;
  const sheet = (shapes.sheet ??= {canvas: el('canvas', {}), asked: []});
  const asked = [look, display, share, a, e, f, width, height];
  if (asked.every((value, i) => value === sheet.asked[i])) return sheet.canvas;
  sheet.asked = asked;
  Object.assign(sheet.canvas, {width, height});
  const context = sheet.canvas.getContext('2d');
  context.setTransform(a, 0, 0, a, e, f);
  const isKept = ({path}) => !look.lit || look.lit.has(path);
  const [linkShare, threadShare] = [paleness(shapes.links.size, MANY_LINKS), paleness(shapes.threads.size, MANY_THREADS)];
  paint(
    context,
    {
      shapes,
      arcs: [...(display.tags ? shapes.threads.values() : []), ...shapes.links.values()],
      spots: shapes.spots.values(),
      // A link stays lit with one of its notes: it shows where the others are.
      strengthOf: ({from, to, tags}) => (tags ? threadShare : linkShare) * ((tags ? isKept(from) && isKept(to) : isKept(from) || isKept(to)) ? 1 : FAINT),
      shareOf: spot => (isKept(spot) ? 1 : FAINT) * motion.noteShare(spot),
    },
    frame,
  );
  return sheet.canvas;
}

function draw(context, shapes, given) {
  const {groups, spots} = shapes;
  const {scale, share, before, pointed, display, look} = given;
  const motion = motionOf(shapes, before, share);
  const {y, xOf} = motion;
  const {colors, colorOf, openPath} = look;
  const transform = context.getTransform();
  const view = viewOf(given);
  const frame = {...given, view, motion};
  // The former image would be kept for nothing.
  if (before) before.sheet = undefined;

  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = pointed ? FAINT : 1;
  context.drawImage(sheetOf(shapes, frame, transform, context.canvas), 0, 0);
  context.restore();

  const lit = pointed && litOf(shapes, pointed, display);
  /** The groups that stay as they are: those the pointer reaches, or those with a note that the filter keeps. */
  const kept = lit?.spots ?? (look.lit && [...spots.values()].filter(({path}) => look.lit.has(path)));
  const litGroups = kept && new Set(Array.from(kept, spot => spot.group));
  const roomy = roomyOf(shapes, view);

  if (lit) paint(context, {shapes, arcs: lit.arcs, spots: lit.spots, strengthOf: () => 4, shareOf: () => 1}, frame);

  shapes.captions = captionsOf(shapes, view, roomy.size ? LEANING : 0);
  const dim = group => motion.groupShare(group) * (!litGroups || litGroups.has(group.id) ? 1 : 3 * FAINT);
  for (const group of groups) {
    const {x, width: long} = motion.groupOf(group);
    context.fillStyle = css(colorOf(group.id), 0.9 * dim(group));
    context.fillRect(x, y + (BAR - 1) / scale, long, 2 / scale);
  }
  for (const {group, title, sub, at, start, width: long, top, row} of shapes.captions) {
    // What is under a name is taken away, whatever the background.
    context.globalCompositeOperation = 'destination-out';
    context.fillStyle = css(colors.back, 0.85 * motion.groupShare(group));
    context.fillRect(start / scale, top / scale, long / scale, (ROW - 2) / scale);
    context.globalCompositeOperation = 'source-over';
    if (row || roomy.size) {
      line(context, css(colorOf(group.id), 0.5 * dim(group)), 1 / scale, () => {
        context.moveTo(at / scale, y + (BAR + 1) / scale);
        context.lineTo(at / scale, (top - 1) / scale);
      });
    }
    caption(context, {x: (start + long / 2) / scale, y: (top + 8) / scale, align: 'center', title, sub, colors, share: dim(group), scale});
  }

  for (const spot of roomy) {
    const isDim = lit ? !lit.spots.has(spot) : look.lit && !look.lit.has(spot.path);
    plate(context, {x: xOf(spot), y: y + NAMES / scale, text: spot.name, align: 'left', turn: Math.PI / 4, colors, share: isDim ? 3 * FAINT : 1, scale});
  }

  const open = spots.get(openPath);
  if (open) ring(context, {x: xOf(open), y}, (radiusOf(open, frame) + 3.5) / scale, css(colors.ink), 1.5 / scale);
  for (const {name, at, start, width: long, middle} of platesOf(shapes, frame, lit, roomy)) {
    line(context, css(colors.hud, 0.6), 1 / scale, () => {
      context.moveTo(at / scale, y - 9 / scale);
      context.lineTo(at / scale, middle / scale);
    });
    plate(context, {x: (start + long / 2) / scale, y: middle / scale, text: name, colors, scale});
  }
  if (pointed?.arc?.tags) {
    const {x, high} = archOf(shapes, pointed.arc);
    const half = lengthOf(pointed.title) / 2 + 4;
    // Under the names of the groups that would be in its way.
    const bottoms = shapes.captions.filter(({start, width: long}) => start < x * scale + half && start + long > x * scale - half).map(({bottom}) => bottom + 8);
    plate(context, {x, y: Math.max((y + high) * scale, ...bottoms) / scale, text: pointed.title, colors, scale});
  }
}

// --- Pointer ---

/** How far a place is from an arc: exact on it, and close enough near it. */
function awayFrom({x, across, high}, place, down) {
  const [u, v] = [(place - x) / across, down / high];
  return Math.abs(u * u + v * v - 1) / (2 * Math.hypot(u / across, v / high));
}

export function pick(shapes, place, frame) {
  const {notes, display, look, scale, openNote, openGroup} = frame;
  const {coloring} = look;
  const {y, groups, spots, links, threads, holders} = shapes;
  const [x, down] = [place.x * scale, (place.y - y) * scale];

  const spot = down > -BAR && down < BAR - 6 ? closest(spots.values(), other => Math.abs(other.x * scale - x), NEAR_NOTE) : undefined;
  if (spot) {
    const {note, path, name, near} = spot;
    return {key: path, title: name, lines: noteLines(note, near.length, look), open: () => openNote(path), spot};
  }

  const isOnBar = down >= BAR - 6 && down < NAMES;
  const view = viewOf(frame);
  // Where the names are now: after a zoom, those of the last frame are somewhere else.
  const group = isOnBar
    ? groups.find(({x: start, width}) => x >= start * scale && x <= (start + width) * scale)
    : captionsOf(shapes, view, roomyOf(shapes, view).size ? LEANING : 0).find(({start, width, top, bottom}) => x >= start && x <= start + width && place.y * scale >= top && place.y * scale < bottom)?.group;
  if (group) {
    shapes.pairs ??= pairsOf(notes, coloring);
    return {
      key: `:${group.id}`,
      title: group.name,
      lines: groupLines(group, shapes.pairs, coloring),
      open: group.id ? () => openGroup(group.id) : undefined,
      group,
    };
  }

  const drawn = !display.strength ? [] : down < 0 ? links.values() : display.tags ? threads.values() : [];
  const arc = closest(drawn, other => awayFrom(archOf(shapes, other), place.x, place.y - y) * scale, NEAR_ARC);
  if (!arc) return undefined;
  const {key, from, to, tags} = arc;
  const item = {key, open: () => openNote(from.path), arc};
  if (!tags) return {...item, title: from.name, lines: [`links to ${to.name}`, [...new Set([from.group, to.group])].map(coloring.name).join(' to ')]};
  const lines = [from.name, to.name, ...firstOf(tags, tag => `${count(holders.get(tag).length, 'note')} with #${tag}`, TAGS)];
  return {...item, title: tags.slice(0, TAGS).map(tag => `#${tag}`).join(' '), lines};
}

export const createArc = (parent, actions) => createStage(parent, actions, {arrange, draw, pick, placeOf, boxesOf});

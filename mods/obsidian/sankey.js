// Sankey diagram: notes flow from their project to their kind, then to their topic. A flow is as wide as its number of notes.
import {count, firstOf, groupsOf} from './groups.js';
import {caption, cut, FAINT, LETTER, spark} from './ink.js';
import {createStage, LIT} from './stage.js';
import {css} from './theme.js';
import {nameOf} from './tree.js';

/** What notes are grouped by from left to right, as `look` calls it. */
const COLUMNS = ['projects', 'kinds', 'topics'];

// Sizes in pixels. The captions of the columns are above `TOP`.
const TOP = 46;
const HEADS = 24;
const EDGE = 14;
const BAR = 6;
/** Between a node, its number and its name. */
const SPACE = 8;
/** The height of the line of a caption. */
const LINE = 14;
/** The least height of a node, width of a flow and space between two nodes. */
const LEAST = 3;
const THIN = 1.5;
const GAP = 8;
/** In the middle column flows are on both sides of a node: its name is above it. */
const HEAD = 18;
/** The most a note takes: a small vault doesn't fill the view. */
const MOST = 24;
/** The share of the height that least sizes can take. The rest is in proportion. */
const FIXED = 0.75;
/** The share of the width that the names of a side can take. */
const NAMES = 0.35;
/** Between two threads of a flow. */
const THREAD = 3;
/** How far from the pointer something thin is found. */
const REACH = 4;
const PASSES = 6;
const WHOLE = {from: 0, to: 1};

const sum = list => list.reduce((total, value) => total + value, 0);
const percent = new Intl.NumberFormat('en', {style: 'percent', maximumSignificantDigits: 2});

/**
 * The way of a note: its node in each column, and its height where it leaves the first one, enters and leaves the second one, and
 * enters the last one.
 * @typedef {{path: string, nodes: Node[], heights: number[]}} Track
 * @typedef {{id: string, name: string, size: number, column: number, tracks: Track[], x: number, y: number, height: number}} Node
 * @typedef {{key: string, from: Node, to: Node, tracks: Track[], start: {y: number, height: number}, end: {y: number, height: number}}} Flow
 */

/** Orders each column by the middle of what it is joined to, a few times over: flows cross less. The notes left over stay last. */
function untangle(columns, flows) {
  const middles = new Map();
  const measure = nodes => {
    let before = 0;
    for (const node of nodes) {
      middles.set(node, before + node.size / 2);
      before += node.size;
    }
  };
  const pull = node => {
    const joined = flows.filter(({from, to}) => from === node || to === node);
    return sum(joined.map(({from, to, tracks}) => tracks.length * middles.get(from === node ? to : from))) / sum(joined.map(({tracks}) => tracks.length));
  };
  columns.forEach(measure);
  for (let pass = 0; pass < PASSES; pass++) {
    for (const nodes of [columns[1], columns[2], columns[0]]) {
      const pulls = new Map(nodes.map(node => [node, pull(node)]));
      nodes.sort((a, b) => Number(!a.id) - Number(!b.id) || pulls.get(a) - pulls.get(b));
      measure(nodes);
    }
  }
}

/**
 * @param {import('./stage.js').Given} given
 * @param {{width: number, height: number}} size
 */
export function arrange({notes, look}, {width, height}) {
  const groupings = COLUMNS.map(name => look[name]);
  /** @type {Node[][]} */
  const columns = groupings.map((grouping, column) => groupsOf(notes, grouping).map(group => ({...group, column, tracks: []})));
  const known = columns.map(nodes => new Map(nodes.map(node => [node.id, node])));
  /** @type {Map<string, Track>} */
  const tracks = new Map();
  for (const note of notes) {
    const track = {path: note.path, nodes: groupings.map(({of}, column) => known[column].get(of(note))), heights: []};
    tracks.set(note.path, track);
    for (const node of track.nodes) node.tracks.push(track);
  }
  /** @type {Flow[]} */
  const flows = [...columns[0], ...columns[1]].flatMap(from => {
    const ends = Map.groupBy(from.tracks, ({nodes}) => nodes[from.column + 1]);
    return Array.from(ends, ([to, own]) => ({key: `${from.column}\n${from.id}\n${to.id}`, from, to, tracks: own}));
  });
  untangle(columns, flows);

  // --- Heights ---

  const room = Math.max(LINE, height - TOP - EDGE);
  const nodes = columns.flat();
  const order = new Map(nodes.map((node, i) => [node, i]));
  /** The flows of a node, those that enter and those that leave, in the order of the nodes at their other end. */
  const stacks = new Map(
    nodes.map(node => [
      node,
      [
        {end: 'end', own: 'to', other: 'from'},
        {end: 'start', own: 'from', other: 'to'},
      ]
        .map(({end, own, other}) => ({end, stack: flows.filter(flow => flow[own] === node).sort((a, b) => order.get(a[other]) - order.get(b[other]))}))
        .filter(({stack}) => stack.length),
    ]),
  );
  /** With `unit` pixels for a note, and least sizes that are `tight` times theirs. */
  const widthOf = (flow, unit, tight) => Math.max(THIN * tight, flow.tracks.length * unit);
  const measure = (column, unit, tight) => {
    const heights = column.map(node => Math.max(LEAST * tight, ...stacks.get(node).map(({stack}) => sum(stack.map(flow => widthOf(flow, unit, tight))))));
    const gaps = column.map((node, i) => (node.column === 1 ? HEAD * tight : i && Math.max(GAP * tight, LINE * tight - (heights[i - 1] + heights[i]) / 2)));
    return {heights, gaps, total: sum(heights) + sum(gaps)};
  };
  const tights = columns.map(column => Math.min(1, (FIXED * room) / measure(column, 0, 1).total));
  let [unit, over] = [0, Math.min(MOST, room / notes.length)];
  for (let i = 0; i < 30; i++) {
    const tried = (unit + over) / 2;
    if (columns.every((column, i) => measure(column, tried, tights[i]).total <= room)) unit = tried;
    else over = tried;
  }

  // --- Places ---

  const digits = columns.map(column => Math.max(0, ...column.map(({size}) => size.toLocaleString('en').length)));
  // The names of a side, or the caption of its column when it is longer.
  const [before, , after] = columns.map((column, i) => {
    const longest = Math.max(0, ...column.map(({name}) => name.length));
    return Math.max(COLUMNS[i].length * LETTER, Math.min(NAMES * width, EDGE + 2 * SPACE + (digits[i] + longest) * LETTER));
  });
  const last = width - after - BAR;
  const xs = [before, (before + last) / 2, last];
  /** The letters there is room for in a name. In the middle, it can go up to the other columns. */
  const rooms = [before - EDGE - 2 * SPACE, last - before - BAR - 3 * SPACE, after - EDGE - 2 * SPACE].map((wide, i) => wide / LETTER - digits[i]);

  for (const [i, column] of columns.entries()) {
    const {heights, gaps, total} = measure(column, unit, tights[i]);
    const spare = (room - total) / (column.length + 1);
    let y = TOP;
    for (const [j, node] of column.entries()) {
      y += spare + gaps[j];
      Object.assign(node, {x: xs[i], y, height: heights[j]});
      y += heights[j];
      // Least widths can take more on one side than on the other: both fill the node.
      for (const {end, stack} of stacks.get(node)) {
        const widths = stack.map(flow => widthOf(flow, unit, tights[i]));
        const share = node.height / sum(widths);
        let top = node.y;
        for (const [k, flow] of stack.entries()) {
          flow[end] = {y: top, height: widths[k] * share};
          top += widths[k] * share;
        }
      }
    }
  }

  // In a flow, the notes that share the rest of their way are side by side.
  for (const {from, start, end, tracks: own} of flows) {
    const far = from.column ? 0 : 2;
    own.sort((a, b) => order.get(a.nodes[far]) - order.get(b.nodes[far]));
    for (const [i, {heights}] of own.entries()) {
      const share = (i + 0.5) / own.length;
      heights[from.column * 2] = start.y + share * start.height;
      heights[from.column * 2 + 1] = end.y + share * end.height;
    }
  }

  const [projects, kinds, topics] = columns.map(column => column.filter(({id}) => id).length);
  const ways = `from ${count(projects, 'project')} to ${count(kinds, 'kind')} and ${count(topics, 'topic')}`;
  const label = `Sankey diagram of ${count(notes.length, 'note')}, ${ways}.`;
  return {label, nodes, flows, tracks, xs, digits, rooms};
}

/** The parts of a flow made by some notes, as shares of its width. Notes side by side make one. */
export function partsOf({tracks}, paths) {
  const parts = [];
  for (const [i, {path}] of tracks.entries()) {
    if (!paths.has(path)) continue;
    const [from, to] = [i / tracks.length, (i + 1) / tracks.length];
    if (parts.at(-1)?.to === from) parts.at(-1).to = to;
    else parts.push({from, to});
  }
  return parts;
}

/**
 * The names there is room for, the largest groups first, and where they go. Text keeps its size when the view is closer.
 * shortcut: past about 40 projects in 800 pixels the smallest have no name until the view is closer, put two on a line when a vault has that many.
 */
export function namesOf({nodes, digits, rooms}, scale) {
  const [line, letter, space] = [LINE / scale, LETTER / scale, SPACE / scale];
  const names = [];
  for (const node of nodes.toSorted((a, b) => b.size - a.size)) {
    const {column, x} = node;
    const y = column === 1 ? node.y - (HEAD / 2 - 1) / scale : node.y + node.height / 2;
    if (names.some(other => other.node.column === column && Math.abs(other.y - y) < line - 1e-6)) continue;
    // Rounded: a name that just fits is whole.
    const most = Math.floor(rooms[column] * Math.max(1, scale) + 0.01);
    const title = cut(node.name, most);
    const number = node.size.toLocaleString('en');
    const tail = (column === 1 ? number.length : digits[column]) * letter;
    const wide = title.length * letter + space + tail;
    const left = [x - space - wide, x + (BAR - wide) / 2, x + BAR + space][column];
    names.push({node, title, number, y, left, right: left + wide, tail, top: y - line / 2, bottom: y + line / 2});
  }
  return names;
}

/** What each column is, above it. */
function headsOf({xs: [first, middle, last]}, scale) {
  const ends = [{align: 'right', x: first + BAR}, {align: 'center', x: middle + BAR / 2}, {align: 'left', x: last}];
  return ends.map(({align, x}, i) => {
    const [wide, high] = [(COLUMNS[i].length * LETTER) / scale, LINE / 2 / scale];
    const left = x - {left: 0, center: wide / 2, right: wide}[align];
    return {title: COLUMNS[i], align, x, y: HEADS, left, right: left + wide, top: HEADS - high, bottom: HEADS + high};
  });
}

/** Notes are left over in each column: this tells which one. */
const nameIn = ({id, name, column}) => (id ? name : `other ${COLUMNS[column]}`);

/** What the card tells of some notes that go through the same nodes: how many, and the largest groups on the rest of their way. */
function itemOf(tracks, through, {notes, look: {topics}}, rest) {
  const others = COLUMNS.flatMap((_, column) => {
    if (through.some(node => node.column === column)) return [];
    const side = column < through[0].column ? 'From' : 'To';
    const groups = Map.groupBy(tracks, ({nodes}) => nodes[column]);
    return Array.from(groups, ([node, own]) => ({side, name: nameIn(node), size: own.length}));
  });
  // A note flows to the most precise of its topics only.
  const held = through.length > 1 || through[0].column < 2 ? 0 : topics.heldBy(through[0].id);
  return {
    title: through.length > 1 ? through.map(nameIn).join(' to ') : through[0].name,
    lines: [
      `${count(tracks.length, 'note')}, ${percent.format(tracks.length / notes.length)} of the vault`,
      ...(held > tracks.length ? [`${held.toLocaleString('en')} with this tag`] : []),
      ...firstOf(others.sort((a, b) => b.size - a.size), ({side, name, size}) => `${side} ${name} ${size.toLocaleString('en')}`),
    ],
    tracks,
    ...rest,
  };
}

/** A node or its name first, then the thinnest flow: it is over the others. */
export function pick(shapes, {x, y}, frame) {
  const {scale, openNote, openGroup} = frame;
  const reach = REACH / scale;
  const middleOf = node => node.y + node.height / 2;

  const node =
    namesOf(shapes, scale).find(({left, right, top, bottom}) => x >= left && x <= right && y >= top && y <= bottom)?.node ??
    shapes.nodes
      .filter(node => x >= node.x - reach && x <= node.x + BAR + reach && Math.abs(y - middleOf(node)) <= Math.max(reach, node.height / 2))
      .sort((a, b) => Math.abs(y - middleOf(a)) - Math.abs(y - middleOf(b)))[0];
  if (node) return itemOf(node.tracks, [node], frame, {key: `${node.column}\n${node.id}`, open: node.id ? () => openGroup(node.id) : undefined});

  const found = shapes.flows.flatMap(flow => {
    const {from, to, start, end} = flow;
    const part = (x - from.x - BAR) / (to.x - from.x - BAR);
    if (part < 0 || part > 1) return [];
    const share = part * part * (3 - 2 * part);
    const half = Math.max(reach, (start.height + (end.height - start.height) * share) / 2);
    const distance = Math.abs(y - (start.y + start.height / 2 + (end.y + end.height / 2 - start.y - start.height / 2) * share));
    return distance <= half ? [{flow, half, distance}] : [];
  });
  const [{flow} = {}] = found.sort((a, b) => a.half - b.half || a.distance - b.distance);
  if (!flow) return undefined;
  const {key, from, to, tracks} = flow;
  const item = itemOf(tracks, [from, to], frame, {key, open: to.id ? () => openGroup(to.id) : undefined});
  if (tracks.length > 1) return item;
  const [{path}] = tracks;
  return {...item, lines: [nameOf(path), ...item.lines], open: () => openNote(path)};
}

/** Where a note goes through the middle column. */
export function placeOf({tracks}, path, {scale}) {
  const track = tracks.get(path);
  return track && {x: track.nodes[1].x + BAR / 2, y: track.heights[1], radius: 3 / scale};
}

/** From a place to another one, level at both ends. `pick` follows the same curve. */
function curve(context, x, y, toX, toY) {
  const third = (toX - x) / 3;
  context.bezierCurveTo(x + third, y, toX - third, toY, toX, toY);
}

function paint(context, shapes, {display, look, pointed, scale}) {
  const {nodes, flows, tracks, xs} = shapes;
  const {colors, colorOf, openPath} = look;
  const lit = pointed ? new Set(pointed.tracks.map(({path}) => path)) : look.lit;

  const ribbon = ({from, to, tracks: own, start, end}, parts, share) => {
    const [left, right] = [from.x + BAR, to.x];
    const wayAt = at => [start.y + at * start.height, end.y + at * end.height];
    const shadeOf = strength => {
      const shade = context.createLinearGradient(left, 0, right, 0);
      const light = (at, {id}, more) => shade.addColorStop(at, css(colorOf(id), more * strength * share * display.strength));
      // Light comes out of the nodes, and changes color halfway.
      light(0, from, 2);
      light(0.3, from, 1);
      light(0.7, to, 1);
      light(1, to, 2);
      return shade;
    };
    context.fillStyle = shadeOf(0.09);
    context.beginPath();
    for (const part of parts) {
      const [top, bottom] = [wayAt(part.from), wayAt(part.to)];
      context.moveTo(left, top[0]);
      curve(context, left, top[0], right, top[1]);
      context.lineTo(right, bottom[1]);
      curve(context, right, bottom[1], left, bottom[0]);
    }
    context.fill();
    // Its notes are threads, where there is room for them. Each part has one at least.
    const threads = Math.max(1, Math.min(own.length, Math.floor(start.height / THREAD)));
    const drawn = new Set();
    for (const part of parts) {
      // A little more: 3 / 7 * 7 can be just under 3.
      const first = Math.floor(part.from * threads + 1e-6);
      const past = Math.max(first + 1, Math.round(part.to * threads));
      for (let i = first; i < past; i++) drawn.add(i);
    }
    context.strokeStyle = shadeOf(0.13 + 0.2 / threads);
    context.lineWidth = 1 / scale;
    context.beginPath();
    for (const i of drawn) {
      const [y, toY] = wayAt((i + 0.5) / threads);
      context.moveTo(left, y);
      curve(context, left, y, right, toY);
    }
    context.stroke();
  };
  // The largest first: the thin ones go over them, and what is lit over the rest.
  const ordered = flows.toSorted((a, b) => b.tracks.length - a.tracks.length);
  const parts = new Map(ordered.map(flow => [flow, lit ? partsOf(flow, lit) : [WHOLE]]));
  if (lit) for (const flow of ordered) ribbon(flow, [WHOLE], FAINT);
  for (const [flow, own] of parts) if (own.length) ribbon(flow, own, pointed ? 1.6 : 1);

  for (const {id, x, y, height, tracks: own} of nodes) {
    // In one piece when all its notes are lit: marks side by side leave seams.
    context.fillStyle = css(colorOf(id), !lit || own.every(({path}) => lit.has(path)) ? 1 : 0.25);
    context.fillRect(x, y, BAR, height);
  }
  /** Lights a node where a flow enters or leaves it: in the middle column, on the left of the bar or on its right. */
  const mark = ({id, x, column}, {y, height}, own, isStart) => {
    const wide = column === 1 ? BAR / 2 : BAR;
    context.fillStyle = css(colorOf(id));
    context.beginPath();
    for (const {from, to} of own) context.rect(isStart ? x + BAR - wide : x, y + from * height, wide, Math.max(1 / scale, (to - from) * height));
    context.fill();
  };
  if (lit) {
    for (const [{from, to, start, end}, own] of parts) {
      mark(from, start, own, true);
      mark(to, end, own, false);
    }
  }

  const way = tracks.get(openPath);
  if (way) {
    const [first, middle, last] = xs;
    const [a, b, c, d] = way.heights;
    context.strokeStyle = css(colors.ink);
    context.lineWidth = 1.5 / scale;
    context.beginPath();
    context.moveTo(first + BAR, a);
    curve(context, first + BAR, a, middle, b);
    context.lineTo(middle + BAR / 2, b);
    context.lineTo(middle + BAR / 2, c);
    context.lineTo(middle + BAR, c);
    curve(context, middle + BAR, c, last, d);
    context.stroke();
    for (const [i, y] of [a, b, d].entries()) spark(context, {x: xs[i] + BAR / 2, y, radius: 3 / scale, color: colors.ink});
  }

  for (const {node, title, number, y, left, right, tail, top, bottom} of namesOf(shapes, scale)) {
    const share = !lit || node.tracks.some(({path}) => lit.has(path)) ? 1 : 0.4;
    const space = SPACE / scale;
    if (node.column === 1) {
      // In a narrow view, flows go under it.
      context.fillStyle = css(colors.back, 0.7);
      context.fillRect(left - space / 2, top, right - left + space, bottom - top);
    }
    // The number is next to its node, in a column of its own.
    const isLast = node.column === 2;
    caption(context, {title: number, x: isLast ? left + tail : right, y, align: 'right', colors, share: 0.7 * share, scale});
    caption(context, {title, x: isLast ? left + tail + space : right - tail - space, y, align: isLast ? 'left' : 'right', colors, share, scale});
  }
  for (const {title, x, y, align} of headsOf(shapes, scale)) caption(context, {title, x, y, align, colors: {...colors, ink: colors.hud}, scale});
}

function draw(context, shapes, frame) {
  const {share, before, width, height} = frame;
  if (share === 1) {
    paint(context, shapes, frame);
    return;
  }
  // The new flows run from left to right, over what was there.
  const front = width * share;
  for (const [drawn, x] of [
    [shapes, front - width],
    [before, front],
  ]) {
    if (!drawn) continue;
    context.save();
    context.beginPath();
    context.rect(x, 0, width, height);
    context.clip();
    paint(context, drawn, frame);
    context.restore();
  }
}

/** The names, and those of the columns. The card can hide one that is dimmed rather than a lit one. */
export function boxesOf(shapes, {eye, scale, pointed}) {
  const lit = new Set(pointed.tracks);
  return [...namesOf(shapes, scale), ...headsOf(shapes, scale)].map(({node, left, right, top, bottom}) => ({
    left: eye.x + left * scale,
    right: eye.x + right * scale,
    top: eye.y + top * scale,
    bottom: eye.y + bottom * scale,
    weight: node?.tracks.some(track => lit.has(track)) ? LIT : 1,
  }));
}

export const createSankey = (parent, actions) => createStage(parent, actions, {arrange, draw, pick, placeOf, boxesOf});

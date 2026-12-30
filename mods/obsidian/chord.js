// Chord diagram: the groups around a circle, and between two of them a ribbon as wide as their number of joins. Outside, the notes of each.
import {count, firstOf, groupLines, groupsOf, pairsOf} from './groups.js';
import {caption, cut, FAINT, LETTER, spark} from './ink.js';
import {closest, createStage} from './stage.js';
import {css} from './theme.js';
import {nameOf} from './tree.js';

/**
 * Parts of the circle are in radians, places in pixels from its middle. `strong` is the joined part of an arc. The ends of a ribbon are in
 * the order of its `ids`, and each of its `joins` is a link, or a note with both topics. `foot` and `tip` are the ends of the line from an
 * arc to its name, and `fit` is what is left of the size of a name when there are many. A spark is a note: its `id` is that of its group.
 * @typedef {{from: number, to: number}} Part
 * @typedef {{x: number, y: number}} Place
 * @typedef {Part & {id: string, name: string, size: number, strong: Part}} Arc
 * @typedef {{key: string, ids: string[], joins: {from: string, to?: string}[], ends: Part[], outline: Place[]}} Ribbon
 * @typedef {Place & {arc: Arc, title: string, sub: string, width: number, turn: number, align: CanvasTextAlign, fit: number, foot: Place, tip: Place}} Name
 * @typedef {Place & {id: string, angle: number, away: number, radius: number}} Spark
 * @typedef {Place & {label: string, reach: number, ring: number, inner: number, unit: number, arcs: Arc[], ribbons: Ribbon[], names: Name[], sparks: Map<string, Spark>}} Shapes
 */

const TURN = 2 * Math.PI;
/** Between two arcs, in radians. */
const GAP = 0.035;
/** The widest a join can be, in radians, and what all of them can take of the circle. */
const JOIN = 0.025;
const JOINED = 0.55;
// In pixels, but for the room of a note, an area.
const NOTE = 56;
/** The least between an arc and the names, for the notes. */
const NOTES = 24;
const EDGE = 14;
const LEADER = 14;
// shortcut: the circle gets no smaller, so names are cut in a view under 290 pixels wide. Leave out those of small groups if one gets there.
const SMALLEST = 60;
// A name has two lines.
const ROW = 30;
const LONGEST = 24;
/** How far a ribbon or a note can be pointed at, in pixels: many are thinner than one. */
const NEAR = 2.5;
/** The least between two threads of a ribbon: closer, they blur. */
const THREAD = 5;
/** What a line of the card holds. */
const LINE = 44;
const GOLDEN = (Math.sqrt(5) - 1) / 2;

const sum = values => values.reduce((total, value) => total + value, 0);
const mix = (a, b, share) => a + (b - a) * share;
const middleOf = ({from, to}) => (from + to) / 2;
const shortest = turn => turn - TURN * Math.round(turn / TURN);
const at = (angle, radius) => ({x: radius * Math.cos(angle), y: radius * Math.sin(angle)});
const otherOf = ([a, b], id) => (a === id ? b : a);

// --- Places ---

/**
 * Shares the circle: each arc has the room of its ribbons, its `strong` part, and more for its notes, on a softened scale.
 * The largest one is on the left.
 */
function arcsOf(groups, pairs) {
  const joins = new Map(groups.map(({id}) => [id, 0]));
  for (const pair of pairs) for (const id of pair.ids) joins.set(id, joins.get(id) + pair.joins.length);
  const gap = groups.length > 1 ? Math.min(GAP, (0.2 * TURN) / groups.length) : 0;
  const free = TURN - gap * groups.length;
  const ends = sum([...joins.values()]);
  const unit = Math.min(JOIN, (JOINED * free) / ends);
  const roots = groups.map(({size}) => Math.sqrt(size));
  const least = sum(roots) / groups.length / 3;
  const rest = (free - unit * ends) / (sum(roots) + least * groups.length);
  let from = TURN / 2;
  const arcs = groups.map((group, i) => {
    const joined = unit * joins.get(group.id);
    const length = joined + rest * (roots[i] + least);
    if (!i) from -= length / 2;
    const arc = {...group, from, to: from + length, strong: {from: from + (length - joined) / 2, to: from + (length + joined) / 2}};
    from += length + gap;
    return arc;
  });
  return {arcs, unit};
}

/**
 * The ribbons, the largest first. On each arc, the first ones go to the groups just before it and the last ones to those just after:
 * they don't cross.
 */
function ribbonsOf(arcs, pairs, unit) {
  const index = new Map(arcs.map(({id}, i) => [id, i]));
  const ribbons = pairs.map(({ids, joins}) => ({key: ids.join('\n'), ids, joins, ends: []}));
  for (const [i, {id, strong}] of arcs.entries()) {
    const ahead = ({ids}) => (index.get(otherOf(ids, id)) - i + arcs.length) % arcs.length;
    let {from} = strong;
    for (const {ids, joins, ends} of ribbons.filter(({ids}) => ids.includes(id)).sort((a, b) => ahead(b) - ahead(a))) {
      const to = from + unit * joins.length;
      ends[ids.indexOf(id)] = {from, to};
      from = to;
    }
  }
  return ribbons;
}

/** Moves names apart, in their order: each has what it needs around its place, from `start` to `end`. */
export function spread(names, start, end) {
  const later = places => {
    let next = start;
    return places.map((place, i) => (next = Math.max(place, next + names[i].need / 2) + names[i].need / 2) - names[i].need / 2);
  };
  const sooner = places => {
    let next = end;
    return places.reduceRight((all, place, i) => [(next = Math.min(place, next - names[i].need / 2) - names[i].need / 2) + names[i].need / 2, ...all], []);
  };
  // Between the two, a crowd stays around its middle.
  const wanted = names.map(({at}) => at);
  const [last, first] = [sooner(later(wanted)), later(sooner(wanted))];
  for (const [i, name] of names.entries()) name.at = (last[i] + first[i]) / 2;
}

/**
 * Names in a column on each side.
 * shortcut: past about 50 groups in a view 800 pixels high, names get smaller than their 11 pixels, and grow with the zoom. Name only the
 * largest groups if a vault has that many.
 */
function beside(names, {width, height}) {
  for (let reach = Math.max(SMALLEST, height / 2 - 2 * EDGE); ; reach -= 4) {
    const placed = [-1, 1].flatMap(side => {
      const column = names.filter(({arc}) => Math.cos(middleOf(arc)) < 0 === side < 0).map(name => ({...name, at: reach * Math.sin(middleOf(name.arc))}));
      const fit = Math.min(1, (height - 2 * EDGE) / (ROW * column.length));
      for (const name of column) name.need = ROW * fit;
      spread(
        column.sort((a, b) => a.at - b.at),
        EDGE - height / 2,
        height / 2 - EDGE,
      );
      return column.map(name => {
        const x = side * (LEADER + Math.sqrt(Math.max(0, reach ** 2 - Math.max(0, Math.abs(name.at) - ROW / 2) ** 2)));
        return {...name, x, y: name.at, turn: 0, align: side < 0 ? 'right' : 'left', fit, tip: {x: x - side * 5, y: name.at}};
      });
    });
    if (reach <= SMALLEST || placed.every(({x, width: long, fit}) => Math.abs(x) + long * fit <= width / 2 - EDGE)) return {reach, names: placed};
  }
}

/** Names turned along the circle, when there is room for all. On the left they are read upwards, on the right downwards. */
function around(names, {width, height}) {
  const reach = Math.min(width, height) / 2 - EDGE - ROW;
  const turned = names.map(name => ({...name, at: middleOf(name.arc), need: 2 * Math.atan((name.width + EDGE) / 2 / reach)}));
  if (reach < SMALLEST || sum(turned.map(({need}) => need)) > TURN) return undefined;
  const start = (TURN - (turned[0]?.need ?? 0)) / 2;
  spread(turned, start, start + TURN);
  return {
    reach,
    names: turned.map(name => {
      const half = Math.atan(name.width / 2 / reach);
      const aside = Math.min(half, Math.max(-half, middleOf(name.arc) - name.at));
      const tip = at(name.at + aside, reach / Math.cos(aside));
      return {...name, ...at(name.at, reach + ROW / 2), turn: name.at + (Math.sin(name.at) < 0.1 ? TURN : -TURN) / 4, align: 'center', fit: 1, tip};
    }),
  };
}

/** The name of each arc: in front of it, unless the circle would be much smaller so. Turned names are harder to read. */
function namesOf(arcs, size) {
  const named = most =>
    arcs.map(arc => {
      const title = cut(arc.name, most);
      const sub = count(arc.size, 'note');
      return {arc, title, sub, width: LETTER * Math.max(title.length, sub.length)};
    });
  // Long names are cut before the circle gets small: the card has them whole.
  const room = size.width / 2 - EDGE - LEADER - 0.3 * Math.min(size.width, size.height);
  const straight = beside(named(Math.min(LONGEST, Math.max(4, Math.floor(room / LETTER)))), size);
  const turned = around(named(LONGEST), size);
  return turned?.reach > 1.25 * straight.reach ? turned : straight;
}

/** Each note, outside the arc of its group. All have the same room: the more notes for the length of an arc, the further they go. */
function sparksOf(notes, arcs, {of}, radius, depth) {
  const lengthOf = ({from, to}) => (to - from) * (radius + depth / 2);
  const room = Math.min(NOTE, ...arcs.filter(({size}) => size).map(arc => (lengthOf(arc) * depth) / arc.size));
  const placed = new Map(arcs.map(arc => [arc.id, {arc, count: 0}]));
  return new Map(
    notes.map(note => {
      const group = placed.get(of(note));
      const {id, from, to, size} = group.arc;
      const i = group.count++ + 0.5;
      const angle = from + ((to - from) * i) / size;
      const away = radius + ((i * GOLDEN) % 1) ** 1.3 * ((size * room) / lengthOf(group.arc));
      return [note.path, {...at(angle, away), angle, away, id, radius: 0.32 * Math.sqrt(room)}];
    }),
  );
}

/** A note on its way to a new place: around the circle, by the shortest way. */
export const onWay = (was, now, share) => (was ? {...now, ...at(was.angle + shortest(now.angle - was.angle) * share, mix(was.away, now.away, share))} : now);

/** A curve between two places of the circle, as its four points. The further apart they are, the closer to the middle it goes. */
function curve(a, b, radius) {
  const inner = radius * 0.7 * (1 - Math.abs(shortest(a - b)) / Math.PI);
  return [at(a, radius), at(a, inner), at(b, inner), at(b, radius)];
}

/** A ribbon as a polygon, to find what is under the pointer. */
function outlineOf([a, b], radius) {
  const steps = Array.from({length: 24}, (_, i) => i / 24);
  const side = (from, to) => {
    const [p, q, r, s] = curve(from, to, radius);
    const on = (t, axis) => (1 - t) ** 3 * p[axis] + 3 * t * (1 - t) ** 2 * q[axis] + 3 * t ** 2 * (1 - t) * r[axis] + t ** 3 * s[axis];
    return steps.map(t => ({x: on(t, 'x'), y: on(t, 'y')}));
  };
  const end = ({from, to}) => steps.map(t => at(mix(from, to, t), radius));
  return [...end(a), ...side(a.to, b.from), ...end(b), ...side(b.to, a.from)];
}

/** @returns {Shapes} */
export function arrange({notes, display, look: {coloring}}, {width, height}) {
  const pairs = pairsOf(notes, coloring);
  const groups = groupsOf(notes, coloring);
  // A topic can have ribbons and no note: each of its notes has a more precise one.
  const bare = new Set(pairs.flatMap(({ids}) => ids)).difference(new Set(groups.map(({id}) => id)));
  const {arcs, unit} = arcsOf([...groups, ...Array.from(bare, id => ({id, name: coloring.name(id), size: 0}))], pairs);
  const {reach, names} = namesOf(arcs, {width, height});
  const ring = Math.min(0.84 * reach, reach - NOTES);
  const inner = ring - 6;
  const ribbons = ribbonsOf(arcs, pairs, unit).map(ribbon => ({...ribbon, outline: outlineOf(ribbon.ends, inner)}));
  const sparks = sparksOf(notes, arcs, coloring, ring + 11, reach - ring - 14);
  // The line to a name starts past the notes of its arc.
  const edges = new Map(arcs.map(({id}) => [id, ring + 12]));
  for (const {id, x, y, radius} of sparks.values()) edges.set(id, Math.max(edges.get(id), Math.hypot(x, y) + radius + 5));
  for (const name of names) name.foot = at(middleOf(name.arc), edges.get(name.arc.id));

  const [first] = ribbons;
  const most = first ? ` The most joined are ${first.ids.map(coloring.name).join(' and ')}, by ${coloring.tell(first.joins)}.` : '';
  return {
    label: `${count(notes.length, 'note')} in ${count(arcs.filter(({id}) => id).length, display.by)} around a circle.${most}`,
    x: width / 2,
    y: height / 2,
    reach,
    ring,
    inner,
    unit,
    arcs,
    ribbons,
    names,
    sparks,
  };
}

// --- Drawing ---

/** Whether the filter keeps a note that makes this ribbon. */
const isKept = ({joins}, lit) => !lit || joins.some(({from, to}) => lit.has(from) || lit.has(to));

/** What is lit: what is pointed at and what it reaches, else what the filter keeps. */
export function litOf({ribbons, sparks}, {display, look: {lit}, pointed}) {
  const kept = [...sparks].filter(([path]) => !lit || lit.has(path));
  const pathsOf = notes => new Set(notes.map(([path]) => path));
  if (!pointed) {
    const reached = ribbons.filter(ribbon => isKept(ribbon, lit));
    // A note that makes a ribbon between two topics has both, and is on the arc of one at most.
    const topics = display.by === 'topic' ? reached.flatMap(({ids}) => ids) : [];
    return {ribbons: new Set(reached), groups: new Set([...kept.map(([, {id}]) => id), ...topics]), notes: pathsOf(kept)};
  }
  const ribbon = ribbons.find(({key}) => key === pointed.key);
  // A note lights its group.
  const own = sparks.get(pointed.key)?.id ?? pointed.key;
  const reached = ribbon ? [ribbon] : ribbons.filter(({ids}) => ids.includes(own));
  const groups = new Set([...(ribbon ? [] : [own]), ...reached.flatMap(({ids}) => ids)]);
  // Of a ribbon, only the notes that make it.
  const makers = new Set(ribbon?.joins.flatMap(({from, to}) => [from, to]));
  return {ribbons: new Set(reached), groups, notes: pathsOf(kept.filter(([path, {id}]) => (ribbon ? makers.has(path) : groups.has(id))))};
}

const byKey = (items = []) => new Map(items.map(item => [item.key ?? item.id ?? item.arc.id, item]));
/** A part of the circle on its way from where it was, or from its middle when it is new. */
const grow = (part, share, was = {from: middleOf(part), to: middleOf(part)}) => ({from: mix(was.from, part.from, share), to: mix(was.to, part.to, share)});
/** The size of a name before the zoom. */
const textSize = ({fit}, scale) => Math.min(fit, 1 / scale);

function draw(context, shapes, frame) {
  const {ring, inner, unit, arcs, ribbons, names, sparks} = shapes;
  const {display, look, scale, share} = frame;
  const {colors, colorOf, openPath} = look;
  const lit = litOf(shapes, frame);
  const lightOf = isLit => (isLit ? 1 : FAINT);
  // What was there moves to its new place. What is new grows: the arcs, then the ribbons.
  const before = share < 1 ? frame.before : undefined;
  const [arcsWere, ribbonsWere, namesWere] = [before?.arcs, before?.ribbons, before?.names].map(byKey);
  const [arcShare, ribbonShare] = [Math.min(1, share / 0.7), Math.max(0, (share - 0.4) / 0.6)];
  const hairline = 1 / scale;
  const thin = 1 / Math.sqrt(scale);
  context.save();
  context.translate(shapes.x, shapes.y);

  const trace = ([from, ...rest], isNew) => {
    if (isNew) context.moveTo(from.x, from.y);
    context.bezierCurveTo(...rest.flatMap(({x, y}) => [x, y]));
  };
  context.lineWidth = hairline;
  for (const isLit of [false, true]) {
    for (const ribbon of ribbons.filter(one => lit.ribbons.has(one) === isLit)) {
      const was = ribbonsWere.get(ribbon.key);
      const [a, b] = ribbon.ends.map((end, i) => grow(end, was ? share : ribbonShare, was?.ends[i]));
      const tints = ribbon.ids.map(colorOf);
      const between = tints[0].map((channel, i) => mix(channel, tints[1][i], 0.5));
      const shade = strength => {
        const [from, to] = [a, b].map(end => at(middleOf(end), inner));
        const gradient = context.createLinearGradient(from.x, from.y, to.x, to.y);
        const visible = strength * display.strength * lightOf(isLit);
        // Fainter where they all cross.
        for (const [i, color] of [tints[0], between, tints[1]].entries()) gradient.addColorStop(i / 2, css(color, visible * (i === 1 ? 0.6 : 1)));
        return gradient;
      };
      context.beginPath();
      context.arc(0, 0, inner, a.from, a.to);
      trace(curve(a.to, b.from, inner));
      context.arc(0, 0, inner, b.from, b.to);
      trace(curve(b.to, a.from, inner));
      context.fillStyle = shade(0.3);
      context.fill();
      context.strokeStyle = shade(0.45);
      context.stroke();
      // A thread for each join.
      if (unit * inner * scale < THREAD) continue;
      context.beginPath();
      for (const i of ribbon.joins.keys()) {
        const part = (i + 0.5) / ribbon.joins.length;
        trace(curve(mix(a.from, a.to, part), mix(b.to, b.from, part), inner), true);
      }
      context.stroke();
    }
  }

  const stroke = ({from, to}, radius, width, style) => {
    context.strokeStyle = style;
    context.lineWidth = width;
    context.beginPath();
    context.arc(0, 0, radius, from, to);
    context.stroke();
  };
  const openGroup = sparks.get(openPath)?.id;
  for (const arc of arcs) {
    const color = colorOf(arc.id);
    const light = lightOf(lit.groups.has(arc.id));
    const was = arcsWere.get(arc.id);
    const part = was ? share : arcShare;
    stroke(grow(arc, part, was), ring, 1.5 * thin, css(color, 0.55 * light));
    if (arc.id === openGroup) stroke(grow(arc, part, was), ring + 5, hairline, css(colors.hud, 0.6));
    if (arc.strong.to === arc.strong.from) continue;
    const strong = grow(arc.strong, part, was?.strong);
    const glow = context.createRadialGradient(0, 0, ring - 14, 0, 0, ring + 14);
    for (const [i, strength] of [0, 0.35, 0].entries()) glow.addColorStop(i / 2, css(color, strength * light));
    stroke(strong, ring, 28, glow);
    stroke(strong, ring, 4 * thin, css(color, light));
  }

  const size = display.scale * thin;
  for (const [path, note] of sparks) {
    const was = before?.sparks.get(path);
    const {x, y, id, radius} = onWay(was, note, share);
    spark(context, {x, y, radius: radius * size, color: colorOf(id), share: (was ? 1 : arcShare) * lightOf(lit.notes.has(path))});
  }
  // The open note, and the one pointed at.
  for (const path of [openPath, frame.pointed?.key]) {
    if (!sparks.has(path)) continue;
    const {x, y, radius} = onWay(before?.sparks.get(path), sparks.get(path), share);
    context.strokeStyle = css(colors.hud);
    context.lineWidth = hairline;
    context.beginPath();
    context.arc(x, y, radius * size + 4 * hairline, 0, TURN);
    context.stroke();
  }

  for (const name of names) {
    const {arc, title, sub, turn, align} = name;
    const was = namesWere.get(arc.id);
    const move = (a, b) => (a ? {x: mix(a.x, b.x, share), y: mix(a.y, b.y, share)} : b);
    const [place, foot, tip] = [move(was, name), move(was?.foot, name.foot), move(was?.tip, name.tip)];
    const letters = textSize(name, scale);
    const light = (was ? 1 : arcShare) * (lit.groups.has(arc.id) ? 1 : 3 * FAINT);
    context.strokeStyle = css(colors.hud, 0.5 * light);
    context.lineWidth = hairline;
    context.beginPath();
    context.moveTo(foot.x, foot.y);
    context.lineTo(tip.x, tip.y);
    context.stroke();
    caption(context, {x: place.x + 7 * letters * Math.sin(turn), y: place.y - 7 * letters * Math.cos(turn), turn, align, title, sub, colors, share: light, scale: 1 / letters});
  }
  context.restore();
}

// --- Pointer ---

/** Whether a place is in an outline, or near it. */
function isOn(outline, {x, y}, near) {
  let inside = false;
  for (const [i, b] of outline.entries()) {
    const a = outline.at(i - 1);
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const part = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx ** 2 + dy ** 2 || 1)));
    if (Math.hypot(a.x + part * dx - x, a.y + part * dy - y) < near) return true;
    if (a.y > y !== b.y > y && x < a.x + (dx * (y - a.y)) / dy) inside = !inside;
  }
  return inside;
}

/** The closest note to a place, if it is near. */
const noteAt = (sparks, {x, y}, near) => closest(sparks, ([, place]) => Math.hypot(place.x - x, place.y - y) - place.radius, near)?.[0];

/** Whether a place is on a name. */
function isNamed(name, spot, scale) {
  const {x, y, turn, align, width} = name;
  const size = textSize(name, scale);
  const [dx, dy] = [(spot.x - x) / size, (spot.y - y) / size];
  const across = dx * Math.cos(turn) + dy * Math.sin(turn);
  const left = {left: 0, center: -width / 2, right: -width}[align];
  return across > left && across < left + width && Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn)) < ROW / 2;
}

// What the card tells of a ribbon, of a note and of a group, and what a click on each opens.

function ribbonItem({key, ids, joins}, {arcs}, {look: {coloring}, openNote, openGroup}) {
  const from = [...new Set(joins.map(join => join.from))];
  const [smaller] = arcs.filter(({id}) => ids.includes(id)).sort((a, b) => a.size - b.size);
  return {
    key,
    title: ids.map(coloring.name).join(' and '),
    lines: [coloring.tell(joins), ...firstOf(from, path => cut(nameOf(path), LINE))],
    open: () => (joins.length === 1 ? openNote(from[0]) : openGroup(smaller.id)),
  };
}

function noteItem(path, {ribbons, sparks}, {display, look: {coloring}, openNote}) {
  const {id} = sparks.get(path);
  const joined = ribbons.filter(({ids, joins}) => ids.includes(id) && joins.some(({from, to}) => from === path || to === path));
  const others = firstOf(joined, ({ids}) => coloring.name(otherOf(ids, id)));
  const how = display.by === 'topic' ? 'also' : 'linked with';
  return {key: path, title: nameOf(path), lines: [coloring.name(id), ...(others.length ? [`${how} ${others.join(', ')}`] : [])], open: () => openNote(path)};
}

const groupItem = (arc, {ribbons}, {look: {coloring}, openGroup}) => ({key: arc.id, title: arc.name, lines: groupLines(arc, ribbons, coloring), open: arc.id ? () => openGroup(arc.id) : undefined});

export function pick(shapes, place, frame) {
  const {inner, reach, arcs, ribbons, names, sparks} = shapes;
  const {display, look, scale} = frame;
  const spot = {x: place.x - shapes.x, y: place.y - shapes.y};
  const away = Math.hypot(spot.x, spot.y);
  if (away < inner) {
    // The smallest are on top, and those the filter keeps above all.
    const under = display.strength ? ribbons.filter(({outline}) => isOn(outline, spot, NEAR / scale)) : [];
    const ribbon = under.findLast(one => isKept(one, look.lit)) ?? under.at(-1);
    return ribbon && ribbonItem(ribbon, shapes, frame);
  }
  const path = noteAt(sparks, spot, NEAR / scale);
  if (path) return noteItem(path, shapes, frame);
  const angle = Math.atan2(spot.y, spot.x);
  const isOver = ({from, to}) => [angle, angle + TURN, angle + 2 * TURN].some(turned => turned >= from && turned <= to);
  const arc = away < reach ? arcs.find(isOver) : names.find(name => isNamed(name, spot, scale))?.arc;
  return arc && groupItem(arc, shapes, frame);
}

/** A note, as large as it is drawn: it grows slower than the zoom. */
export function placeOf({x, y, sparks}, path, {display, scale}) {
  const place = sparks.get(path);
  return place && {x: x + place.x, y: y + place.y, radius: (place.radius * display.scale) / Math.sqrt(scale)};
}

/** The lit names. */
export function boxesOf(shapes, frame) {
  const {eye, scale} = frame;
  const {groups} = litOf(shapes, frame);
  return shapes.names
    .filter(({arc}) => groups.has(arc.id))
    .map(name => {
      const size = scale * textSize(name, scale);
      const [across, down] = [Math.abs(Math.cos(name.turn)), Math.abs(Math.sin(name.turn))];
      const x = eye.x + scale * (shapes.x + name.x) + {left: name.width / 2, center: 0, right: -name.width / 2}[name.align] * size;
      const y = eye.y + scale * (shapes.y + name.y);
      const [wide, high] = [name.width * across + ROW * down, name.width * down + ROW * across].map(length => (length * size) / 2);
      return {left: x - wide, right: x + wide, top: y - high, bottom: y + high};
    });
}

export const createChord = (parent, actions) => createStage(parent, actions, {arrange, draw, pick, placeOf, boxesOf});

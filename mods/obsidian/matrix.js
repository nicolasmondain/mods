// Adjacency matrix: the same notes in rows and in columns, one group after the other. A link is a point of light where its two notes
// meet. Shared tags are a fainter cell: the more there are and the rarer, the brighter.
import {el} from './dom.js';
import {COMMON, count, firstOf, groupLines, groupsOf, pairsOf, TAGS} from './groups.js';
import {caption, cut, FAINT, LETTER, NAME_LENGTH, spark} from './ink.js';
import {closest, createStage} from './stage.js';
import {css} from './theme.js';
import {nameOf} from './tree.js';

/** Cells on a side, at most. Beyond, a cell stands for several notes. */
const MOST_CELLS = 2048;
/** The least width of a group, in pixels: its name has room beside it. */
const LEAST_GROUP = 16;
/** The least width of a cell to draw it on its own and to name its note, in pixels. */
// shortcut: the stage zooms 40 times at most, enough for about 2,000 notes. Raise CLOSEST in stage.js for larger vaults.
const LEAST_NAMED = 14;
const LONGEST_GROUP = 22;
/** Names lean along the top, so that they don't cover each other. */
const LEAN = Math.PI / 4;
/** Where names end and where bars are, in pixels from the cells. */
const [NAME, BAR] = [14, 8];
/** Where the names of groups go when those of notes take their place. */
const OUTER = 18;
const MARGIN = 16;
/** The corner of the card, kept free when there is room. */
const CARD = {width: 320, height: 120};

/** How much each tag says, up to 100: the rarer, the more. The tag of a single note joins nothing, that of more than a third of them says nothing. */
export function raritiesOf(notes) {
  const uses = new Map();
  for (const {tags} of notes) for (const tag of tags) uses.set(tag, (uses.get(tag) ?? 0) + 1);
  const telling = [...uses].filter(([, count]) => count > 1 && count <= notes.length * COMMON);
  return new Map(telling.map(([tag, count]) => [tag, Math.round((100 * Math.log(notes.length / count)) / Math.log(notes.length / 2))]));
}

/** Cells are drawn once, and once more for a strength over 1: the slider doesn't paint them again. */
const layersOf = strength => [Math.min(1, strength), strength - 1].filter(layer => layer > 0);

/** The light of a cell of shared tags, always less than a link. `weight` is the sum of their rarities, `strength` goes from 0 to 2. */
export const lightOf = (weight, strength) => 1 - layersOf(strength).reduce((dark, layer) => dark * (1 - layer * 0.75 * (1 - Math.exp(-weight / 80))), 1);

/** If the notes of a group are named: their cells are wide, and its own name has room beside theirs. */
const hasNames = ({cell, width, title}, unit) => cell * unit >= LEAST_NAMED && width * unit >= title.length * LETTER + 12;

/**
 * Gives each group its cells, one group after the other. A small one gets several cells for each note, to have its least width.
 * @param {number[]} sizes The notes of each group.
 * @param {number} side In pixels.
 */
export function layOut(sizes, side) {
  const least = Math.min(LEAST_GROUP, (0.6 * side) / sizes.length);
  let [per, total] = [0, 0];
  let widths;
  do {
    per++;
    total = 0;
    // The more cells there are, the smaller they are, and the more of them a small group needs.
    for (let before = -1; before !== total; ) {
      before = total;
      widths = sizes.map(size => {
        const cells = Math.max(Math.ceil(size / per), Math.ceil((least * before) / side));
        return cells < size ? cells : size * Math.ceil(cells / size);
      });
      total = widths.reduce((sum, width) => sum + width, 0);
    }
  } while (total > MOST_CELLS && per < Math.max(...sizes));

  let [first, start] = [0, 0];
  const places = widths.map((width, i) => {
    const place = {first, start, width};
    first += sizes[i];
    start += width;
    return place;
  });
  return {places, total, unit: total ? side / total : 0};
}

/** @param {import('./stage.js').Given} given */
export function arrange({notes, display, look}, {width, height}) {
  const rarities = raritiesOf(notes);
  // Notes are next to those with the same tags, the most used first: they make the largest blocks.
  const ranks = new Map([...rarities].sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1)).map(([tag], i) => [tag, i]));
  const keyOf = ({path, tags}) => [...tags.flatMap(tag => ranks.get(tag) ?? []).sort((a, b) => a - b), 0xffff].map(rank => String.fromCharCode(rank)).join('') + path;
  const members = Map.groupBy(notes, note => look.coloring.of(note));

  const groups = groupsOf(notes, look.coloring).map(group => ({...group, title: cut(group.name, LONGEST_GROUP)}));
  const longest = Math.max(0, ...groups.map(({title}) => title.length));
  const most = Math.min(NAME_LENGTH, Math.max(8, Math.floor((0.3 * Math.min(width, height)) / LETTER)));
  const letters = notes.reduce((length, {path}) => Math.min(most, Math.max(length, nameOf(path).length)), 0);
  const roomFor = (length, more) => ({left: length * LETTER + NAME + more, top: length * LETTER * Math.SQRT1_2 + NAME + more});
  const rooms = {groups: roomFor(longest, 10), notes: roomFor(Math.max(longest, letters), OUTER)};
  const fitIn = room => {
    const free = {width: width - room.left - MARGIN, height: height - room.top - MARGIN};
    const side = Math.max(1, Math.min(free.width, free.height));
    const shift = (space, taken) => Math.min((space - side) / 2, Math.max(0, space - side - taken));
    const {places, total, unit} = layOut(groups.map(({size}) => size), side);
    for (const [i, group] of groups.entries()) Object.assign(group, places[i], {cell: places[i].width / group.size});
    return {x: room.left + shift(free.width, CARD.width), y: room.top + shift(free.height, CARD.height), side, total, unit};
  };
  let fit = fitIn(rooms.groups);
  // The notes of a small vault are named from the start.
  if (groups.some(group => hasNames(group, fit.unit))) fit = fitIn(rooms.notes);
  const {total} = fit;

  const order = [];
  /** The cells of each note, and its group. */
  const spans = [];
  for (const [i, {id, start, cell}] of groups.entries()) {
    const sorted = members.get(id).map(note => ({note, key: keyOf(note)})).sort((a, b) => (a.key < b.key ? -1 : 1));
    for (const [k, {note}] of sorted.entries()) {
      order.push(note);
      spans.push({from: start + k * cell, to: start + (k + 1) * cell, group: i});
    }
  }
  const firsts = Int32Array.from(spans, ({from}) => Math.floor(from));
  const indexes = new Map(order.map(({path}, i) => [path, i]));

  // Never over all pairs of notes: only over those of each tag.
  const holders = new Map(Array.from(rarities.keys(), tag => [tag, []]));
  for (const [i, {tags}] of order.entries()) for (const tag of tags) holders.get(tag)?.push(firsts[i]);
  // These bytes stop at 255 by themselves.
  const weights = new Uint8ClampedArray(total * total);
  for (const [tag, cells] of holders) {
    const rarity = rarities.get(tag);
    for (let i = 1; i < cells.length; i++) {
      for (let j = 0; j < i; j++) {
        weights[cells[i] * total + cells[j]] += rarity;
        weights[cells[j] * total + cells[i]] += rarity;
      }
    }
  }

  /** Two notes that link to each other are joined once. */
  const links = new Map();
  for (const [i, note] of order.entries()) {
    for (const path of note.links) {
      const j = indexes.get(path);
      if (j !== undefined && j !== i) links.set(Math.min(i, j) * order.length + Math.max(i, j), [i, j]);
    }
  }

  return {
    label: `Adjacency matrix of ${count(notes.length, 'note')}, ${display.by} after ${display.by}: ${count(links.size, 'pair')} joined by a link.`,
    ...fit,
    rooms,
    letters,
    groups,
    order,
    spans,
    firsts,
    indexes,
    weights,
    rarities,
    links: [...links.values()],
  };
}

const groupAt = ({groups, total}, cells) => (cells >= 0 && cells < total ? groups.findLast(({start}) => start <= cells) : undefined);

export function placeOf({x, y, unit, indexes, spans}, path, {scale}) {
  const span = spans[indexes.get(path)];
  if (!span) return undefined;
  const middle = ((span.from + span.to) / 2) * unit;
  return {x: x + middle, y: y + middle, radius: Math.max(2 / scale, ((span.to - span.from) / 2) * unit)};
}

/** Where the matrix is on the screen, in pixels. Names are beside its cells, and stay in sight when these start out of it. */
function seenOf({groups, rooms, ...shapes}, {eye, scale, width, height}) {
  const [unit, side] = [shapes.unit * scale, shapes.side * scale];
  const [x, y] = [eye.x + shapes.x * scale, eye.y + shapes.y * scale];
  const isNamed = group => hasNames(group, unit);
  const isAnyNamed = (origin, end) => groups.some(group => isNamed(group) && origin + group.start * unit < end && origin + (group.start + group.width) * unit > 0);
  const {left: roomLeft} = isAnyNamed(y, height) ? rooms.notes : rooms.groups;
  const {top: roomTop} = isAnyNamed(x, width) ? rooms.notes : rooms.groups;
  const [left, top] = [Math.max(x, roomLeft), Math.max(y, roomTop)];
  return {x, y, unit, side, left, top, right: Math.min(width, x + side), bottom: Math.min(height, y + side), roomLeft, roomTop, isNamed};
}

/** The radius of the light of a link, in pixels. Smaller when they are many: they would cover the matrix. */
const glowOf = ({links}, {side}) => Math.max(1.2, Math.min(3, side * Math.sqrt(0.008 / links.length)));

/** The notes in sight along a side, of the groups that `isKept` keeps. */
function notesIn({groups}, {unit}, {origin, from, to}, isKept) {
  return groups.filter(isKept).flatMap(({first, start, size, cell}) => {
    const at = place => Math.max(0, Math.min(size, ((place - origin) / unit - start) / cell));
    const [low, high] = [Math.floor(at(from)), Math.ceil(at(to))];
    return Array.from({length: high - low}, (_, i) => first + low + i);
  });
}

// --- Drawing ---

/** The cells of shared tags, painted once: a pixel for each. */
function sheetOf(shapes, tints) {
  const {groups, spans, firsts, weights, total} = shapes;
  const asked = JSON.stringify(tints);
  if (shapes.sheet?.asked === asked) return shapes.sheet.canvas;
  // The pixel of each weight in each tint: red, green, blue, alpha, the last one in the highest byte.
  const inks = tints.map(([red, green, blue, alpha]) =>
    Uint32Array.from({length: 256}, (_, weight) => ((Math.round(255 * alpha * lightOf(weight, 1)) << 24) | (blue << 16) | (green << 8) | red) >>> 0),
  );
  // The cells of a note look like its first one.
  const cells = new Int32Array(total);
  const owners = new Int32Array(total);
  for (const [i, {group}] of spans.entries()) {
    const last = firsts[i] + Math.max(1, groups[group].cell);
    cells.fill(firsts[i], firsts[i], last);
    owners.fill(group, firsts[i], last);
  }
  const image = new ImageData(total, total);
  const pixels = new Uint32Array(image.data.buffer);
  for (let row = 0, i = 0; row < total; row++) {
    const line = cells[row] * total;
    for (let column = 0; column < total; column++, i++) {
      const weight = weights[line + cells[column]];
      if (weight) pixels[i] = inks[owners[row] === owners[column] ? owners[row] : groups.length][weight];
    }
  }
  const canvas = el('canvas', {width: total, height: total});
  canvas.getContext('2d').putImageData(image, 0, 0);
  shapes.sheet = {asked, canvas};
  return canvas;
}

/** What a filter leaves out: a pixel for each cell of a side, to stretch over the matrix. */
function veilOf(shapes, lit) {
  if (shapes.veil?.lit === lit) return shapes.veil;
  const {groups, order, spans, firsts, total} = shapes;
  const image = new ImageData(total, 1);
  const alphas = new Uint8Array(total).fill(255 * (1 - Math.sqrt(FAINT)));
  const kept = new Set();
  for (const [i, {path}] of order.entries()) {
    if (!lit.has(path)) continue;
    const {group} = spans[i];
    alphas.fill(0, firsts[i], firsts[i] + Math.max(1, groups[group].cell));
    kept.add(groups[group]);
  }
  for (const [i, alpha] of alphas.entries()) image.data[4 * i + 3] = alpha;
  const canvas = el('canvas', {width: total, height: 1});
  canvas.getContext('2d').putImageData(image, 0, 0);
  shapes.veil = {lit, canvas, kept};
  return shapes.veil;
}

function drawCells(context, shapes, seen, {look, display, share}) {
  const {order, spans, groups, rarities} = shapes;
  const {x, y, unit, side, left, top, right, bottom} = seen;
  const {colors, lit} = look;
  const strength = display.tags ? display.strength : 0;
  const tints = [...groups.map(({id}) => look.colorOf(id)), colors.ink];
  const tintOf = (a, b) => tints[a.group === b.group ? a.group : groups.length];
  /** The cell of two notes, at least two pixels wide. From 5 pixels, a line of the background parts it from the next ones. */
  const cellOf = (row, column) => {
    const [w, h] = [(column.to - column.from) * unit, (row.to - row.from) * unit];
    const [gapX, gapY] = [w >= 5 ? 1 : 0, h >= 5 ? 1 : 0];
    return {x: x + column.from * unit + Math.min(0, w - 2) / 2, y: y + row.from * unit + Math.min(0, h - 2) / 2, w: Math.max(2, w - gapX), h: Math.max(2, h - gapY)};
  };

  // Reduced, cells blend and none is lost. Enlarged, they keep their edges.
  context.imageSmoothingEnabled = unit * context.getTransform().a < 2;
  context.imageSmoothingQuality = 'high';
  for (const layer of layersOf(strength)) {
    context.globalAlpha = layer;
    context.drawImage(sheetOf(shapes, tints), x, y, side, side);
  }
  context.globalAlpha = 1;

  // Wide cells are drawn one by one: on the sheet, one can stand for several notes.
  const isWide = ({cell}) => cell * unit >= LEAST_NAMED;
  const columns = notesIn(shapes, seen, {origin: x, from: left, to: right}, isWide);
  for (const i of notesIn(shapes, seen, {origin: y, from: top, to: bottom}, isWide)) {
    for (const j of columns) {
      const [row, column] = [spans[i], spans[j]];
      const {w, h, ...at} = cellOf(row, column);
      context.clearRect(at.x, at.y, w + 1, h + 1);
      const weight = i === j ? 0 : sharedOf(rarities, order[i], order[j]).reduce((sum, tag) => sum + rarities.get(tag), 0);
      if (!weight) continue;
      context.fillStyle = css(tintOf(row, column), lightOf(weight, strength));
      context.fillRect(at.x, at.y, w, h);
    }
  }

  const glow = glowOf(shapes, seen);
  for (const link of shapes.links) {
    const [a, b] = link.map(i => spans[i]);
    const color = tintOf(a, b);
    for (const [row, column] of [[a, b], [b, a]]) {
      const {w, h, ...at} = cellOf(row, column);
      if (at.x > right || at.y > bottom || at.x + w < left || at.y + h < top) continue;
      spark(context, {x: at.x + w / 2, y: at.y + h / 2, radius: Math.max(glow, Math.min(w, h) / 2), color});
      if (Math.max(w, h) <= 2 * glow) continue;
      context.fillStyle = css(color);
      context.fillRect(at.x, at.y, w, h);
    }
  }

  // What a filter leaves out fades, once for its row and once for its column.
  if (lit) {
    context.globalCompositeOperation = 'destination-out';
    const {canvas} = veilOf(shapes, lit);
    context.drawImage(canvas, x, y, side, side);
    context.save();
    context.transform(0, 1, 1, 0, x, y);
    context.drawImage(canvas, 0, 0, side, side);
    context.restore();
  }
  // At first, cells come along the diagonal.
  if (share < 1) {
    const sweep = context.createLinearGradient(x, y, x + side, y + side);
    sweep.addColorStop(Math.max(0, share * 1.3 - 0.3), css(colors.ink));
    sweep.addColorStop(Math.min(1, share * 1.3), css(colors.ink, 0));
    context.globalCompositeOperation = 'destination-in';
    context.fillStyle = sweep;
    context.fillRect(left, top, right - left, bottom - top);
  }
  context.globalCompositeOperation = 'source-over';
}

function drawLines(context, shapes, {x, y, unit, left, top, right, bottom}, {look, share, pointed}) {
  const {groups, spans, indexes} = shapes;
  const {colors, lit} = look;
  const kept = lit && veilOf(shapes, lit).kept;
  const across = (at, color) => {
    context.fillStyle = color;
    context.fillRect(left, Math.round(at), right - left, 1);
  };
  const down = (at, color) => {
    context.fillStyle = color;
    context.fillRect(Math.round(at), top, 1, bottom - top);
  };
  /** The row and the column of a note, or of a group: a line, or one on each side when they are wide. */
  const cross = (rows, columns, color) => {
    for (const [span, origin, rule] of [[rows, y, across], [columns, x, down]]) {
      const [from, to] = [origin + span.from * unit, origin + span.to * unit];
      if (to - from < 5) rule((from + to) / 2 - 0.5, color);
      else for (const at of [from - 1, to - 1]) rule(at, color);
    }
  };

  for (const group of groups) {
    const {id, start, width} = group;
    const [from, size] = [start * unit, width * unit];
    const shown = (!kept || kept.has(group) ? 1 : 0.35) * share;
    if (start) {
      across(y + from - 1, css(colors.line, 0.18 * share));
      down(x + from - 1, css(colors.line, 0.18 * share));
    }
    const color = look.colorOf(id);
    context.lineWidth = 1;
    context.strokeStyle = css(color, 0.5 * shown);
    context.strokeRect(Math.round(x + from) - 0.5, Math.round(y + from) - 0.5, Math.round(size), Math.round(size));
    context.strokeStyle = css(color, 0.9 * shown);
    context.beginPath();
    context.moveTo(x + from, y + from);
    context.lineTo(x + from + size, y + from + size);
    context.stroke();
  }

  const opened = spans[indexes.get(look.openPath)];
  if (opened) cross(opened, opened, css(colors.hud, 0.6 * share));
  if (pointed) cross(pointed.rows, pointed.columns, css(colors.ink, 0.5));
}

/** The name of a note, beside its row or over its column. */
function label(context, {text, x, y, turn, colors, share}) {
  context.save();
  context.translate(x, y);
  context.rotate(turn);
  context.font = `11px ${colors.font}`;
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  context.fillStyle = css(colors.ink, share);
  context.fillText(text, 0, 0);
  context.restore();
}

function drawNames(context, shapes, seen, {look, share, pointed}) {
  const {groups, order, spans, letters} = shapes;
  const {unit, left, top, right, bottom, roomLeft, roomTop, isNamed} = seen;
  const {colors, lit} = look;
  const kept = lit && veilOf(shapes, lit).kept;
  const sides = [
    {
      origin: seen.y,
      from: top,
      to: bottom,
      band: pointed?.rows,
      turn: 0,
      apart: 11,
      bar: (at, size) => context.fillRect(left - BAR, at, 3, size),
      nameAt: at => ({x: left - NAME, y: at}),
      outerAt: at => ({x: left - roomLeft + OUTER / 2, y: at, turn: -Math.PI / 2}),
    },
    {
      origin: seen.x,
      from: left,
      to: right,
      band: pointed?.columns,
      turn: LEAN,
      apart: 15,
      bar: (at, size) => context.fillRect(at, top - BAR, size, 3),
      nameAt: at => ({x: at, y: top - NAME + 1}),
      outerAt: at => ({x: at, y: top - roomTop + OUTER / 2}),
    },
  ];
  for (const {origin, from, to, band, turn, apart, bar, nameAt, outerAt} of sides) {
    /** What the pointer is on stands out among the names. */
    const isOn = span => !band || (band.from < span.to && band.to > span.from);
    const taken = [];
    for (const group of groups) {
      const [low, high] = [Math.max(from, origin + group.start * unit), Math.min(to, origin + (group.start + group.width) * unit)];
      if (high - low < 1) continue;
      const isLit = !kept || kept.has(group);
      context.fillStyle = css(look.colorOf(group.id), (isLit ? 1 : 0.35) * share);
      bar(Math.round(low), Math.max(1, Math.round(high) - Math.round(low) - 1));
      const middle = (low + high) / 2;
      const looks = {title: group.title, colors, share: (isLit ? 1 : 0.4) * (isOn({from: group.start, to: group.start + group.width}) ? 1 : 0.45) * share};
      if (isNamed(group)) {
        if (high - low >= group.title.length * LETTER) caption(context, {...looks, ...outerAt(middle), align: 'center'});
      } else if (taken.every(at => Math.abs(at - middle) >= apart)) {
        // shortcut: from about 28 groups in 1200 by 800 pixels, the smallest keep their bar without a name, and the card tells it. Put names
        // in two rows, as arc.js does, if a vault has that many.
        taken.push(middle);
        caption(context, {...looks, ...nameAt(middle), turn, align: 'right'});
      }
    }
    for (const i of notesIn(shapes, seen, {origin, from, to}, isNamed)) {
      const middle = origin + ((spans[i].from + spans[i].to) / 2) * unit;
      if (middle < from || middle > to) continue;
      const isLit = !lit || lit.has(order[i].path);
      label(context, {text: cut(nameOf(order[i].path), letters), ...nameAt(middle), turn, colors, share: (isLit ? 0.9 : 0.35) * (isOn(spans[i]) ? 1 : 0.6) * share});
    }
  }
}

export function draw(context, shapes, frame) {
  if (!shapes.total) return;
  // From here on in pixels of the screen: lines and names keep their size.
  const ratio = context.getTransform().a / frame.scale;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const seen = seenOf(shapes, frame);
  const {left, top, right, bottom} = seen;
  if (right <= left || bottom <= top) return;
  context.save();
  context.beginPath();
  context.rect(left, top, right - left, bottom - top);
  context.clip();
  drawCells(context, shapes, seen, frame);
  drawLines(context, shapes, seen, frame);
  context.restore();
  drawNames(context, shapes, seen, frame);
}

// --- Under the pointer ---

/** The tags two notes share, but for those that say nothing. */
function sharedOf(rarities, {tags}, other) {
  const held = new Set(other.tags);
  return tags.filter(tag => rarities.has(tag) && held.has(tag));
}

/** How two notes are joined, in words. */
function joinsOf({rarities}, a, b) {
  const [to, from] = [a.links.includes(b.path), b.links.includes(a.path)];
  const link = to && from ? 'They link to each other' : to ? 'The first links to the second' : from ? 'The second links to the first' : undefined;
  const shared = sharedOf(rarities, a, b).sort((x, y) => rarities.get(y) - rarities.get(x));
  const tags = shared.length ? `Both have ${firstOf(shared, tag => `#${tag}`, TAGS).join(', ')}` : undefined;
  return link || tags ? [link, tags].filter(Boolean) : ['Not joined'];
}

/** @returns {import('./stage.js').Item & {rows: object, columns: object}} With the cells of its row and its column. */
function cellItem(shapes, row, column, {openNote}) {
  const {order, spans, groups} = shapes;
  const [a, b] = [order[row], order[column]];
  return {
    key: `${row} ${column}`,
    title: nameOf(a.path),
    lines: row === column ? [groups[spans[row].group].name] : [nameOf(b.path), ...joinsOf(shapes, a, b)],
    open: () => openNote(a.path),
    rows: spans[row],
    columns: spans[column],
  };
}

function groupItem(shapes, {id, name, size, start, width}, {notes, look: {coloring}, openGroup}) {
  shapes.pairs ??= pairsOf(notes, coloring);
  const span = {from: start, to: start + width};
  return {
    key: `group ${id}`,
    title: name,
    lines: groupLines({id, size}, shapes.pairs, coloring),
    open: id ? () => openGroup(id) : undefined,
    rows: span,
    columns: span,
  };
}

export function pick(shapes, at, frame) {
  const {spans, total, links} = shapes;
  if (!total) return undefined;
  const seen = seenOf(shapes, frame);
  const {unit, left, top, right, bottom} = seen;
  const [x, y] = [frame.eye.x + at.x * frame.scale, frame.eye.y + at.y * frame.scale];
  const noteAt = cells => {
    const {first, start, size, cell} = groupAt(shapes, cells);
    return first + Math.min(size - 1, Math.floor((cells - start) / cell));
  };
  /** The name beside these cells: that of the group, or of the note when notes are named. */
  const named = (cells, isOuter) => {
    const group = groupAt(shapes, cells);
    if (!group) return undefined;
    if (isOuter || !seen.isNamed(group)) return groupItem(shapes, group, frame);
    const note = noteAt(cells);
    return cellItem(shapes, note, note, frame);
  };

  const [over, aside] = [top - y, left - x];
  if (over > 0) {
    const straight = groupAt(shapes, (x - seen.x) / unit);
    const isOuter = over > seen.roomTop - OUTER && straight && seen.isNamed(straight);
    // Names lean: the end of this one is further on the right.
    const along = isOuter ? x : x + Math.max(0, over - NAME + 1);
    return over <= seen.roomTop && along >= left && along < right ? named((along - seen.x) / unit, isOuter) : undefined;
  }
  if (y >= bottom || x >= right) return undefined;
  if (aside > 0) return aside <= seen.roomLeft ? named((y - seen.y) / unit, aside > seen.roomLeft - OUTER) : undefined;

  // A link is found from anywhere on its light, often larger than its cell.
  const reach = glowOf(shapes, seen) + 1;
  const away = (place, origin, {from, to}) => {
    const distance = Math.abs(place - origin - ((from + to) / 2) * unit);
    return distance <= Math.max(reach, ((to - from) / 2) * unit) ? distance : Infinity;
  };
  const lights = links.flatMap(([i, j]) => [[i, j], [j, i]]);
  const light = closest(lights, ([row, column]) => Math.hypot(away(y, seen.y, spans[row]), away(x, seen.x, spans[column])), Infinity);
  // shortcut: where a cell stands for several notes, the card tells the two under the pointer, not the most joined ones. Look for
  // those once a vault has thousands of notes.
  const [row, column] = light ?? [noteAt((y - seen.y) / unit), noteAt((x - seen.x) / unit)];
  return cellItem(shapes, row, column, frame);
}

/** The names beside the row and over the column pointed at: those of the notes, or of their groups. */
export function boxesOf(shapes, frame) {
  const {rows, columns} = frame.pointed;
  const {x, y, unit, left, top, roomLeft, roomTop} = seenOf(shapes, frame);
  const bandOf = (origin, {from}) => {
    const {start, width} = groupAt(shapes, from);
    return [origin + start * unit, origin + (start + width) * unit];
  };
  const [above, below] = bandOf(y, rows);
  const [before, after] = bandOf(x, columns);
  return [
    {left: left - roomLeft, right: left - BAR, top: above, bottom: below},
    // Names lean: they start further on the left.
    {left: before - roomTop, right: after, top: top - roomTop, bottom: top - BAR},
  ];
}

export const createMatrix = (parent, actions) => createStage(parent, actions, {arrange, draw, pick, placeOf, boxesOf});

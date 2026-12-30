// The brain: notes are points of light in its regions, lines join them, and lights travel along those between two regions.
// The design is that of Brain Atlas, by colorpulse6, under the MIT license: vendor/LICENSE-brain-atlas.txt.
import {brainOf, DUST, middleOf, REGIONS, wayAt} from './anatomy.js';
import {between, lensOf, onScreen, pan, zoom} from './camera.js';
import {el} from './dom.js';
import {count, noteLines} from './groups.js';
import {caption, FAINT, LETTER, line, NAME_LENGTH, plate, ring, ripple, spark} from './ink.js';
import {createFrames, createScene, sharpen, SMALLEST, sortByDepth} from './scene.js';
import {BESIDE, byKeys, closest, createCard, followPointer} from './stage.js';
import {css} from './theme.js';
import {nameOf} from './tree.js';

/** From its left, a little from the front and from above. */
const HOME = {x: 0, y: 0, z: -6, turn: -1, tilt: 1.42};
/** The pixels one unit takes, for each pixel of the shortest side of the view. */
const FILL = 0.0034;
/** How much paler the far side is: the brain is seen through. */
const RELIEF = 3;
const MOVE_MS = 900;
// Left alone, it turns once in about three minutes, drawn at half the rate of the screen.
const ALONE_MS = 1800;
const TURN = 0.00004;
const REST_MS = 30;
const LIGHT_EVERY_MS = 900;
const LIGHT_MS = 2800;
// shortcut: of the notes around another one, 20 are named when it is pointed at, and get a light when it is written. Raise it if a note has more.
const AROUND = 20;
/** The share of the notes that have a mark, the most linked ones, and how many of them are named. */
const HUBS = 0.04;
const NAMED = 8;
const DUST_SIZE = 0.9;
/** How far the middle of the compass is from the edges, in pixels. */
const COMPASS = 40;
/** How far from the middle of a note the pointer finds it, in pixels, when its disc is smaller. */
const REACH = 12;
/** The parts of a curve. */
const PARTS = 10;

const mix = (a, b, part) => a.map((value, i) => value + (b[i] - value) * part);

export function createBrain(parent, {openNote}) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const scene = createScene(() => wake());
  const over = el('canvas', {className: 'over'});
  const rows = REGIONS.map(({name, holds}, i) =>
    el('button', {type: 'button', ariaPressed: 'false', dataset: {region: i}}, el('i', {}), el('span', {}, el('b', {}, name), el('small', {}, holds)), el('span', {className: 'count'})),
  );
  const list = el('div', {className: 'regions'}, el('h2', {}, 'Regions'), ...rows);
  parent.append(scene.canvas, over, list);
  const tell = createCard(parent);
  const context = over.getContext('2d');

  let size = {width: 0, height: 0};
  /** Where the list ends when it is beside the brain. 0 when it is above. */
  let beside = 0;
  let camera = {...HOME, distance: 400};
  /** The view shows the whole brain until the user zooms or moves it. */
  let isWhole = true;
  let display;
  let look;
  let points = [];
  let ways = [];
  let at = new Map();
  let hubs = new Set();
  /** The number of notes of each region. */
  let sizes = [];
  /** The ways between two regions, and those of them that lights take. */
  let across = [];
  let bridges = [];
  let data;
  let pointed;
  /** The region under the pointer in the list, and the one chosen there. */
  let hovered;
  let chosen;
  /** The user holds it: it doesn't turn by itself. */
  let isHeld = false;
  /** The movement of the camera under way. */
  let move;
  /** Whether the next frame has to be drawn whatever the time. */
  let isFresh = false;
  let drawn = 0;
  let touched = 0;
  let lights = [];
  let lastLight = 0;
  let sent = 0;
  /** When each note was written, by path. */
  const pulses = new Map();
  let notesShown;
  let structure;

  const radiusOf = point => (hubs.has(point) ? 3 : 1.3 + Math.min(1.4, 0.35 * point.links)) * display.scale;
  const pixelsOf = (point, spot) => Math.max(radiusOf(point) * spot.scale, SMALLEST);
  const colorOf = point => (display.by === 'region' ? look.colors.regions[point.region] : look.colorOf(look.coloring.of(point.note)));
  const isShown = region => (hovered ?? chosen ?? region) === region;
  /** What the region and the filter keep, whatever is under the pointer. */
  const isKept = ({region, path}) => isShown(region) && (!look.lit || look.lit.has(path));
  /** The notes it is seen to be joined to: tags can be hidden. */
  const nearOf = ({near, linked}) => (display.tags ? near : linked);
  const isOn = point => (pointed ? point === pointed || nearOf(pointed).has(point) : isKept(point));
  const isAlive = () => display.motion !== false && !still.matches;

  // --- Frames ---

  const {ask, drawNow, stop} = createFrames(frame);

  function wake() {
    isFresh = true;
    ask();
  }

  function frame(now) {
    if (!data || !size.width || !size.height) return;
    if (isFresh || now - drawn >= REST_MS) draw(now);
    if (move || pulses.size) wake();
    else if (isAlive() || lights.length) ask();
  }

  function draw(now) {
    const passed = Math.min(100, now - drawn);
    drawn = now;
    isFresh = false;
    if (move) {
      const part = still.matches ? 1 : between(0, (now - move.start) / MOVE_MS, 1);
      const share = 1 - (1 - part) ** 3;
      camera = Object.fromEntries(Object.entries(move.to).map(([key, value]) => [key, move.from[key] + (value - move.from[key]) * share]));
      if (part === 1) move = undefined;
    } else if (isAlive() && !isHeld && !pointed && now - touched > ALONE_MS) {
      camera = {...camera, turn: camera.turn + TURN * passed};
    }
    const lens = lensOf(camera, size);
    sortByDepth(data, lens, DUST.length);
    scene.draw(lens, data, RELIEF);
    drawOver(lens, now);
  }

  // --- What is drawn ---

  function rebuild(notes) {
    ({points, ways} = brainOf(notes, look.projects));
    at = new Map(points.map(point => [point.path, point]));
    const linked = points.filter(({links}) => links).sort((a, b) => b.links - a.links);
    hubs = new Set(linked.slice(0, Math.ceil(points.length * HUBS)));
    across = ways.filter(({from, to}) => from.region !== to.region);
    lights = [];

    const all = [...DUST, ...points.map(({place}) => place)];
    data = {
      // It goes on from the data before: the graphics card skips a version that it already has.
      version: data?.version ?? 0,
      order: Uint32Array.from(all.keys()),
      depths: new Float32Array(all.length),
      places: Float32Array.from(all.flatMap(({x, y, z}) => [x, y, z])),
      colors: new Uint8Array(all.length * 4),
      radii: new Float32Array(all.length),
      starts: new Float32Array(ways.length * PARTS * 3),
      ends: new Float32Array(ways.length * PARTS * 3),
      lineColors: new Uint8Array(ways.length * PARTS * 4),
      widths: new Float32Array(ways.length * PARTS),
    };
    for (const [i, {from, to}] of ways.entries()) {
      for (let part = 0; part < PARTS; part++) {
        const [start, end] = [wayAt(from.place, to.place, part / PARTS), wayAt(from.place, to.place, (part + 1) / PARTS)];
        data.starts.set([start.x, start.y, start.z], (i * PARTS + part) * 3);
        data.ends.set([end.x, end.y, end.z], (i * PARTS + part) * 3);
      }
    }
    sizes = REGIONS.map((_, i) => points.filter(({region}) => region === i).length);
    for (const [region, row] of rows.entries()) row.children[2].textContent = sizes[region].toLocaleString('en');
    const joined = ways.filter(({tag}) => !tag).length;
    parent.ariaLabel = `Brain of ${count(points.length, 'note')} in ${REGIONS.length} regions, with ${count(joined, 'link')}. ${BESIDE}`;
  }

  /** Colors and sizes: all that a filter, the pointer, a region or a slider change. */
  function paint() {
    const {colors} = look;
    const links = across.filter(({tag}) => !tag);
    // Nothing travels along what isn't drawn.
    bridges = links.length ? links : display.tags ? across : [];
    scene.canvas.style.cursor = pointed ? 'pointer' : 'grab';
    const dye = (array, i, [red, green, blue], share) => array.set([red, green, blue, 255 * between(0, share, 1)], i * 4);
    for (const [i, {region, share}] of DUST.entries()) {
      dye(data.colors, i, colors.regions[region], share * (isShown(region) ? 0.9 : 0.2));
      data.radii[i] = -DUST_SIZE;
    }
    for (const [i, point] of points.entries()) {
      dye(data.colors, DUST.length + i, colorOf(point), isOn(point) ? 1 : FAINT);
      data.radii[DUST.length + i] = radiusOf(point);
    }
    for (const [i, {from, to, tag}] of ways.entries()) {
      // A link stays lit with one of its notes: it shows where the others are.
      const isLit = pointed ? from === pointed || to === pointed : tag ? isOn(from) && isOn(to) : isOn(from) || isOn(to);
      const share = (tag ? (display.tags ? 0.14 : 0) : from.region === to.region ? 0.55 : 0.85) * display.strength * (isLit ? (pointed ? 3 : 1) : FAINT);
      const [start, end] = [colorOf(from), colorOf(to)];
      for (let part = 0; part < PARTS; part++) {
        dye(data.lineColors, i * PARTS + part, mix(start, end, part / (PARTS - 1)), share);
        data.widths[i * PARTS + part] = tag ? 0.8 : 1.4;
      }
    }
    for (const [region, row] of rows.entries()) {
      row.children[0].style.background = css(colors.regions[region]);
      row.ariaPressed = String(region === chosen);
    }
    data.version++;
    wake();
  }

  // --- Marks, lights and names, above the points ---

  function drawOver(lens, now) {
    const {width, height} = size;
    const {colors, openPath} = look;
    const ratio = sharpen(over, size);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    /** From 1 in front to 0 behind. */
    const nearness = ({depth}) => between(0, (1.35 - depth / camera.distance) / 0.6, 1);

    // The most linked notes: a ring and a cross.
    for (const point of hubs) {
      const spot = onScreen(lens, point.place);
      if (!spot) continue;
      const radius = pixelsOf(point, spot);
      const color = css(colorOf(point), (0.15 + 0.45 * nearness(spot)) * (isOn(point) ? 1 : FAINT));
      ring(context, spot, radius + 4, color, 0.8);
      line(context, color, 0.8, () => {
        const arm = radius * 3.2;
        context.moveTo(spot.x - arm, spot.y);
        context.lineTo(spot.x + arm, spot.y);
        context.moveTo(spot.x, spot.y - arm);
        context.lineTo(spot.x, spot.y + arm);
      });
    }

    lights = lights.filter(({start}) => now - start < LIGHT_MS);
    if (isAlive() && bridges.length && now - lastLight > LIGHT_EVERY_MS) {
      lastLight = now;
      const {from, to} = bridges[sent++ % bridges.length];
      lights.push(sent % 2 ? {from, to, start: now} : {from: to, to: from, start: now});
    }
    for (const {from, to, start} of lights) {
      const part = (now - start) / LIGHT_MS;
      const share = Math.sin(part * Math.PI) * (isOn(from) || isOn(to) ? 1 : FAINT);
      for (let i = 5; i >= 0; i--) {
        const spot = part > i * 0.02 && onScreen(lens, wayAt(from.place, to.place, part - i * 0.02));
        if (spot) spark(context, {x: spot.x, y: spot.y, radius: 2.6 - i * 0.3, color: colors.ink, share: share * (1 - i / 6)});
      }
    }

    // Names don't cover each other: what matters most comes first.
    const taken = [];
    const isFree = ({left, top, right, bottom}) => !taken.some(box => left < box.right && right > box.left && top < box.bottom && bottom > box.top);
    const name = point => {
      const spot = onScreen(lens, point.place);
      if (!spot || spot.x < 0 || spot.x > width - beside || spot.y < 0 || spot.y > height) return;
      const label = nameOf(point.path);
      const half = (Math.min(NAME_LENGTH, label.length) * LETTER) / 2 + 4;
      // Near an edge, a name moves aside rather than being cut.
      const x = between(beside + half, spot.x, width - beside - half);
      const y = spot.y + pixelsOf(point, spot) + 14;
      const box = {left: x - half, top: y - 8, right: x + half, bottom: y + 8};
      if (!isFree(box)) return;
      taken.push(box);
      plate(context, {x, y, text: label, colors});
    };

    for (const [path, start] of pulses) {
      const point = at.get(path);
      const spot = point && onScreen(lens, point.place);
      const isGoing = point && ripple(context, spot && {...spot, radius: pixelsOf(point, spot)}, now - start, colors, still.matches);
      if (!isGoing) pulses.delete(path);
      else if (spot) name(point);
    }
    const open = at.get(openPath);
    const place = open && onScreen(lens, open.place);
    if (place) {
      ring(context, place, pixelsOf(open, place) + 3, css(colors.ink), 2);
      name(open);
    }
    if (pointed) for (const point of [pointed, ...[...nearOf(pointed)].slice(0, AROUND)]) name(point);

    const spots = REGIONS.flatMap((region, i) => {
      const sides = (region.twin ? [1, -1] : [1]).map(side => onScreen(lens, middleOf(region, side))).filter(Boolean);
      const [spot] = sides.sort((a, b) => a.depth - b.depth);
      return spot ? [{...region, i, spot}] : [];
    });
    for (const {name: title, i, spot} of spots.sort((a, b) => a.spot.depth - b.spot.depth)) {
      const light = isShown(i) && !pointed ? 1 : 0.4;
      // The further, the paler. Its name stays as easy to read.
      const share = between(0, 1.9 - (1.1 * spot.depth) / camera.distance, 1) * light;
      const sub = count(sizes[i], 'note');
      const wide = Math.max(title.length, sub.length) * LETTER + 8;
      // Above on its right, else in another corner, else over it or under it: in a small view, the regions are close to each other.
      const places = [1, -1, 0].flatMap(side => [-1, 1].map(down => ({side, down, left: side ? spot.x + (side > 0 ? 20 : -20 - wide) : between(beside, spot.x - wide / 2, width - beside - wide), top: spot.y + (side ? (down > 0 ? 1 : -33) : down > 0 ? 8 : -40)})));
      const isIn = ({left, top, right, bottom}) => left >= beside && right <= width - beside && top >= 0 && bottom <= height;
      const box = places.map(place => ({...place, right: place.left + wide, bottom: place.top + 32})).find(place => isIn(place) && isFree(place));
      if (!box) continue;
      taken.push(box);
      const {side, down, left, top} = box;
      context.fillStyle = css(colors.back, 0.6 * light);
      context.fillRect(left, top, wide, 32);
      const color = css(colors.regions[i], share);
      ring(context, spot, 4, color, 1);
      line(context, color, 1, () => {
        context.moveTo(spot.x + 3 * side, spot.y + 3 * down);
        context.lineTo(spot.x + 20 * side, side ? top + 13 : spot.y + 8 * down);
      });
      caption(context, {x: left + 4, y: top + 9, title, sub, colors, share: light});
    }

    let left = pointed ? 0 : NAMED;
    for (const point of hubs) {
      if (!left) break;
      const spot = isOn(point) && onScreen(lens, point.place);
      if (!spot || nearness(spot) < 0.5) continue;
      left--;
      name(point);
    }
    drawCompass(lens);
  }

  /** Where its left, its front and its top are. */
  function drawCompass({right, down, back}) {
    const {colors} = look;
    const [x, y] = [COMPASS, size.height - COMPASS];
    context.font = `10px ${colors.font}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    ring(context, {x, y}, 20, css(colors.hud, 0.35), 1);
    for (const [axis, letter] of ['L', 'F', 'T'].entries()) {
      const share = 0.55 + 0.35 * back[axis];
      const [dx, dy] = [right[axis] * 20, down[axis] * 20];
      line(context, css(colors.hud, share), 1, () => {
        context.moveTo(x, y);
        context.lineTo(x + dx, y + dy);
      });
      context.fillStyle = css(colors.ink, 0.75);
      context.fillText(letter, x + dx * 1.45, y + dy * 1.45);
    }
  }

  // --- Pointer ---

  /** The note drawn at a place, the one in front when there are several. Else the closest one, if it is near. */
  function pick({x, y}) {
    const lens = lensOf(camera, size);
    const rankOf = point => {
      const spot = isKept(point) && onScreen(lens, point.place);
      if (!spot) return Infinity;
      const away = Math.hypot(spot.x - x, spot.y - y);
      // Those drawn there are under 0, the closest to the camera the furthest: they come before those beside.
      return away <= pixelsOf(point, spot) ? -1 / spot.depth : away;
    };
    return closest(points, rankOf, REACH);
  }

  function pointAt(point, at) {
    const isSame = point === pointed;
    pointed = point;
    tell(point && cardOf(point), at, {width: size.width - beside, height: size.height}, () => [
      {left: list.offsetLeft, top: list.offsetTop, right: list.offsetLeft + list.offsetWidth, bottom: list.offsetTop + list.offsetHeight},
      {left: COMPASS - 30, top: size.height - COMPASS - 30, right: COMPASS + 30, bottom: size.height - COMPASS + 30},
    ]);
    if (!isSame) paint();
  }

  const cardOf = ({path, note, region, links}) => ({title: nameOf(path), lines: noteLines(note, links, look, REGIONS[region].name)});

  /** From now on the camera is where the user puts it. */
  function touch() {
    touched = performance.now();
    move = undefined;
  }

  const home = () => ({...HOME, distance: lensOf(camera, size).focal / (FILL * Math.min(size.width - 2 * beside, size.height))});

  /** A drag turns the brain. With Shift or the right button, it moves it. */
  function turn(dx, dy, isAside) {
    touch();
    if (isAside) {
      isWhole = false;
      camera = pan(camera, lensOf(camera, size), dx, dy);
    } else {
      camera = {...camera, turn: camera.turn + dx / 180, tilt: between(0.2, camera.tilt - dy / 180, 2.9)};
    }
    wake();
  }

  function comeCloser(factor, at) {
    touch();
    isWhole = false;
    camera = zoom(camera, lensOf(camera, size), 1 / factor, at);
    wake();
  }

  followPointer(scene.canvas, {
    over: at => pointAt(pick(at), at),
    out: () => pointAt(undefined),
    press: () => (isHeld = true),
    release: () => (isHeld = false),
    click(at) {
      const point = pick(at);
      if (point) openNote(point.path);
    },
    drag: turn,
    zoom: comeCloser,
  });

  // Pointing at a region in the list shows it alone, and a click keeps it so.
  const hover = event => {
    const region = event.target.closest?.('[data-region]')?.dataset.region;
    const now = region && Number(region);
    if (now === hovered) return;
    hovered = now;
    if (data) paint();
  };
  for (const type of ['pointerover', 'pointerleave', 'focusin']) list.addEventListener(type, hover);
  list.addEventListener('focusout', () => hover({target: list}));
  list.addEventListener('click', event => {
    const region = Number(event.target.closest('[data-region]')?.dataset.region ?? NaN);
    if (Number.isNaN(region)) return;
    chosen = chosen === region ? undefined : region;
    hovered = undefined;
    paint();
  });

  const observer = new ResizeObserver(([{contentRect: {width, height}}]) => {
    const edge = list.offsetLeft + list.offsetWidth;
    beside = edge < width / 2 ? edge : 0;
    // The brain is in the middle of what the list leaves: its canvas goes past the right edge by as much.
    size = {width: width + beside, height};
    for (const canvas of [scene.canvas, over]) canvas.style.width = `${size.width}px`;
    if (!width || !height) return;
    // Something else is under the pointer now.
    pointAt(undefined);
    if (isWhole) camera = {...camera, distance: home().distance};
    isFresh = true;
    drawNow();
  });
  observer.observe(parent);

  return {
    show(notes, choices, given) {
      const isOther = given.vaultPath !== look?.vaultPath;
      display = choices;
      look = given;
      if (notes !== notesShown) {
        notesShown = notes;
        const now = JSON.stringify(notes.map(({path, links, tags}) => [path, links, tags]));
        if (now !== structure) rebuild(notes);
        structure = now;
        pointAt(undefined);
      }
      if (isOther) chosen = undefined;
      paint();
    },

    /** Rings around these notes, just written, and lights along their links. */
    pulse(paths) {
      const now = performance.now();
      for (const path of paths) {
        const from = at.get(path);
        if (!from) continue;
        pulses.set(path, now);
        if (!still.matches) lights.push(...[...nearOf(from)].slice(0, AROUND).map(to => ({from, to, start: now})));
      }
      wake();
    },

    ...byKeys({out: () => pointAt(undefined), drag: turn, zoom: comeCloser}, () => size),

    fit() {
      pointAt(undefined);
      isWhole = true;
      const to = home();
      // The shortest way back.
      to.turn += Math.round((camera.turn - to.turn) / 2 / Math.PI) * 2 * Math.PI;
      move = {from: camera, to, start: performance.now()};
      wake();
    },

    remove() {
      observer.disconnect();
      stop();
      scene.remove();
      parent.replaceChildren();
    },
  };
}

// The graph: what it shows, how it moves, and what the pointer does. It draws only when something changes.
import {between, lensOf, onScreen, orbit, pan, zoom} from './camera.js';
import {el} from './dom.js';
import {count, groupLines, groupsOf, noteLines, pairsOf} from './groups.js';
import {caption, FAINT, NAME_LENGTH, plate, ring, RING_MS, ripple} from './ink.js';
import {arrange, BALL, centerOf, circlesOf, createForce, edgesOf, fitAll} from './layout.js';
import {groupOf, pointsOf} from './points.js';
import {createFrames, createScene, sharpen, SMALLEST, sortByDepth} from './scene.js';
import {BESIDE, byKeys, createCard, followPointer} from './stage.js';
import {css} from './theme.js';

const MOVE_MS = 600;
/** What the simulation makes up for after a late frame: a slow machine takes longer to settle, but still answers the pointer. */
const LATE_MS = 32;
/** How warm the simulation gets when a point is dragged, or when a choice changes what pulls the points. */
const WARM = 0.3;
// In pixels on the screen.
const MARGIN = 40;
/** The room between two notes from which they are named. */
const NAMED_FROM = 56;
/** How many points are named at most, and how many of the most joined ones are named from afar. */
const NAMED = 60;
const HUBS = 30;
// shortcut: of the points around another one, 30 are named when it is pointed at, and get a light when it is written. Raise it if a tag has more.
const AROUND = 30;

const LINES = {
  across: {color: 'ink', share: 0.85, width: 2},
  // The same in the force-directed layout, where they can be many and no circle tells projects apart.
  bridge: {color: 'ink', share: 0.5, width: 1.2},
  link: {color: 'line', share: 0.75, width: 1.2},
  tag: {color: 'line', share: 0.16, width: 1},
};

const still = matchMedia('(prefers-reduced-motion: reduce)');

export function createGraph(parent, {openNote, openGroup}) {
  const scene = createScene(() => ask());
  const over = el('canvas', {className: 'over'});
  parent.append(scene.canvas, over);
  const tell = createCard(parent);
  const context = over.getContext('2d');

  let size = {width: 0, height: 0};
  let camera = {x: 0, y: 0, z: 0, distance: 1000, turn: 0, tilt: 0, round: 0};
  /** The view shows everything until the user moves it. */
  let framed = true;
  /** What was last asked for: the choices, and what to draw it with. */
  let look;
  let points = [];
  let lines = [];
  let circles = [];
  /** The places that have to be in sight to see it all: the points, and the edges of the circles. */
  let whole = new Float32Array();
  /** How the groups of the overview are joined, once one is pointed at. */
  let pairs;
  let at = new Map();
  let byId = new Map();
  let ranked = [];
  /** The color of each point, before the filter or the pointer dims it. */
  let tints = [];
  /** The same as arrays, for the scene. */
  let data = {places: new Float32Array()};
  /** The points the filter keeps. */
  let lit;
  let pointed;
  /** Where the pointer last was. */
  let pointer = {x: 0, y: 0};
  /** The movement under way. */
  let move;
  /** The simulation of the force-directed layout, the point of it that the user holds, and where. */
  let force;
  let held;
  /** The projects of that layout, which has no circle to name them: the largest first, with the notes of each. */
  let groups = [];
  /** When the last frame was drawn. */
  let drawnAt = 0;
  /** When each note was written, by the id of its point. */
  const pulses = new Map();

  // What tells whether points have to be placed again.
  let notesShown;
  let structure;
  let arranged;
  // Where things were, so that they stay there: the circles of projects and of topics, and the points placed by their links.
  const kept = {projects: new Map(), topics: new Map()};
  let settled = new Map();
  let settledFor;

  const placeOf = ({index}, places = data.places) => ({x: places[index * 3], y: places[index * 3 + 1], z: places[index * 3 + 2]});
  const pixelsOf = ({radius}, scale) => Math.max(radius * look.display.scale * scale, SMALLEST);
  const isLit = point => (pointed ? point === pointed || pointed.near.has(point) : !lit || lit.has(point));

  // --- Frames ---

  const {ask, drawNow, stop} = createFrames(frame);

  function frame(now) {
    if (!look || !size.width || !size.height) return;
    step(now);
    const lens = lensOf(camera, size);
    if (camera.round) sortByDepth(data, lens);
    scene.draw(lens, data, camera.round);
    drawOver(lens, now);
    if (move || pulses.size) ask();
  }

  /** The ends of the lines go where their points are. */
  function followPoints() {
    const {places, starts, ends} = data;
    for (let i = 0; i < lines.length; i++) {
      const [from, to] = [lines[i].source.index * 3, lines[i].target.index * 3];
      for (let axis = 0; axis < 3; axis++) {
        starts[i * 3 + axis] = places[from + axis];
        ends[i * 3 + axis] = places[to + axis];
      }
    }
  }

  function step(now) {
    const passed = between(0, now - drawnAt, LATE_MS);
    drawnAt = now;
    if (!move) return;
    const {from, goals, eye, start} = move;
    // Its places are the goals: they move too.
    // shortcut: with less motion, all the steps run in one frame, 0.4 s for 2,000 notes, move them to a worker for a larger vault.
    force?.advance(still.matches ? Infinity : passed, held);
    if (held) from.set([held.x, held.y, held.z], held.index * 3);
    const part = still.matches ? 1 : between(0, (now - start) / MOVE_MS, 1);
    const share = 1 - (1 - part) ** 3;
    for (let i = 0; i < goals.length; i++) data.places[i] = from[i] + (goals[i] - from[i]) * share;
    followPoints();
    if (framed) camera = Object.fromEntries(Object.entries(wholeView()).map(([key, value]) => [key, eye[key] + (value - eye[key]) * share]));
    if (part === 1 && !force?.heat) move = undefined;
  }

  /** From where everything is in sight, in 2D or in 3D. */
  function wholeView() {
    const flat = {turn: Math.round(camera.turn / 2 / Math.PI) * 2 * Math.PI, tilt: 0, round: 0};
    // The angle the user gave it, unless it isn't in 3D yet.
    const deep = camera.round < 1 ? {turn: 0.4, tilt: 0.75, round: 1} : {};
    const angle = {...camera, ...(look.display.flat ? flat : deep)};
    return fitAll(angle, whole, size, MARGIN, !force);
  }

  /** Moves the points to their goals, and the view to see them all unless the user holds it. */
  function go(goals) {
    move = {from: data.places.slice(), goals, eye: camera, start: performance.now()};
    ask();
  }

  /** Lets the simulation go on, from where points are. */
  function stir(heat) {
    force.heat = Math.max(force.heat, heat);
    move ??= {from: force.places, goals: force.places, eye: camera, start: 0};
    ask();
  }

  // --- What is drawn ---

  function rebuild(notes) {
    const {display, topics} = look;
    const was = {byId, places: data.places};
    pairs = undefined;
    const isForce = display.layout === 'force';
    // The simulation goes on from where it was, but not from 2D to 3D: without any depth, its points would stay on a plane.
    const isSame = isForce && force?.flat === display.flat;
    const before = new Map(isSame ? points.map(point => [point.id, placeOf(point, force.places)]) : []);
    const heat = isSame ? force.heat : 0;
    const drawn = pointsOf(notes, display, look);
    ({points, lines, at} = drawn);
    for (const [index, point] of points.entries()) point.index = index;
    byId = new Map(points.map(point => [point.id, point]));

    const all = groupsOf(notes, drawn.homes);
    let goals;
    if (isForce) {
      force = createForce(points, lines, display, before);
      force.heat = Math.max(force.heat, heat);
      goals = force.places;
      circles = [];
      groups = all.filter(({id}) => force.homes.has(id)).map(({id, name}) => ({name, indexes: force.homes.get(id)}));
    } else {
      force = undefined;
      groups = [];
      const kind = drawn.homes === topics ? 'topics' : 'projects';
      circles = circlesOf(all, kept[kind]);
      kept[kind] = new Map(circles.map(circle => [circle.id, circle]));
      const settling = `${display.flat} ${display.reach}`;
      if (settling !== settledFor) settled = new Map();
      settledFor = settling;
      arrange(points, lines, display, circles, settled);
      goals = Float32Array.from(points.flatMap(({place}) => [place.x, place.y, place.z]));
    }
    whole = isForce ? goals : Float32Array.from([...goals, ...edgesOf(circles)]);
    // Points already there start from where they are. The first ones of a simulation come out of the middle.
    const places = force?.heat === 1 ? new Float32Array(goals.length) : goals.slice();
    for (const {id, index} of points) {
      const old = was.byId.get(id);
      if (old) places.set(was.places.subarray(old.index * 3, old.index * 3 + 3), index * 3);
    }
    data = {
      order: Uint32Array.from(points.filter(({hidden}) => !hidden).map(({index}) => index)),
      depths: new Float32Array(points.length),
      places,
      colors: new Uint8Array(points.length * 4),
      radii: new Float32Array(points.length),
      starts: new Float32Array(lines.length * 3),
      ends: new Float32Array(lines.length * 3),
      lineColors: new Uint8Array(lines.length * 4),
      widths: new Float32Array(lines.length),
    };
    ranked = points.filter(({hidden}) => !hidden).sort((a, b) => b.near.size - a.near.size);
    pointed = pointed && byId.get(pointed.id);
    // In the overview it was a project. Here, that id can be the end of the lines of those that cite it: nothing to point at.
    if (pointed?.hidden) pointed = undefined;
    // The user goes on holding the same point, unless it is gone.
    if (grip?.point) {
      grip.point = force && byId.get(grip.point.id);
      if (!grip.point) held = undefined;
      else if (held) held.index = grip.point.index;
    }
    followPoints();
    return goals;
  }

  /** Colors and sizes: all that a filter, the pointer or a slider change. */
  function paint() {
    const {display, colors} = look;
    // The notes left over have no filter that keeps them alone: a click on them does nothing.
    scene.canvas.style.cursor = pointed?.path || pointed?.filter ? 'pointer' : 'grab';
    tell(pointed && cardOf(pointed), pointer, size);
    const dye = (array, i, [red, green, blue, alpha], share) => array.set([red, green, blue, 255 * alpha * Math.min(1, share)], i * 4);
    for (const [i, point] of points.entries()) {
      dye(data.colors, i, tints[i], isLit(point) ? 1 : FAINT);
      data.radii[i] = point.radius * display.scale;
    }
    for (const [i, {source, target, kind, count: joins}] of lines.entries()) {
      const {color, share, width} = LINES[force && kind === 'across' ? 'bridge' : kind];
      // What joins a project the filter keeps to another one stays lit.
      const isOn = pointed ? source === pointed || target === pointed : kind === 'across' ? isLit(source) || isLit(target) : isLit(source) && isLit(target);
      if (pointed && isOn) dye(data.lineColors, i, colors.ink, 0.9);
      else dye(data.lineColors, i, colors[color], share * display.strength * (isOn ? 1 : FAINT));
      data.widths[i] = joins ? 1.5 + 1.5 * Math.log2(joins) : width;
    }
    // What is left out lies under the rest.
    data.order.sort((a, b) => Number(isLit(points[a])) - Number(isLit(points[b])));
    ask();
  }

  /** What to tell of a point: a note, a group or a tag. */
  function cardOf({name, path, note, group, size: notes, near}) {
    if (path) return {title: name, lines: noteLines(note, [...near].filter(other => other.path).length, look)};
    if (group === undefined) return {title: name, lines: [count(near.size, 'note')]};
    pairs ??= pairsOf(notesShown, look.coloring);
    return {title: name, lines: groupLines({id: group, size: notes}, pairs, look.coloring)};
  }

  // --- Names, circles and rings, above the points ---

  function drawOver(lens, now) {
    const {width, height} = size;
    const {display, colors, colorOf, openPath} = look;
    const ratio = sharpen(over, size);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const isInView = ({x, y}) => x >= 0 && x <= width && y >= 0 && y <= height;

    // When the graph opens, points go too fast for names to be read.
    const shown = force ? between(0, (0.5 - force.heat) / 0.2, 1) : 1;
    const taken = [];
    /**
     * Writes a name at the first of these places where it covers no other one, nor any of these spots. With a `side`, it goes from there
     * to the right, 1, or to the left, -1. Without, it is centered, and moves aside near an edge rather than being cut.
     */
    const write = (name, places, {isGroup, share: asked = 1, spots = []}) => {
      if (!shown || places[0].x < 0 || places[0].x > width) return;
      const share = asked * shown;
      context.font = `${isGroup ? 600 : 400} 11px ${colors.font}`;
      const half = context.measureText(isGroup ? name.toUpperCase() : name.slice(0, NAME_LENGTH)).width / 2 + 4;
      const isFree = ({x, y}) =>
        x >= half &&
        x <= width - half &&
        y >= 8 &&
        y <= height - 8 &&
        !taken.some(box => Math.abs(x - box.x) < half + box.half && Math.abs(y - box.y) < 16) &&
        !spots.some(spot => Math.abs(spot.x - x) < half + spot.heart && Math.abs(spot.y - y) < 8 + spot.heart);
      const place = places.map(({x, y, side}) => ({x: side ? x + side * half : between(half, x, width - half), y})).find(isFree);
      if (!place) return;
      taken.push({...place, half});
      if (isGroup) {
        context.fillStyle = css(colors.back, 0.6 * share);
        context.fillRect(place.x - half, place.y - 8, 2 * half, 16);
        caption(context, {...place, title: name, colors, align: 'center', share});
      } else {
        plate(context, {...place, text: name, colors, share});
      }
    };
    /** Below a spot, above it, then on its sides. */
    const around = ({x, y}, edge) => [{x, y: y + edge + 8}, {x, y: y - edge - 8}, {x: x + edge, y, side: 1}, {x: x - edge, y, side: -1}];
    const told = new Set();
    const named = (point, spot = onScreen(lens, placeOf(point)), spots = []) => {
      if (told.has(point) || !spot || !isInView(spot)) return;
      told.add(point);
      write(point.name, around(spot, pixelsOf(point, spot.scale) + 4), {isGroup: point.group !== undefined, spots});
    };

    if (display.layout !== 'overview') {
      const homes = lit && new Set([...lit].map(({home}) => home));
      for (const circle of circles) {
        const spot = onScreen(lens, {x: circle.x, y: circle.y, z: 0});
        if (!spot) continue;
        const radius = circle.radius * (1 - camera.round * (1 - BALL)) * spot.scale + 5;
        const share = !homes || homes.has(circle.id) ? 1 : 0.5;
        ring(context, spot, radius, css(colorOf(circle.id), 0.6 * share), 1);
        write(circle.name, [{x: spot.x, y: spot.y - radius - 12}, {x: spot.x, y: spot.y + radius + 12}], {isGroup: true, share});
      }
    }

    for (const [id, start] of pulses) {
      const point = byId.get(id);
      const age = now - start;
      const spot = point && onScreen(lens, placeOf(point));
      const isGoing = point && ripple(context, spot && {...spot, radius: pixelsOf(point, spot.scale)}, age, colors, still.matches);
      if (!isGoing) pulses.delete(id);
      if (!isGoing || !spot) continue;
      if (!still.matches && age < RING_MS) {
        const from = placeOf(point);
        const part = Math.max(0, age) / RING_MS;
        context.fillStyle = css(colors.written);
        for (const other of [...point.near].slice(0, AROUND)) {
          const to = placeOf(other);
          const light = onScreen(lens, {x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, z: from.z + (to.z - from.z) * part});
          if (!light) continue;
          context.beginPath();
          context.arc(light.x, light.y, 2.5, 0, 2 * Math.PI);
          context.fill();
        }
      }
      named(point, spot);
    }

    const opened = at.get(openPath);
    const place = opened && onScreen(lens, placeOf(opened));
    if (place) {
      ring(context, place, pixelsOf(opened, place.scale) + 3, css(colors.ink), 2);
      named(opened, place);
    }
    if (pointed) for (const point of [pointed, ...[...pointed.near].slice(0, AROUND)]) if (!point.hidden) named(point);

    for (const {name, indexes} of groups) {
      const spot = onScreen(lens, centerOf(data.places, indexes));
      if (!spot) continue;
      const share = indexes.some(i => isLit(points[i])) ? 1 : 0.5;
      const [below, above, ...sides] = around(spot, 6);
      write(name, [above, below, ...sides], {isGroup: true, share});
    }

    // From close, the name of a note hides no other point: it shows once there is room.
    const spots = (force ? ranked : []).flatMap(point => {
      const spot = onScreen(lens, placeOf(point));
      return spot && isInView(spot) ? [{...spot, heart: pixelsOf(point, spot.scale) / 2}] : [];
    });
    let left = NAMED;
    for (const [rank, point] of ranked.entries()) {
      if (!left) break;
      if (!isLit(point)) continue;
      const spot = onScreen(lens, placeOf(point));
      if (!spot || !isInView(spot)) continue;
      const isLarge = display.layout === 'overview' || ((display.layout === 'links' || force) && rank < HUBS);
      if (!isLarge && point.room * spot.scale < NAMED_FROM) continue;
      left--;
      named(point, spot, isLarge ? [] : spots);
    }
  }

  // --- Pointer ---

  function pick({x, y}) {
    const lens = lensOf(camera, size);
    let found;
    let closest = {depth: Infinity, away: Infinity};
    for (const point of ranked) {
      const spot = onScreen(lens, placeOf(point));
      const away = spot && Math.hypot(spot.x - x, spot.y - y);
      if (!spot || away > pixelsOf(point, spot.scale) + 3) continue;
      // The one in front. In 2D, all are as deep: the closest to the pointer.
      if (spot.depth > closest.depth || (spot.depth === closest.depth && away >= closest.away)) continue;
      found = point;
      closest = {depth: spot.depth, away};
    }
    return found;
  }

  function pointAt(point) {
    if (point === pointed) {
      tell(point && cardOf(point), pointer, size);
      return;
    }
    pointed = point;
    paint();
  }

  /** From now on the view is where the user puts it. */
  function hold() {
    if (framed && move) camera = wholeView();
    framed = false;
  }

  /** Puts a point under the pointer, as deep in the view as it is. */
  function pull(point, {x, y}) {
    const lens = lensOf(camera, size);
    const place = held ?? {index: point.index, ...placeOf(point)};
    const spot = onScreen(lens, place);
    if (!spot) return;
    held = pan(place, {...lens, distance: spot.depth}, spot.x - x, spot.y - y);
    // With reduced motion, the others wait for its release.
    stir(still.matches ? 0 : WARM);
  }

  /** In 3D, a drag turns the view. With Shift or the right button, it moves it. */
  function turn(dx, dy, isAside) {
    hold();
    camera = look.display.flat || isAside ? pan(camera, lensOf(camera, size), dx, dy) : orbit(camera, dx, dy);
    ask();
  }

  function comeCloser(factor, at) {
    hold();
    camera = zoom(camera, lensOf(camera, size), 1 / factor, at);
    ask();
  }

  /** What the user presses in the force-directed layout. Its `point` can go meanwhile: the rest of the drag then moves nothing. */
  let grip;
  followPointer(scene.canvas, {
    over(at) {
      pointer = at;
      pointAt(pick(at));
    },
    out: () => pointAt(undefined),
    press(at, {button, shiftKey}) {
      // With Shift or the right button, a drag moves the view, wherever it starts.
      const point = force && button === 0 && !shiftKey && pick(at);
      grip = point ? {point} : undefined;
    },
    drag(dx, dy, isAside, at) {
      pointer = at;
      if (!grip) {
        turn(dx, dy, isAside);
        return;
      }
      hold();
      if (!grip.point) return;
      pull(grip.point, at);
      pointAt(pointed);
    },
    click(at) {
      // A point that still moves is no longer where it was pressed.
      const point = grip ? grip.point : pick(at);
      if (point?.path) openNote(point.path);
      else if (point?.filter) openGroup(point.filter);
    },
    release() {
      if (held) stir(WARM);
      grip = held = undefined;
    },
    zoom: comeCloser,
  });

  const observer = new ResizeObserver(([{contentRect: {width, height}}]) => {
    size = {width, height};
    if (!look || !width || !height) return;
    // Something else is under the pointer now.
    pointAt(undefined);
    if (framed && !move) camera = wholeView();
    drawNow();
  });
  observer.observe(parent);

  return {
    show(notes, display, {lit: paths, ...rest}) {
      look = {...rest, display};
      const {flat, layout, by, tags, orphans, reach} = display;
      const asked = JSON.stringify([look.vaultPath, flat, layout, tags, orphans, reach, layout === 'overview' && by]);
      const isAsked = asked !== arranged;
      let isChanged = isAsked;
      if (isAsked) framed = true;
      arranged = asked;
      if (notes !== notesShown) {
        notesShown = notes;
        const now = JSON.stringify(notes.map(note => [note.path, note.links, note.tags, note.repos]));
        isChanged ||= now !== structure;
        structure = now;
      }
      if (isChanged) go(rebuild(notes));
      if (isAsked && force) stir(WARM);
      tints = points.map(point => look.colorOf(groupOf(point, look.coloring)));

      const matches = paths && new Set([...paths].map(path => at.get(path)));
      // A tag stays lit with the notes that have it.
      lit = matches && new Set(points.filter(point => matches.has(point) || (layout !== 'overview' && !point.path && [...point.near].some(other => matches.has(other)))));
      paint();
      parent.ariaLabel = `Graph of ${count(notes.length, 'note')} in ${flat ? '2D' : '3D'}: ${count(points.length, 'point')} and ${count(lines.length, 'line')}. ${BESIDE}`;
    },

    /** Animates the points of these notes. */
    pulse(paths) {
      for (const path of paths) if (at.has(path)) pulses.set(at.get(path).id, performance.now());
      ask();
    },

    ...byKeys({out: () => pointAt(undefined), drag: turn, zoom: comeCloser}, () => size),

    fit() {
      pointAt(undefined);
      framed = true;
      go(force?.places ?? move?.goals ?? data.places.slice());
    },

    remove() {
      observer.disconnect();
      stop();
      scene.remove();
      parent.replaceChildren();
    },
  };
}

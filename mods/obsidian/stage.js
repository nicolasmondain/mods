// What the diagrams share: a canvas that fills its parent and is drawn only when something changes, with zoom, pan, and a card that
// tells what is under the pointer. A diagram says where its shapes go, draws them, and finds the one at a place.
import {el} from './dom.js';
import {ripple} from './ink.js';
import {createFrames, sharpen} from './scene.js';

const MOVE_MS = 700;
const [FURTHEST, CLOSEST] = [0.6, 40];
// The card, in pixels: how far it is from the edges, what it leaves clear around the pointer, and the least between two places tried
// for it. On a large screen these are further apart: 24 on a side at most.
const [EDGE, NEAR, STEP, TRIED] = [14, 12, 8, 24];
/** The pointer matters more than any name, and a lit name more than a few others. */
const POINTER = 100;
export const LIT = 5;

/**
 * What to show. With a filter, `lit` holds the paths it keeps: the rest is dimmed, never left out. `colorOf` knows the id of any
 * project, topic or kind.
 * @typedef {{
 *   notes: import('./groups.js').Note[],
 *   display: {by: 'project' | 'topic', tags: boolean, scale: number, strength: number},
 *   look: {
 *     projects: import('./groups.js').Grouping,
 *     topics: import('./groups.js').Grouping,
 *     kinds: Pick<import('./groups.js').Grouping, 'of' | 'name'>,
 *     coloring: import('./groups.js').Grouping,
 *     colors: ReturnType<typeof import('./theme.js').readColors>,
 *     colorOf(id: string): import('./theme.js').Color,
 *     lit?: Set<string>,
 *     openPath?: string,
 *     vaultPath: string,
 *   },
 *   openNote(path: string): void,
 *   openGroup(id: string): void,
 * }} Given
 *
 * What the pointer can be on. `key` tells two of them apart, `open` runs on a click.
 * @typedef {{key: string, title: string, lines: string[], open?: () => void}} Item
 *
 * `share` goes from 0 to 1 while the diagram appears or changes, and `before` is what it showed until then. `scale` is the zoom and
 * `eye` how far the view was moved: a place is on the screen at `eye.x + x * scale`.
 * @typedef {Given & {width: number, height: number, scale: number, eye: {x: number, y: number}, share: number, before?: object, pointed?: Item}} Frame
 *
 * What the card should not hide, in pixels of the screen. The more it weighs, the more it matters: 1 when nothing is said.
 * @typedef {{left: number, top: number, right: number, bottom: number, weight?: number}} Box
 */

/** What the label of each view ends with, for those who can't see it. */
export const BESIDE = 'The tree and the lists beside it open the same notes.';

/** Of these, the closest to the pointer, if it is closer than `most`. */
export function closest(items, awayOf, most) {
  let found;
  for (const item of items) {
    const away = awayOf(item);
    if (away >= most) continue;
    found = item;
    most = away;
  }
  return found;
}

/**
 * A card that tells what is under the pointer, `at`, and never covers it.
 * @returns {(item?: Pick<Item, 'title' | 'lines'> & {key?: string}, at?: {x: number, y: number}, view?: {width: number, height: number}, boxesOf?: () => Box[]) => void}
 *   `boxesOf` gives what else it should leave in sight.
 */
export function createCard(parent) {
  const card = el('div', {className: 'card', hidden: true});
  parent.append(card);
  let told;
  let put;
  return (item, at, view, boxesOf = () => []) => {
    card.hidden = !item;
    const now = item && JSON.stringify([item.key, item.title, item.lines]);
    // It moves away when the pointer comes over it.
    if (now === told && !(item && hides(put, around(at)))) return;
    told = now;
    if (!item) return;
    card.replaceChildren(el('strong', {}, item.title), ...item.lines.map(line => el('span', {}, line)));
    const size = {width: card.offsetWidth, height: card.offsetHeight};
    put = {...size, ...placeCard([around(at), ...boxesOf()], view, size)};
    card.style.inset = `${put.y}px auto auto ${put.x}px`;
  };
}

const hides = ({x, y, width, height}, {left, top, right, bottom}) => x < right && x + width > left && y < bottom && y + height > top;
const around = ({x, y}) => ({left: x - NEAR, top: y - NEAR, right: x + NEAR, bottom: y + NEAR, weight: POINTER});

/**
 * Where the card hides the least: at the bottom right, else in another corner, else as close to the first one as it can.
 * @param {Box[]} boxes
 * @param {{width: number, height: number}} view
 * @param {{width: number, height: number}} card
 */
export function placeCard(boxes, view, card) {
  const [right, bottom] = [view.width - card.width - EDGE, view.height - card.height - EDGE].map(most => Math.max(EDGE, most));
  let best = {x: right, y: bottom, hidden: Infinity, away: 0};
  const consider = (x, y, away) => {
    const hidden = boxes.reduce((sum, box) => sum + (hides({...card, x, y}, box) ? (box.weight ?? 1) : 0), 0);
    if (hidden < best.hidden || (hidden === best.hidden && away < best.away)) best = {x, y, hidden, away};
  };
  for (const y of [bottom, EDGE]) for (const x of [right, EDGE]) consider(x, y, 0);
  if (!best.hidden) return best;
  const [across, down] = [right, bottom].map(most => Math.max(STEP, (most - EDGE) / TRIED));
  for (let y = bottom; y > EDGE; y -= down) for (let x = right; x > EDGE; x -= across) consider(x, y, Math.hypot(right - x, bottom - y));
  return best;
}

/**
 * What the pointer does on a view. A press without a move is a click. A second finger is left aside: the view would jump from one to the
 * other.
 * @param {HTMLCanvasElement} canvas
 * @param {{
 *   over(at: {x: number, y: number}): void,
 *   out(): void,
 *   click(at: {x: number, y: number}): void,
 *   drag(dx: number, dy: number, isAside: boolean, at: {x: number, y: number}): void,
 *   zoom(factor: number, at: {x: number, y: number}): void,
 *   press?(at: {x: number, y: number}, event: PointerEvent): void,
 *   release?(): void,
 * }} view `over` runs after a zoom and after a drag too: something else can be under the pointer. A drag is `isAside` with Shift or the right button.
 */
export function followPointer(canvas, {over, out, click, drag, zoom, press, release}) {
  /** Where the button went down, then where the drag is. */
  let from;
  const placeOf = ({offsetX, offsetY}) => ({x: offsetX, y: offsetY});
  const listen = (type, listener) => canvas.addEventListener(type, event => event.isPrimary !== false && listener(event), {passive: false});

  listen('pointerdown', event => {
    canvas.setPointerCapture(event.pointerId);
    from = {...placeOf(event), moved: false};
    press?.(placeOf(event), event);
  });
  listen('pointermove', event => {
    const at = placeOf(event);
    if (!from) {
      over(at);
      return;
    }
    const [dx, dy] = [at.x - from.x, at.y - from.y];
    if (!from.moved && Math.hypot(dx, dy) < 4) return;
    from = {...at, moved: true};
    drag(dx, dy, event.shiftKey || Boolean(event.buttons & 2), at);
  });
  listen('pointerup', event => {
    const wasMoved = from?.moved;
    const isClick = from && !wasMoved && event.button === 0;
    from = undefined;
    if (isClick) click(placeOf(event));
    release?.();
    if (wasMoved) over(placeOf(event));
  });
  listen('pointercancel', () => {
    from = undefined;
    release?.();
  });
  listen('pointerleave', () => from || out());
  listen('wheel', event => {
    event.preventDefault();
    const at = placeOf(event);
    // Two fingers coming closer are told as a small wheel with Control.
    zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), at);
    if (!from) over(at);
  });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
}

/** What the keys and the buttons do: `move` as a drag, `zoom` as the wheel in the middle. Nothing is under the pointer any more. */
export const byKeys = ({out, drag, zoom}, sizeOf) => ({
  move(dx, dy, isAside) {
    out();
    drag(dx, dy, isAside);
  },
  zoom(factor) {
    out();
    const {width, height} = sizeOf();
    zoom(factor, {x: width / 2, y: height / 2});
  },
});

/**
 * @template {{label: string}} Shapes `label` says the whole in a sentence, for those who can't see it.
 * @param {HTMLElement} parent
 * @param {{openNote(path: string): void, openGroup(id: string): void}} actions
 * @param {{
 *   arrange(given: Given, size: {width: number, height: number}): Shapes,
 *   draw(context: CanvasRenderingContext2D, shapes: Shapes, frame: Frame): void,
 *   pick(shapes: Shapes, at: {x: number, y: number}, frame: Frame): Item | undefined,
 *   placeOf(shapes: Shapes, path: string, frame: Frame): {x: number, y: number, radius: number} | undefined,
 *   boxesOf?(shapes: Shapes, frame: Frame): Box[],
 * }} diagram In pixels of the view, before the zoom. `arrange` runs again when the notes, `by` or the size change, not when the
 *   filter, the colors or a slider do: `draw` reads those. `placeOf` says where a note is: a write sends
 *   rings from there. `boxesOf` tells the names to leave in sight while something is pointed at.
 */
export function createStage(parent, actions, {arrange, draw, pick, placeOf, boxesOf = () => []}) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = el('canvas', {});
  parent.append(canvas);
  const tell = createCard(parent);
  const context = canvas.getContext('2d');

  let size = {width: 0, height: 0};
  /** The last size with something to see. */
  let seen;
  let eye = {x: 0, y: 0, scale: 1};
  let given;
  let shapes;
  let before;
  let pointed;
  /** When the shapes last changed. */
  let moved = 0;
  /** When each note was written, by path. */
  const pulses = new Map();
  // What tells whether the shapes have to be placed again.
  let notesShown;
  let structure;
  let arranged;

  const frameOf = share => ({...given, ...size, eye, scale: eye.scale, share, before, pointed});

  // --- Frames ---

  const {ask, drawNow, stop} = createFrames(paint);

  function paint(now) {
    if (!shapes || !size.width || !size.height) return;
    const part = still.matches ? 1 : Math.min(1, Math.max(0, now - moved) / MOVE_MS);
    const ratio = sharpen(canvas, size);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    context.save();
    context.translate(eye.x, eye.y);
    context.scale(eye.scale, eye.scale);
    draw(context, shapes, frameOf(1 - (1 - part) ** 3));
    context.restore();
    for (const [path, start] of pulses) {
      const spot = placeOf(shapes, path, frameOf(1));
      const place = spot && {x: spot.x * eye.scale + eye.x, y: spot.y * eye.scale + eye.y, radius: spot.radius * eye.scale};
      if (!place || !ripple(context, place, now - start, given.look.colors, still.matches)) pulses.delete(path);
    }
    if (part < 1 || pulses.size) ask();
  }

  /** What was in the middle of the view stays there: the note closest to it, across then down, tells where that is now. */
  function keepMiddle(former) {
    if (!former || (!eye.x && !eye.y && eye.scale === 1)) return;
    const frame = frameOf(1);
    const [x, y] = [['x', 'width'], ['y', 'height']].map(([axis, length]) => {
      const middle = (seen[length] / 2 - eye[axis]) / eye.scale;
      const placeIn = (all, {path}) => placeOf(all, path, frame)?.[axis] ?? Infinity;
      const note = closest(given.notes, one => Math.abs(placeIn(former, one) - middle), Infinity);
      const [from, to] = note ? [former, shapes].map(all => placeIn(all, note)) : [0, 0];
      return size[length] / 2 - (to + ((middle - from) * size[length]) / seen[length]) * eye.scale;
    });
    eye = {...eye, x, y};
  }

  function place(isNew) {
    if (!given || !size.width || !size.height) return;
    before = isNew ? shapes : undefined;
    shapes = arrange(given, size);
    parent.ariaLabel = `${shapes.label} ${BESIDE}`;
    point(undefined);
    if (isNew) moved = performance.now();
  }

  // --- Pointer and keys ---

  const find = ({x, y}) => shapes && pick(shapes, {x: (x - eye.x) / eye.scale, y: (y - eye.y) / eye.scale}, frameOf(1));

  function point(item, at) {
    const isSame = item?.key === pointed?.key;
    pointed = item;
    tell(item, at, size, () => boxesOf(shapes, frameOf(1)));
    if (isSame) return;
    canvas.style.cursor = item?.open ? 'pointer' : 'grab';
    ask();
  }

  function move(dx, dy) {
    eye = {...eye, x: eye.x + dx, y: eye.y + dy};
    ask();
  }

  /** What is at this place stays there. */
  function zoom(factor, {x, y}) {
    const scale = Math.min(CLOSEST, Math.max(FURTHEST, eye.scale * factor));
    const share = scale / eye.scale;
    eye = {scale, x: x - (x - eye.x) * share, y: y - (y - eye.y) * share};
    ask();
  }

  followPointer(canvas, {over: at => point(find(at), at), out: () => point(undefined), click: at => find(at)?.open?.(), drag: move, zoom});

  const observer = new ResizeObserver(([{contentRect: {width, height}}]) => {
    const former = shapes;
    size = {width, height};
    place(!shapes);
    if (width && height) {
      keepMiddle(former);
      seen = size;
    }
    drawNow();
  });
  observer.observe(parent);

  return {
    show(notes, display, look) {
      given = {...actions, notes, display, look};
      const asked = JSON.stringify([look.vaultPath, display.by]);
      let isNew = asked !== arranged;
      if (isNew) eye = {x: 0, y: 0, scale: 1};
      arranged = asked;
      if (notes !== notesShown) {
        notesShown = notes;
        const now = JSON.stringify(notes.map(({path, links, tags, repos}) => [path, links, tags, repos]));
        isNew ||= now !== structure;
        structure = now;
      }
      if (isNew) place(true);
      ask();
    },

    /** Rings around these notes, just written. */
    pulse(paths) {
      for (const path of paths) pulses.set(path, performance.now());
      ask();
    },

    ...byKeys({out: () => point(undefined), drag: move, zoom}, () => size),

    fit() {
      point(undefined);
      eye = {x: 0, y: 0, scale: 1};
      ask();
    },

    remove() {
      observer.disconnect();
      stop();
      parent.replaceChildren();
    },
  };
}

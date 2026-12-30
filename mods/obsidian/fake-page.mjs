// Stand-ins for what the views need of a page, so that their tests run without a browser. Import it before them.

let clock = 0;
let lastFrame = 0;
/** The frames asked for and not drawn yet. */
export const frames = new Map();
/** Set `matches` for a system that asks for less motion. */
export const motion = {matches: false, addEventListener() {}};
/** Set `works` for a page with a graphics card. */
export const graphics = {works: false};
/** Gives its size to the last view made, unless it was removed. */
export let resize;

/** How visible a color is, from 0 to 1. Of a gradient, its most visible part. */
export const shareOf = color => (color.stops ? Math.max(...color.stops.map(shareOf)) : Number(/\/ ([\d.e-]+)\)/.exec(color)?.[1] ?? 1));

/** The controls of the form of the page, as it opens. */
export function controlsOf(html) {
  const menus = Array.from(html.matchAll(/<select form="display" name="(\w+)"[\s\S]*?<\/select>/g), ([menu, name]) => ({
    type: 'select-one',
    name,
    value: (/value="(\w+)" selected/.exec(menu) ?? /value="(\w+)"/.exec(menu))[1],
  }));
  const form = html.slice(html.indexOf('<form id="display">'), html.indexOf('</form>'));
  const inputs = [...html.matchAll(/<input[^>]* form="display"[^>]*>/g), ...form.matchAll(/<input[^>]*>/g)].map(([tag]) => ({
    type: /type="(\w+)"/.exec(tag)[1],
    name: /name="(\w+)"/.exec(tag)[1],
    value: / value="([\w.]+)"/.exec(tag)?.[1] ?? 'on',
    checked: / checked>/.test(tag),
  }));
  return [...menus, ...inputs];
}

/** What a form sends: a box or a choice that isn't checked has no value. */
export const valuesOf = inputs => Object.fromEntries(inputs.filter(({type, checked}) => checked || !['checkbox', 'radio'].includes(type)).map(({name, value}) => [name, value]));

/** A graphics card that draws nothing. As a real one, it refuses a draw that asks for more than what it was sent. */
function cardFor(canvas) {
  let vertices;
  let buffer;
  const draw = wanted => {
    if (vertices.attributes.some(({buffer: {array}, size}) => array.length < wanted * size)) canvas.refused++;
  };
  const known = {
    ARRAY_BUFFER: 'array',
    getProgramParameter: () => true,
    getExtension: () => ({loseContext: () => (canvas.isLost = true)}),
    clear() {
      canvas.draws++;
      canvas.drawn = {lines: 0, points: []};
    },
    createVertexArray: () => ({attributes: []}),
    bindVertexArray: given => (vertices = given),
    createBuffer: () => ({array: []}),
    bindBuffer: (kind, given) => (kind === 'array' ? (buffer = given) : (vertices.order = given)),
    vertexAttribPointer: (location, size) => (vertices.attributes[location] = {buffer, size}),
    bufferData(kind, array) {
      if (kind === 'array') canvas.sent++;
      (kind === 'array' ? buffer : vertices.order).array = array.slice();
    },
    drawArraysInstanced(mode, first, count, instances) {
      canvas.drawn.lines = instances;
      draw(instances);
    },
    drawElements(mode, count) {
      canvas.drawn.points = [...vertices.order.array.slice(0, count)];
      draw(Math.max(-1, ...canvas.drawn.points) + 1);
    },
  };
  return new Proxy(known, {get: (target, name) => target[name] ?? (() => {})});
}

const STYLES = {fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over'};

/** Keeps what is drawn on a canvas since it was last cleared, where it is on the screen. Moves and scales are followed, turns aren't. */
function recorderFor(canvas) {
  let place = {x: 0, y: 0, scale: 1};
  let path = [];
  const kept = [];
  const at = (x, y) => ({x: place.x + x * place.scale, y: place.y + y * place.scale});
  const long = length => length * place.scale;
  const follow = (x, y) => path.push(at(x, y));
  const gradient = () => ({
    stops: [],
    addColorStop(part, color) {
      this.stops.push(color);
    },
  });
  const wipe = () => Object.assign(canvas, {discs: [], images: [], texts: [], strokes: [], fills: []});
  wipe();
  const known = {
    ...STYLES,
    setTransform: (scale, b, c, d, x, y) => (place = {x, y, scale}),
    getTransform: () => ({a: place.scale, e: place.x, f: place.y}),
    save() {
      kept.push([place, Object.keys(STYLES).map(name => [name, this[name]])]);
    },
    restore() {
      const last = kept.pop();
      if (!last) return;
      [place] = last;
      for (const [name, value] of last[1]) this[name] = value;
    },
    translate: (x, y) => (place = {...place, ...at(x, y)}),
    scale: share => (place = {...place, scale: place.scale * share}),
    clearRect(x, y) {
      // Only a part of it: the rest stays.
      if (x || y) return;
      path = [];
      wipe();
      canvas.draws++;
    },
    beginPath: () => (path = []),
    moveTo: follow,
    lineTo: follow,
    bezierCurveTo: (a, b, c, d, x, y) => follow(x, y),
    rect: (x, y, width, height) => path.push({...at(x, y), width: long(width), height: long(height)}),
    arc: (x, y, radius, from, to) => path.push({...at(x, y), radius: long(radius), from, to}),
    fill() {
      if (path.every(({radius}) => radius !== undefined)) canvas.discs.push({...path.at(-1), color: this.fillStyle});
      else canvas.fills.push({parts: path, color: this.fillStyle});
    },
    stroke(own) {
      const parts = own?.parts.map(({x, y, across, high, ...ends}) => (across === undefined ? at(x, y) : {...at(x, y), across: long(across), high: long(high), ...ends}));
      canvas.strokes.push({parts: parts ?? path, color: this.strokeStyle, width: this.lineWidth});
    },
    fillRect(x, y, width, height) {
      canvas.fills.push({parts: [{...at(x, y), width: long(width), height: long(height)}], color: this.fillStyle});
    },
    fillText(text, x, y) {
      canvas.texts.push({...at(x, y), text, color: this.fillStyle, align: this.textAlign});
    },
    drawImage(image, x, y, width = 0, height = 0) {
      canvas.images.push({...at(x + width / 2, y + height / 2), width: long(width), image, share: this.globalAlpha, mode: this.globalCompositeOperation});
    },
    putImageData: image => (canvas.pixels = image.data),
    /** The color drawn last, when it is written as `#7affc1`. */
    getImageData() {
      const [, ...channels] = /^#(..)(..)(..)$/.exec(this.fillStyle) ?? ['', '80', '80', '80'];
      return {data: [...channels.map(pair => parseInt(pair, 16)), 255]};
    },
    measureText: text => ({width: text.length * 6}),
    createRadialGradient: gradient,
    createLinearGradient: gradient,
  };
  return new Proxy(known, {get: (target, name) => target[name] ?? (() => {})});
}

export class Element {
  dataset = {};
  style = {setProperty() {}};
  listeners = {};
  children = [];
  isConnected = true;
  #classes = new Set();
  classList = {toggle: (name, isOn) => (isOn ? this.#classes.add(name) : this.#classes.delete(name)), contains: name => this.#classes.has(name)};
  offsetWidth = 0;
  offsetHeight = 0;
  /** The number of draws, of those that the graphics card refused, and of the arrays that it was sent. */
  draws = 0;
  refused = 0;
  sent = 0;
  /** What the graphics card drew last: how many lines, and the numbers of the points, the last one in front. */
  drawn = {lines: 0, points: []};
  /** What the last draw left: discs, images by their middle, texts, lines, and the other shapes. */
  discs = [];
  images = [];
  texts = [];
  strokes = [];
  fills = [];

  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }
  setPointerCapture() {}
  // Nothing has the focus, and nothing is looked for by a selector.
  contains() {}
  querySelector() {}
  querySelectorAll() {
    return [];
  }
  animate() {}
  /** Sends a pointer event at a place. */
  send(type, x, y, more) {
    this.listeners[type]({preventDefault() {}, pointerId: 1, button: 0, buttons: 1, offsetX: x, offsetY: y, ...more});
  }
  // Without a graphics card, points are drawn one by one.
  getContext(kind) {
    if (kind === '2d') return recorderFor(this);
    return graphics.works ? (this.card ??= cardFor(this)) : null;
  }
}

Object.assign(globalThis, {
  document: {createElement: () => new Element()},
  window: {devicePixelRatio: 1},
  matchMedia: () => motion,
  requestAnimationFrame: draw => (frames.set(++lastFrame, draw), lastFrame),
  cancelAnimationFrame: id => frames.delete(id),
  ResizeObserver: class {
    constructor(told) {
      this.told = told;
      resize = (width, height) => this.told?.([{contentRect: {width, height}}]);
    }
    observe() {}
    disconnect() {
      this.told = undefined;
    }
  },
  Path2D: class {
    parts = [];
    moveTo(x, y) {
      this.parts.push({x, y});
    }
    ellipse(x, y, across, high, turn, from, to) {
      this.parts.push({x, y, across, high, from, to});
    }
  },
  ImageData: class {
    constructor(width, height) {
      this.data = new Uint8ClampedArray(4 * width * height);
    }
  },
});
Object.defineProperty(performance, 'now', {value: () => clock});

/** Lets time pass, one frame after the other. */
export function play(ms) {
  for (const end = clock + ms; clock < end; ) {
    clock += 16;
    const due = [...frames.values()];
    frames.clear();
    for (const draw of due) draw(clock);
  }
}

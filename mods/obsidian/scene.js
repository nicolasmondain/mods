// Draws the points and the lines of the graph. The graphics card gets all of them at once, whatever their number.
// Without WebGL, they are drawn one by one on a plain canvas.
import {NEAR, onScreen} from './camera.js';
import {HALO} from './ink.js';

/** In pixels: points stay at least this large from afar, their color must show. */
export const SMALLEST = 2.2;

const SHARED = `#version 300 es
precision highp float;
uniform mat3 axes;
uniform vec3 center;
uniform vec4 lens;
uniform float ratio, relief;
out vec4 tint;
// Across, down, and away from the camera.
vec3 look(vec3 point) {
  vec3 seen = (point - center) * axes;
  return vec3(seen.xy, lens.x - seen.z);
}
vec4 put(vec2 pixels, float depth) {
  return vec4(pixels / lens.zw * vec2(1, -1) * depth, 0, depth);
}
// In 3D, what is further away is paler.
float fade(float depth) {
  return max(.2, mix(1., clamp(1.6 - .6 * depth / lens.x, .35, 1.), relief));
}
`;

// Each line is a thin rectangle, as wide in pixels wherever it is.
const LINE = `${SHARED}
layout(location = 0) in vec3 from;
layout(location = 1) in vec3 to;
layout(location = 2) in vec4 color;
layout(location = 3) in float width;
void main() {
  vec3 a = look(from), b = look(to);
  float near = lens.x * ${NEAR};
  if (a.z < near) a = mix(a, b, (near - a.z) / (b.z - a.z));
  if (b.z < near) b = mix(b, a, (near - b.z) / (a.z - b.z));
  vec2 start = a.xy * lens.y / a.z, end = b.xy * lens.y / b.z;
  vec2 along = end - start;
  vec2 side = length(along) > 0. ? normalize(vec2(-along.y, along.x)) * width / 2. : vec2(0);
  bool isEnd = gl_VertexID > 1;
  float depth = isEnd ? b.z : a.z;
  gl_Position = put((isEnd ? end : start) + side * (gl_VertexID % 2 == 0 ? 1. : -1.), depth);
  tint = vec4(color.rgb, color.a * fade(depth));
}`;

const PLAIN = `#version 300 es
precision highp float;
in vec4 tint;
out vec4 color;
void main() {
  color = vec4(tint.rgb, 1) * tint.a;
}`;

const POINT = `${SHARED}
layout(location = 0) in vec3 place;
layout(location = 1) in vec4 color;
layout(location = 2) in float radius;
out float pixels, reach;
void main() {
  vec3 seen = look(place);
  bool isDust = radius < 0.;
  pixels = (isDust ? -radius : max(radius * lens.y / seen.z, ${SMALLEST})) * ratio;
  gl_Position = put(seen.xy * lens.y / seen.z, seen.z);
  // Cards limit the size of a point: a large one has less light around it.
  reach = isDust ? 1. : clamp(240. / pixels, 1., ${HALO});
  gl_PointSize = 2. * pixels * reach + 2.;
  tint = vec4(color.rgb, color.a * fade(seen.z));
}`;

const ROUND = `#version 300 es
precision highp float;
in vec4 tint;
in float pixels, reach;
out vec4 color;
void main() {
  // From the middle, in radii: a white heart, the disc, and its light around.
  float away = length(gl_PointCoord * 2. - 1.) * (reach + 1. / pixels);
  float disc = clamp((1. - away) * pixels + .5, 0., 1.);
  float light = reach > 1. ? .3 * max(0., 1. - away / reach) : 0.;
  // Dark colors, those of the light theme, have no heart: it would make a hole in them.
  float bright = smoothstep(.35, .7, dot(tint.rgb, vec3(.3, .6, .1)));
  float heart = reach > 1. ? bright * clamp((.42 - away) * pixels + .5, 0., 1.) * (1. - smoothstep(20., 60., pixels)) : 0.;
  float alpha = tint.a * max(disc, light);
  if (alpha == 0.) discard;
  color = vec4(mix(tint.rgb, vec3(1), heart), 1) * alpha;
}`;

function programOf(gl, sources) {
  const program = gl.createProgram();
  for (const [i, type] of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].entries()) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, sources[i]);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`The graph's shaders don't work here: ${gl.getProgramInfoLog(program)}`);
  return program;
}

/** @param {[size: number, type: number][]} attributes In the order of their location. Each has a buffer of its own. */
function meshOf(gl, sources, attributes, divisor) {
  const program = programOf(gl, sources);
  const vertices = gl.createVertexArray();
  gl.bindVertexArray(vertices);
  const buffers = attributes.map(([size, type], location) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, type, type === gl.UNSIGNED_BYTE, 0, 0);
    gl.vertexAttribDivisor(location, divisor);
    return buffer;
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  return {program, vertices, buffers, uniform: name => gl.getUniformLocation(program, name)};
}

function withCard(canvas, redraw) {
  const gl = canvas.getContext('webgl2', {depth: false});
  if (!gl) return undefined;
  let lines;
  let points;
  /** The version of the data that the card already has. */
  let sent;
  const setUp = () => {
    sent = undefined;
    lines = meshOf(gl, [LINE, PLAIN], [[3, gl.FLOAT], [3, gl.FLOAT], [4, gl.UNSIGNED_BYTE], [1, gl.FLOAT]], 1);
    points = meshOf(gl, [POINT, ROUND], [[3, gl.FLOAT], [4, gl.UNSIGNED_BYTE], [1, gl.FLOAT]], 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  };
  setUp();
  // The system can take the card back, after a sleep for instance.
  canvas.addEventListener('webglcontextlost', event => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => {
    setUp();
    redraw();
  });

  return (lens, {order, places, colors, radii, starts, ends, lineColors, widths, version}, {relief, ratio}) => {
    const isSent = version !== undefined && version === sent;
    sent = version;
    const use = ({program, vertices, buffers, uniform}, arrays) => {
      gl.useProgram(program);
      gl.bindVertexArray(vertices);
      gl.uniformMatrix3fv(uniform('axes'), false, [...lens.right, ...lens.down, ...lens.back]);
      gl.uniform3f(uniform('center'), lens.x, lens.y, lens.z);
      gl.uniform4f(uniform('lens'), lens.distance, lens.focal, lens.width / 2, lens.height / 2);
      gl.uniform1f(uniform('ratio'), ratio);
      gl.uniform1f(uniform('relief'), relief);
      if (isSent) return;
      for (const [i, array] of arrays.entries()) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i]);
        gl.bufferData(gl.ARRAY_BUFFER, array, gl.DYNAMIC_DRAW);
      }
    };
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    use(lines, [starts, ends, lineColors, widths]);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, widths.length);
    use(points, [places, colors, radii]);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
    gl.drawElements(gl.POINTS, order.length, gl.UNSIGNED_INT, 0);
  };
}

function withoutCard(canvas) {
  const context = canvas.getContext('2d');
  const at = (places, i) => ({x: places[i * 3], y: places[i * 3 + 1], z: places[i * 3 + 2]});
  const tint = (colors, i) => `rgb(${colors[i * 4]} ${colors[i * 4 + 1]} ${colors[i * 4 + 2]} / ${colors[i * 4 + 3] / 255})`;

  return (lens, {order, places, colors, radii, starts, ends, lineColors, widths}, {ratio}) => {
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, lens.width, lens.height);
    for (const [i, width] of widths.entries()) {
      const from = onScreen(lens, at(starts, i));
      const to = onScreen(lens, at(ends, i));
      if (!from || !to) continue;
      context.strokeStyle = tint(lineColors, i);
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
    }
    for (const i of order) {
      const spot = onScreen(lens, at(places, i));
      if (!spot) continue;
      context.fillStyle = tint(colors, i);
      context.beginPath();
      context.arc(spot.x, spot.y, radii[i] < 0 ? -radii[i] : Math.max(radii[i] * spot.scale, SMALLEST), 0, 2 * Math.PI);
      context.fill();
    }
  };
}

/** Gives a canvas the pixels of its size on the screen. More than two for each would only cost time. */
export function sharpen(canvas, {width, height}) {
  const ratio = Math.min(2, window.devicePixelRatio);
  const pixels = {width: Math.round(width * ratio), height: Math.round(height * ratio)};
  if (canvas.width !== pixels.width || canvas.height !== pixels.height) Object.assign(canvas, pixels);
  return ratio;
}

/** Puts the furthest points first: the others are drawn over them. Those before `first`, like dust, stay under. */
export function sortByDepth({places, depths, order}, {back}, first = 0) {
  const sorted = order.subarray(first);
  for (const i of sorted) depths[i] = places[i * 3] * back[0] + places[i * 3 + 1] * back[1] + places[i * 3 + 2] * back[2];
  sorted.sort((a, b) => depths[a] - depths[b]);
}

/** Runs `draw` on the next frame, once however many times it is asked. */
export function createFrames(draw) {
  let coming;
  const stop = () => {
    cancelAnimationFrame(coming);
    coming = undefined;
  };
  const run = now => {
    // When it is drawn at once, the frame asked for before would go on beside this one.
    stop();
    draw(now);
  };
  return {
    ask: () => (coming ??= requestAnimationFrame(run)),
    /** After the size of a canvas changed: it is empty until then. */
    drawNow: () => run(performance.now()),
    stop,
  };
}

/** @param {() => void} redraw Called when what was drawn is lost. */
export function createScene(redraw) {
  let canvas = document.createElement('canvas');
  let paint;
  try {
    paint = withCard(canvas, redraw);
  } catch (error) {
    console.warn(error);
  }
  if (!paint) {
    canvas = document.createElement('canvas');
    paint = withoutCard(canvas);
  }
  return {
    canvas,
    /** A negative radius is in pixels, for dust. Data with the same `version` isn't sent to the card again, but for its `order`. */
    draw: (lens, data, relief) => paint(lens, data, {relief, ratio: sharpen(canvas, lens)}),
    /** Browsers only keep a few contexts at once. */
    remove: () => canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}

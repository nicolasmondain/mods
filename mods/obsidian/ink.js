// How the design of Brain Atlas draws: a point with its light, the name of a group in capitals, the name of a note on a plate.
// Text keeps its size on the screen: `scale` is the zoom to undo.
import {el} from './dom.js';
import {css} from './theme.js';

/** Of the rings that a written note sends out: how long each one takes, and how many there are. */
export const RING_MS = 800;
const RINGS = 3;
/** What is left of what a filter or the pointer leaves out. */
export const FAINT = 0.12;

const SPRITE = 96;
/** How far the light of a point goes, in radii. */
export const HALO = 2.2;
/** The letters of the name of a note, at most. */
export const NAME_LENGTH = 32;
/**
 * How wide a letter is, in pixels.
 * shortcut: Chinese and Japanese letters are wider, their names can touch or be cut. Measure them if a vault has some.
 */
export const LETTER = 6.7;
const sprites = new Map();

/** A name with `most` letters at most. */
export const cut = (text, most) => (text.length > most ? `${text.slice(0, Math.max(0, most - 1))}\u2026` : text);

/** Drawn once for each color: a light takes time to draw. */
function spriteOf(color) {
  const key = css(color);
  if (!sprites.has(key)) {
    const canvas = el('canvas', {width: SPRITE, height: SPRITE});
    const context = canvas.getContext('2d');
    const half = SPRITE / 2;
    const light = context.createRadialGradient(half, half, 0, half, half, half);
    light.addColorStop(0, css(color, 0.3));
    light.addColorStop(1, css(color, 0));
    // Dark colors, those of the light theme, have no heart: it would make a hole in them.
    const [red, green, blue] = color;
    const bright = Math.min(1, Math.max(0, ((0.3 * red + 0.6 * green + 0.1 * blue) / 255 - 0.35) / 0.35));
    const discs = [
      [half, light],
      [half / HALO, key],
      [(half / HALO) * 0.42, `rgb(255 255 255 / ${bright})`],
    ];
    for (const [radius, style] of discs) {
      context.fillStyle = style;
      context.beginPath();
      context.arc(half, half, radius, 0, 2 * Math.PI);
      context.fill();
    }
    sprites.set(key, canvas);
  }
  return sprites.get(key);
}

/** A point and its light. */
export function spark(context, {x, y, radius, color, share = 1}) {
  const reach = radius * HALO;
  context.globalAlpha = share;
  context.drawImage(spriteOf(color), x - reach, y - reach, 2 * reach, 2 * reach);
  context.globalAlpha = 1;
}

/** A line that `trace` draws. */
export function line(context, color, thickness, trace) {
  context.strokeStyle = color;
  context.lineWidth = thickness;
  context.beginPath();
  trace();
  context.stroke();
}

export const ring = (context, {x, y}, radius, color, thickness) => line(context, color, thickness, () => context.arc(x, y, radius, 0, 2 * Math.PI));

/**
 * The ring of a note written `age` milliseconds ago, around its `spot` when that is in sight.
 * @returns {boolean} Whether others come.
 */
export function ripple(context, spot, age, {written}, isStill) {
  if (age >= RING_MS * RINGS) return false;
  if (!spot) return true;
  // With reduced motion, one ring stays still.
  const part = isStill ? 0.3 : (Math.max(0, age) % RING_MS) / RING_MS;
  ring(context, spot, spot.radius + 4 + part * 26, css(written, 1 - part), 3);
  return true;
}

function write(context, {x, y, scale = 1, turn = 0}, draw) {
  context.save();
  context.translate(x, y);
  context.rotate(turn);
  context.scale(1 / scale, 1 / scale);
  context.textBaseline = 'middle';
  draw();
  context.restore();
}

/** The name of a group in capitals, and what it holds below. `turn` is an angle, `share` how visible it is. */
export function caption(context, {title, sub, colors, align = 'left', share = 1, ...place}) {
  write(context, place, () => {
    context.textAlign = align;
    context.font = `600 11px ${colors.font}`;
    context.fillStyle = css(colors.ink, share);
    context.fillText(title.toUpperCase(), 0, 0);
    if (!sub) return;
    context.font = `11px ${colors.font}`;
    context.fillStyle = css(colors.ink, 0.8 * share);
    context.fillText(sub, 0, 14);
  });
}

/** The name of a note, on a plate that hides what is under it. */
export function plate(context, {text, colors, align = 'center', share = 1, ...place}) {
  const name = cut(text, NAME_LENGTH);
  write(context, place, () => {
    context.textAlign = 'left';
    context.font = `11px ${colors.font}`;
    const {width} = context.measureText(name);
    const left = {left: 0, center: -width / 2, right: -width}[align];
    context.fillStyle = css(colors.back, 0.8 * share);
    context.fillRect(left - 4, -8, width + 8, 16);
    context.fillStyle = css(colors.ink, share);
    context.fillText(name, left, 0);
  });
}

// The colors of the graph: those of Brain Atlas, its graphite palette when the app is dark and its daylight one when it is light.
import {NUMBERED} from './groups.js';

/** @typedef {[red: number, green: number, blue: number, alpha: number]} Color From 0 to 255, and the alpha from 0 to 1. */

// Brain Atlas, by colorpulse6, under the MIT license: vendor/LICENSE-brain-atlas.txt.
const GRAPHITE = {back: '#16151a', far: '#0c0b0e', ink: '#e8e6e0', hud: '#c9b896', rest: '#8e8a82', line: '#8e8a82', written: '#7affc1'};
const DAYLIGHT = {back: '#f7f4ec', far: '#e7dfd2', ink: '#22303a', hud: '#536a7a', rest: '#7a746c', line: '#5f5a53', written: '#0b7a4b'};
/** One for each region of the brain, in the order of anatomy.js. */
const REGIONS = {dark: ['#c9b896', '#a8b3a0', '#d4d0c4', '#a8b0bc', '#c89878', '#bcc4cc'], light: ['#8a5f18', '#52704f', '#385b6f', '#456c9a', '#a14f42', '#4f6670']};

let pixel;

/** @returns {Color} */
function channelsOf(color) {
  pixel ??= Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true});
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = pixel.getImageData(0, 0, 1, 1).data;
  return [red, green, blue, alpha / 255];
}

export const css = ([red, green, blue, alpha], share = 1) => `rgb(${red} ${green} ${blue} / ${alpha * share})`;

/** `back` is the background in the middle and `far` at the edges. `hud` is for thin lines and marks, `rest` for groups without a color. */
export function readColors() {
  const style = getComputedStyle(document.documentElement);
  const [red, green, blue] = channelsOf(style.getPropertyValue('--color-canvas'));
  const isDark = red + green + blue <= 384;
  const lightness = isDark ? 0.82 : 0.55;
  const palette = Object.entries(isDark ? GRAPHITE : DAYLIGHT).map(([name, color]) => [name, channelsOf(color)]);
  return {
    ...Object.fromEntries(palette),
    // Each hue is far from the one before, and every other one is darker: hues alone are hard to tell apart.
    groups: Array.from({length: NUMBERED}, (_, i) => channelsOf(`oklch(${lightness - (i % 2) * 0.13} 0.09 ${(i * 150 + 20) % 360})`)),
    regions: REGIONS[isDark ? 'dark' : 'light'].map(channelsOf),
    font: style.getPropertyValue('--font-mono').trim() || 'monospace',
  };
}

/** Gives these colors to the style sheet, for what lies over the graph. */
export function dress(element, colors) {
  for (const name of Object.keys(GRAPHITE)) element.style.setProperty(`--graph-${name}`, css(colors[name]));
}

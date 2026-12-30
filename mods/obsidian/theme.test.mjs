// node --test theme.test.mjs
// The colors of the graph, as a browser reads them.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {NUMBERED} from './groups.js';

/** From OKLCH to the bytes of the screen. */
function fromOklch(light, chroma, hue) {
  const angle = (hue * Math.PI) / 180;
  const [a, b] = [chroma * Math.cos(angle), chroma * Math.sin(angle)];
  const [l, m, s] = [light + 0.3963377774 * a + 0.2158037573 * b, light - 0.1055613458 * a - 0.0638541728 * b, light - 0.0894841775 * a - 1.291485548 * b].map(value => value ** 3);
  const channels = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return channels.map(value => {
    const bounded = Math.min(1, Math.max(0, value));
    return Math.round(255 * (bounded <= 0.0031308 ? 12.92 * bounded : 1.055 * bounded ** (1 / 2.4) - 0.055));
  });
}

function bytesOf(color) {
  const [, hex] = /^#([\da-f]{6})$/.exec(color) ?? [];
  const channels = hex ? hex.match(/../g).map(pair => parseInt(pair, 16)) : fromOklch(...color.match(/[\d.]+/g).map(Number));
  return [...channels, 255];
}

let background;
Object.assign(globalThis, {
  document: {
    documentElement: {},
    createElement: () => ({
      getContext: () => ({
        clearRect() {},
        fillRect() {},
        getImageData() {
          return {data: bytesOf(this.fillStyle)};
        },
      }),
    }),
  },
  getComputedStyle: () => ({getPropertyValue: name => (name === '--color-canvas' ? background : '')}),
});
const {readColors} = await import('./theme.js');
const colorsOn = color => {
  background = color;
  return readColors();
};
const THEMES = {dark: colorsOn('#1a1a1a'), light: colorsOn('#ffffff')};

const WEIGHTS = [0.2126, 0.7152, 0.0722];
const lightOf = color => WEIGHTS.reduce((sum, weight, i) => sum + weight * (color[i] <= 10 ? color[i] / 255 / 12.92 : ((color[i] / 255 + 0.055) / 1.055) ** 2.4), 0);
function contrast(one, other) {
  const [low, high] = [one, other].map(lightOf).sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

test('is dark when the app is dark, and light when it is light', () => {
  assert.ok(lightOf(THEMES.dark.back) < 0.05);
  assert.ok(lightOf(THEMES.light.back) > 0.8);
});

test('the color of each group and of each region stands out from the background, in both themes', () => {
  for (const [name, {back, far, rest, groups, regions}] of Object.entries(THEMES)) {
    for (const [i, color] of [...groups, ...regions, rest].entries()) {
      for (const under of [back, far]) assert.ok(contrast(color, under) >= 3, `${name} ${i}: ${contrast(color, under).toFixed(2)}`);
    }
  }
});

test('gives a color of its own to each of the largest groups', () => {
  for (const {groups} of Object.values(THEMES)) assert.equal(new Set(groups.map(String)).size, NUMBERED);
});

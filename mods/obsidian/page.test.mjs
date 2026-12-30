// node --test page.test.mjs
// The page itself: its parts together, with stand-ins for the browser and for the host.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {controlsOf, Element, frames, play, resize, shareOf, valuesOf} from './fake-page.mjs';

const html = await readFile(new URL('page.html', import.meta.url), 'utf8');
const all = pattern => Array.from(html.matchAll(pattern), ([, value]) => value);
const settle = () => new Promise(done => setImmediate(done));

const note = (path, more = {}) => ({path: `repos/${path}.md`, links: [], tags: [], repos: [], written: 1, ...more});
const vault = [
  note('a/1', {links: ['repos/b/3.md'], tags: ['x']}),
  note('a/2', {tags: ['x', 'y']}),
  // This project cites the other one by its repository.
  note('b/3', {tags: ['y'], repos: ['a']}),
  note('b/4'),
  note('c/5', {tags: ['z']}),
  note('c/6', {links: ['repos/c/5.md']}),
];

/** The page once its notes are there. `view` is what was kept of the last time. */
async function open(view) {
  frames.clear();
  const ids = new Map(all(/ id="(\w+)"/g).map(id => [id, new Element()]));
  ids.get('filter').value = '';
  const main = new Element();
  const inputs = controlsOf(html);
  Object.assign(ids.get('display'), {elements: Object.assign(inputs, Object.fromEntries(inputs.map(input => [input.name, input]))), reset() {}});
  const choices = all(/data-choice="(\w+)"/g).map(choice => Object.assign(new Element(), {dataset: {choice}}));
  let written = vault;
  let tell;
  const calls = [];
  const answers = {
    vault: () => ({name: 'vault', path: '/vault', notes: written, live: true, view}),
    note: () => ({html: '<p>text</p>', properties: [['tags', ['x']]]}),
  };
  Object.assign(document, {
    documentElement: {},
    getElementById: id => ids.get(id),
    querySelector: query => (query === 'main' ? main : {}),
    querySelectorAll: () => choices,
  });
  Object.assign(globalThis, {
    getComputedStyle: () => ({getPropertyValue: name => (name === '--color-canvas' ? '#1a1a1a' : '')}),
    MutationObserver: class {
      observe() {}
    },
    FormData: class {
      constructor({elements}) {
        return Object.entries(valuesOf(elements));
      }
    },
    // They would keep the tests from ending.
    setInterval() {},
    setTimeout() {},
  });
  window.n8nWerkMod = {
    context: {workspaceId: 'w'},
    onEvent: fn => (tell = fn),
    async rpc(method, payload) {
      calls.push({method, ...payload});
      return answers[method]?.() ?? {};
    },
  };
  // Another address each time: it runs again.
  await import(`./page.js?${randomUUID()}`);
  tell('key', 'secret');
  await settle();
  resize(900, 600);
  play(3000);

  const $ = id => ids.get(id);
  const canvasOf = i => $('canvas').children[i];
  return {
    $,
    calls,
    choices,
    canvasOf,
    /** A click in the page on something with these data. */
    pick: dataset => main.listeners.click({target: {closest: () => ({dataset})}, preventDefault() {}}),
    filter(text) {
      $('filter').value = text;
      $('filter').listeners.input();
      play(700);
    },
    press(key) {
      let isTaken = false;
      $('canvas').listeners.keydown({key, preventDefault: () => (isTaken = true)});
      play(100);
      return isTaken;
    },
    async write(notes) {
      written = notes;
      tell('changed');
      await settle();
    },
    lit: () => canvasOf(0).discs.filter(({color, radius}) => radius > 1 && shareOf(color) > 0.5).length,
    saved: () => calls.findLast(({method}) => method === 'save')?.view,
  };
}

test('opens as it was left, and gives the key with each call', async () => {
  const {$, calls, choices} = await open({mode: 'graph', note: 'repos/a/1.md', display: {...valuesOf(controlsOf(html)), view: 'links', dims: '3'}});
  assert.equal($('count').textContent, '6 notes');
  assert.match($('canvas').ariaLabel, /^Graph of 6 notes in 3D/);
  assert.match($('canvas').ariaDescription, /arrow keys, to turn/);
  assert.deepEqual(choices.filter(({hidden}) => !hidden).map(({dataset}) => dataset.choice).sort(), ['by', 'dims', 'lines', 'orphans', 'reach', 'scale', 'tags']);
  // The note that was open is ready behind the graph.
  assert.deepEqual(calls.map(({method, key}) => [method, key]), [['hello', undefined], ['vault', 'secret'], ['note', 'secret']]);
  assert.equal($('note').children[1].children[0], '1');
});

test('a filter dims the other notes, and counts those it keeps', async () => {
  const {$, filter, lit, pick} = await open();
  assert.match($('canvas').ariaLabel, /^Brain of 6 notes/);
  assert.equal(lit(), 6);
  filter('b/');
  assert.deepEqual([lit(), $('count').textContent], [2, '2 of 6 notes']);
  // A click on a group of the list, then again on the same one.
  pick({filter: 'repos/a/'});
  play(700);
  assert.deepEqual([lit(), $('filter').value], [2, 'repos/a/']);
  pick({filter: 'repos/a/'});
  play(700);
  assert.deepEqual([lit(), $('filter').value], [6, '']);
});

test('keys and buttons move and zoom the graph, and only keys show the frame of the focus', async () => {
  const {$, canvasOf, press} = await open({mode: 'graph', display: {...valuesOf(controlsOf(html)), view: 'projects'}});
  const place = () => {
    play(700);
    const [{x, y, radius}] = canvasOf(0).discs;
    return {x, y, radius};
  };
  const isFramed = () => $('canvas').classList.contains('framed');
  const first = place();
  assert.equal(press('ArrowLeft'), true);
  assert.equal(place().x, first.x + 60);
  assert.equal(isFramed(), true);
  $('canvas').listeners.pointerdown();
  assert.equal(isFramed(), false);
  assert.equal(press('a'), false);
  assert.equal(isFramed(), false);
  $('closer').listeners.click();
  const closer = place().radius;
  $('further').listeners.click();
  const further = place().radius;
  assert.ok(closer > first.radius && further < closer, `${first.radius}, then ${closer} and ${further}`);
  $('fit').listeners.click();
  assert.deepEqual(Object.values(place()).map(Math.round), Object.values(first).map(Math.round));
});

test('a note written meanwhile sends out rings and comes first in the list', async () => {
  const {$, canvasOf, write} = await open();
  const rings = () => canvasOf(1).strokes.filter(({color, width}) => width === 3 && String(color).startsWith('rgb(122 255 193 ')).length;
  assert.equal(rings(), 0);
  await write([...vault, note('c/7', {written: 2})]);
  play(160);
  assert.deepEqual([rings(), $('count').textContent], [1, '7 notes']);
  assert.equal($('latest').children[0].children[0].dataset.note, 'repos/c/7.md');
  play(3000);
  assert.equal(rings(), 0);
});

test('opens the note that is picked, and from the overview the notes of a project, then saves it', async () => {
  const {$, canvasOf, calls, lit, pick, saved} = await open({mode: 'graph', display: {...valuesOf(controlsOf(html)), view: 'overview'}});
  const card = $('canvas').children[2];
  const names = canvasOf(0).discs.map(({x, y}) => {
    canvasOf(0).send('pointermove', x, y);
    return card.children[0].children[0];
  });
  assert.deepEqual([...names].sort(), ['a', 'b', 'c']);
  // The one that another project cites.
  const {x, y} = canvasOf(0).discs[names.indexOf('a')];
  for (const type of ['pointermove', 'pointerdown', 'pointerup']) canvasOf(0).send(type, x, y);
  play(700);
  assert.deepEqual([$('filter').value, lit(), saved().display.view], ['repos/a/', 2, 'projects']);

  pick({note: 'repos/c/5.md'});
  await settle();
  assert.deepEqual([$('note').hidden, $('graph').hidden, saved().note, saved().mode], [false, true, 'repos/c/5.md', 'note']);
  assert.equal(calls.findLast(({method}) => method === 'note').path, 'repos/c/5.md');
  // Its path, its name, its properties, its text, and the note that links to it.
  const [, title, , , linked] = $('note').children;
  assert.deepEqual([title.children[0], linked.children[1].children[0].children[0].dataset.note], ['5', 'repos/c/6.md']);
});

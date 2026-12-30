// node --test stage.test.mjs
// What the diagrams share, with a diagram of one disc.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Element, frames, motion, play, resize} from './fake-page.mjs';
import {createStage, placeCard} from './stage.js';

const note = path => ({path, links: [], tags: [], repos: []});
const black = [0, 0, 0, 1];

/** `more` changes the diagram. */
function start(more = {}) {
  frames.clear();
  const parent = new Element();
  const opened = [];
  const arranged = [];
  const shares = [];
  const stage = createStage(
    parent,
    {openNote: path => opened.push(path)},
    {
      arrange: ({notes, display}, {width}) => {
        arranged.push([notes.length, display.by, width]);
        return {label: `${notes.length} notes`, x: 100, y: 100};
      },
      draw(context, {x, y}, {share}) {
        shares.push(share);
        context.arc(x, y, 10);
        context.fill();
      },
      pick: ({x, y}, at, {openNote}) => (Math.hypot(at.x - x, at.y - y) <= 10 ? {key: 'a', title: 'a', lines: ['1 link'], open: () => openNote('a.md')} : undefined),
      placeOf: ({x, y}, path) => (path === 'a.md' ? {x, y, radius: 10} : undefined),
      ...more,
    },
  );
  const [canvas, card] = parent.children;
  let notes = [note('a.md')];
  const show = ({by = 'project', lit, more} = {}) => {
    if (more) notes = [...notes, ...more];
    stage.show(notes, {by}, {vaultPath: '/vault', colors: {written: black}, lit});
  };
  show();
  resize(400, 300);
  return {stage, parent, canvas, card, opened, arranged, shares, show};
}

test('draws while it appears, then only when something changes', () => {
  const {canvas, shares, show} = start();
  play(1000);
  assert.equal(shares.at(-1), 1);
  assert.equal(frames.size, 0);
  const {draws} = canvas;
  show({lit: new Set()});
  play(1000);
  assert.equal(canvas.draws, draws + 1);
});

test('appears at once when the system asks for less motion', () => {
  motion.matches = true;
  const {shares} = start();
  play(16);
  motion.matches = false;
  assert.deepEqual([...new Set(shares)], [1]);
});

test('places things again when the notes, their groups or the size change, not for a filter', () => {
  const {arranged, parent, show} = start();
  show({lit: new Set(['a.md'])});
  assert.deepEqual(arranged, [[1, 'project', 400]]);
  show({by: 'topic'});
  show({by: 'topic', more: [note('b.md')]});
  resize(500, 300);
  assert.deepEqual(arranged.slice(1), [
    [1, 'topic', 400],
    [2, 'topic', 400],
    [2, 'topic', 500],
  ]);
  assert.equal(parent.ariaLabel, '2 notes The tree and the lists beside it open the same notes.');
});

test('tells what is under the pointer, and opens it on a click', () => {
  const {canvas, card, opened} = start();
  assert.equal(card.hidden, true);
  canvas.send('pointermove', 104, 100);
  assert.equal(card.hidden, false);
  canvas.send('pointerdown', 104, 100);
  canvas.send('pointerup', 104, 100);
  assert.deepEqual(opened, ['a.md']);
  canvas.send('pointermove', 200, 200);
  assert.equal(card.hidden, true);
});

test('a drag moves the view without opening anything', () => {
  const {canvas, opened} = start();
  canvas.send('pointerdown', 100, 100);
  canvas.send('pointermove', 150, 120);
  canvas.send('pointerup', 150, 120);
  play(16);
  assert.deepEqual(opened, []);
  assert.deepEqual([canvas.discs[0].x, canvas.discs[0].y], [150, 120]);
});

test('a drag of many moves follows the pointer, also out of the canvas, until it is cancelled', () => {
  const {canvas, card} = start();
  const place = () => {
    play(16);
    return [canvas.discs[0].x, canvas.discs[0].y];
  };
  canvas.send('pointermove', 100, 100);
  canvas.send('pointerdown', 100, 100);
  for (const [x, y] of [[110, 100], [150, 90], [170, 140]]) {
    canvas.send('pointermove', x, y);
    canvas.send('pointerleave', x, y);
    assert.deepEqual(place(), [x, y]);
    assert.equal(card.hidden, false);
  }
  canvas.send('pointercancel', 170, 140);
  canvas.send('pointermove', 300, 200);
  assert.deepEqual(place(), [170, 140]);
});

test('two fingers zoom more than a wheel for the same step', () => {
  const zoomed = more => {
    const {canvas} = start();
    canvas.send('wheel', 100, 100, {deltaY: -20, ...more});
    play(16);
    return canvas.discs[0].radius / 10;
  };
  assert.ok(zoomed({ctrlKey: true}) > 1.2 && zoomed() < 1.05, `${zoomed({ctrlKey: true})} and ${zoomed()}`);
});

test('zooms around the pointer, and back with fit', () => {
  const {canvas, stage} = start();
  canvas.send('wheel', 100, 100, {deltaY: -1000});
  play(16);
  const [disc] = canvas.discs;
  assert.deepEqual([Math.round(disc.x), Math.round(disc.y)], [100, 100]);
  assert.ok(disc.radius > 30);
  stage.fit();
  play(16);
  assert.equal(canvas.discs[0].radius, 10);
});

const VIEW = {width: 400, height: 300};
const CARD = {width: 120, height: 60};
const box = (left, top, right, bottom, weight) => ({left, top, right, bottom, weight});

test('puts the card in the corner where it hides the least, at the bottom right when it can', () => {
  const cornerFor = (...boxes) => {
    const {x, y} = placeCard(boxes, VIEW, CARD);
    return [x, y];
  };
  assert.deepEqual(cornerFor(), [266, 226]);
  assert.deepEqual(cornerFor(box(300, 250, 340, 260)), [14, 226]);
  assert.deepEqual(cornerFor(box(0, 250, 400, 260)), [266, 14]);
  assert.deepEqual(cornerFor(box(0, 250, 400, 260), box(300, 20, 340, 30)), [14, 14]);
  // Something is hidden everywhere: rather what weighs the least.
  assert.deepEqual(cornerFor(box(0, 0, 400, 300), box(300, 250, 340, 260, 5)), [14, 226]);
  assert.deepEqual([placeCard([], {width: 100, height: 40}, CARD)].map(({x, y}) => [x, y]), [[14, 14]], 'a card larger than the view starts in it');
});

test('puts the card between the names when there are some in each corner', () => {
  const {x, y} = placeCard([box(0, 0, 400, 60), box(0, 240, 400, 300)], VIEW, CARD);
  assert.equal(x, 266);
  assert.ok(y > 140 && y + CARD.height <= 240, `as close to its usual corner as it can: ${y}`);
});

test('tries a few hundred places at most, however large the screen is', () => {
  const large = {width: 5120, height: 2880};
  let tried = 0;
  const names = [box(0, 0, 5120, 2880), box(0, 0, 5120, 2880)];
  names.reduce = (...given) => {
    tried++;
    return Array.prototype.reduce.apply([...names], given);
  };
  placeCard(names, large, CARD);
  assert.ok(tried > 100 && tried < 700, `${tried} places`);
});

test('keeps the card off the pointer, then off what the diagram tells', () => {
  const cardFor = more => {
    const {canvas, card, parent} = start({arrange: () => ({label: '', x: 350, y: 260}), ...more});
    Object.assign(card, {offsetWidth: CARD.width, offsetHeight: CARD.height});
    canvas.send('pointermove', 350, 260);
    assert.equal(parent.children[1], card);
    return card.style.inset;
  };
  assert.equal(cardFor(), '226px auto auto 14px');
  assert.equal(cardFor({boxesOf: () => [box(0, 200, 200, 300)]}), '14px auto auto 266px');
});

test('tells the diagram how far the view was moved and zoomed', () => {
  const told = [];
  const tell = name => (...given) => {
    const {eye, scale} = given.at(-1);
    told.push([name, eye.x, eye.y, scale]);
  };
  const {canvas, stage} = start({draw: tell('draw'), placeOf: tell('place'), pick: tell('pick')});
  canvas.send('pointerdown', 100, 100);
  canvas.send('pointermove', 150, 120);
  canvas.send('pointerup', 150, 120);
  canvas.send('wheel', 50, 20, {deltaY: -Math.log(2) / 0.0015});
  told.length = 0;
  canvas.send('pointermove', 10, 10);
  stage.pulse(['a.md']);
  play(16);
  assert.deepEqual(told.map(([name, x, y, scale]) => [name, Math.round(x), Math.round(y), Math.round(scale)]), [['pick', 50, 20, 2], ['draw', 50, 20, 2], ['place', 50, 20, 2]]);
});

test('tells what is under the pointer after a zoom, without waiting for it to move', () => {
  // A disc of 10 pixels, whatever the zoom.
  const pick = ({x, y}, at, {scale}) => (Math.hypot(at.x - x, at.y - y) * scale <= 10 ? {key: 'a', title: 'a', lines: []} : undefined);
  const {canvas, card} = start({pick});
  canvas.send('pointermove', 108, 100);
  assert.equal(card.hidden, false);
  canvas.send('wheel', 108, 100, {deltaY: -1000});
  assert.equal(card.hidden, true);
  canvas.send('wheel', 108, 100, {deltaY: 1000});
  assert.equal(card.hidden, false);
});

test('keeps in the middle what was there when the size changes, even out of sight', () => {
  const {canvas} = start({arrange: (given, {width, height}) => ({label: '', x: width / 4, y: height / 4})});
  canvas.send('wheel', 100, 75, {deltaY: -Math.log(4) / 0.0015});
  canvas.send('pointerdown', 100, 75);
  canvas.send('pointermove', 200, 150);
  canvas.send('pointerup', 200, 150);
  const place = () => {
    play(16);
    return [Math.round(canvas.discs[0].x), Math.round(canvas.discs[0].y)];
  };
  assert.deepEqual(place(), [200, 150]);
  resize(200, 600);
  assert.deepEqual(place(), [100, 300]);
  resize(0, 0);
  resize(400, 300);
  assert.deepEqual(place(), [200, 150]);
});

test('moves and zooms by itself, then tells nothing until the pointer moves', () => {
  const {canvas, card, stage} = start();
  const place = () => {
    play(16);
    const [{x, y, radius}] = canvas.discs;
    return [x, y, radius];
  };
  canvas.send('pointermove', 100, 100);
  assert.equal(card.hidden, false);
  stage.move(30, -20);
  assert.equal(card.hidden, true);
  assert.deepEqual(place(), [130, 80, 10]);
  stage.fit();
  stage.zoom(2);
  // The view is 400 by 300: what is in its middle stays there.
  assert.deepEqual(place(), [0, 50, 20]);
});

test('follows one finger at a time', () => {
  const {canvas} = start();
  canvas.send('pointerdown', 100, 100);
  canvas.send('pointerdown', 300, 100, {isPrimary: false});
  canvas.send('pointermove', 340, 100, {isPrimary: false});
  canvas.send('pointermove', 110, 100);
  play(16);
  assert.equal(canvas.discs[0].x, 110);
});

test('zooms between limits, and starts again with another vault', () => {
  const {canvas, stage} = start();
  const radius = () => {
    play(16);
    return Math.round(10 * canvas.discs[0].radius) / 10;
  };
  canvas.send('wheel', 100, 100, {deltaY: -1e5});
  assert.equal(radius(), 400);
  canvas.send('wheel', 100, 100, {deltaY: 1e5});
  assert.equal(radius(), 6);
  stage.show([note('a.md')], {by: 'project'}, {vaultPath: '/other', colors: {written: black}});
  assert.equal(radius(), 10);
});

test('opens nothing with the right button, and tells nothing once the pointer has left', () => {
  const {canvas, card, opened} = start();
  canvas.send('pointermove', 104, 100);
  canvas.send('pointerdown', 104, 100, {button: 2});
  canvas.send('pointerup', 104, 100, {button: 2});
  assert.deepEqual(opened, []);
  assert.equal(card.hidden, false);
  canvas.send('pointerleave', 0, 0);
  assert.equal(card.hidden, true);
});

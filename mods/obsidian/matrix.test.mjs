// node --test matrix.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {Element, play, resize} from './fake-page.mjs';
import {byKind, byProject, byTopic} from './groups.js';
import {arrange, boxesOf, createMatrix, draw, layOut, lightOf, pick, placeOf, raritiesOf} from './matrix.js';

const SIZE = {width: 1200, height: 800};
/** A view that was not moved nor zoomed. */
const STILL = {scale: 1, eye: {x: 0, y: 0}, share: 1};

const note = (name, {links = [], tags = []} = {}) => ({path: `${name}.md`, links: links.map(link => `${link}.md`), tags, repos: []});
/** Notes without relations, to make a crowd: a tag must be held by a third of the notes at most. */
const crowd = (folder, count) => Array.from({length: count}, (_, i) => note(`${folder}/crowd ${i}`));

/** What the stage gives, for these notes. */
function givenFor(notes, by = 'project', more = {}) {
  const projects = byProject(notes);
  const topics = byTopic(notes);
  const opened = [];
  const look = {projects, topics, kinds: byKind(projects), coloring: by === 'topic' ? topics : projects};
  return {notes, display: {by, tags: true, scale: 1, strength: 1}, look, opened, openNote: path => opened.push(path), openGroup: id => opened.push(id), ...more};
}

/** The matrix of these notes, and what the pointer finds in it. */
function matrixOf(notes, by, size = SIZE) {
  const given = givenFor(notes, by);
  const shapes = arrange(given, size);
  const at = (x, y, scale = 1) => pick(shapes, {x, y}, {...given, ...size, ...STILL, scale});
  const indexOf = name => shapes.order.findIndex(({path}) => path === `${name}.md`);
  /** The middle of the cell of two notes. */
  const cell = (row, column) => {
    const [down, across] = [placeOf(shapes, `${row}.md`, STILL), placeOf(shapes, `${column}.md`, STILL)];
    return at(across.x, down.y);
  };
  const weight = (row, column) => shapes.weights[shapes.firsts[indexOf(row)] * shapes.total + shapes.firsts[indexOf(column)]];
  return {given, shapes, at, cell, weight, indexOf};
}

const joined = [
  note('one/a', {links: ['one/b'], tags: ['rare']}),
  note('one/b', {tags: ['rare', 'usual']}),
  note('one/c', {links: ['two/d'], tags: ['usual', 'all']}),
  note('two/d', {links: ['one/c'], tags: ['usual', 'all']}),
  ...crowd('one', 8).map(other => ({...other, tags: ['all']})),
];

test('joins two notes the same on both sides of the diagonal', () => {
  const {shapes} = matrixOf(joined);
  const {weights, total} = shapes;
  for (let row = 0; row < total; row++) for (let column = 0; column < total; column++) assert.equal(weights[row * total + column], weights[column * total + row]);
  assert.ok(weights.some(Boolean));
  assert.equal(shapes.links.length, 2, 'two notes that link to each other are joined once');
});

test('gives more light to a link than to any shared tags', () => {
  for (const strength of [0, 0.5, 1, 2]) for (let weight = 0; weight <= 255; weight++) assert.ok(lightOf(weight, strength) < 1);
  assert.equal(lightOf(0, 2), 0);
  assert.equal(lightOf(255, 0), 0);
  assert.ok(lightOf(200, 1) > lightOf(100, 1));
  assert.ok(lightOf(100, 1.5) > lightOf(100, 1));
});

test('counts the tags that say something: the rarer, the more', () => {
  const rarities = raritiesOf(joined);
  assert.deepEqual([...rarities.keys()].sort(), ['rare', 'usual']);
  assert.ok(rarities.get('rare') > rarities.get('usual'));
  const {weight} = matrixOf(joined);
  assert.equal(weight('one/crowd 1', 'one/crowd 2'), 0);
  assert.ok(weight('one/a', 'one/b') > weight('one/b', 'one/c'));

  const both = matrixOf([note('a', {tags: ['x', 'y']}), note('b', {tags: ['x', 'y']}), note('c', {tags: ['x']}), ...crowd('one', 9)]);
  assert.ok(both.weight('a', 'b') > both.weight('a', 'c'));
});

test('puts groups one after the other, each with its least width', () => {
  const cases = [
    [[393, 7, 4, 3, 2, 2, 1, 1, 1, 1, 1], 640],
    [[393, 7, 4, 3, 2, 2, 1, 1, 1, 1, 1], 300],
    [[71, 38, 32, 30, 28, 28, 27, 27, 24, 21, 19, 11, 60], 311],
    [[1], 500],
    [Array(40).fill(1), 200],
    [[4000, 900, 90, 9, 1], 640],
  ];
  for (const [sizes, side] of cases) {
    const {places, total, unit} = layOut(sizes, side);
    let [first, start] = [0, 0];
    for (const [i, place] of places.entries()) {
      assert.deepEqual([place.first, place.start], [first, start]);
      assert.ok(place.width * unit >= Math.min(16, (0.6 * side) / sizes.length) - 1e-9, `${sizes[i]} of ${sizes} has ${place.width * unit} pixels`);
      // Whole cells for each note, or whole notes for each cell.
      assert.ok(Number.isInteger(place.width) && (place.width < sizes[i] || place.width % sizes[i] === 0));
      first += sizes[i];
      start += place.width;
    }
    assert.equal(start, total);
    assert.ok(Math.abs(total * unit - side) < 1e-9);
  }
});

test('keeps the sheet small, whatever the vault', () => {
  for (const sizes of [[5000], [20_000, 3, 1], Array(300).fill(17), [1990, ...Array(40).fill(1)]]) assert.ok(layOut(sizes, 640).total <= 2048);
  // More groups than cells: it still ends.
  assert.ok(layOut(Array(3000).fill(2), 640).total >= 3000);
});

test('finds the two notes under a place, up to the edges of their group', () => {
  const notes = [...crowd('large', 60), ...crowd('small', 3), ...crowd('one', 1), note('alone')];
  const {shapes, at, given} = matrixOf(notes);
  assert.deepEqual(shapes.groups.map(({name, size}) => [name, size]), [['large', 60], ['small', 3], ['one', 1], ['Other notes', 1]]);
  const pixels = cells => cells * shapes.unit;
  for (const {first, start, size, cell} of shapes.groups) {
    for (const k of [0, size - 1]) {
      for (const share of [0.01, 0.99]) {
        const across = shapes.x + pixels(start + (k + share) * cell);
        // In the row of the first note of all.
        const item = at(across, shapes.y + 0.01);
        const names = [shapes.order[0], shapes.order[first + k]].map(({path}) => path.split('/').at(-1).slice(0, -3));
        assert.equal(item.title, names[0]);
        if (first + k) assert.equal(item.lines[0], names[1]);
        const turned = at(shapes.x + 0.01, shapes.y + pixels(start + (k + share) * cell));
        assert.equal(turned.title, names[1]);
      }
    }
  }
  assert.equal(at(shapes.x + shapes.side + 1, shapes.y + 5), undefined);
  assert.equal(at(shapes.x + 5, shapes.y + shapes.side + 1), undefined);
  at(shapes.x + shapes.side - 1, shapes.y + 1).open();
  assert.deepEqual(given.opened, [shapes.order[0].path], 'a click opens the note of the row');
});

test('puts notes with the same tags side by side', () => {
  const mixed = Array.from({length: 24}, (_, i) => note(`one/${i}`, {tags: [`tag ${i % 4}`]}));
  const {shapes} = matrixOf(mixed);
  const tags = shapes.order.map(({tags}) => tags[0]);
  assert.equal(tags.filter((tag, i) => tag !== tags[i - 1]).length, 4);
});

test('tells how two notes are joined', () => {
  const {cell} = matrixOf(joined);
  assert.deepEqual([cell('one/a', 'one/b').title, ...cell('one/a', 'one/b').lines], ['a', 'b', 'The first links to the second', 'Both have #rare']);
  assert.deepEqual([cell('one/b', 'one/a').title, ...cell('one/b', 'one/a').lines], ['b', 'a', 'The second links to the first', 'Both have #rare']);
  assert.deepEqual(cell('two/d', 'one/c').lines, ['c', 'They link to each other', 'Both have #usual']);
  assert.deepEqual(cell('one/crowd 1', 'one/crowd 5').lines, ['crowd 5', 'Not joined']);
  assert.deepEqual(cell('one/a', 'one/a').title, 'a');
  assert.ok(!cell('one/a', 'one/a').lines.includes('Not joined'), 'a note is not a stranger to itself');

  const tags = Array.from({length: 9}, (_, i) => `t${i}`);
  const many = matrixOf([note('a', {tags}), note('b', {tags}), ...crowd('one', 9)]);
  assert.deepEqual(many.cell('a', 'b').lines, ['b', 'Both have #t0, #t1, #t2, #t3, #t4, #t5, and 3 more']);
});

test('finds a link from anywhere on its light', () => {
  // Far from the edges, where its light is cut, and from the diagonal, where it meets the one of the other side.
  const notes = [...crowd('one/a', 200), note('one/from', {links: ['one/to']}), ...crowd('one/m', 200), note('one/to'), ...crowd('one/z', 200)];
  const {shapes, at} = matrixOf(notes);
  const [down, across] = [placeOf(shapes, 'one/from.md', STILL), placeOf(shapes, 'one/to.md', STILL)];
  for (const [dx, dy] of [[0, 0], [2, 0], [0, -2], [-1, 1]]) assert.deepEqual([at(across.x + dx, down.y + dy).title, at(across.x + dx, down.y + dy).lines[0]], ['from', 'to']);
});

test('names a group with its notes and its joins, and filters by it', () => {
  // Enough notes for their own names not to show.
  const notes = [...joined, note('alone'), ...crowd('three', 90)];
  const {shapes, at, given} = matrixOf(notes);
  const [, one, two, rest] = shapes.groups;
  const middle = ({start, width}) => shapes.y + (start + width / 2) * shapes.unit;
  const left = shapes.x - 14;
  // Their two notes link to each other: that is one link.
  assert.deepEqual([at(left, middle(one)).title, ...at(left, middle(one)).lines], ['one', '11 notes', '1 link with two']);
  at(left, middle(two)).open();
  assert.deepEqual(given.opened, ['two/']);
  assert.equal(at(left, middle(rest)).title, 'Other notes');
  assert.equal(at(left, middle(rest)).open, undefined);
  // Names lean over the top: the one of a group ends at its bar.
  const across = shapes.x + (two.start + two.width / 2) * shapes.unit;
  assert.equal(at(across - 20, shapes.y - 12 - 20).title, 'two');
  assert.equal(at(5, 5), undefined);

  const topics = matrixOf(notes, 'topic');
  const usual = topics.shapes.groups.find(({id}) => id === '#usual');
  assert.deepEqual(topics.at(topics.shapes.x - 14, topics.shapes.y + (usual.start + usual.width / 2) * topics.shapes.unit).lines, ['2 notes here, 3 with this tag', '2 shared notes with #all', '1 shared note with #rare']);
});

test('names the notes of a small vault from the start, and their group beyond', () => {
  const {shapes, at, given} = matrixOf([note('one/a'), note('one/b'), note('two/c')]);
  const {x, y} = placeOf(shapes, 'one/b.md', STILL);
  assert.ok(shapes.x >= shapes.rooms.notes.left && shapes.y >= shapes.rooms.notes.top, 'names have room beside the cells');
  assert.equal(at(shapes.x - 14, y).title, 'b');
  assert.equal(at(x, shapes.y - 10).title, 'b');
  at(shapes.x - 14, y).open();
  at(shapes.x - shapes.rooms.notes.left + 5, y).open();
  at(x, shapes.y - shapes.rooms.notes.top + 5).open();
  assert.deepEqual(given.opened, ['one/b.md', 'one/', 'one/']);
});

test('places a note on the diagonal', () => {
  const {shapes} = matrixOf(joined);
  const {x, y, radius} = placeOf(shapes, 'two/d.md', STILL);
  assert.ok(radius > 0);
  assert.ok(Math.abs(x - shapes.x - (y - shapes.y)) < 1e-9);
  const [, two] = shapes.groups;
  assert.ok(x > shapes.x + two.start * shapes.unit && x < shapes.x + (two.start + two.width) * shapes.unit);
  assert.equal(placeOf(shapes, 'gone.md', STILL), undefined);
  // Rings start at the edge of a cell, also when a small one is seen from close.
  const large = matrixOf(crowd('one', 1500)).shapes;
  assert.ok(Math.abs(20 * placeOf(large, 'one/crowd 1.md', {...STILL, scale: 20}).radius - 10 * large.unit) < 1e-9);
  assert.equal(placeOf(large, 'one/crowd 1.md', STILL).radius, 2);
});

test('paints the cells once, whatever is pointed at, zoomed or dimmed after', () => {
  let painted = 0;
  globalThis.ImageData = class {
    constructor(width, height) {
      this.data = new Uint8ClampedArray(4 * width * height);
      // The veil of a filter is a single line.
      if (height > 1) painted++;
    }
  };
  const {given, shapes, cell} = matrixOf(joined);
  const grey = [128, 128, 128, 1];
  const look = {...given.look, colorOf: () => grey, colors: {ink: grey, line: grey, hud: grey, font: 'monospace'}};
  const context = new Proxy({getTransform: () => ({a: 1}), createLinearGradient: () => ({addColorStop() {}})}, {get: (target, name) => target[name] ?? (() => {})});
  const paint = more => draw(context, shapes, {...given, ...SIZE, ...STILL, look, ...more});
  paint({share: 0});
  paint();
  paint({pointed: cell('one/a', 'one/b')});
  paint({look: {...look, lit: new Set(['one/a.md']), openPath: 'two/d.md'}});
  paint({display: {...given.display, strength: 1.5}});
  paint({scale: 20, eye: {x: 300 - 20 * shapes.x, y: 300 - 20 * shapes.y}});
  assert.equal(painted, 1);
  // The colors of the other theme do paint them again.
  paint({look: {...look, colorOf: () => [1, 1, 1, 1]}});
  assert.equal(painted, 2);
});

test('tells the card where the names of the row and of the column are', () => {
  const {shapes, given, cell, at} = matrixOf([...joined, ...crowd('three', 90)]);
  const holds = ({left, right, top, bottom}, x, y) => x > left && x < right && y > top && y < bottom;
  const boxesFor = (pointed, more) => boxesOf(shapes, {...given, ...SIZE, ...STILL, pointed, ...more});
  const [down, across] = [placeOf(shapes, 'one/a.md', STILL).y, placeOf(shapes, 'two/d.md', STILL).x];
  const [row, column] = boxesFor(cell('one/a', 'two/d'));
  // The names pick finds there are those of the groups of both notes.
  assert.ok(holds(row, shapes.x - 14, down) && holds(column, across - 20, shapes.y - 32));
  assert.deepEqual([at(shapes.x - 14, down).title, at(across - 20, shapes.y - 32).title], ['one', 'two']);
  const {start, width} = shapes.groups.find(({name}) => name === 'one');
  assert.deepEqual([row.top, row.bottom], [start, start + width].map(cells => shapes.y + cells * shapes.unit), 'wherever its name is');
  assert.ok(row.right <= shapes.x && column.bottom <= shapes.y);
  // Moved by the user, names stay beside the cells in sight.
  const [moved] = boxesFor(cell('one/a', 'two/d'), {eye: {x: 40, y: -30}});
  assert.ok(Math.abs(moved.top - (row.top - 30)) < 1e-9 && Math.abs(moved.right - (row.right + 40)) < 1e-9);
});

test('holds without notes, without relations and without room', () => {
  for (const by of ['project', 'topic']) {
    const empty = matrixOf([], by);
    assert.equal(empty.at(600, 400), undefined);
    assert.match(empty.shapes.label, /0 notes/);
    const plain = matrixOf(crowd('one', 3), by);
    assert.equal(plain.shapes.links.length, 0);
    assert.ok(!plain.shapes.weights.some(Boolean));
    assert.ok(plain.at(plain.shapes.x + 5, plain.shapes.y + plain.shapes.side - 5).lines.includes('Not joined'));
  }
  const {shapes} = matrixOf(joined, 'project', {width: 60, height: 40});
  assert.ok(shapes.unit > 0 && Number.isFinite(shapes.unit));
  // A link to a note that is not there, or to itself, joins nobody.
  assert.equal(matrixOf([note('a', {links: ['gone', 'a']}), note('b')]).shapes.links.length, 0);
});

test('holds with notes of very many tags', () => {
  const tags = Array.from({length: 150_000}, (_, i) => `t${i}`);
  const {shapes, cell} = matrixOf([note('one/a', {tags}), note('one/b', {tags}), ...crowd('one', 8)]);
  assert.equal(shapes.order.length, 10);
  assert.match(cell('one/a', 'one/b').lines.at(-1), / and 149,994 more$/);
});

test('names each group beside its rows and over its columns when there are too many notes to name them', () => {
  const notes = [...crowd('one', 60), ...crowd('two', 40)];
  const {look, display} = givenFor(notes);
  const grey = [128, 128, 128, 1];
  const parent = new Element();
  const view = createMatrix(parent, {openNote() {}, openGroup() {}});
  view.show(notes, display, {...look, colorOf: () => grey, colors: {ink: grey, line: grey, hud: grey, font: 'monospace'}, vaultPath: '/vault'});
  resize(900, 600);
  play(1000);
  assert.deepEqual(parent.children[0].texts.map(({text}) => text).sort(), ['ONE', 'ONE', 'TWO', 'TWO']);
});

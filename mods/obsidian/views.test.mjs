// node --test views.test.mjs
// What the ten views have in common, what the page gives them, and what each diagram draws.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {controlsOf, Element, frames, graphics, play, resize, shareOf, valuesOf} from './fake-page.mjs';
import {REGIONS} from './anatomy.js';
import {byKind, byProject, byTopic} from './groups.js';
import {choicesFrom, createSwitch, pressKey, putBack, VIEWS} from './views.js';

const [page, script] = await Promise.all(['page.html', 'page.js'].map(file => readFile(new URL(file, import.meta.url), 'utf8')));
const found = (text, pattern) => Array.from(text.matchAll(pattern), ([, value]) => value).sort();
const NAMES = Object.keys(VIEWS);
const SIZE = [900, 600];

const first = valuesOf(controlsOf(page));

test('the page offers each view, the choices of each, and all that its script looks for', () => {
  const [menu] = /<select form="display" name="view"[\s\S]*?<\/select>/.exec(page);
  assert.deepEqual(found(menu, /<option value="(\w+)"/g), [...NAMES].sort());
  const offered = new Set(Object.values(VIEWS).flatMap(({offers}) => offers));
  assert.deepEqual(found(page, /data-choice="(\w+)"/g), [...offered].sort());
  for (const name of offered) assert.match(page, new RegExp(`name="${name}"`));
  const ids = found(page, / id="(\w+)"/g);
  assert.deepEqual(found(script, /\$\('(\w+)'\)/g).filter(id => !ids.includes(id)), []);
});

test('opens on the brain, then on what was chosen the last time', () => {
  assert.equal(choicesFrom(first).layout, 'brain');
  const {tags, group, ...saved} = {...first, view: 'links', dims: '3', by: 'topic', reach: '70', paused: 'on'};
  assert.ok(tags && group);
  const inputs = controlsOf(page);
  putBack(saved, inputs);
  // A box without a value was not checked. A menu without one did not exist then.
  assert.deepEqual(valuesOf(inputs), {...saved, group});
  assert.deepEqual(choicesFrom(valuesOf(inputs)), {layout: 'links', flat: false, by: 'topic', tags: false, orphans: true, reach: 70, scale: 1, strength: 1, motion: false});
});

test('each view reads the choice of groups that it offers', () => {
  const by = Object.fromEntries(NAMES.map(view => [view, choicesFrom({...first, view, tint: 'region', by: 'project', group: 'topic'}).by]));
  const [topic, project] = ['topic', 'project'];
  assert.deepEqual(by, {brain: 'region', force: topic, chord: topic, matrix: topic, arc: topic, sankey: project, projects: project, topics: project, links: project, overview: project});
});

// --- The ten views ---

const note = (path, tags = [], links = []) => ({path: `repos/${path}.md`, links: links.map(link => `repos/${link}.md`), tags, repos: []});
/** Three projects, two of the three links between them, and three tags that two notes have. */
const vault = [
  note('a/decisions/1', ['x'], ['b/rules/3']),
  note('a/decisions/2', ['x', 'y']),
  note('b/rules/3', ['y']),
  note('b/rules/4', [], ['c/8']),
  note('c/5', ['z']),
  note('c/6', ['z'], ['c/7']),
  note('c/7'),
  note('c/8'),
];
const [{path: FIRST}] = vault;

const grey = [200, 100, 50, 1];
const colors = {ink: grey, line: grey, back: grey, far: grey, hud: grey, rest: grey, written: [1, 2, 3, 1], regions: REGIONS.map(() => grey), font: 'monospace'};
function lookFor(notes, {by}, lit, openPath) {
  const projects = byProject(notes);
  const topics = byTopic(notes);
  return {projects, topics, kinds: byKind(projects), coloring: by === 'topic' ? topics : projects, colors, colorOf: () => grey, lit, openPath, vaultPath: '/vault'};
}

/** A view of the vault once it is settled. `values` are those of the form, `lit` the notes that a filter keeps. */
function open(name, values = {}, lit, openPath, size = SIZE) {
  frames.clear();
  const parent = new Element();
  const view = VIEWS[name].create(parent, {openNote() {}, openGroup() {}});
  const choices = choicesFrom({...first, view: name, paused: 'on', ...values});
  const show = notes => view.show(notes, choices, lookFor(notes, choices, lit, openPath));
  show(vault);
  resize(...size);
  play(3000);
  const canvases = parent.children.filter(({draws}) => draws);
  return {view, parent, show, canvases, canvas: canvases[0], card: parent.children.find(({className}) => className === 'card')};
}

/** The rings of a written note. */
const ringsOf = canvases => canvases.flatMap(({strokes}) => strokes.filter(({color}) => String(color).startsWith('rgb(1 2 3 ')));

/** All that the last draw left on these canvases. Points can be drawn in another order. */
const drawingOf = canvases =>
  canvases.map(({discs, images, texts, strokes, fills}) =>
    JSON.stringify({discs: discs.map(disc => JSON.stringify(disc)).sort(), texts, strokes, fills, images: images.map(({image, ...place}) => ({...place, strokes: image.strokes, images: image.images?.map(({x, y, width, share}) => [x, y, width, share])}))}),
  );

test('each name of the menu opens its view, one at a time', () => {
  const says = {brain: /^Brain of 8 notes/, chord: /^8 notes in .* around a circle/, matrix: /^Adjacency matrix of 8 notes/, arc: /^Arc diagram of 8 notes/, sankey: /^Sankey diagram of 8 notes/};
  const parent = new Element();
  const showView = createSwitch(parent, {openNote() {}, openGroup() {}});
  const canvasOf = name => {
    const choices = choicesFrom({...first, view: name});
    showView(vault, choices, lookFor(vault, choices));
    resize(...SIZE);
    assert.match(parent.ariaLabel, says[name] ?? /^Graph of 8 notes/);
    assert.match(parent.ariaLabel, /open the same notes\.$/);
    assert.equal(parent.children.filter(({className}) => className === 'card').length, 1, name);
    return parent.children[0];
  };
  const canvases = NAMES.map(canvasOf);
  assert.equal(new Set(canvases).size, 7);
  // The points of the graph go from a layout to another one.
  assert.equal(canvasOf('projects'), canvasOf('force'));
});

test('moves and zooms by keyboard as with the pointer', () => {
  for (const name of NAMES) {
    for (const dims of VIEWS[name].offers.includes('dims') ? ['2', '3'] : ['2']) {
      const after = act => {
        const {view, canvases, canvas} = open(name, {dims});
        const before = drawingOf(canvases);
        act(view, (...given) => canvas.send(...given));
        play(100);
        const drawing = drawingOf(canvases);
        assert.notDeepEqual(drawing, before, `${name} ${dims}`);
        return drawing;
      };
      for (const shiftKey of [false, true]) {
        const dragged = after((view, send) => {
          send('pointerdown', 3, 3, {shiftKey});
          send('pointermove', 43, 23, {shiftKey});
          send('pointerup', 43, 23, {shiftKey});
        });
        assert.deepEqual(after(view => view.move(40, 20, shiftKey)), dragged, `${name} ${dims} ${shiftKey}`);
      }
      const zoomed = after((view, send) => {
        send('wheel', SIZE[0] / 2, SIZE[1] / 2, {deltaY: -150});
        send('pointerleave', 0, 0);
      });
      assert.deepEqual(after(view => view.zoom(Math.exp(150 * 0.0015))), zoomed, `${name} ${dims}`);
    }
  }
});

test('keeps the note in the middle of a diagram there when the page changes size, and shows it all if it did', () => {
  const SIZES = [[1100, 600], [700, 600], [900, 460], [1100, 800], SIZE];
  for (const name of ['chord', 'matrix', 'arc', 'sankey']) {
    const values = {group: 'project'};
    for (const {path} of vault) {
      const {view, canvas} = open(name, values);
      const placeIn = ([width, height]) => {
        view.pulse([path]);
        play(16);
        const [{x, y}] = ringsOf([canvas])[0].parts;
        return {x: x - width / 2, y: y - height / 2};
      };
      const {x, y} = placeIn(SIZE);
      view.move(-x, -y);
      view.zoom(6);
      for (const size of SIZES) {
        resize(...size);
        const away = placeIn(size);
        assert.ok(Math.hypot(away.x, away.y) < 0.01, `${name} ${path} ${size}: ${away.x} ${away.y}`);
      }
    }
    for (const size of SIZES) {
      const {canvases} = open(name, values);
      resize(...size);
      play(100);
      assert.deepEqual(drawingOf(canvases), drawingOf(open(name, values, undefined, undefined, size).canvases), `${name} ${size}: all of it`);
    }
  }
});

test('right after a zoom or a drag, the card tells what is under the pointer then', () => {
  const crowd = Array.from({length: 160}, (_, i) => note(`p${i % 7}/${['rules', 'decisions', 'feedbacks'][i % 3]}/${i}`, [`t${i % 5}`], i % 4 ? [] : [`p${(i + 1) % 7}/${['rules', 'decisions', 'feedbacks'][(i + 1) % 3]}/${i + 1}`]));
  for (const name of NAMES) {
    for (const dims of VIEWS[name].offers.includes('dims') ? ['2', '3'] : ['2']) {
      const {canvas, card, show} = open(name, {dims});
      show(crowd);
      play(3000);
      const told = () => (card.hidden ? undefined : card.children.map(({children}) => children[0]).join(', '));
      // In the force-directed graph, a drag that starts on a point moves it. With Shift, it moves the view.
      const keys = {shiftKey: name === 'force'};
      const acts = {
        zoom: (x, y, way) => (canvas.send('wheel', x, y, {deltaY: -300 * way}), [x, y]),
        drag(x, y, way) {
          const to = [x + 37 * way, y + 21 * way];
          canvas.send('pointerdown', x, y, keys);
          canvas.send('pointermove', ...to, keys);
          canvas.send('pointerup', ...to, keys);
          return to;
        },
      };
      for (const [act, run] of Object.entries(acts)) {
        let seen = 0;
        for (let x = 60; x < SIZE[0]; x += 60) {
          for (let y = 60; y < SIZE[1]; y += 45) {
            canvas.send('pointermove', x, y);
            // Then undone from there: the view stays where it is.
            let at = [x, y];
            for (const way of [1, -1]) {
              at = run(...at, way);
              const first = told();
              if (first) seen++;
              play(16);
              canvas.send('pointermove', ...at);
              assert.equal(first, told(), `${name} ${dims}, ${act} at ${x} ${y}`);
            }
          }
        }
        assert.ok(seen > 10, `${name} ${dims}, ${act}: ${seen} cards`);
      }
    }
  }
});

test('the right button moves the brain and the graph in 3D, as Shift does', () => {
  for (const name of ['brain', 'force', 'projects']) {
    const drag = more => {
      const {canvases, canvas} = open(name, {dims: '3'});
      canvas.send('pointerdown', 3, 3, more);
      canvas.send('pointermove', 43, 23, more);
      canvas.send('pointerup', 43, 23, more);
      play(100);
      return drawingOf(canvases);
    };
    const [plain, shift, right] = [{}, {shiftKey: true}, {button: 2, buttons: 2}].map(drag);
    assert.deepEqual(right, shift, name);
    assert.notDeepEqual(right, plain, name);
  }
});

test('moves with the arrows, zooms with + and -, and shows it all with 0', () => {
  const told = [];
  const view = Object.fromEntries(['move', 'zoom', 'fit'].map(name => [name, (...given) => told.push([name, ...given])]));
  const keys = [['ArrowLeft', false], ['ArrowUp', true], ['+', true], ['-', false], ['0', false], ['a', false], ['Tab', false]];
  assert.deepEqual(keys.map(([key, shiftKey]) => pressKey(view, {key, shiftKey})), [true, true, true, true, true, false, false]);
  assert.deepEqual(told, [['move', 60, 0, false], ['move', 0, 60, true], ['zoom', 1.25], ['zoom', 0.8], ['fit']]);
});

test('a written note sends out rings around where it is, for a while', () => {
  // Where a note has no place of its own, the rings are around what holds it.
  const holders = {sankey: 'decisions', overview: 'a'};
  for (const name of NAMES) {
    const {view, canvases, canvas, card} = open(name);
    view.pulse([FIRST, 'gone.md']);
    play(160);
    const rings = ringsOf(canvases);
    assert.equal(rings.length, 1, name);
    const [{x, y}] = rings[0].parts;
    canvas.send('pointermove', x, y);
    assert.equal(card.children[0].children[0], holders[name] ?? '1', name);
    canvas.send('pointerleave', 0, 0);
    play(3000);
    assert.deepEqual([ringsOf(canvases).length, frames.size], [0, 0], name);
  }
});

test('shows a link, or a tag, added to a note that is already there', () => {
  const edits = [
    // The Sankey diagram draws no link.
    {what: 'link', more: {links: [FIRST]}, by: 'project', without: 'sankey'},
    {what: 'tag', more: {tags: ['x']}, by: 'topic'},
  ];
  for (const {what, more, by, without} of edits) {
    for (const name of NAMES) {
      const {canvases, show} = open(name, {by, group: by});
      const before = drawingOf(canvases);
      show(vault.map(one => ({...one})));
      play(3000);
      assert.deepEqual(drawingOf(canvases), before, `${name}: nothing changed`);
      show(vault.map(one => (one.path === 'repos/c/8.md' ? {...one, ...more} : one)));
      play(3000);
      assert.equal(JSON.stringify(drawingOf(canvases)) === JSON.stringify(before), name === without, `${name}: a ${what}`);
    }
  }
});

test('leaves nothing behind once removed', t => {
  graphics.works = true;
  t.after(() => (graphics.works = false));
  for (const name of NAMES) {
    const {view, parent, canvases} = open(name);
    view.pulse([FIRST]);
    view.remove();
    const draws = canvases.map(canvas => canvas.draws);
    assert.deepEqual([frames.size, parent.children.length], [0, 0], name);
    resize(700, 500);
    play(100);
    assert.deepEqual(canvases.map(canvas => canvas.draws), draws, name);
    // Browsers only keep a few graphics contexts at once.
    for (const canvas of canvases) assert.equal(Boolean(canvas.isLost), Boolean(canvas.card), name);
  }
});

test('a group tells its numbers in the overview too', () => {
  const {canvas, card} = open('overview');
  const told = canvas.discs.map(({x, y}) => {
    canvas.send('pointermove', x, y);
    return card.children.map(({children}) => children[0]);
  });
  assert.deepEqual(told, [
    ['c', '4 notes', '1 link with b'],
    ['a', '2 notes', '1 link with b'],
    ['b', '2 notes', '1 link with a', '1 link with c'],
  ]);
});

// --- What the diagrams draw ---

const KEPT = new Set([FIRST]);
/** The light of a point is always the same image, larger or smaller. */
const sparksOf = ({images}) => images.filter(({image}) => image.width === 96);
const gradientsOf = ({fills}) => fills.filter(({color}) => color.stops).map(({color}) => shareOf(color));
const writes = ({texts}, ...names) => assert.deepEqual(names.filter(name => !texts.some(({text}) => text === name)), []);
const sharesOf = things => things.map(({share}) => share);

test('arc: links are above the line, shared tags below and fainter, and a filter dims the rest', () => {
  const sheetOf = (...given) => open('arc', ...given).canvas.images[0].image;
  const arcsOf = ({strokes}, isAbove) => strokes.filter(({parts}) => parts.find(({across}) => across).from > 0 === isAbove).map(({color}) => shareOf(color));
  const all = sheetOf();
  const [links, tags] = [arcsOf(all, true), arcsOf(all, false)];
  assert.deepEqual([links.length, tags.length], [3, 3]);
  assert.ok(Math.min(...tags) > 0 && Math.max(...tags) < Math.min(...links) / 2, `${tags} and ${links}`);
  assert.deepEqual([arcsOf(sheetOf({tags: undefined}), true).length, arcsOf(sheetOf({tags: undefined}), false).length], [3, 0]);
  // Only the note that the filter keeps, and its link, stay as they were.
  const kept = sheetOf({}, KEPT);
  assert.deepEqual(arcsOf(kept, true).map(share => share > 0.5).sort(), [false, false, true]);
  assert.deepEqual(sharesOf(sparksOf(kept)).filter(share => share === 1).length, 1);
  assert.equal(sparksOf(kept).length, 8);
  writes(open('arc').canvas, '#X', '#Y', '#Z', 'OTHER NOTES', '2 notes');
});

test('chord: a ribbon joins two groups, and a filter dims the others', () => {
  const draw = lit => open('chord', {group: 'project'}, lit).canvas;
  const [all, kept] = [draw(), draw(KEPT)];
  const [one, other] = gradientsOf(all);
  assert.equal(gradientsOf(all).length, 2);
  assert.ok(one > 0.2 && one === other);
  // What the filter keeps comes last, over the rest.
  const [dimmed, lit, ...more] = gradientsOf(kept);
  assert.ok(dimmed < one / 4 && lit === one && !more.length, `${dimmed} and ${lit}`);
  assert.equal(sharesOf(sparksOf(all)).filter(share => share === 1).length, 8);
  assert.equal(sharesOf(sparksOf(kept)).filter(share => share === 1).length, 1);
  writes(all, 'A', 'B', 'C', '4 notes');
});

test('matrix: a link is lit on both sides of the diagonal, shared tags less, and a filter fades the rest', () => {
  const draw = (values, lit) => open('matrix', {group: 'project', ...values}, lit).canvas;
  /** The cells of shared tags: neither thin as a line, nor as bright as a link. */
  const cellsOf = ({fills}) => fills.filter(({parts: [{width, height}], color}) => width > 5 && height > 5 && shareOf(color) > 0 && shareOf(color) < 1);
  const all = draw();
  const links = sparksOf(all);
  assert.equal(links.length, 6);
  for (let i = 0; i < links.length; i += 2) assert.ok(Math.abs(links[i].x - links[i + 1].y - (links[i + 1].x - links[i].y)) < 1e-6);
  assert.equal(cellsOf(all).length, 6);
  assert.equal(all.images.length, 7, 'the links, over the sheet of shared tags');
  const plain = draw({tags: undefined});
  assert.deepEqual([sparksOf(plain).length, cellsOf(plain).length, plain.images.length], [6, 0, 6]);
  const veils = draw({}, KEPT).images.filter(({mode}) => mode === 'destination-out');
  assert.equal(veils.length, 2, 'once for the rows, once for the columns');
  const alphas = veils[0].image.pixels.filter((_, i) => i % 4 === 3);
  assert.deepEqual([alphas.length, alphas.filter(alpha => !alpha).length], [8, 1]);
  writes(all, 'A', 'B', 'C', '1', '8');
});

test('sankey: a ribbon for each flow, and a filter lights the way of what it keeps', () => {
  const [all, kept] = [open('sankey').canvas, open('sankey', {}, KEPT).canvas];
  const flows = gradientsOf(all);
  assert.equal(flows.length, 8);
  assert.ok(flows.every(share => share > 0.1 && share === flows[0]));
  // All of them, fainter, then the two flows of the note over them.
  const shares = gradientsOf(kept);
  assert.equal(shares.length, 10);
  assert.ok(shares.slice(0, 8).every(share => share < flows[0] / 4) && shares.slice(8).every(share => share === flows[0]), `${shares}`);
  writes(all, 'A', 'B', 'C', 'DECISIONS', 'RULES', '#X', '#Y', '#Z');
});

test('each choice that a diagram offers changes what it draws', () => {
  const changes = {scale: '2', lines: '2', tags: undefined, group: 'project'};
  for (const name of ['chord', 'matrix', 'arc', 'sankey']) {
    const before = drawingOf(open(name).canvases);
    for (const offer of VIEWS[name].offers) assert.notDeepEqual(drawingOf(open(name, {[offer]: changes[offer]}).canvases), before, `${name}: ${offer}`);
  }
});

test('lights what the pointer reaches in each diagram, over the rest', () => {
  /** What is drawn once the first note is pointed at, where its rings would be. */
  const pointedIn = name => {
    const {view, canvas, card} = open(name, {group: 'project'});
    view.pulse([FIRST]);
    play(160);
    const [{x, y}] = ringsOf([canvas])[0].parts;
    play(3000);
    canvas.send('pointermove', x, y);
    assert.equal(card.hidden, false, name);
    play(16);
    return canvas;
  };
  // Its link, its tag and the notes at their ends, over all the rest.
  const arc = pointedIn('arc');
  assert.ok(arc.images[0].share < 0.2);
  assert.equal(arc.strokes.filter(({parts}) => parts.some(({across}) => across)).length, 2);
  assert.equal(sparksOf(arc).length, 3);
  // The notes of its group and of the one it is joined to, and the ribbon between them.
  const chord = pointedIn('chord');
  assert.deepEqual(sharesOf(sparksOf(chord)).map(share => share === 1), [true, true, true, true, false, false, false, false]);
  const [dimmed, lit] = gradientsOf(chord);
  assert.ok(dimmed < lit / 4, `${dimmed} and ${lit}`);
  // Its two flows again, over the eight.
  const flows = gradientsOf(pointedIn('sankey'));
  assert.equal(flows.length, 10);
  assert.ok(Math.max(...flows.slice(0, 8)) < Math.min(...flows.slice(8)) / 4, `${flows}`);
  // A line on each side of its row and of its column.
  const isLine = ({parts: [{width, height}], color}) => (width === 1 || height === 1) && shareOf(color) === 0.5;
  assert.equal(pointedIn('matrix').fills.filter(isLine).length, 4);
});

test('tells the links of a project in the overview once a note is written', () => {
  const {canvas, card, show} = open('overview');
  const told = () => {
    const [{x, y}] = canvas.discs;
    canvas.send('pointermove', x, y);
    return card.children.map(({children}) => children[0]);
  };
  assert.deepEqual(told(), ['c', '4 notes', '1 link with b']);
  show(vault.map(one => (one.path === 'repos/c/5.md' ? {...one, links: [FIRST]} : one)));
  play(3000);
  assert.deepEqual(told(), ['c', '4 notes', '1 link with a', '1 link with b']);
});

test('marks the open note in each view', () => {
  for (const name of NAMES) {
    const [plain, marked] = [undefined, FIRST].map(path => drawingOf(open(name, {}, undefined, path).canvases));
    assert.notDeepEqual(marked, plain, name);
  }
});

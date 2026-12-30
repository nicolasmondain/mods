// node --test graph.test.mjs
// The graph without a browser.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Element, frames, motion, play, resize, shareOf} from './fake-page.mjs';
import {createGraph} from './graph.js';
import {byKind, byProject, byTopic} from './groups.js';

const [WIDTH, HEIGHT] = [900, 600];
const note = (path, tags = []) => ({path, links: [], tags, repos: []});

function start() {
  frames.clear();
  const parent = new Element();
  const opened = [];
  const open = what => opened.push(what);
  const graph = createGraph(parent, {openNote: open, openGroup: open});
  resize(WIDTH, HEIGHT);
  const [canvas, over] = parent.children;
  const ids = [];
  const colorOf = id => {
    if (!ids.includes(id)) ids.push(id);
    return [ids.indexOf(id), 0, 0, 1];
  };
  const black = [0, 0, 0, 1];
  const colors = {ink: black, line: black, back: black, written: black, font: 'sans-serif'};
  return {
    graph,
    parent,
    canvas,
    opened,
    /** The names written by the last draw, and the room each one takes. */
    names: () =>
      over.texts.map(({text, color, x, y, align}) => {
        const wide = text.length * 6;
        const left = align === 'center' ? x - wide / 2 : x;
        return {text, color, left, right: left + wide, top: y - 8, bottom: y + 8};
      }),
    /** @param {{vaultPath?: string, lit?: Set<string>}} more `lit` holds the paths that a filter keeps. */
    show(notes, display = {}, more = {}) {
      const projects = byProject(notes);
      const groupings = {projects, topics: byTopic(notes), kinds: byKind(projects)};
      const coloring = display.by === 'topic' ? groupings.topics : groupings.projects;
      const choices = {flat: true, layout: 'projects', by: 'project', tags: true, orphans: true, reach: 30, scale: 1, strength: 1, ...display};
      graph.show(notes, choices, {...groupings, coloring, colors, colorOf, vaultPath: '/vault', ...more});
    },
    send: (type, event) => canvas.listeners[type]({preventDefault() {}, pointerId: 1, button: 0, buttons: 0, ...event}),
  };
}

test('gives the points the colors of the choice, back and forth', () => {
  const {canvas, show} = start();
  const notes = [note('a/1.md', ['x']), note('a/2.md', ['x', 'y']), note('b/3.md', ['x']), note('b/4.md')];
  const colors = () => new Set(canvas.discs.map(({color}) => color)).size;
  for (const layout of ['projects', 'topics']) {
    show(notes, {layout});
    play(700);
    assert.equal(colors(), 2);
    show(notes, {layout, by: 'topic'});
    play(32);
    assert.equal(colors(), 3);
    show(notes, {layout});
    play(32);
    assert.equal(colors(), 2);
  }
});

test('draws once for each frame, even resized during a movement, and not at all at rest', () => {
  const {graph, canvas, show} = start();
  show([note('a/1.md'), note('b/2.md')]);
  play(700);
  graph.pulse(['a/1.md']);
  for (let i = 0; i < 10; i++) resize(WIDTH + i, HEIGHT);
  const {draws} = canvas;
  play(16);
  assert.equal(canvas.draws, draws + 1);
  play(5000);
  const atRest = canvas.draws;
  play(160);
  assert.equal(canvas.draws, atRest);
});

test('goes to 3D in full, even when something happens on the way', () => {
  const notes = [note('a/1.md'), note('a/2.md'), note('b/3.md'), note('c/4.md')];
  const drawn = isResized => {
    const {canvas, show} = start();
    show(notes);
    play(700);
    show(notes, {flat: false});
    play(32);
    if (isResized) resize(WIDTH, HEIGHT);
    play(1000);
    return canvas.discs.map(({x, y}) => [Math.round(x), Math.round(y)]);
  };
  assert.deepEqual(drawn(true), drawn(false));
});

test('shows the whole of another vault, wherever the view was', () => {
  const {canvas, show, send} = start();
  show([note('a/1.md'), note('b/2.md'), note('c/3.md')]);
  play(700);
  for (let i = 0; i < 20; i++) send('wheel', {deltaY: -200, offsetX: 5, offsetY: 5});
  play(32);
  show([note('d/1.md'), note('e/2.md'), note('f/3.md')], {}, {vaultPath: '/other'});
  play(700);
  assert.equal(canvas.discs.length, 3);
  for (const {x, y} of canvas.discs) assert.ok(x > 0 && x < WIDTH && y > 0 && y < HEIGHT, `${x} ${y}`);
});

test('changes the cursor back once the note under the pointer is gone', () => {
  const {canvas, show, send} = start();
  const notes = [note('a/1.md'), note('b/2.md')];
  show(notes);
  play(700);
  const [{x, y}] = canvas.discs;
  send('pointermove', {offsetX: x, offsetY: y});
  assert.equal(canvas.style.cursor, 'pointer');
  show(notes.slice(1));
  play(700);
  assert.equal(canvas.style.cursor, 'grab');
});

test('dims what a filter leaves out, but not the tags of the notes it keeps', () => {
  const {canvas, show} = start();
  const notes = [note('a/1.md', ['x']), note('b/2.md', ['y'])];
  const dimmed = () => canvas.discs.filter(({color}) => Number(/([\d.]+)\)$/.exec(color)[1]) < 0.5).length;
  show(notes, {layout: 'links'});
  play(700);
  assert.deepEqual([canvas.discs.length, dimmed()], [4, 0]);
  show(notes, {layout: 'links'}, {lit: new Set(['a/1.md'])});
  play(32);
  assert.deepEqual([canvas.discs.length, dimmed()], [4, 2]);
});

test('opens what is clicked, not what the view is dragged by', () => {
  const {canvas, show, send, opened} = start();
  const notes = [note('a/1.md'), note('b/2.md')];
  const first = () => ({offsetX: canvas.discs[0].x, offsetY: canvas.discs[0].y});
  show(notes);
  play(700);
  send('pointerdown', first());
  send('pointerup', first());
  assert.deepEqual(opened, ['a/1.md']);
  // During a drag, the note stays under the pointer.
  const from = first();
  const to = {offsetX: from.offsetX + 50, offsetY: from.offsetY};
  send('pointerdown', from);
  send('pointermove', to);
  send('pointerup', to);
  assert.deepEqual(opened, ['a/1.md']);
  show(notes, {layout: 'overview'});
  play(700);
  send('pointerdown', first());
  send('pointerup', first());
  assert.deepEqual(opened, ['a/1.md', 'a/']);
});

test('leaves the view where the user put it when a note is written', () => {
  const {canvas, show, send} = start();
  const notes = [note('a/1.md'), note('b/2.md')];
  show(notes);
  play(700);
  send('wheel', {deltaY: -300, offsetX: 100, offsetY: 100});
  play(32);
  const [, before] = canvas.discs;
  show([...notes, note('c/3.md')]);
  play(700);
  const [, after] = canvas.discs;
  assert.deepEqual([after.x, after.y], [before.x, before.y]);
});

const FORCE = {layout: 'force'};
/** Three subjects, two notes about nothing, and a project of its own for the note that tests look at: it has the first color. */
const subjects = [
  {...note('mine/0.md', ['t0']), links: ['a/3.md']},
  ...Array.from({length: 24}, (_, i) => note(`a/${i}.md`, [`t${i % 3}`])),
  note('alone/1.md'),
  note('alone/2.md'),
];
const colored = (canvas, i) => canvas.discs.find(({color}) => color.startsWith(`rgb(${i} `));
const on = ({x, y}) => ({offsetX: x, offsetY: y});
const away = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const isIn = (width, height) => ({x, y}) => x > 0 && x < width && y > 0 && y < height;

test('force: spreads from the middle, settles in about two seconds, then asks for no frame', () => {
  const {canvas, show} = start();
  const reach = () => Math.max(...canvas.discs.map(disc => away(disc, {x: WIDTH / 2, y: HEIGHT / 2})));
  show(subjects, FORCE);
  play(16);
  assert.ok(reach() < 60, `${reach()}`);
  play(2100);
  assert.ok(reach() > 200, `${reach()}`);
  assert.equal(frames.size, 0);
});

test('force: keeps every point in sight while it settles, those without links too', () => {
  for (const flat of [true, false])
    for (const [width, height] of [[WIDTH, HEIGHT], [320, 700]]) {
      const {canvas, show} = start();
      resize(width, height);
      show(subjects, {...FORCE, flat});
      for (let i = 0; i < 22; i++) {
        play(100);
        assert.equal(canvas.discs.length, 30);
        assert.ok(canvas.discs.every(isIn(width, height)), `${flat} ${width}`);
      }
      // Those without links don't make the others tiny.
      const joined = canvas.discs.filter(({color}) => /^rgb\([01] /.test(color));
      const [across, along] = ['x', 'y'].map(axis => Math.max(...joined.map(disc => disc[axis])) - Math.min(...joined.map(disc => disc[axis])));
      assert.ok(Math.max(across / width, along / height) > 0.4, `${across} ${along}`);
    }
});

test('force: follows the points until the user moves the view', () => {
  const {canvas, show, send, graph} = start();
  show(subjects, FORCE);
  play(800);
  send('wheel', {deltaY: -2000, offsetX: WIDTH / 2, offsetY: HEIGHT / 2});
  play(2000);
  assert.ok(!canvas.discs.every(isIn(WIDTH, HEIGHT)));
  graph.fit();
  play(700);
  assert.ok(canvas.discs.every(isIn(WIDTH, HEIGHT)));
});

test('force: a dragged point stays under the pointer, then goes back to those it is joined to', () => {
  for (const flat of [true, false]) {
    const {canvas, show, send, opened} = start();
    show(subjects, {...FORCE, flat});
    play(2100);
    const grip = colored(canvas, 0);
    send('pointerdown', on(grip));
    let to;
    for (let i = 1; i <= 20; i++) {
      to = {x: grip.x + i * 8, y: grip.y - i * 5};
      send('pointermove', on(to));
      play(16);
      assert.ok(away(colored(canvas, 0), to) < 0.01, `${flat} ${i}`);
    }
    // Held still, it lets the others settle.
    play(2000);
    assert.equal(frames.size, 0);
    assert.ok(away(colored(canvas, 0), to) < 0.01);
    send('pointerup', on(to));
    play(2000);
    assert.equal(frames.size, 0);
    assert.ok(away(colored(canvas, 0), to) > 30, `${flat} ${away(colored(canvas, 0), to)}`);
    assert.deepEqual(opened, []);
  }
});

test('force: a drag from the background moves the view, or turns it in 3D', () => {
  for (const [display, more, isMove] of [[{flat: true}, {}, true], [{flat: false}, {}, false], [{flat: true}, {shiftKey: true}, true]]) {
    const {canvas, show, send} = start();
    show(subjects, {...FORCE, ...display});
    play(2100);
    // With Shift, from a point too.
    const from = more.shiftKey ? colored(canvas, 0) : {x: 3, y: 3};
    const before = canvas.discs;
    send('pointerdown', {...on(from), ...more});
    send('pointermove', {...on({x: from.x + 40, y: from.y + 30}), ...more});
    play(16);
    assert.equal(frames.size, 0);
    const isMoved = canvas.discs.every(({x, y}, i) => Math.abs(x - before[i].x - 40) < 0.01 && Math.abs(y - before[i].y - 30) < 0.01);
    assert.equal(isMoved, isMove, JSON.stringify([display, more]));
    // When the view turns, what is in its middle stays there.
    const [now, was] = [canvas.discs, before].map(discs => ['x', 'y'].map(axis => discs.reduce((sum, disc) => sum + disc[axis], 0) / discs.length));
    assert.equal(Math.hypot(now[0] - was[0], now[1] - was[1]) > 25, isMove, JSON.stringify([display, more, now, was]));
  }
});

test('force: a press without a move opens the note, or filters by the tag, even while points move', () => {
  const {canvas, show, send, opened} = start();
  show(subjects, FORCE);
  play(300);
  for (const color of [0, 3]) {
    const {x, y} = colored(canvas, color);
    send('pointerdown', on({x, y}));
    play(160);
    send('pointermove', on({x: x + 2, y}));
    send('pointerup', on({x: x + 2, y}));
  }
  assert.deepEqual(opened, ['mine/0.md', '#t0']);
});

test('force: leaves the points where they were when a note is written, and the held one in the hand', () => {
  const {canvas, show, send} = start();
  show(subjects, FORCE);
  play(2100);
  const before = canvas.discs;
  const more = [note('a/new.md', ['t0']), ...subjects];
  show(more, FORCE);
  play(2100);
  // The new one is drawn first.
  const moved = Math.max(...before.map((disc, i) => away(disc, canvas.discs[i + 1])));
  assert.ok(moved < 60, `${moved}`);

  const {x, y} = colored(canvas, 0);
  send('pointerdown', on({x, y}));
  send('pointermove', on({x: x + 50, y}));
  play(16);
  show([note('a/newer.md', ['t2']), ...more], FORCE);
  play(16);
  send('pointermove', on({x: x + 90, y}));
  play(16);
  assert.ok(away(colored(canvas, 0), {x: x + 90, y}) < 0.01);
  // Then it is removed: the rest of the drag moves nothing.
  show(more.filter(({path}) => path !== 'mine/0.md'), FORCE);
  play(2100);
  assert.equal(colored(canvas, 0), undefined);
  const places = () => canvas.discs.map(({x, y}) => `${x.toFixed(1)} ${y.toFixed(1)}`).sort();
  const after = places();
  send('pointermove', on({x: x + 120, y}));
  play(16);
  assert.deepEqual(places(), after);
  send('pointerup', on({x: x + 120, y}));
  play(16);
  assert.equal(frames.size, 0);
});

test('force: goes on from where points are when a choice changes what pulls them, and rests for the others', () => {
  const {canvas, show} = start();
  show(subjects, FORCE);
  play(2100);
  for (const change of [{scale: 2}, {strength: 0.5}, {by: 'topic'}, {}]) {
    show(subjects, {...FORCE, ...change});
    play(16);
    assert.equal(frames.size, 0, JSON.stringify(change));
  }
  const before = canvas.discs;
  show(subjects, {...FORCE, reach: 80});
  play(16);
  const jump = Math.max(...before.map((disc, i) => away(disc, canvas.discs[i])));
  assert.ok(jump < 20, `${jump}`);
  play(2100);
  assert.equal(frames.size, 0);
  assert.ok(before.some((disc, i) => away(disc, canvas.discs[i]) > 5));
});

test('force: is placed at once when the system asks for less motion', t => {
  t.after(() => (motion.matches = false));
  const places = ({discs}) => discs.map(({x, y}) => [Math.round(x), Math.round(y)]);
  const moving = start();
  moving.show(subjects, FORCE);
  play(2100);
  motion.matches = true;
  const {canvas, show, send} = start();
  show(subjects, FORCE);
  play(16);
  assert.equal(frames.size, 0);
  assert.deepEqual(places(canvas), places(moving.canvas));
  // Only the dragged point moves, until it is released.
  const before = canvas.discs;
  const {x, y} = colored(canvas, 0);
  send('pointerdown', on({x, y}));
  send('pointermove', on({x: x + 80, y}));
  play(16);
  assert.equal(frames.size, 0);
  assert.equal(before.filter((disc, i) => away(disc, canvas.discs[i]) > 0.01).length, 1);
  send('pointerup', on({x: x + 80, y}));
  play(16);
  assert.equal(frames.size, 0);
  assert.ok(away(colored(canvas, 0), {x: x + 80, y}) > 10);
});

test('force: comes back from a graph without any point', () => {
  const {canvas, show} = start();
  const loose = [note('a/1.md'), note('b/2.md')];
  show(loose, {...FORCE, orphans: false});
  play(700);
  assert.equal(canvas.discs.length, 0);
  show(loose, FORCE);
  play(2100);
  assert.equal(canvas.discs.filter(isIn(WIDTH, HEIGHT)).length, 2);
  // A single one is in the middle, no larger than usual.
  show(loose.slice(1), FORCE);
  play(2100);
  const [{x, y, radius}] = canvas.discs;
  assert.deepEqual([Math.round(x), Math.round(y)], [WIDTH / 2, HEIGHT / 2]);
  assert.ok(radius < 20, `${radius}`);
});

test('force: goes on as lively when a note is written while it spreads', () => {
  const {show} = start();
  show(subjects, FORCE);
  play(200);
  show([note('a/new.md', ['t0']), ...subjects], FORCE);
  play(1400);
  assert.equal(frames.size, 1);
  play(700);
  assert.equal(frames.size, 0);
});

test('force: gets its depth when it goes from 2D to 3D', () => {
  const settled = choices => {
    const {canvas, show} = start();
    for (const flat of choices) {
      show(subjects, {...FORCE, flat});
      play(2200);
    }
    return canvas.discs.map(({x, y}) => `${Math.round(x)} ${Math.round(y)}`).sort();
  };
  assert.deepEqual(settled([true, false]), settled([false]));
});

test('force: fills the view as evenly when tags come and go as from nothing', () => {
  const notes = Array.from({length: 200}, (_, i) => note(`a/${i}.md`, [`t${i % 4}`, 'all']));
  /** The share of the radius that holds half of the points. */
  const evenness = choices => {
    const {canvas, show} = start();
    for (const tags of choices) {
      show(notes, {...FORCE, tags});
      play(2200);
    }
    const lengths = canvas.discs.map(disc => away(disc, {x: WIDTH / 2, y: HEIGHT / 2})).sort((a, b) => a - b);
    return lengths[lengths.length >> 1] / lengths.at(-1);
  };
  for (const tags of [true, false]) {
    const [after, whole] = [evenness([!tags, tags]), evenness([tags])];
    assert.ok(Math.abs(after - whole) < 0.04, `${tags} ${after} and ${whole}`);
  }
});

test('force: names each project beside its notes', () => {
  const {canvas, show, names} = start();
  show([...subjects, note('far/1.md', ['t0']), note('far/2.md', ['t1'])], FORCE);
  play(2100);
  for (const [i, project] of ['MINE', 'A', 'ALONE', 'FAR'].entries()) {
    const {left, right, top, bottom} = names().find(({text}) => text === project);
    const own = canvas.discs.filter(({color}) => color.startsWith(`rgb(${i} `));
    const gap = Math.min(...own.map(disc => away(disc, {x: (left + right) / 2, y: (top + bottom) / 2})));
    // At this zoom, two points are about 57 pixels apart.
    assert.ok(gap < 80, `${project} ${gap}`);
  }
});

test('force: writes names once the points have spread', () => {
  const {show, names} = start();
  show(subjects, FORCE);
  play(80);
  assert.deepEqual(names(), []);
  play(320);
  assert.ok(names().length > 3);
  assert.ok(names().every(({color}) => color.endsWith('/ 1)')), JSON.stringify(names()));
});

test('force: from close, the name of a note hides no other point', () => {
  const notes = Array.from({length: 120}, (_, i) => note(`a/n${i}.md`, [`t${i % 3}`]));
  for (const flat of [true, false]) {
    const {canvas, show, send, names} = start();
    show(notes, {...FORCE, flat});
    play(2100);
    let named = 0;
    for (let i = 0; i < 10; i++) {
      // Around a tag: its notes are there.
      send('wheel', {deltaY: -120, ...on(colored(canvas, 1))});
      // The notes of the tag under the pointer would be named too.
      send('pointerleave');
      play(16);
      // The 30 most joined points are named whatever is under: the three tags, then the first notes.
      const own = names().filter(({text}) => Number(text.slice(1)) >= 27);
      named += own.length;
      // The heart of each point stays in sight.
      const hidden = own.filter(({left, right, top, bottom}) => canvas.discs.some(({x, y, radius}) => x + radius / 2 > left && x - radius / 2 < right && y + radius / 2 > top && y - radius / 2 < bottom));
      assert.deepEqual(hidden.map(({text}) => text), [], `${flat} ${i}`);
    }
    assert.ok(named, `${flat}`);
  }
});

test('force: a point caught while the graph still spreads stays under the pointer', () => {
  for (const flat of [true, false]) {
    const {canvas, show, send} = start();
    show(subjects, {...FORCE, flat});
    play(200);
    const grip = colored(canvas, 0);
    send('pointerdown', on(grip));
    for (let i = 1; i <= 10; i++) {
      const to = {x: grip.x + i * 8, y: grip.y - i * 5};
      send('pointermove', on(to));
      play(16);
      assert.ok(away(colored(canvas, 0), to) < 0.01, `${flat} ${i} ${away(colored(canvas, 0), to)}`);
    }
  }
});

test('force: dims the names of the projects that have nothing to do with the note under the pointer', () => {
  const {canvas, show, send, names} = start();
  show(subjects, FORCE);
  play(2100);
  const shares = () => ['MINE', 'A', 'ALONE'].map(name => Number(/([\d.]+)\)$/.exec(names().find(({text}) => text === name).color)[1]));
  assert.deepEqual(shares(), [1, 1, 1]);
  send('pointermove', on(colored(canvas, 0)));
  play(16);
  assert.deepEqual(shares(), [1, 1, 0.5]);
});

test('force: stops while it is out of sight, then goes on', () => {
  const {canvas, show} = start();
  show(subjects, FORCE);
  play(300);
  resize(0, 0);
  play(16);
  assert.equal(frames.size, 0);
  resize(WIDTH, HEIGHT);
  assert.equal(frames.size, 1);
  play(2100);
  assert.equal(frames.size, 0);
  assert.ok(canvas.discs.every(isIn(WIDTH, HEIGHT)));
});

test('force: a filter dims the rest and moves nothing', () => {
  const {canvas, show} = start();
  show(subjects, FORCE);
  play(2100);
  show(subjects, FORCE, {lit: new Set(['mine/0.md'])});
  play(16);
  assert.equal(frames.size, 0);
  // The note and its tag.
  assert.equal(canvas.discs.filter(({color}) => Number(/([\d.]+)\)$/.exec(color)[1]) > 0.5).length, 2);
});

test('writes names that never cover each other nor are cut, in each layout', () => {
  const isApart = (a, b) => a.left >= b.right || a.right <= b.left || a.top >= b.bottom || a.bottom <= b.top;
  // At the edges, with names longer than the margin.
  const notes = [...subjects, ...Array.from({length: 6}, (_, i) => note(`a project with a long name ${i}/1.md`))];
  for (const layout of ['projects', 'topics', 'links', 'overview', 'force'])
    for (const flat of [true, false])
      for (const width of [WIDTH, 400]) {
        const {canvas, show, send, names} = start();
        resize(width, HEIGHT);
        show(notes, {layout, flat});
        play(2100);
        for (const state of ['whole', 'pointed', 'zoomed']) {
          if (state === 'pointed') send('pointermove', on(colored(canvas, 0)));
          if (state === 'zoomed') send('wheel', {deltaY: -700, offsetX: width / 3, offsetY: HEIGHT / 3});
          play(16);
          const told = `${layout} ${flat} ${width} ${state} ${JSON.stringify(names())}`;
          assert.ok(state === 'zoomed' || names().length, told);
          assert.ok(names().every((name, i) => names().slice(i + 1).every(other => isApart(name, other))), told);
          assert.ok(names().every(({left, right, top, bottom}) => left >= 0 && right <= width && top >= 0 && bottom <= HEIGHT), told);
          // Two notes can have the same name, not two tags.
          const tags = names().filter(({text}) => text.startsWith('#')).map(({text}) => text);
          assert.equal(new Set(tags).size, tags.length, told);
          // The largest project, and the note under the pointer.
          if (layout === 'force' && state !== 'zoomed') assert.ok(names().some(({text}) => text === (state === 'pointed' ? '0' : 'A')), told);
        }
      }
});

test('writes names beside their points when there is no room above or below', () => {
  const {canvas, show, names} = start();
  show(Array.from({length: 40}, (_, i) => note(`a/a note with a long name ${i}.md`, [`t${i % 3}`])), FORCE);
  play(2100);
  const isBeside = ({left, right, top, bottom}) =>
    canvas.discs.some(({x, y, radius}) => Math.abs((top + bottom) / 2 - y) < 0.01 && (Math.abs(left - x - radius - 8) < 0.01 || Math.abs(x - radius - 8 - right) < 0.01));
  assert.ok(names().some(isBeside), JSON.stringify(names()));
});

test('moves a name aside near an edge rather than leaving it out', () => {
  const {show, names} = start();
  resize(260, HEIGHT);
  show([note('a project with a long name/1.md'), note('another one with a long name/2.md')]);
  play(700);
  const long = names().filter(({text}) => text.includes('LONG NAME'));
  assert.equal(long.length, 2, JSON.stringify(names()));
  assert.ok(long.every(({left, right}) => left >= 0 && right <= 260), JSON.stringify(long));
});

test('tells what is under the pointer with its numbers, in each layout', () => {
  const {parent, canvas, show, send} = start();
  const [, , card] = parent.children;
  const told = () => (card.hidden ? undefined : card.children.map(({children}) => children[0]));
  show(subjects, FORCE);
  play(2100);
  assert.equal(told(), undefined);
  send('pointermove', on(colored(canvas, 0)));
  assert.deepEqual(told(), ['0', 'mine', '1 link', '#t0']);
  send('pointermove', on({x: 2, y: 2}));
  assert.equal(told(), undefined);
  send('pointermove', on(colored(canvas, 3)));
  assert.deepEqual(told(), ['#t0', '9 notes']);
  // The folder it is in, inside its project.
  show([note('a/rules/1.md', ['x']), note('a/2.md'), note('a/3.md')], FORCE);
  play(2100);
  send('pointermove', on(canvas.discs[0]));
  assert.deepEqual(told(), ['1', 'a, rules', '0 links', '#x']);
  show(subjects, {layout: 'overview'});
  play(700);
  assert.equal(told(), undefined);
  send('pointermove', on(colored(canvas, 1)));
  assert.deepEqual(told(), ['a', '24 notes', '1 link with mine']);
});

test('force: takes the closest of the points that the pointer touches', () => {
  const {parent, canvas, show, send} = start();
  const notes = Array.from({length: 300}, (_, i) => note(`a/${i}.md`, [`t${i % 2}`]));
  resize(360, 240);
  show(notes, FORCE);
  play(2100);
  const [, , card] = parent.children;
  // Notes are drawn first, in their order.
  const wrong = canvas.discs.slice(0, notes.length).filter((disc, i) => {
    send('pointermove', on(disc));
    return card.children[0].children[0] !== `${i}`;
  });
  assert.equal(wrong.length, 0);
});

test('keeps the card off the pointer, also while a point is dragged', () => {
  const {parent, canvas, show, send} = start();
  const [, , card] = parent.children;
  Object.assign(card, {offsetWidth: 200, offsetHeight: 80});
  const isUnder = ({offsetX: x, offsetY: y}) => {
    const [top, , , left] = card.style.inset.split(' ').map(parseFloat);
    return x > left && x < left + 200 && y > top && y < top + 80;
  };
  show(subjects, FORCE);
  play(2100);
  const from = on(colored(canvas, 0));
  send('pointermove', from);
  assert.equal(card.style.inset, `${HEIGHT - 94}px auto auto ${WIDTH - 214}px`, 'in its usual corner when it can');
  send('pointerdown', from);
  for (const corner of [on({x: WIDTH - 60, y: HEIGHT - 50}), on({x: 60, y: HEIGHT - 50}), on({x: 60, y: 50})]) {
    send('pointermove', corner);
    assert.equal(card.hidden, false);
    assert.ok(!isUnder(corner), card.style.inset);
  }
});

test('goes on from the overview to the notes of any project, also one that another cites by its repository', () => {
  const notes = [note('a/1.md'), note('a/2.md'), {...note('b/3.md'), repos: ['a']}, note('b/4.md')];
  for (const i of [0, 1]) {
    const {canvas, show, send} = start();
    show(notes, {layout: 'overview'});
    play(700);
    send('pointermove', on(canvas.discs[i]));
    show(notes);
    play(700);
    assert.equal(canvas.discs.length, notes.length);
    assert.ok(canvas.discs.every(({color}) => shareOf(color) === 1), JSON.stringify(canvas.discs));
  }
});

test('says how many notes there are, in words', () => {
  const {parent, show} = start();
  show([note('a/1.md')]);
  assert.match(parent.ariaLabel, /^Graph of 1 note in 2D: 1 point and 0 lines\./);
});

test('tells what is under the pointer after a zoom, without waiting for it to move', () => {
  const {canvas, parent, show, send} = start();
  show([note('a/1.md'), note('b/2.md')]);
  play(700);
  const [{x, y, radius}] = canvas.discs;
  const card = parent.children[2];
  const beside = {offsetX: x + radius + 2, offsetY: y};
  send('pointermove', beside);
  assert.equal(card.hidden, false);
  send('wheel', {deltaY: -1000, ...beside});
  assert.equal(card.hidden, true);
});

test('opens nothing on the notes left over: no filter keeps them alone', () => {
  const {canvas, show, send, opened} = start();
  show([note('a/1.md'), note('a/2.md'), note('b.md')], {layout: 'overview'});
  play(700);
  const [group, rest] = canvas.discs.map(({x, y}) => ({offsetX: x, offsetY: y}));
  const press = at => {
    for (const type of ['pointermove', 'pointerdown', 'pointerup']) send(type, at);
    return canvas.style.cursor;
  };
  assert.deepEqual([press(group), press(rest)], ['pointer', 'grab']);
  assert.deepEqual(opened, ['a/']);
});

test('shows everything in each layout, flat or not, whatever the size of the view', () => {
  const notes = [...Array.from({length: 60}, (_, i) => note(`large/${i}.md`, [`t${i % 5}`])), ...['b', 'c', 'd', 'e'].map(name => note(`${name}/1.md`, ['t0']))];
  for (const layout of ['projects', 'topics', 'links', 'overview'])
    for (const flat of [true, false])
      for (const [width, height] of [[WIDTH, HEIGHT], [400, 800]]) {
        const {canvas, parent, show} = start();
        resize(width, height);
        show(notes, {layout, flat});
        play(700);
        const told = `${layout} ${flat} ${width}`;
        assert.ok(canvas.discs.every(isIn(width, height)), told);
        // The circles of the groups too.
        const circles = parent.children[1].strokes.filter(({parts: [{radius}]}) => radius);
        assert.equal(circles.length, layout === 'overview' ? 0 : 5, told);
        for (const {parts: [{x, y, radius}]} of circles) assert.ok(flat ? x - radius >= 0 && x + radius <= width && y - radius >= 0 && y + radius <= height : isIn(width, height)({x, y}), told);
      }
});

test('fills the view with a small vault, and names each of its notes', () => {
  for (const number of [1, 5, 12]) {
    const notes = Array.from({length: number}, (_, i) => note(`${['a', 'b', 'c'][number > 5 ? i % 3 : 0]}/n${i}.md`, [`t${i % 2}`]));
    for (const layout of ['projects', 'topics']) {
      const {canvas, show, names} = start();
      show(notes, {layout});
      play(700);
      const written = names().map(({text}) => text);
      assert.deepEqual(notes.filter((_, i) => !written.includes(`n${i}`)), [], `${number} ${layout}`);
      const [across, down] = ['x', 'y'].map(axis => Math.max(...canvas.discs.map(disc => disc[axis] + disc.radius)) - Math.min(...canvas.discs.map(disc => disc[axis] - disc.radius)));
      if (number > 1) assert.ok(Math.max(across / WIDTH, down / HEIGHT) > 0.35, `${number} ${layout}: ${across} by ${down}`);
      assert.ok(canvas.discs.every(({radius}) => radius < 50), `${number} ${layout}: ${canvas.discs[0].radius}`);
    }
  }
});

test('draws each line from a point to another one, as strong as asked, and dims those that a filter leaves out', () => {
  const notes = [{...note('a/1.md', ['x']), links: ['b/2.md']}, note('b/2.md', ['x']), {...note('b/3.md'), links: ['b/4.md']}, note('b/4.md')];
  for (const layout of ['links', 'force'])
    for (const flat of [true, false]) {
      const {canvas, graph, show} = start();
      const sharesWith = (display, more) => {
        show(notes, {layout, flat, ...display}, more);
        play(2200);
        return canvas.strokes.map(({color}) => shareOf(color));
      };
      const isOnPoints = ({parts}) => parts.every(end => canvas.discs.some(disc => away(disc, end) < 0.01));
      const told = `${layout} ${flat}`;
      const usual = sharesWith({});
      assert.ok(usual.length === 4 && usual.every(share => share > 0), `${told} ${usual}`);
      assert.ok(canvas.strokes.every(isOnPoints), told);
      graph.move(40, 20);
      play(16);
      assert.ok(canvas.strokes.every(isOnPoints), `${told} once moved`);
      assert.deepEqual(sharesWith({strength: 0}), [0, 0, 0, 0], told);
      // The link of the note that is kept, and its tag. Not the other note of that tag.
      const kept = sharesWith({}, {lit: new Set(['a/1.md'])});
      assert.deepEqual(kept.map((share, i) => share === usual[i]), [true, true, false, false], told);
    }
});

test('marks the open note where it is', () => {
  const {canvas, parent, show} = start();
  show([note('a/1.md'), note('b/2.md')], {}, {openPath: 'b/2.md'});
  play(700);
  const marks = parent.children[1].strokes.filter(({width}) => width === 2);
  assert.equal(marks.length, 1);
  const [mark] = marks[0].parts;
  assert.ok(away(canvas.discs[1], mark) < 0.01 && mark.radius > canvas.discs[1].radius);
});

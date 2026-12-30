// node --test brain.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Element, frames, graphics, motion, play, resize, shareOf} from './fake-page.mjs';
import {brainOf, DUST, REGIONS, regionOf, wayAt} from './anatomy.js';
import {createBrain} from './brain.js';
import {byKind, byProject, byTopic} from './groups.js';

const note = (path, tags = [], links = []) => ({path, links, tags, repos: []});
const regionNamed = value => REGIONS[regionOf(value)].name;

test('puts each note in the region of what it is', () => {
  assert.equal(regionNamed(note('repos/one/decisions/a.md')), 'Frontal');
  assert.equal(regionNamed(note('repos/one/rules/a.md', ['decision'])), 'Parietal');
  assert.equal(regionNamed(note('repos/one/feedbacks/2026-01-02-a.md')), 'Temporal');
  assert.equal(regionNamed(note('People/Somebody.md')), 'Temporal');
  assert.equal(regionNamed(note('repos/one/architecture.md')), 'Occipital');
  assert.equal(regionNamed(note('2026-01-02.md')), 'Cerebellum');
  assert.equal(regionNamed(note('a.md', ['person'])), 'Temporal');
  assert.equal(regionNamed(note('Projects/README.md')), 'Brain stem');
  assert.equal(regionNamed(note('a.md')), 'Parietal');
});

test('keeps a note inside its region, always at the same place', () => {
  const notes = Array.from({length: 300}, (_, i) => note(`repos/${i % 9 ? 'large' : 'small'}/${['decisions', 'rules', 'feedbacks'][i % 3]}/${i}.md`));
  const {points} = brainOf(notes, byProject(notes));
  for (const {place, region} of points) {
    const {middle, reach} = REGIONS[region];
    const away = [Math.abs(place.x), place.y, place.z].map((value, axis) => (value / 100 - middle[axis]) / reach[axis]);
    assert.ok(Math.hypot(...away) <= 1.001);
  }
  assert.deepEqual(
    brainOf(notes, byProject(notes)).points.map(({place}) => place),
    points.map(({place}) => place),
  );
  // One more note: the others hardly move.
  const more = [...notes, note('repos/large/rules/new.md')];
  const after = brainOf(more, byProject(more)).points;
  for (const [i, {place}] of points.entries()) assert.ok(Math.hypot(place.x - after[i].place.x, place.y - after[i].place.y, place.z - after[i].place.z) < 1);
});

test('joins linked notes once, and strings together those that share a tag', () => {
  const notes = [note('a.md', ['rare', 'common'], ['b.md']), note('b.md', ['common'], ['a.md', 'gone.md']), note('c.md', ['rare', 'common']), note('d.md', ['common']), note('e.md'), note('f.md'), note('g.md')];
  const {points, ways} = brainOf(notes, byProject(notes));
  assert.deepEqual(
    ways.map(({from, to, tag}) => [from.path, to.path, tag]),
    [
      ['a.md', 'b.md', undefined],
      ['a.md', 'c.md', 'rare'],
    ],
  );
  assert.deepEqual(points.map(({links}) => links), [1, 1, 0, 0, 0, 0, 0]);
});

test('draws a way from a note to the other, toward the middle of the brain', () => {
  const [from, to] = [{x: 90, y: 0, z: 40}, {x: -90, y: 0, z: 40}];
  assert.deepEqual(wayAt(from, to, 0), from);
  assert.deepEqual(wayAt(from, to, 1), to);
  assert.ok(wayAt(from, to, 0.5).z < 40);
});

function start(notes, display = {}, more = {}) {
  frames.clear();
  const parent = new Element();
  const opened = [];
  const brain = createBrain(parent, {openNote: path => opened.push(path)});
  const [canvas, over, list, card] = parent.children;
  const color = [200, 100, 50, 1];
  const colors = {ink: color, line: color, back: color, far: color, hud: color, written: color, regions: REGIONS.map((_, i) => [i, 0, 0, 1]), font: 'monospace'};
  const show = (changes, all = notes) => {
    const projects = byProject(all);
    const look = {projects, topics: byTopic(all), kinds: byKind(projects), coloring: projects, colors, colorOf: () => color, vaultPath: '/vault', ...more};
    brain.show(all, {by: 'project', scale: 1, strength: 1, tags: true, motion: true, ...display, ...changes}, look);
  };
  show();
  resize(900, 600);
  return {brain, canvas, over, list, card, opened, parent, show};
}

/** What is drawn of each note. The dust is smaller. */
const drawnNotes = ({discs}) => discs.filter(({radius}) => radius > 1).map(({color, ...disc}) => ({...disc, red: Number(/\((\d+)/.exec(color)[1]), share: Number(/\/ ([\d.]+)/.exec(color)[1])}));

test('turns when it is left alone, at half the rate of the screen, also while lights travel', () => {
  const {canvas, over} = start([note('decisions/a.md', [], ['rules/b.md']), note('rules/b.md')]);
  play(3000);
  const before = canvas.discs.at(-1);
  const {draws} = canvas;
  play(1600);
  assert.notDeepEqual(canvas.discs.at(-1), before);
  assert.ok(over.images.length, 'a light is on its way');
  assert.ok(canvas.draws - draws <= 51, `${canvas.draws - draws} draws in 100 frames`);
});

test('turns again some time after it is let go, not in the hand nor while a note is pointed at', () => {
  const {canvas} = start([note('decisions/a.md')]);
  const turns = ms => {
    play(48);
    const {x} = canvas.discs.at(-1);
    play(ms);
    return canvas.discs.at(-1).x !== x;
  };
  play(3000);
  canvas.send('pointerdown', 3, 3);
  assert.equal(turns(3000), false, 'in the hand');
  canvas.send('pointermove', 23, 3);
  canvas.send('pointerup', 23, 3);
  assert.equal(turns(500), false, 'right after a drag');
  play(1500);
  assert.equal(turns(500), true, 'two seconds later');
  const {x, y} = canvas.discs.at(-1);
  canvas.send('pointermove', x, y);
  assert.equal(turns(3000), false, 'under the pointer');
  canvas.send('pointerleave', 0, 0);
  assert.equal(turns(500), true, 'once the pointer has left');
});

test('draws nothing at rest when it is paused, out of sight, or when the system asks for less motion', () => {
  const isAtRest = canvas => {
    play(3000);
    const {draws} = canvas;
    play(1600);
    return canvas.draws === draws && !frames.size;
  };
  const notes = [note('decisions/a.md')];
  assert.ok(isAtRest(start(notes, {motion: false}).canvas));
  const {canvas} = start(notes);
  resize(0, 0);
  assert.ok(isAtRest(canvas));
  motion.matches = true;
  assert.ok(isAtRest(start(notes).canvas));
  motion.matches = false;
});

test('goes on once it is no longer paused, or back in sight', () => {
  const {canvas, show} = start([note('decisions/a.md')], {motion: false});
  play(3000);
  show({motion: true});
  resize(0, 0);
  play(100);
  resize(900, 600);
  const {draws} = canvas;
  play(1600);
  assert.ok(canvas.draws > draws + 20);
});

test('opens the note under the pointer, not after a drag', () => {
  const {canvas, card, opened} = start([note('decisions/a.md')], {motion: false});
  play(100);
  const {x, y} = canvas.discs.at(-1);
  canvas.send('pointermove', x, y);
  assert.equal(card.hidden, false);
  canvas.send('pointerdown', x, y);
  canvas.send('pointerup', x, y);
  assert.deepEqual(opened, ['decisions/a.md']);
  canvas.send('pointerdown', x, y);
  canvas.send('pointermove', x + 60, y);
  canvas.send('pointerup', x + 60, y);
  assert.deepEqual(opened, ['decisions/a.md']);
});

test('dims what a filter leaves out, and still draws it', () => {
  const {canvas} = start([note('decisions/a.md'), note('rules/b.md')], {motion: false}, {lit: new Set(['rules/b.md'])});
  play(100);
  const shares = drawnNotes(canvas).map(({share}) => share > 0.5);
  assert.deepEqual(shares.sort(), [false, true]);
});

test('shows a region alone when it is chosen, and all of them again', () => {
  const {canvas, list} = start([note('decisions/a.md'), note('rules/b.md')], {motion: false, by: 'region'});
  const choose = region => list.listeners.click({target: {closest: () => ({dataset: {region}})}});
  const lit = () => {
    play(100);
    return drawnNotes(canvas).filter(({share}) => share > 0.5).map(({red}) => red);
  };
  assert.deepEqual(lit().sort(), [0, 1]);
  choose('1');
  assert.deepEqual(lit(), [1]);
  choose('1');
  assert.deepEqual(lit().sort(), [0, 1]);
});

test('rings a written note, and leaves nothing behind once removed', () => {
  const {brain, canvas, parent} = start([note('decisions/a.md')], {motion: false});
  play(1000);
  const {draws} = canvas;
  brain.pulse(['decisions/a.md', 'gone.md']);
  play(500);
  assert.ok(canvas.draws > draws + 20);
  brain.remove();
  assert.equal(frames.size, 0);
  assert.equal(parent.children.length, 0);
});

test('keeps the card off the pointer, the list of regions and the compass', () => {
  const {canvas, card, list} = start([note('decisions/a.md')], {motion: false});
  Object.assign(card, {offsetWidth: 200, offsetHeight: 90});
  // In a narrow view, the list is above the brain.
  Object.assign(list, {offsetLeft: 12, offsetTop: 12, offsetWidth: 376, offsetHeight: 100});
  resize(400, 600);
  play(100);
  const drag = (dx, dy) => {
    canvas.send('pointerdown', 200, 300);
    canvas.send('pointermove', 200 + dx, 300 + dy, {shiftKey: true});
    canvas.send('pointerup', 200 + dx, 300 + dy);
    play(100);
  };
  for (const [dx, dy] of [[0, 0], [150, 250], [-150, 250]]) {
    drag(dx, dy);
    const {x, y} = canvas.discs.at(-1);
    canvas.send('pointermove', x, y);
    assert.equal(card.hidden, false);
    const [top, , , left] = card.style.inset.split(' ').map(parseFloat);
    assert.ok(x < left || x > left + 200 || y < top || y > top + 90, `the card at ${left} ${top}, the note at ${x} ${y}`);
    assert.ok(top >= 112 && left >= 0 && left + 200 <= 400 && top + 90 <= 600, card.style.inset);
    assert.ok(left > 69 || top + 90 < 531, 'off the compass');
    drag(-dx, -dy);
  }
});

test('sends the notes to the graphics card again when they change, and only then', t => {
  graphics.works = true;
  t.after(() => (graphics.works = false));
  const notes = [note('decisions/a.md'), note('rules/b.md', [], ['decisions/a.md'])];
  const {brain, canvas, list, show} = start(notes, {motion: false});
  play(100);
  const sentBy = act => {
    const before = canvas.sent;
    act();
    play(100);
    return canvas.sent - before;
  };
  const choose = () => list.listeners.click({target: {closest: () => ({dataset: {region: '1'}})}});
  // A link has ten parts, and the dust is drawn with the notes.
  assert.deepEqual([canvas.drawn.lines, canvas.drawn.points.length], [10, DUST.length + 2]);
  // Places, colors and sizes of the points, then the ends, colors and widths of the lines.
  assert.equal(sentBy(() => show({}, [...notes, note('rules/c.md', [], ['decisions/a.md'])])), 7, 'a note');
  assert.equal(sentBy(() => show({scale: 2})), 7, 'a slider');
  assert.equal(sentBy(choose), 7, 'a region');
  const notesInOrder = () => canvas.drawn.points.slice(-3);
  const before = notesInOrder();
  assert.equal(sentBy(() => brain.move(180 * Math.PI, 0)), 0, 'the same notes, from the other side');
  assert.notDeepEqual(notesInOrder(), before, 'those that were behind are in front');
  assert.equal(sentBy(() => canvas.listeners.webglcontextrestored()), 7, 'the card is back after a sleep');
  assert.ok(canvas.draws);
  assert.equal(canvas.refused, 0);
});

test('points at the notes in sight only, however close the view comes', () => {
  const notes = Array.from({length: 80}, (_, i) => note(`${['decisions', 'rules', 'feedbacks', 'people'][i % 4]}/${i}.md`));
  const {canvas, card, opened} = start(notes, {motion: false});
  play(100);
  canvas.send('wheel', 450, 300, {deltaY: Math.log(1 / 5) / 0.0015});
  play(100);
  const spots = drawnNotes(canvas);
  assert.ok(spots.length < notes.length, 'some are behind the camera');
  let tried = 0;
  for (let x = 10; x < 900; x += 40) {
    for (let y = 10; y < 600; y += 40) {
      if (spots.some(spot => Math.hypot(spot.x - x, spot.y - y) < Math.max(14, spot.radius + 1))) continue;
      tried++;
      for (const type of ['pointermove', 'pointerdown', 'pointerup']) canvas.send(type, x, y);
      assert.equal(card.hidden, true, `nothing is at ${x} ${y}`);
    }
  }
  assert.ok(tried > 100);
  assert.deepEqual(opened, []);
});

test('points at what the filter and the region keep, whatever was under the pointer before', () => {
  const notes = [note('decisions/a.md'), note('rules/b.md')];
  const check = ({canvas, card, opened}) => {
    play(100);
    const send = (type, region) => {
      const {x, y} = drawnNotes(canvas).find(({red}) => red === region);
      canvas.send(type, x, y);
    };
    const isHidden = region => {
      send('pointermove', region);
      return card.hidden;
    };
    assert.deepEqual([0, 1, 0].map(isHidden), [true, false, true]);
    send('pointerdown', 0);
    send('pointerup', 0);
    assert.deepEqual(opened, []);
  };
  check(start(notes, {motion: false, by: 'region'}, {lit: new Set(['rules/b.md'])}));
  const chosen = start(notes, {motion: false, by: 'region'});
  chosen.list.listeners.click({target: {closest: () => ({dataset: {region: '1'}})}});
  check(chosen);
});

test('tells what is under the pointer after a zoom, without waiting for it to move', () => {
  const {canvas, card} = start([note('decisions/a.md')], {motion: false});
  play(100);
  const {x, y} = canvas.discs.at(-1);
  canvas.send('pointermove', x + 9, y);
  assert.equal(card.hidden, false);
  canvas.send('wheel', x + 9, y, {deltaY: -1000});
  assert.equal(card.hidden, true);
});

test('lets the lights of a written note end when the animation is paused', () => {
  const {brain, over} = start([note('decisions/a.md', [], ['rules/b.md']), note('rules/b.md')], {motion: false});
  play(100);
  brain.pulse(['decisions/a.md']);
  play(500);
  assert.ok(over.images.length, 'a light goes along its link');
  play(6000);
  assert.equal(over.images.length, 0);
  assert.equal(frames.size, 0);
});

test('points at the whole disc of a note, however large it is', () => {
  const {canvas, card} = start([note('decisions/a.md')], {motion: false, scale: 2});
  play(100);
  const {x, y} = canvas.discs.at(-1);
  canvas.send('wheel', x, y, {deltaY: Math.log(1 / 3) / 0.0015});
  play(100);
  const [disc] = drawnNotes(canvas);
  assert.ok(disc.radius > 14, String(disc.radius));
  canvas.send('pointermove', disc.x + disc.radius - 1, disc.y);
  assert.equal(card.hidden, false);
  canvas.send('pointermove', disc.x + disc.radius + 2, disc.y);
  assert.equal(card.hidden, true);
});

test('writes the name of each region and its number of notes, as easy to read on the far side', () => {
  const paths = ['decisions/a.md', 'decisions/b.md', 'rules/c.md', 'feedbacks/d.md', 'sources/e.md', '2026-01-02.md', 'README.md'];
  const {over} = start(paths.map(path => note(path)), {motion: false});
  play(100);
  const shareOf = ({color}) => Number(/\/ ([\d.]+)/.exec(color)?.[1] ?? 1);
  for (const [i, {name}] of REGIONS.entries()) {
    const at = over.texts.findIndex(({text}) => text === name.toUpperCase());
    assert.ok(at >= 0, `${name} is written`);
    const [title, sub] = over.texts.slice(at);
    assert.equal(sub.text, i ? '1 note' : '2 notes');
    assert.ok(shareOf(title) === 1 && shareOf(sub) >= 0.8, `${name}: ${title.color}, then ${sub.color}`);
  }
  const letters = over.texts.filter(({text}) => ['L', 'F', 'T'].includes(text));
  assert.equal(letters.length, 3);
  for (const letter of letters) assert.ok(shareOf(letter) >= 0.75, `${letter.text}: ${letter.color}`);
});

test('names each region whatever the size of the view, never cut nor over another name', () => {
  const paths = ['decisions/a.md', 'rules/c.md', 'feedbacks/d.md', 'sources/e.md', '2026-01-02.md', 'README.md'];
  for (const [width, height] of [[1200, 800], [900, 600], [700, 700], [640, 560], [600, 480], [560, 440], [480, 560], [400, 700], [320, 600]]) {
    const {over} = start(paths.map(path => note(path)), {motion: false});
    resize(width, height);
    play(100);
    const told = `${width} ${height}`;
    // The plate of a caption is under its two lines.
    const plates = over.fills.filter(({parts: [{height: high}]}) => high === 32).map(({parts: [{x, y, width: wide}]}) => ({left: x, right: x + wide, top: y, bottom: y + 32}));
    assert.deepEqual(REGIONS.filter(({name}) => !over.texts.some(({text}) => text === name.toUpperCase())).map(({name}) => name), [], told);
    assert.equal(plates.length, REGIONS.length, told);
    assert.ok(plates.every(({left, right, top, bottom}) => left >= 0 && right <= width && top >= 0 && bottom <= height), `${told} ${JSON.stringify(plates)}`);
    assert.ok(plates.every((one, i) => plates.slice(i + 1).every(other => one.left >= other.right || one.right <= other.left || one.top >= other.bottom || one.bottom <= other.top)), told);
  }
});

test('leaves aside what only a tag joins when the tags are hidden', () => {
  const notes = [note('decisions/a.md', ['rare']), note('rules/b.md', ['rare']), ...['c', 'd', 'e', 'f'].map(name => note(`sources/${name}.md`))];
  const seen = tags => {
    const {brain, canvas, over} = start(notes, {by: 'region', tags});
    play(3000);
    const atRest = over.images.length > 0;
    brain.pulse(['decisions/a.md']);
    play(300);
    const written = over.images.length > 0;
    const {x, y} = drawnNotes(canvas).find(({red}) => red === 0);
    canvas.send('pointermove', x, y);
    play(100);
    const lit = drawnNotes(canvas).filter(({share}) => share > 0.5).map(({red}) => red);
    return {atRest, written, lit: lit.sort()};
  };
  assert.deepEqual(seen(true), {atRest: true, written: true, lit: [0, 1]});
  assert.deepEqual(seen(false), {atRest: false, written: false, lit: [0]});
});

test('draws links between their notes and tags fainter, as strong as asked, and notes as large', () => {
  const notes = [note('decisions/a.md', ['rare'], ['rules/b.md']), note('rules/b.md'), note('sources/c.md', ['rare']), ...['d', 'e', 'f'].map(name => note(`daily/${name}.md`))];
  const drawn = display => {
    const {canvas} = start(notes, {motion: false, by: 'region', ...display});
    play(100);
    const shares = canvas.strokes.map(({color}) => shareOf(color));
    return {canvas, shares, visible: shares.filter(Boolean).length, radius: Math.max(...drawnNotes(canvas).map(({radius}) => radius))};
  };
  const usual = drawn({});
  // Each way is drawn in ten parts: the link first, then the thread of the tag.
  assert.equal(usual.visible, 20);
  assert.ok(Math.max(...usual.shares.slice(10)) < Math.min(...usual.shares.slice(0, 10)) / 2);
  const isAt = ({x, y}, region) => {
    const spot = drawnNotes(usual.canvas).find(({red}) => red === region);
    return Math.hypot(spot.x - x, spot.y - y) < 0.01;
  };
  assert.ok(isAt(usual.canvas.strokes[0].parts[0], 0) && isAt(usual.canvas.strokes[9].parts[1], 1));
  assert.equal(drawn({tags: false}).visible, 10);
  assert.equal(drawn({strength: 0}).visible, 0);
  assert.ok(drawn({scale: 2}).radius > 1.5 * usual.radius);
});

test('tells in the list how many notes each region has', () => {
  const {list, show} = start([note('decisions/a.md'), note('decisions/b.md'), note('rules/c.md')]);
  const counts = () => list.children.slice(1).map(({children}) => children[2].textContent);
  assert.deepEqual(counts(), ['2', '1', '0', '0', '0', '0']);
  show({}, [note('rules/c.md')]);
  assert.deepEqual(counts(), ['0', '1', '0', '0', '0', '0']);
});

test('turns with a drag, comes closer with the wheel, and goes back with fit', () => {
  // A note on the side that faces the camera.
  const near = Array.from({length: 20}, (_, i) => note(`people/${i}.md`)).find(one => brainOf([one], byProject([one])).points[0].place.x > 0);
  const {brain, canvas} = start([near], {motion: false});
  play(100);
  const place = () => canvas.discs.at(-1);
  const first = place();
  const drag = (dx, dy) => {
    const before = place();
    canvas.send('pointerdown', 3, 3);
    canvas.send('pointermove', 3 + dx, 3 + dy);
    canvas.send('pointerup', 3 + dx, 3 + dy);
    play(100);
    return {across: place().x - before.x, down: place().y - before.y};
  };
  assert.ok(drag(30, 0).across > 3);
  assert.ok(drag(0, 30).down > 3);
  canvas.send('wheel', 450, 300, {deltaY: -400});
  play(100);
  assert.ok(place().radius > 1.5 * first.radius);
  brain.fit();
  play(1200);
  for (const key of ['x', 'y', 'radius']) assert.ok(Math.abs(place()[key] - first[key]) < 0.01, `${key}: ${place()[key]} and ${first[key]}`);
});

test('marks the open note where it is', () => {
  const {canvas, over} = start([note('decisions/a.md'), note('rules/b.md')], {motion: false, by: 'region'}, {openPath: 'rules/b.md'});
  play(100);
  const marks = over.strokes.filter(({width}) => width === 2);
  assert.equal(marks.length, 1);
  const [mark] = marks[0].parts;
  const {x, y, radius} = drawnNotes(canvas).find(({red}) => red === 1);
  assert.ok(Math.hypot(mark.x - x, mark.y - y) < 0.01 && mark.radius > radius);
});

test('points at the note in front where several are drawn over each other', () => {
  // Each note has a project of its own, for its color.
  const notes = Array.from({length: 150}, (_, i) => note(`${i}/${i % 2 ? 'decisions' : 'rules'}/${i}.md`));
  const {canvas, card} = start(notes, {motion: false, scale: 2}, {colorOf: id => [parseInt(id), 0, 0, 1]});
  play(100);
  canvas.send('wheel', 450, 300, {deltaY: Math.log(1 / 2.5) / 0.0015});
  play(100);
  const discs = drawnNotes(canvas);
  let covered = 0;
  for (let x = 5; x < 900; x += 15) {
    for (let y = 5; y < 600; y += 15) {
      const under = discs.filter(disc => Math.hypot(disc.x - x, disc.y - y) < disc.radius - 0.01);
      if (!under.length) continue;
      if (under.length > 1) covered++;
      canvas.send('pointermove', x, y);
      // The last one drawn is the one that is seen.
      assert.equal(card.children[0].children[0], String(under.at(-1).red), `at ${x} ${y}`);
    }
  }
  assert.ok(covered > 10, `${covered} places with several notes`);
});

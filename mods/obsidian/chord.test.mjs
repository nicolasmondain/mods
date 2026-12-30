// node --test chord.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {arrange, boxesOf, litOf, onWay, pick, placeOf, spread} from './chord.js';
import {byProject, byTopic} from './groups.js';

const TURN = 2 * Math.PI;
const SIZE = {width: 960, height: 640};

const note = (path, {links = [], tags = [], repos = []} = {}) => ({path, links, tags, repos});
/** Notes in a folder. The first ones link to these. */
const folder = (name, count, links = []) => Array.from({length: count}, (_, i) => note(`${name}/n${i}.md`, {links: links.slice(i, i + 1)}));

/** The shape of a real vault: nearly all the notes in one project, and few links between projects. */
const uneven = [
  ...folder('large', 400, [...Array(18).fill('second/n0.md'), 'third/n1.md']),
  ...folder('second', 7),
  ...folder('third', 2),
  ...['alone', 'b', 'c', 'd', 'e'].flatMap(name => folder(name, 1)),
  note('README.md'),
];
/** Twelve topics, and notes with two of them. */
const topics = Array.from({length: 240}, (_, i) => note(`n${i}.md`, {tags: [`t${i % 12}`, `t${(i * i + 1) % 12}`].filter((tag, at, all) => all.indexOf(tag) === at)}));
const projects = Array.from({length: 20}, (_, i) => folder(`project-${i}`, 60 - i * 2, Array.from({length: 19}, (_, j) => `project-${(i + j + 1) % 20}/n0.md`))).flat();

/** What a view is given, and in `opened` what its clicks open. */
function given(notes, by = 'project', look = {}) {
  const opened = [];
  const open = id => opened.push(id);
  return {notes, display: {by, scale: 1, strength: 1}, look: {coloring: (by === 'topic' ? byTopic : byProject)(notes), ...look}, openNote: open, openGroup: open, scale: 1, opened};
}
const all = [given(uneven), given(topics, 'topic'), given(projects), given(folder('one', 3)), given([])];

test('goes around the circle once, and no arc covers another', () => {
  for (const {arcs} of all.map(one => arrange(one, SIZE))) {
    for (const [i, {from, to}] of arcs.entries()) {
      const next = arcs[i + 1]?.from ?? arcs[0].from + TURN;
      assert.ok(from < to && to <= next + 1e-9, `${i}: ${from}, ${to}, ${next}`);
    }
    const drawn = arcs.reduce((sum, {from, to}) => sum + to - from, 0);
    if (arcs.length) assert.ok(drawn > 0.75 * TURN && drawn < TURN + 1e-9);
  }
});

test('keeps a project of one note in sight beside one of 400', () => {
  const {arcs, ring} = arrange(given(uneven), SIZE);
  const length = id => arcs.filter(arc => arc.id === id).map(({from, to}) => (to - from) * ring)[0];
  assert.ok(length('alone/') > 20);
  assert.ok(length('large/') > 5 * length('alone/'));
});

test('makes ribbons as wide as their number of joins, at both ends, inside the arcs they join', () => {
  for (const {arcs, ribbons} of all.map(one => arrange(one, SIZE))) {
    const widths = ribbons.flatMap(({ends, joins}) => ends.map(({from, to}) => (to - from) / joins.length));
    for (const width of widths) assert.ok(Math.abs(width - widths[0]) < 1e-9);
    for (const arc of arcs) {
      const ends = ribbons.flatMap(({ids, ends}) => ends.filter((_, i) => ids[i] === arc.id)).sort((a, b) => a.from - b.from);
      for (const [i, {from, to}] of ends.entries()) assert.ok(from >= (ends[i - 1]?.to ?? arc.from) - 1e-9 && to <= arc.to + 1e-9);
    }
  }
  assert.deepEqual(arrange(given(uneven), SIZE).ribbons.map(({joins}) => joins.length), [18, 1]);
});

test('orders ribbons so that no two of the same group cross', () => {
  const {ribbons} = arrange(given(projects), SIZE);
  const middles = ribbons.map(({ids, ends}) => ({ids, at: ends.map(({from, to}) => (((from + to) / 2) % TURN + TURN) % TURN).sort((a, b) => a - b)}));
  let checked = 0;
  for (const [i, one] of middles.entries()) {
    for (const other of middles.slice(i + 1).filter(({ids}) => ids.some(id => one.ids.includes(id)))) {
      const inside = other.at.filter(angle => angle > one.at[0] && angle < one.at[1]).length;
      assert.notEqual(inside, 1, `${one.ids} and ${other.ids}`);
      checked++;
    }
  }
  assert.ok(checked > 1000);
});

test('has every group: without joins, or a topic that is the closest one of no note', () => {
  assert.deepEqual(arrange(given(uneven), SIZE).arcs.map(({id}) => id).sort(), ['', 'alone/', 'b/', 'c/', 'd/', 'e/', 'large/', 'second/', 'third/']);
  // Every note with `wide` has a rarer topic too.
  const notes = [note('1.md', {tags: ['wide', 'a']}), note('2.md', {tags: ['wide', 'b']}), note('3.md')];
  const {arcs, ribbons} = arrange(given(notes, 'topic'), SIZE);
  assert.deepEqual(arcs.map(({id, size}) => [id, size]).sort(), [['#a', 1], ['#b', 1], ['#wide', 0], ['', 1]]);
  assert.equal(ribbons.length, 2);
});

test('puts each note along the arc of its group', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZE);
  const places = new Set();
  for (const item of uneven) {
    const {x, y, radius} = placeOf(shapes, item.path, one);
    const {from, to} = shapes.arcs.find(({id}) => id === one.look.coloring.of(item));
    const angle = Math.atan2(y - SIZE.height / 2, x - SIZE.width / 2);
    assert.ok([angle, angle + TURN].some(at => at > from && at < to), item.path);
    assert.ok(radius > 0);
    places.add(`${Math.round(x)} ${Math.round(y)}`);
  }
  assert.equal(places.size, uneven.length);
  assert.equal(placeOf(shapes, 'nowhere.md', one), undefined);
  // Rings start at the edge of the point, which grows slower than the zoom, and with its slider.
  const radiusAt = (scale, size = 1) => scale * placeOf(shapes, 'README.md', {scale, display: {scale: size}}).radius;
  assert.ok(Math.abs(radiusAt(16) - 4 * radiusAt(1)) < 1e-9 && Math.abs(radiusAt(1, 2) - 2 * radiusAt(1)) < 1e-9);
});

const SIZES = [SIZE, {width: 1200, height: 800}, {width: 460, height: 800}, {width: 660, height: 890}, {width: 900, height: 420}];

/** The four corners of what a name and its number of notes cover, from the middle of the circle. */
function cornersOf({x, y, turn, align, width, fit}) {
  const left = {left: 0, center: -width / 2, right: -width}[align];
  return [
    [left, -13],
    [left + width, -13],
    [left + width, 13],
    [left, 13],
  ].map(([across, down]) => ({x: x + fit * (across * Math.cos(turn) - down * Math.sin(turn)), y: y + fit * (across * Math.sin(turn) + down * Math.cos(turn))}));
}

/** Whether a line can be drawn between two shapes. The sides of both are enough to look at. */
const areApart = (one, other) =>
  [...one, ...other].some((a, i) => {
    const b = i < 4 ? one[(i + 1) % 4] : other[(i + 1) % 4];
    const reach = shape => shape.map(({x, y}) => (x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x));
    const [mine, its] = [reach(one), reach(other)];
    return Math.max(...mine) <= Math.min(...its) + 1e-6 || Math.max(...its) <= Math.min(...mine) + 1e-6;
  });

test('writes every name in the view, off the circle and off the other names', () => {
  const crowd = given(Array.from({length: 90}, (_, i) => folder(`a-project-${i}`, 1 + (i % 3))).flat());
  for (const size of SIZES) {
    for (const one of [...all, crowd]) {
      const {names, arcs, ring} = arrange(one, size);
      const boxes = names.map(cornersOf);
      const told = `${arcs.length} groups in ${size.width} by ${size.height}`;
      assert.equal(names.length, arcs.length);
      for (const [i, box] of boxes.entries()) {
        for (const {x, y} of box) {
          assert.ok(Math.abs(x) <= size.width / 2 && Math.abs(y) <= size.height / 2, `${told}: ${names[i].title} is cut`);
          assert.ok(Math.hypot(x, y) > ring, `${told}: ${names[i].title} is on the circle`);
        }
        for (const [j, other] of boxes.slice(i + 1).entries()) assert.ok(areApart(box, other), `${told}: ${names[i].title} and ${names[i + 1 + j].title}`);
      }
    }
  }
});

test('moves names apart on both sides of where they would be, inside their limits', () => {
  const placed = (places, start, end) => {
    const names = places.map(at => ({at, need: 2}));
    spread(names, start, end);
    return names.map(({at}) => at);
  };
  assert.deepEqual(placed([0, 5, 5, 9], -10, 20), [0, 4, 6, 9]);
  assert.deepEqual(placed([0, 0, 0], 0, 20), [1, 3, 5]);
  assert.deepEqual(placed([9, 9, 9], 0, 10), [5, 7, 9]);
});

test('joins each name to its arc by a short line, past the notes of the group', () => {
  for (const size of SIZES) {
    for (const one of all) {
      const {names, sparks, ring} = arrange(one, size);
      for (const {arc, foot, tip, x, y, width, turn} of names) {
        const reach = [...sparks.values()].filter(({id}) => id === arc.id).map(spark => Math.hypot(spark.x, spark.y));
        assert.ok(Math.hypot(foot.x, foot.y) > Math.max(ring, ...reach));
        // A name turned along the circle is joined at its side that faces the arc, straight when it is in front of it.
        if (!turn) continue;
        const across = (tip.x - x) * Math.cos(turn) + (tip.y - y) * Math.sin(turn);
        const away = Math.abs(Math.atan2(foot.y, foot.x) - Math.atan2(tip.y, tip.x)) % TURN;
        assert.ok(Math.abs(across) <= width / 2 + 1e-6);
        assert.ok(Math.min(away, TURN - away) < 1e-6 || Math.abs(across) > width / 2 - 1e-6, arc.name);
      }
    }
  }
});

test('still has a place for everything in a tiny view', () => {
  for (const one of all) {
    const {sparks, names} = arrange(one, {width: 260, height: 150});
    for (const {x, y, radius} of sparks.values()) assert.ok(Number.isFinite(x + y) && radius > 0);
    for (const {x, y, fit} of names) assert.ok(Number.isFinite(x + y) && fit > 0);
  }
});

/** A place on the circle, in pixels of the view. */
const spot = ({x, y}, angle, radius) => ({x: x + radius * Math.cos(angle), y: y + radius * Math.sin(angle)});
const middle = ({from, to}) => (from + to) / 2;

test('keeps a large circle in a narrow page: names are turned, or cut when they are long', () => {
  const long = given(Array.from({length: 27}, (_, i) => folder(`a-project-with-a-long-name-${i}`, 1 + i)).flat());
  for (const size of SIZES) {
    const least = Math.min(size.width, size.height);
    assert.ok(arrange(given(topics, 'topic'), size).ring > 0.27 * least, `${size.width}`);
    assert.ok(arrange(long, size).ring > 0.22 * least, `${size.width}, long names`);
  }
  const shapes = arrange(long, {width: 460, height: 800});
  const [{arc, title}] = shapes.names;
  assert.match(title, /^a-proj.*\u2026$/);
  assert.equal(pick(shapes, spot(shapes, middle(arc), shapes.ring), long).title, arc.name);
});

test('keeps notes between their arc and the names', () => {
  for (const size of [...SIZES, {width: 260, height: 150}]) {
    for (const {sparks, ring, reach} of all.map(one => arrange(one, size))) {
      for (const {x, y, radius} of sparks.values()) assert.ok(Math.hypot(x, y) - radius > ring && Math.hypot(x, y) + radius <= reach, `${size.width}`);
    }
  }
});

test('moves notes around the circle, not through the ribbons', () => {
  const [was, now] = ['project', 'topic'].map(by => arrange(given(uneven, by), SIZE));
  const near = (a, b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
  for (const [path, end] of now.sparks) {
    const start = was.sparks.get(path);
    near(onWay(start, end, 0), start);
    near(onWay(start, end, 1), end);
    for (const share of [0.2, 0.5, 0.8]) {
      const {x, y} = onWay(start, end, share);
      assert.ok(Math.hypot(x, y) > now.ring);
      // Half a turn at most.
      assert.ok(Math.hypot(x - start.x, y - start.y) <= share * Math.PI * now.reach);
    }
    assert.equal(onWay(undefined, end, 0.5), end);
  }
});

test('finds the group, its name, the note or the ribbon under a place, and nothing in the void', () => {
  for (const size of SIZES) {
    for (const one of all) {
      const shapes = arrange(one, size);
      for (const arc of shapes.arcs) assert.equal(pick(shapes, spot(shapes, middle(arc), shapes.ring), one)?.key, arc.id);
      for (const [path, {x, y}] of shapes.sparks) assert.equal(pick(shapes, {x: shapes.x + x, y: shapes.y + y}, one)?.key, path);
      for (const name of shapes.names) {
        const [a, , c] = cornersOf(name);
        assert.equal(pick(shapes, {x: shapes.x + (a.x + c.x) / 2, y: shapes.y + (a.y + c.y) / 2}, one)?.key, name.arc.id);
      }
      assert.equal(pick(shapes, {x: 1, y: 1}, one), undefined);
    }
  }
  const one = given(uneven);
  const shapes = arrange(one, SIZE);
  for (const {key, ends} of shapes.ribbons) for (const end of ends) assert.equal(pick(shapes, spot(shapes, middle(end), shapes.ring - 12), one)?.key, key);
  // Between two arcs, and inside the circle where no ribbon goes.
  const [a, b] = shapes.arcs;
  assert.equal(pick(shapes, spot(shapes, (a.to + b.from) / 2, shapes.ring), one), undefined);
  assert.equal(pick(shapes, spot(shapes, middle(shapes.arcs.at(-3)), shapes.ring - 40), one), undefined);
  // Without strength, ribbons are not drawn: they are not found either.
  const unseen = {...one, display: {...one.display, strength: 0}};
  assert.equal(pick(shapes, spot(shapes, middle(shapes.ribbons[0].ends[0]), shapes.ring - 12), unseen), undefined);
});

test('tells the numbers of a group and of a ribbon, and what a click opens', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZE);
  const [large, second, third] = shapes.arcs;
  const leftover = shapes.arcs.at(-1);
  const on = arc => pick(shapes, spot(shapes, middle(arc), shapes.ring), one);
  const inside = ({ends: [end]}) => pick(shapes, spot(shapes, middle(end), shapes.ring - 12), one);

  assert.deepEqual([on(large).title, on(large).lines], ['large', ['400 notes', '18 links with second', '1 link with third']]);
  assert.deepEqual([on(leftover).title, on(leftover).lines, on(leftover).open], ['Other notes', ['1 note'], undefined]);
  assert.deepEqual([inside(shapes.ribbons[0]).title, inside(shapes.ribbons[0]).lines], ['large and second', ['18 links', 'n0', 'n1', 'n2', 'n3', 'n4', 'and 13 more']]);
  assert.deepEqual(inside(shapes.ribbons[1]).lines, ['1 link', 'n18']);
  const noteItem = path => pick(shapes, placeOf(shapes, path, one), one);
  assert.deepEqual([noteItem('large/n18.md').title, noteItem('large/n18.md').lines], ['n18', ['large', 'linked with third']]);
  assert.deepEqual(noteItem('alone/n0.md').lines, ['alone']);
  for (const item of [on(third), inside(shapes.ribbons[0]), inside(shapes.ribbons[1]), noteItem('alone/n0.md')]) item.open();
  assert.deepEqual(one.opened, [third.id, second.id, 'large/n18.md', 'alone/n0.md']);
});

test('finds the ribbons a filter keeps before those it dims', () => {
  // Around the circle: a, b, c, d. The large ribbon from a to c crosses the small one from b to d.
  const notes = [...folder('a', 40, Array(12).fill('c/n0.md')), ...folder('b', 30, ['d/n0.md']), ...folder('c', 20), ...folder('d', 10)];
  const shapes = arrange(given(notes), SIZE);
  const [large, small] = shapes.ribbons.map(({key}) => key);
  const keyOf = lit => {
    const one = given(notes, 'project', {lit});
    return at => pick(shapes, at, one)?.key;
  };
  const [free, kept] = [keyOf(undefined), keyOf(new Set(['a/n0.md']))];
  const places = Array.from({length: 4000}, (_, i) => ({x: 230 + (i % 80) * 6, y: 70 + Math.floor(i / 80) * 10}));
  const crossing = places.filter(at => free(at) === small && kept(at) === large);
  assert.ok(crossing.length > 0);
  for (const at of places.filter(at => free(at) === large)) assert.equal(kept(at), large);
  assert.ok(places.some(at => kept(at) === small));
});

test('tells how many notes have a tag, when some are on the arc of a more precise one', () => {
  const notes = [note('1.md', {tags: ['wide', 'a']}), note('2.md', {tags: ['wide', 'b']}), note('3.md', {tags: ['wide']}), note('4.md', {tags: ['a']})];
  const one = given(notes, 'topic');
  const shapes = arrange(one, SIZE);
  const linesOf = id => pick(shapes, spot(shapes, middle(shapes.arcs.find(arc => arc.id === id)), shapes.ring), one).lines;
  assert.deepEqual(linesOf('#wide'), ['1 note here, 3 with this tag', '1 shared note with #a', '1 shared note with #b']);
  assert.deepEqual(linesOf('#a'), ['2 notes', '1 shared note with #wide']);
  assert.deepEqual(pick(shapes, placeOf(shapes, '1.md', one), one).lines, ['#a', 'also #wide']);
});

test('lights what is pointed at and what it reaches', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZE);
  const lit = key => {
    const {groups, ribbons, notes} = litOf(shapes, {...one, pointed: key === undefined ? undefined : {key}});
    return [[...groups].sort(), ribbons.size, notes.size];
  };
  assert.deepEqual(lit(undefined), [shapes.arcs.map(({id}) => id).sort(), 2, uneven.length]);
  assert.deepEqual(lit('second/'), [['large/', 'second/'], 1, 407]);
  assert.deepEqual(lit('alone/'), [['alone/'], 0, 1]);
  assert.deepEqual(lit(''), [[''], 0, 1]);
  // A note lights its group.
  assert.deepEqual(lit('second/n3.md'), lit('second/'));
  // Of a ribbon, the notes that make it: one has the link, the other is linked.
  assert.deepEqual(lit(shapes.ribbons[1].key), [['large/', 'third/'], 1, 2]);
});

test('tells the card where the lit names are', () => {
  const names = [
    {arc: {id: 'a'}, x: 250, y: 270, turn: 0, align: 'left', width: 60, fit: 1},
    {arc: {id: 'b'}, x: -310, y: -300, turn: TURN / 4, align: 'center', width: 60, fit: 1},
    {arc: {id: 'c'}, x: 0, y: 0, turn: 0, align: 'right', width: 60, fit: 1},
  ];
  const shapes = {x: 350, y: 350, names, ribbons: [{key: 'both', ids: ['a', 'b'], joins: []}], sparks: new Map()};
  const boxesFor = (key, eye = {x: 0, y: 0}, scale = 1) => boxesOf(shapes, {...given([]), scale, eye, pointed: {key}}).map(({left, top, right, bottom}) => [left, top, right, bottom].map(Math.round));
  assert.deepEqual(boxesFor('both'), [[600, 605, 660, 635], [25, 20, 55, 80]]);
  assert.deepEqual(boxesFor('c'), [[290, 335, 350, 365]]);
  // Moved, then zoomed: names keep their size on the screen.
  assert.deepEqual(boxesFor('c', {x: 10, y: -300}), [[300, 35, 360, 65]]);
  assert.deepEqual(boxesFor('c', {x: 0, y: 0}, 3), [[990, 1035, 1050, 1065]]);
});

test('tells each note of a ribbon on one line', () => {
  const notes = [note(`a/${'long-'.repeat(20)}.md`, {links: ['b/n0.md']}), note('b/n0.md')];
  const one = given(notes);
  const shapes = arrange(one, SIZE);
  const [, line] = pick(shapes, spot(shapes, middle(shapes.ribbons[0].ends[0]), shapes.ring - 12), one).lines;
  assert.match(line, /^long-.{38}\u2026$/);
});

test('lights what a filter keeps', () => {
  const lit = (notes, by, kept) => {
    const one = given(notes, by, {lit: new Set(kept)});
    const {groups, ribbons, notes: shown} = litOf(arrange(one, SIZE), one);
    return [[...groups].sort(), ribbons.size, shown.size];
  };
  assert.deepEqual(lit(uneven, 'project', ['alone/n0.md', 'large/n18.md']), [['alone/', 'large/'], 1, 2]);
  assert.deepEqual(lit(uneven, 'project', []), [[], 0, 0]);
  // A topic without a note of its own is lit by its ribbons.
  const notes = [note('1.md', {tags: ['wide', 'a']}), note('2.md', {tags: ['wide', 'b']})];
  assert.deepEqual(lit(notes, 'topic', ['1.md']), [['#a', '#wide'], 1, 1]);
  // So is one that has notes of its own, all dimmed: the note kept has this tag too.
  assert.deepEqual(lit([...notes, note('3.md', {tags: ['wide']})], 'topic', ['1.md']), [['#a', '#wide'], 1, 1]);
});

// node --test arc.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {archOf, arrange, boxesOf, levels, litOf, motionOf, orderOf, pick, placeOf} from './arc.js';
import {byKind, byProject, byTopic} from './groups.js';
import {LIT, placeCard} from './stage.js';

const SIZES = [
  {width: 1200, height: 800},
  {width: 460, height: 640},
  {width: 900, height: 260},
  {width: 280, height: 200},
];

const note = (path, {links = [], tags = []} = {}) => ({path, links, tags, repos: []});
/** Notes in a folder, each with what `more` gives it. */
const folder = (name, count, more = () => ({})) => Array.from({length: count}, (_, i) => note(`${name}/n${i}.md`, more(i)));

/** The shape of a real vault: nearly all the notes in one project, few links, most of them to another project. */
const uneven = [
  ...folder('large', 393, i => ({links: i % 20 ? (i % 50 === 7 ? [`large/n${i + 9}.md`] : []) : [`second/n${i % 7}.md`], tags: ['usual', `t${i % 60}`, `u${(i * i) % 90}`]})),
  ...folder('second', 7, i => ({tags: [`t${i}`]})),
  ...folder('third-with-a-long-name', 4, () => ({links: ['large/n3.md']})),
  ...['fourth', 'b', 'another-long-name', 'd', 'sixth', 'g'].flatMap((name, i) => folder(name, 1 + (i % 2))),
  note('README.md', {links: ['large/n0.md']}),
];
const tagged = Array.from({length: 240}, (_, i) => note(`n${i}.md`, {links: i % 3 ? [] : [`n${(i * 7) % 240}.md`], tags: [`topic-${i % 14}`, `topic-${(i * i + 1) % 14}`].filter((tag, at, tags) => tags.indexOf(tag) === at)}));
const projects = Array.from({length: 30}, (_, i) => folder(`project-${i}`, 60 - i * 2, j => ({links: [`project-${(i * j) % 30}/n0.md`], tags: [`t${j % 20}`]}))).flat();

/** What a view is given, and in `opened` what its clicks open. */
function given(notes, by = 'project', display = {}) {
  const own = byProject(notes);
  const opened = [];
  const open = id => opened.push(id);
  return {
    notes,
    display: {by, tags: true, scale: 1, strength: 1, ...display},
    look: {projects: own, kinds: byKind(own), coloring: by === 'topic' ? byTopic(notes) : own},
    openNote: open,
    openGroup: open,
    eye: {x: 0, y: 0},
    scale: 1,
    ...SIZES[0],
    opened,
  };
}
const all = [given(uneven), given(uneven, 'topic'), given(tagged, 'topic'), given(projects), given(folder('one', 3)), given([note('alone.md')]), given([])];
const views = all.flatMap(one => SIZES.map(size => ({...one, ...size, shapes: arrange(one, size)})));
const line = shapes => [...shapes.spots.values()];
const joined = arcs => Array.from(arcs.values(), ({from, to, tags}) => [from.path, to.path, ...(tags ?? [])].join(' ')).sort();

test('puts every note on the line, one group after the other, without an overlap', () => {
  for (const {notes, look, width, shapes} of views) {
    assert.equal(shapes.spots.size, notes.length);
    const spots = line(shapes);
    let end = 0;
    for (const group of shapes.groups) {
      assert.ok(group.x >= end - 1e-6);
      end = group.x;
      for (const spot of spots.splice(0, group.size)) {
        assert.equal(look.coloring.of(spot.note), group.id);
        assert.ok(spot.room > 0 && spot.x - spot.room / 2 >= end - 1e-6);
        end = spot.x + spot.room / 2;
      }
      assert.ok(end <= group.x + group.width + 1e-6);
    }
    assert.ok(end <= width);
  }
});

test('keeps in sight a group of one note beside one of 393', () => {
  const {groups} = arrange(given(uneven), SIZES[0]);
  const [small, large] = [groups.filter(({size}) => size === 1), groups.find(({size}) => size === 393)];
  assert.ok(small.length > 2 && small.every(({width}) => width === 28));
  assert.ok(large.width > 500);
  // In a narrow view each has less, all the same.
  const narrow = arrange(given(uneven), SIZES[1]).groups.filter(({size}) => size === 1);
  assert.ok(narrow.every(({width}) => width > 12 && Math.abs(width - narrow[0].width) < 1e-6));
});

test('the largest group is in the middle, and those joined are side by side', () => {
  const groups = ['a', 'b', 'c', 'd', 'e', ''].map(id => ({id}));
  const link = (from, to) => ({from: {group: from}, to: {group: to}});
  const order = links => orderOf(groups, links).map(({id}) => id).join(' ');
  assert.equal(order([]), 'e c a b d ');
  assert.equal(order([link('a', 'e'), link('e', 'd'), link('', 'a')]), 'c b a e d ');
});

test('puts linked notes near each other, then sorts by kind and by name', () => {
  const notes = [
    note('repos/one/rules/n10.md'),
    note('repos/one/rules/n9.md'),
    note('repos/one/decisions/z.md', {links: ['repos/two/rules/hub.md']}),
    note('repos/one/decisions/m.md'),
    note('repos/one/decisions/a.md', {links: ['repos/one/rules/x.md']}),
    note('repos/one/rules/x.md'),
    note('repos/one/rules/n1.md', {links: ['repos/two/rules/hub.md']}),
    note('repos/two/rules/hub.md'),
  ];
  const placed = order => line(arrange(given(order), SIZES[0])).map(({name}) => name);
  // Both `z` and `n1` link to the note of the other group.
  const expected = ['a', 'x', 'm', 'z', 'n1', 'n9', 'n10', 'hub'];
  assert.deepEqual(placed(notes), expected);
  // Always the same, in whatever order they are read.
  assert.deepEqual(placed(notes.toReversed()), expected);
});

test('draws one arc for a link, whatever its direction', () => {
  const notes = [note('a.md', {links: ['b.md', 'gone.md', 'a.md']}), note('b.md', {links: ['a.md']}), note('c.md', {links: ['a.md']})];
  const {links, spots} = arrange(given(notes), SIZES[0]);
  assert.deepEqual(joined(links), ['a.md b.md', 'c.md a.md']);
  assert.deepEqual(line({spots}).map(({path, near}) => [path, near.length]).sort(), [['a.md', 2], ['b.md', 1], ['c.md', 1]]);
});

test('strings together the notes of a tag, and leaves out one that most notes have', () => {
  const tags = [['x', 'usual'], ['usual'], ['x', 'y', 'usual'], ['usual', 'alone'], ['x', 'y'], [], [], [], [], []];
  const {threads} = arrange(given(tags.map((tags, i) => note(`n${i}.md`, {tags}))), SIZES[0]);
  // Two tags between the same notes make one thread.
  assert.deepEqual(joined(threads), ['n0.md n2.md x', 'n2.md n4.md x y']);
});

test('everything fits in the view', () => {
  for (const {width, height, shapes} of views) {
    for (const arc of [...shapes.links.values(), ...shapes.threads.values()]) {
      const {x, across, high} = archOf(shapes, arc);
      assert.ok(x - across >= 0 && x + across <= width);
      assert.ok(high > 0 && (arc.tags ? shapes.y + high <= height : shapes.y - high >= 0), `${high} from ${shapes.y} in ${height}`);
      // Half a circle, or flatter.
      assert.ok(high <= across + 1e-6);
    }
    for (const {start, width: long, bottom} of shapes.captions) assert.ok(start >= 0 && start + long <= width && bottom <= height);
  }
});

test('a wider arc is higher, even when it is flattened', () => {
  const shapes = arrange(given(uneven), SIZES[2]);
  const arches = Array.from(shapes.links.values(), arc => archOf(shapes, arc)).sort((a, b) => a.across - b.across);
  assert.ok(arches.at(-1).high < arches.at(-1).across / 2);
  assert.ok(arches[0].high > arches[0].across * 0.95);
  for (const [i, {across, high}] of arches.entries()) assert.ok(!i || across - arches[i - 1].across < 1e-6 || high > arches[i - 1].high);
});

test('names every group of a real vault, and no name covers another one', () => {
  // In a low view too: arcs are flatter there, and leave their room to the names.
  for (const size of [...SIZES.slice(0, 2), {width: 460, height: 400}]) {
    for (const by of ['project', 'topic']) {
      const {groups, captions} = arrange(given(uneven, by), size);
      assert.equal(captions.length, groups.length);
    }
  }
  for (const {shapes} of views) {
    for (const [i, a] of shapes.captions.entries()) {
      // Not even the thin line that goes down to it.
      for (const b of shapes.captions.slice(i + 1)) assert.ok(a.row === b.row ? a.start + a.width <= b.start || b.start + b.width <= a.start : true);
      assert.ok(a.at >= a.start && a.at <= a.start + a.width);
    }
  }
});

test('a name in a row leaves room for the lines that go lower', () => {
  const names = [30, 40, 50, 60, 300, 310].map(at => ({at, width: 90}));
  const placed = levels(names, 0, 400);
  assert.equal(placed.length, names.length);
  for (const a of placed) for (const b of placed) if (b.row > a.row) assert.ok(b.at <= a.start || b.at >= a.start + a.width, `${b.at} crosses ${a.start}`);
  // Without room between the lines, a name goes over them rather than out of the view.
  for (const {start} of levels([190, 200, 210].map(at => ({at, width: 300})), 0, 400)) assert.ok(start >= 0 && start <= 100);
});

test('finds the note under the pointer, even with a pixel for each', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZES[0]);
  for (const spot of line(shapes)) {
    const item = pick(shapes, {x: spot.x, y: shapes.y - 6}, one);
    assert.equal(item.key, spot.path);
    item.open();
  }
  assert.deepEqual(one.opened, line(shapes).map(({path}) => path));
  const hub = shapes.spots.get('second/n0.md');
  assert.deepEqual([hub.name, hub.near.length], ['n0', 3]);
  const {title, lines} = pick(shapes, {x: hub.x, y: shapes.y}, one);
  assert.deepEqual([title, ...lines], ['n0', 'second', '3 links', '#t0']);
});

test('finds a note at the same distance on the screen, whatever the zoom', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZES[0]);
  const {x} = shapes.spots.get('second/n0.md');
  for (const scale of [0.6, 1, 8]) {
    const at = (dx, dy) => pick(shapes, {x: x + dx / scale, y: shapes.y + dy / scale}, {...one, scale, display: {...one.display, strength: 0}})?.key;
    assert.equal(at(1, -12), 'second/n0.md');
    assert.equal(at(0, -16), undefined);
  }
  // Zoomed in, there is room between two notes.
  assert.equal(pick(shapes, {x: x + 16 / 40, y: shapes.y}, {...one, scale: 40}), undefined);
});

test('finds the arc of a link above the line, and that of a tag below', () => {
  const notes = [note('a/x/from.md', {links: ['b/to.md'], tags: ['rare']}), note('b/to.md'), note('a/other.md', {tags: ['rare', 'two']}), note('b/last.md', {tags: ['two']}), ...folder('c', 9)];
  const one = given(notes);
  const shapes = arrange(one, SIZES[0]);
  const [link] = shapes.links.values();
  const above = archOf(shapes, link);
  const linked = pick(shapes, {x: above.x, y: shapes.y - above.high + 2}, one);
  assert.deepEqual([linked.title, linked.lines[0]], ['from', 'links to to']);
  linked.open();
  assert.deepEqual(one.opened, ['a/x/from.md']);

  const thread = [...shapes.threads.values()].find(({tags}) => tags.includes('two'));
  const below = archOf(shapes, thread);
  const place = {x: below.x, y: shapes.y + below.high - 2};
  const shared = pick(shapes, place, one);
  assert.equal(shared.title, '#two');
  assert.deepEqual(shared.lines, [thread.from.name, thread.to.name, '2 notes with #two']);
  // Hidden, it isn't there for the pointer either.
  assert.equal(pick(shapes, place, {...one, display: {...one.display, tags: false}}), undefined);
  assert.equal(pick(shapes, {x: above.x, y: shapes.y - above.high}, {...one, display: {...one.display, strength: 0}}), undefined);
  assert.equal(pick(shapes, {x: above.x, y: shapes.y - above.high / 2}, one), undefined);
});

test('finds a group by its bar and by its name', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZES[0]);
  for (const {group, start, width, top, bottom} of shapes.captions) {
    const bar = pick(shapes, {x: group.x + group.width / 2, y: shapes.y + 14}, one);
    const name = pick(shapes, {x: start + width / 2, y: (top + bottom) / 2}, one);
    assert.deepEqual([bar.title, name.title, bar.key], [group.name, group.name, name.key]);
    // The notes left over have nothing to filter by.
    assert.equal(typeof bar.open, group.id ? 'function' : 'undefined');
  }
  const item = pick(shapes, {x: shapes.groups.find(({id}) => id === 'second/').x + 5, y: shapes.y + 14}, one);
  assert.deepEqual(item.lines, ['7 notes', '20 links with large']);
  item.open();
  assert.deepEqual(one.opened, ['second/']);
  assert.equal(pick(shapes, {x: 4, y: 4}, one), undefined);

  // A group joined to many tells the five it has the most links with, and how many others there are.
  const wide = given([note('a/hub.md', {links: folder('', 8).map((_, i) => `p${i}/n0.md`)}), ...Array.from({length: 8}, (_, i) => folder(`p${i}`, 1)).flat()]);
  const spread = arrange(wide, SIZES[0]);
  const {lines} = pick(spread, {x: spread.groups.find(({id}) => id === 'a/').x + 5, y: spread.y + 14}, wide);
  assert.deepEqual([lines.length, lines.at(-1)], [7, 'and 3 more']);
});

test('lights a note with its arcs and the notes they reach', () => {
  const notes = [note('a.md', {links: ['b.md'], tags: ['x']}), note('b.md'), note('c.md', {tags: ['x', 'y']}), note('d.md', {tags: ['y']}), ...folder('e', 5)];
  const one = given(notes);
  const shapes = arrange(one, SIZES[0]);
  const lit = (path, display = one.display) => {
    const {spots, arcs} = litOf(shapes, pick(shapes, {x: shapes.spots.get(path).x, y: shapes.y}, one), display);
    return [Array.from(spots, spot => spot.path), arcs.length];
  };
  assert.deepEqual(lit('a.md'), [['a.md', 'b.md', 'c.md'], 2]);
  assert.deepEqual(lit('c.md'), [['c.md', 'a.md', 'd.md'], 2]);
  assert.deepEqual(lit('a.md', {...one.display, tags: false}), [['a.md', 'b.md'], 1]);
});

test('lights a group with its links, not with all its tags', () => {
  const notes = [note('a/one.md', {links: ['b/hub.md'], tags: ['x']}), note('a/two.md', {tags: ['x', 'y']}), note('b/hub.md'), note('b/other.md', {tags: ['y']}), ...folder('c', 5)];
  const one = given(notes);
  const shapes = arrange(one, SIZES[0]);
  const {spots, arcs} = litOf(shapes, pick(shapes, {x: shapes.groups.find(({id}) => id === 'a/').x + 5, y: shapes.y + 14}, one), one.display);
  assert.deepEqual(Array.from(spots, ({path}) => path).sort(), ['a/one.md', 'a/two.md', 'b/hub.md']);
  assert.equal(arcs.length, 1);
});

test('is in the middle of the view, whatever its shape', () => {
  for (const {height, shapes} of views.filter(({notes}) => notes.length)) {
    const highest = arcs => Math.max(0, ...Array.from(arcs.values(), arc => archOf(shapes, arc).high));
    const top = shapes.y - highest(shapes.links);
    const bottom = height - Math.max(shapes.y + highest(shapes.threads), ...shapes.captions.map(name => name.bottom));
    assert.ok(Math.abs(top - bottom) <= 2, `${top} above, ${bottom} below`);
  }
});

test('when a note is written, the others slide and only what is new appears', () => {
  const notes = [note('a/one.md', {links: ['b/two.md']}), note('b/two.md'), ...folder('c', 5)];
  const was = arrange(given(notes), SIZES[0]);
  const more = [...notes, note('a/new.md', {links: ['b/two.md']}), note('d/other.md')];
  const is = arrange(given(more), SIZES[0]);
  const [one, added] = [is.spots.get('a/one.md'), is.spots.get('a/new.md')];
  const [known, risen] = ['a/one.md', 'a/new.md'].map(path => is.links.get([path, 'b/two.md'].sort().join('\n')));
  const [a, d] = ['a/', 'd/'].map(id => is.groups.find(group => group.id === id));

  const half = motionOf(is, was, 0.5);
  assert.equal(half.xOf(one), (was.spots.get('a/one.md').x + one.x) / 2);
  assert.equal(half.xOf(added), added.x);
  assert.deepEqual([half.noteShare(one), half.arcShare(known), half.groupShare(a)], [1, 1, 1]);
  assert.deepEqual([half.noteShare(added), half.arcShare(risen), half.groupShare(d)], [0.5, 0.5, 0.5]);
  assert.equal(half.groupOf(a).x, (was.groups.find(({id}) => id === 'a/').x + a.x) / 2);

  // By topic, the notes left over are not the same group: its name appears elsewhere.
  const topics = arrange(given(more, 'topic'), SIZES[0]);
  const other = arrange(given([...more, note('left.md')]), SIZES[0]);
  assert.equal(motionOf(topics, other, 0.5).groupShare(topics.groups.find(({id}) => !id)), 0.5);

  const end = motionOf(is, was, 1);
  assert.deepEqual([end.xOf(one), end.y, end.arcShare(risen), end.groupOf(d)], [one.x, is.y, 1, {x: d.x, width: d.width}]);
  // The first time, all of it appears.
  const first = motionOf(is, undefined, 0.5);
  assert.deepEqual([first.xOf(one), first.y, first.noteShare(one), first.arcShare(known)], [one.x, is.y, 0.5, 0.5]);
});

test('says where a note is, for the rings of a write', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZES[0]);
  const placeAt = scale => placeOf(shapes, 'second/n0.md', {...one, scale});
  const {x, y, radius} = placeAt(1);
  assert.deepEqual([x, y], [shapes.spots.get('second/n0.md').x, shapes.y]);
  assert.ok(radius > 0);
  // Notes don't grow with the zoom: rings start as close to them.
  assert.ok(Math.abs(8 * placeAt(8).radius - 4 * placeAt(4).radius) < 1e-9);
  assert.equal(placeOf(shapes, 'gone.md', one), undefined);
});

test('tells the card where the names are, and which ones are lit', () => {
  const one = {...given(uneven), ...SIZES[0], eye: {x: 30, y: -20}};
  const shapes = arrange(one, SIZES[0]);
  const {captions, spots, y} = shapes;
  const pointed = pick(shapes, {x: spots.get('second/n0.md').x, y}, one);
  const boxes = boxesOf(shapes, {...one, pointed});
  const lit = litOf(shapes, pointed, one.display).spots;
  const groups = new Set(Array.from(lit, ({group}) => group));
  for (const [i, {start, width, top, bottom, group}] of captions.entries()) {
    const box = boxes[i];
    for (const [is, expected] of [[box.left, start + 30], [box.right, start + width + 30], [box.top, top - 20], [box.bottom, bottom - 20]]) assert.ok(Math.abs(is - expected) < 1e-9);
    assert.equal(box.weight, groups.has(group.id) ? LIT : 1);
  }
  // Then the notes it reaches, above the line.
  const notes = boxes.slice(captions.length);
  assert.equal(notes.length, lit.size);
  assert.ok(notes.every(({top, bottom, weight}) => top < bottom && bottom < y - 20 && weight === LIT));
});

test('the card hides no lit name in a view of a usual size, whatever is pointed at', () => {
  for (const by of ['project', 'topic']) {
    const one = {...given(uneven, by), ...SIZES[0], eye: {x: 0, y: 0}};
    const shapes = arrange(one, SIZES[0]);
    const places = [...line(shapes).map(({x}) => ({x, y: shapes.y})), ...shapes.groups.map(({x, width}) => ({x: x + width / 2, y: shapes.y + 14}))];
    for (const place of places) {
      const pointed = pick(shapes, place, one);
      const {hidden} = placeCard(boxesOf(shapes, {...one, pointed}), one, {width: 320, height: 26 + 16 * pointed.lines.length});
      assert.ok(hidden < LIT, pointed.title);
    }
  }
});

test('the card lists a few of the tags two notes share, and tells how many others there are', () => {
  const tags = Array.from({length: 9}, (_, i) => `t${i}`);
  const one = given([note('a/n.md', {tags}), note('b/n.md', {tags}), ...folder('c', 9)]);
  const shapes = arrange(one, SIZES[0]);
  const {x, across, high} = archOf(shapes, [...shapes.threads.values()][0]);
  // On its side: a name can be over its middle.
  const place = {x: x + across * Math.cos(0.5), y: shapes.y + high * Math.sin(0.5)};
  const {title, lines} = pick(shapes, place, one);
  assert.equal(title, '#t0 #t1 #t2 #t3 #t4 #t5');
  assert.deepEqual([lines.length, lines[2], lines.at(-1)], [9, '2 notes with #t0', 'and 3 more']);
});

test('places a vault of many folders at once', () => {
  const notes = Array.from({length: 4000}, (_, i) => note(`p${i % 800}/n${i}.md`, {links: [`p${(i * 7) % 800}/n${(i * 7) % 4000}.md`]}));
  const start = performance.now();
  const {groups, captions, rows, y} = arrange(given(notes), SIZES[0]);
  // It took more than 5 seconds when each step counted all the links again.
  assert.ok(performance.now() - start < 1000);
  assert.equal(groups.length, 800);
  // Too many to name them all: no row is lost, and the arcs keep their room.
  assert.ok(captions.length >= rows && captions.every(({bottom}) => bottom <= SIZES[0].height) && y > 0.3 * SIZES[0].height, `${captions.length} names in ${rows} rows, the line at ${y}`);
});

test('says the whole in a sentence', () => {
  // The notes left over are no project.
  assert.match(arrange(given(uneven), SIZES[0]).label, /^Arc diagram of 414 notes in 9 projects, with \d+ links\./);
  assert.match(arrange(given([note('a/b.md', {tags: ['x']})], 'topic'), SIZES[0]).label, /^Arc diagram of 1 note in 1 topic, with 0 links\./);
});

test('stands a vault without notes, or without links', () => {
  for (const notes of [[], folder('one', 5)]) {
    const one = given(notes);
    const shapes = arrange(one, SIZES[0]);
    assert.equal(shapes.links.size + shapes.threads.size, 0);
    assert.ok(Number.isFinite(shapes.y));
    assert.equal(pick(shapes, {x: 600, y: shapes.y - 100}, one), undefined);
    assert.match(shapes.label, new RegExp(`${notes.length} notes`));
  }
});

// node --test sankey.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Element, frames, play, resize} from './fake-page.mjs';
import {byKind, byProject, byTopic} from './groups.js';
import {arrange, boxesOf, createSankey, namesOf, partsOf, pick, placeOf} from './sankey.js';
import {placeCard} from './stage.js';

const SIZES = [
  {width: 960, height: 640},
  {width: 460, height: 640},
  {width: 760, height: 400},
  {width: 1600, height: 1000},
];
const [SIZE] = SIZES;
const NEAR = 1e-6;

const note = (path, tags = []) => ({path, links: [], tags, repos: []});
/** Notes of a project in a folder. One in seven has no topic, the others have one of twelve, with names as long as real ones. */
const folder = (project, kind, count) => Array.from({length: count}, (_, i) => note(`repos/${project}/${kind}n${i}.md`, i % 7 === 3 ? [] : [`topic-of-many-${(i * i + kind.length) % 12}`]));

/** The shape of a real vault: nearly all the notes in one project, most of the others with one or two. */
const uneven = [
  ...folder('large', 'rules/', 241),
  ...folder('large', 'decisions/', 78),
  ...folder('large', 'feedbacks/', 68),
  ...folder('large', '', 6),
  ...folder('second', 'decisions/', 7),
  ...folder('third', 'feedbacks/', 4),
  ...folder('fourth', '', 3),
  ...folder('fifth', '', 2),
  ...folder('sixth', 'feedbacks/', 2),
  ...['a', 'b', 'c', 'd'].flatMap(name => folder(name, '', 1)),
  note('README.md'),
];
const projects = Array.from({length: 40}, (_, i) => ['rules/', 'decisions/', ''].flatMap(kind => folder(`project-${i}`, kind, 1 + ((i * 7) % 5)))).flat();
/** One project has nearly everything, and there are too many others for each to have its line. */
const crowded = [...folder('large', 'rules/', 400), ...Array.from({length: 60}, (_, i) => folder(`project-${i}`, 'decisions/', 1)).flat()];

/** What a view is given, and in `opened` what its clicks open. */
function given(notes, look = {}) {
  const opened = [];
  const open = id => opened.push(id);
  const grouping = byProject(notes);
  return {notes, display: {by: 'project', strength: 1}, look: {projects: grouping, kinds: byKind(grouping), topics: byTopic(notes), ...look}, openNote: open, openGroup: open, scale: 1, opened};
}
const vaults = Object.entries({uneven, projects, crowded, one: folder('one', '', 1), alike: folder('one', 'rules/', 30), none: []});
/** Every vault in every size. */
const all = vaults.flatMap(([name, notes]) => SIZES.map(size => ({name: `${name}, ${size.width} by ${size.height}`, notes, size, ...arrange(given(notes), size)})));

const sum = list => list.reduce((total, value) => total + value, 0);
const nodeOf = ({nodes}, name) => nodes.find(node => node.name === name);
const middleOf = ({x, y, height}) => ({x: x + 1, y: y + height / 2});
/** A place in the middle of a flow, from 0 at its start to 1 at its end. */
function along({from, to, start, end}, part) {
  const [y, toY] = [start, end].map(side => side.y + side.height / 2);
  return {x: from.x + 6 + part * (to.x - from.x - 6), y: y + (toY - y) * part * part * (3 - 2 * part)};
}

test('counts each note once in each column', () => {
  for (const {name, notes, nodes} of all) {
    for (const column of [0, 1, 2]) {
      const own = nodes.filter(node => node.column === column);
      assert.equal(sum(own.map(({size}) => size)), notes.length, name);
      assert.deepEqual(own.flatMap(({tracks}) => tracks.map(({path}) => path)).sort(), notes.map(({path}) => path).sort(), name);
    }
  }
});

test('what enters a node leaves it', () => {
  for (const {name, nodes, flows} of all) {
    for (const node of nodes) {
      const entering = sum(flows.filter(({to}) => to === node).map(({tracks}) => tracks.length));
      const leaving = sum(flows.filter(({from}) => from === node).map(({tracks}) => tracks.length));
      assert.deepEqual([entering, leaving], [node.column > 0 ? node.size : 0, node.column < 2 ? node.size : 0], `${name}: ${node.name}`);
    }
  }
});

test('stacks flows inside their node, without overlap, in the order of the nodes they go to', () => {
  for (const {name, nodes, flows} of all) {
    for (const node of nodes) {
      for (const [end, own, other] of [
        ['start', 'from', 'to'],
        ['end', 'to', 'from'],
      ]) {
        const stack = flows.filter(flow => flow[own] === node).sort((a, b) => a[end].y - b[end].y);
        for (const [i, flow] of stack.entries()) {
          const {y, height} = flow[end];
          const last = stack[i - 1];
          assert.ok(y >= (last ? last[end].y + last[end].height : node.y) - NEAR, `${name}: ${node.name}`);
          assert.ok(y + height <= node.y + node.height + NEAR, `${name}: ${node.name}`);
          assert.ok(!last || flow[other].y > last[other].y, `${name}: ${node.name}`);
        }
      }
    }
  }
});

test('fits every node in the view, without overlap, also with 40 projects', () => {
  for (const {name, nodes, size} of all) {
    for (const column of [0, 1, 2]) {
      const own = nodes.filter(node => node.column === column).sort((a, b) => a.y - b.y);
      for (const [i, {x, y, height}] of own.entries()) {
        assert.ok(height > 0 && y > (own[i - 1] ? own[i - 1].y + own[i - 1].height : 0), name);
        assert.ok(y + height < size.height && x > 0 && x < size.width, name);
      }
    }
  }
});

test('gives a project of one note its least height, and its line', () => {
  for (const size of SIZES) {
    const {nodes, flows} = arrange(given(uneven), size);
    const own = nodes.filter(({column}) => column === 0).sort((a, b) => a.y - b.y);
    assert.equal(own.find(({name}) => name === 'a').height, 3);
    for (const [i, node] of own.entries()) if (i) assert.ok(middleOf(node).y - middleOf(own[i - 1]).y >= 14 - NEAR, node.name);
    for (const {start, end} of flows) assert.ok(Math.min(start.height, end.height) >= 1.5 - NEAR);
  }
});

test('keeps the largest far larger, however many small ones there are', () => {
  for (const size of SIZES) {
    const shapes = arrange(given(crowded), size);
    assert.ok(nodeOf(shapes, 'large').height > 20 * nodeOf(shapes, 'project-1').height, `${size.width} by ${size.height}`);
  }
});

test('orders nodes to limit crossings, with the notes left over last', () => {
  const crossings = ({flows}) => {
    let count = 0;
    for (const [i, one] of flows.entries()) {
      for (const other of flows.slice(i + 1).filter(({from}) => from.column === one.from.column)) {
        if ((one.from.y - other.from.y) * (one.to.y - other.to.y) < 0) count += one.tracks.length * other.tracks.length;
      }
    }
    return count;
  };
  // The largest project has the two smallest kinds: by size alone, its flows would cross those of the other.
  const apart = [...folder('a', 'x/', 6), ...folder('a', 'y/', 4), ...folder('b', 'z/', 7)].map(({path}) => note(path, [`topic-${path.split('/')[2]}`]));
  assert.equal(crossings(arrange(given(apart), SIZE)), 0);
  for (const {name, nodes} of all) {
    for (const node of nodes.filter(({id}) => !id)) assert.ok(nodes.every(({column, y}) => column !== node.column || y <= node.y), name);
  }
});

test('names every group of the vault, whole, inside the view, and no name covers another', () => {
  for (const {name, nodes, size, ...shapes} of all) {
    const names = namesOf({nodes, ...shapes}, 1);
    for (const [i, one] of names.entries()) {
      assert.ok(one.left >= 0 && one.right <= size.width && one.top >= 0 && one.bottom <= size.height, `${name}: ${one.title}`);
      for (const other of names.slice(i + 1)) assert.ok(one.right <= other.left || other.right <= one.left || one.bottom <= other.top + NEAR || other.bottom <= one.top + NEAR, `${name}: ${one.title}, ${other.title}`);
    }
    if (!name.startsWith('uneven')) continue;
    assert.deepEqual(names.map(({title}) => title).sort(), nodes.map(node => node.name).sort(), name);
  }
});

test('names the largest first where there is no room for all, and more of them closer', () => {
  const shapes = arrange(given(crowded), {width: 960, height: 400});
  const names = scale => namesOf(shapes, scale).filter(({node}) => node.column === 0);
  assert.ok(names(1).some(({title}) => title === 'large'));
  assert.ok(names(1).length < 61);
  assert.equal(names(6).length, 61);
});

test('shortens a name that would take the place of the flows', () => {
  const shapes = arrange(given(folder('a-project-with-a-name-that-goes-on-and-on-and-on', 'rules/', 3)), {width: 460, height: 400});
  const [{title, left}] = namesOf(shapes, 1).filter(({node}) => node.column === 0);
  assert.ok(title.endsWith('\u2026') && left >= 0);
});

test('finds what is under a place: a node, its name, a flow or nothing', () => {
  for (const size of SIZES) {
    const one = given(uneven);
    const shapes = arrange(one, size);
    for (const node of shapes.nodes) assert.equal(pick(shapes, middleOf(node), one).title, node.name);
    for (const {node, left, right, top, bottom} of namesOf(shapes, 1)) assert.equal(pick(shapes, {x: (left + right) / 2, y: (top + bottom) / 2}, one).title, node.name);
    // A flow is under others at places, never all along.
    for (const flow of shapes.flows) assert.ok([0.1, 0.3, 0.5, 0.7, 0.9].some(part => pick(shapes, along(flow, part), one)?.key === flow.key), flow.key);
    assert.equal(pick(shapes, {x: 2, y: 2}, one), undefined);
    assert.equal(pick(shapes, {x: size.width / 2, y: size.height - 1}, one), undefined);
  }
});

test('tells the numbers of a node: its share of the vault, and the largest groups on its way', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZE);
  const {title, lines} = pick(shapes, middleOf(nodeOf(shapes, 'decisions')), one);
  assert.equal(title, 'decisions');
  assert.deepEqual(lines.slice(0, 2), ['85 notes, 20% of the vault', 'From large 78']);
  assert.ok(lines.slice(2).some(line => line.startsWith('To #topic-')));
  // Five groups, then how many more there are.
  assert.equal(lines.length, 7);
  assert.match(lines.at(-1), /^and \d+ more$/);
  // Notes are left over in each column: the card tells which one.
  assert.deepEqual(pick(shapes, middleOf(nodeOf(shapes, 'a')), one).lines, ['1 note, 0.24% of the vault', 'To other kinds 1', 'To #topic-of-many-0 1']);
});

test('a click filters by a node, or by the end of a flow, and opens a note that flows alone', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZE);
  const flowOf = (from, to) => shapes.flows.find(flow => flow.from.name === from && flow.to.name === to);
  pick(shapes, middleOf(nodeOf(shapes, 'large')), one).open();
  pick(shapes, middleOf(nodeOf(shapes, 'rules')), one).open();
  pick(shapes, along(flowOf('large', 'rules'), 0.5), one).open();
  assert.deepEqual(one.opened.splice(0), ['repos/large/', '/rules/', '/rules/']);
  // Close to its start, nothing else is over it.
  const {from, start} = flowOf('a', 'Other notes');
  const alone = pick(shapes, {x: from.x + 12, y: start.y + start.height / 2}, one);
  assert.deepEqual([alone.title, ...alone.lines], ['a to other kinds', 'n0', '1 note, 0.24% of the vault', 'To #topic-of-many-0 1']);
  alone.open();
  assert.deepEqual(one.opened, ['repos/a/n0.md']);
  // The notes left over have nothing to type in the filter.
  const rest = shapes.nodes.find(({id, column}) => !id && column === 1);
  assert.equal(pick(shapes, middleOf(rest), one).open, undefined);
});

test('lights of each flow the part made by some notes, side by side with those of the same way', () => {
  const {nodes, flows} = arrange(given(uneven), SIZE);
  const topics = nodes.filter(({column}) => column === 2);
  for (const flow of flows.filter(({from}) => from.column === 0)) {
    const parts = topics.map(({tracks}) => partsOf(flow, new Set(tracks.map(({path}) => path)))).filter(({length}) => length);
    for (const {length} of parts) assert.equal(length, 1);
    // Together, the topics make the whole flow, one after the other.
    const ordered = parts.flat().sort((a, b) => a.from - b.from);
    for (const [i, {from}] of ordered.entries()) assert.ok(Math.abs(from - (ordered[i - 1]?.to ?? 0)) < NEAR);
    assert.ok(Math.abs(ordered.at(-1).to - 1) < NEAR);
  }
  assert.deepEqual(partsOf(flows[0], new Set(['nowhere.md'])), []);
});

test('lights each note where its way goes, however far apart the notes of a filter are', () => {
  const {flows} = arrange(given(uneven), SIZE);
  for (const flow of flows) {
    const {from, tracks, start, end} = flow;
    const [leave, enter] = from.column ? [2, 3] : [0, 1];
    for (const {path, heights} of tracks) {
      const [part, ...more] = partsOf(flow, new Set([path]));
      assert.equal(more.length, 0);
      for (const [y, side] of [[heights[leave], start], [heights[enter], end]]) assert.ok(y > side.y + part.from * side.height && y < side.y + part.to * side.height, path);
    }
    const apart = new Set(tracks.filter((_, i) => i % 2 === 0).map(({path}) => path));
    const shares = partsOf(flow, apart).map(part => part.to - part.from);
    assert.equal(shares.length, apart.size);
    assert.ok(Math.abs(sum(shares) - apart.size / tracks.length) < NEAR);
  }
});

test('has room for the captions of the columns, also with short names', () => {
  for (const {name, size, xs} of all) assert.ok(xs[0] + 6 - 'projects'.length * 6.7 >= 0 && xs[2] + 'topics'.length * 6.7 <= size.width, name);
});

test('leads each note through its three nodes, and places it on the middle one', () => {
  const one = given(uneven);
  const shapes = arrange(one, SIZE);
  for (const {path} of uneven) {
    const {nodes, heights} = shapes.tracks.get(path);
    const [project, kind, topic] = nodes;
    for (const [y, node] of [heights[0], heights[1], heights[2], heights[3]].map((y, i) => [y, [project, kind, kind, topic][i]])) assert.ok(y > node.y && y < node.y + node.height, path);
    const {x, y, radius} = placeOf(shapes, path, one);
    assert.ok(x > kind.x && x < kind.x + 10 && y > kind.y && y < kind.y + kind.height && radius > 0, path);
  }
  assert.equal(placeOf(shapes, 'nowhere.md', one), undefined);
  // Rings start as close to the note when the view is zoomed.
  const radiusAt = scale => scale * placeOf(shapes, uneven[0].path, {...one, scale}).radius;
  assert.equal(radiusAt(1), radiusAt(16));
});

/** The view on a page of its own. */
function start(notes) {
  const ink = [200, 200, 200, 1];
  const look = {...given(notes).look, colors: {ink, back: ink, hud: ink, rest: ink, written: ink, font: 'mono'}, colorOf: () => ink, vaultPath: '/vault'};
  const parent = new Element();
  const view = createSankey(parent, {openNote() {}, openGroup() {}});
  const show = more => view.show(notes, {by: 'project', strength: 1}, {...look, ...more});
  show();
  resize(SIZE.width, SIZE.height);
  play(1000);
  return {parent, view, show};
}

test('tells the card where the names are, and which ones are lit', () => {
  const one = {...given(uneven), ...SIZE, eye: {x: 30, y: -20}, scale: 2};
  const shapes = arrange(one, SIZE);
  const {x, y} = middleOf(shapes.nodes.findLast(({column, id}) => column === 2 && id));
  const pointed = pick(shapes, {x, y}, one);
  const boxes = boxesOf(shapes, {...one, pointed});
  const names = namesOf(shapes, one.scale);
  assert.equal(boxes.length, names.length + 3, 'and the names of the columns');
  for (const [i, {left, top, node}] of names.entries()) {
    assert.ok(Math.abs(boxes[i].left - (30 + 2 * left)) < NEAR && Math.abs(boxes[i].top - (2 * top - 20)) < NEAR);
    const isLit = node.tracks.some(track => pointed.tracks.includes(track));
    assert.equal(boxes[i].weight > 1, isLit, node.name);
  }
});

test('the card hides no lit name in a view of a usual size, whatever is pointed at', () => {
  const one = {...given(uneven), ...SIZE, eye: {x: 0, y: 0}};
  const shapes = arrange(one, SIZE);
  for (const node of shapes.nodes) {
    const pointed = pick(shapes, middleOf(node), one);
    const card = {width: 210, height: 26 + 16 * pointed.lines.length};
    const {hidden} = placeCard(boxesOf(shapes, {...one, pointed}), SIZE, card);
    assert.equal(hidden, 0, node.name);
  }
});

test('draws every vault, with a filter, a note open and something under the pointer, then rests', () => {
  for (const [name, notes] of vaults) {
    const {parent, view, show} = start(notes);
    show({lit: new Set(notes.slice(0, 1).map(({path}) => path)), openPath: notes[0]?.path});
    const [canvas, card] = parent.children;
    for (let x = 0; x < 960; x += 40) canvas.send('pointermove', x, 320);
    const {x, y} = notes.length ? middleOf(arrange(given(notes), SIZE).nodes[0]) : {x: 480, y: 320};
    canvas.send('pointermove', x, y);
    assert.equal(card.hidden, !notes.length, name);
    play(1000);
    assert.equal(frames.size, 0, name);
    assert.ok(parent.ariaLabel.includes(`${notes.length} note`), name);
    view.remove();
  }
});

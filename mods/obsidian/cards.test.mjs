// node --test cards.test.mjs
// The same group, or the same note, tells the same in each view.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import './fake-page.mjs';
import * as arc from './arc.js';
import * as chord from './chord.js';
import {byKind, byProject, byTopic, pairsOf} from './groups.js';
import * as matrix from './matrix.js';
import * as sankey from './sankey.js';

const SIZE = {width: 1200, height: 900};
const note = (path, more = {}) => ({path, links: [], tags: [], repos: [], ...more});
/** Notes in a folder, each with what `more` gives it. */
const folder = (name, count, more = () => ({})) => Array.from({length: count}, (_, i) => note(`${name}/n${i}.md`, more(i)));

function given(notes, by = 'project') {
  const projects = byProject(notes);
  const topics = byTopic(notes);
  const look = {projects, topics, kinds: byKind(projects), coloring: by === 'topic' ? topics : projects};
  return {notes, display: {by, tags: true, scale: 1, strength: 1}, look, openNote() {}, openGroup() {}, eye: {x: 0, y: 0}, scale: 1, ...SIZE};
}

/** Where a group is in each diagram that has groups. */
const PLACES = {
  arc({groups, y}, isIt) {
    const {x, width} = groups.find(isIt);
    return {x: x + width / 2, y: y + 14};
  },
  chord({arcs, ring, x, y}, isIt) {
    const {from, to} = arcs.find(isIt);
    return {x: x + ring * Math.cos((from + to) / 2), y: y + ring * Math.sin((from + to) / 2)};
  },
  matrix({groups, unit, x, y}, isIt) {
    const {start, width} = groups.find(isIt);
    return {x: x - 14, y: y + (start + width / 2) * unit};
  },
};

/** What its card tells in each of them. */
const cardsOf = (frame, id) =>
  Object.entries({arc, chord, matrix}).map(([name, {arrange, pick}]) => {
    const shapes = arrange(frame, SIZE);
    return pick(shapes, PLACES[name](shapes, group => group.id === id), frame).lines;
  });

test('a topic tells its notes and all those that have its tag, then the five it shares the most notes with', () => {
  const notes = [
    ...folder('a', 40, () => ({tags: ['wide']})),
    ...Array.from({length: 8}, (_, i) => folder(`b${i}`, 5, () => ({tags: ['wide', `t${i}`]}))).flat(),
    ...folder('c', 20),
  ];
  const frame = given(notes, 'topic');
  const expected = ['40 notes here, 80 with this tag', ...[0, 1, 2, 3, 4].map(i => `5 shared notes with #t${i}`), 'and 3 more'];
  assert.deepEqual(cardsOf(frame, '#wide'), [expected, expected, expected]);

  const shapes = sankey.arrange(frame, SIZE);
  const {x, y, height} = shapes.nodes.find(({id}) => id === '#wide');
  const {lines} = sankey.pick(shapes, {x: x + 3, y: y + height / 2}, frame);
  assert.deepEqual(lines.slice(0, 2), ['40 notes, 40% of the vault', '80 with this tag']);
});

test('two notes that link to each other are one link, and a project cited by its repository is told apart', () => {
  const notes = [...folder('one', 40), ...folder('two', 30), note('one/a.md', {links: ['two/b.md']}), note('two/b.md', {links: ['one/a.md']}), note('one/c.md', {repos: ['two']})];
  const expected = ['42 notes', '1 link and 1 citation with two'];
  assert.deepEqual(cardsOf(given(notes), 'one/'), [expected, expected, expected]);
  assert.deepEqual(pairsOf(notes, byProject(notes)).map(({joins}) => joins.length), [2]);
});

test('a note tells its first tags, and how many others it has', () => {
  const notes = folder('one', 60);
  notes[0].tags = Array.from({length: 8}, (_, i) => `t${i}`);
  const frame = given(notes);
  const shapes = arc.arrange(frame, SIZE);
  const {x} = shapes.spots.get('one/n0.md');
  assert.deepEqual(arc.pick(shapes, {x, y: shapes.y}, frame).lines, ['one', '0 links', '#t0 #t1 #t2 #t3 #t4 #t5 and 2 more']);
});

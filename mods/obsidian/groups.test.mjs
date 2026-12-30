// node --test groups.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {byKind, byProject, byTopic, groupLines, groupsOf, pairsOf} from './groups.js';
import {matching} from './tree.js';

const note = (path, tags = []) => ({path, links: [], tags, repos: []});

test('the kind of a note is the folder it is in, inside its project', () => {
  const notes = ['repos/one/rules/a.md', 'repos/one/b.md', 'repos/two/decisions/old/c.md', 'repos/two/d.md', 'profile/e.md', 'f.md'].map(path => note(path));
  const kinds = byKind(byProject(notes));
  assert.deepEqual(
    notes.map(item => kinds.name(kinds.of(item))),
    ['rules', 'Other notes', 'decisions', 'Other notes', 'Other notes', 'Other notes'],
  );
  // Its id is what to type in the filter.
  assert.deepEqual(matching(notes, kinds.of(notes[0])), [notes[0]]);
});

test('a click on a group keeps as many notes as its card tells, with tags in tags and folders of the same name', () => {
  const some = (number, folder, tags) => Array.from({length: number}, (_, i) => note(`${folder}/${i}.md`, tags));
  const notes = [...some(10, 'Archive', ['work']), ...some(5, 'Projects/Archive', ['work/alpha']), ...some(9, 'Projects', ['work', 'x']), ...some(3, 'Plans', ['work/alpha', 'work/beta']), ...some(2, 'Homework')];
  for (const grouping of [byProject(notes), byTopic(notes)]) {
    for (const group of groupsOf(notes, grouping)) {
      const [first] = groupLines(group, [], grouping);
      const [, told] = (/(\d+) with this tag/.exec(first) ?? /^(\d+)/.exec(first)).map(Number);
      if (group.id) assert.equal(matching(notes, group.id).length, told, `${group.id}: ${first}`);
      else assert.equal(told, 2);
    }
  }
});

test('by topic, a note joins each two of its topics', () => {
  const notes = [note('a.md', ['x', 'y', 'z']), note('b.md', ['x', 'y']), note('c.md', ['x'])];
  assert.deepEqual(
    pairsOf(notes, byTopic(notes)).map(({ids, joins}) => [ids.join(' '), joins.length]),
    [
      ['#x #y', 2],
      ['#x #z', 1],
      ['#y #z', 1],
    ],
  );
});

// node --test side.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';
import './fake-page.mjs';
import {legendItems, pairItems, propertyList, writeItems} from './side.js';
import {ago} from './writes.js';

/** The text of an element, as it is read. */
const textOf = item => (item.children ? item.children.map(textOf).join(' ').replace(/\s+/g, ' ').trim() : String(item));

test('lists each group with its color, as a button that filters by it, but for the notes left over', () => {
  const groups = [
    {id: 'a/', name: 'a', size: 1200},
    {id: '', name: 'Other notes', size: 2},
  ];
  const [one, rest] = legendItems(groups, {colorOf: id => (id ? [1, 2, 3, 1] : [4, 5, 6, 1]), filter: 'a/'}).map(({children}) => children[0]);
  assert.deepEqual([one, rest].map(textOf), ['a 1,200', 'Other notes 2']);
  assert.deepEqual([one.type, one.ariaPressed, one.dataset.filter], ['button', true, 'a/']);
  assert.deepEqual([rest.type, rest.dataset.filter], [undefined, undefined]);
  assert.notEqual(one.children[0].style.background, rest.children[0].style.background);
  // The title is on the name, which can be cut: on the button, a screen reader would say it twice.
  assert.deepEqual([one.title, one.children[1].title], [undefined, 'a']);
});

test('lists the latest writes, and lights up those just written', () => {
  const now = Date.now();
  const notes = [
    {path: 'a/one.md', written: now - 60_000},
    {path: 'two.md', written: now - 7_200_000},
  ];
  const items = writeItems(notes, {projectOf: ({path}) => path.startsWith('a/') && 'a', fresh: new Set(['a/one.md']), now});
  assert.deepEqual(items.map(textOf), [`one a, ${ago(notes[0].written, now)}`, `two ${ago(notes[1].written, now)}`]);
  assert.deepEqual(items.map(({className}) => className), ['written', '']);
  assert.equal(items[0].children[0].dataset.note, 'a/one.md');
});

test('lists the properties of a note, however many it has', () => {
  const {children} = propertyList([['tags', ['<a>#x</a>']], ['empty', []], ['both', ['1', '2']]]);
  assert.deepEqual(children.map(({innerHTML, children: [text]}) => innerHTML ?? text), ['tags', '<a>#x</a>', 'empty', '', 'both', '1', '2']);
  // A call can't take as many arguments.
  assert.equal(propertyList(Array.from({length: 200_000}, (_, i) => [String(i), []])).children.length, 400_000);
});

test('lists the pairs of projects with the notes that join them, and leaves open those that were', () => {
  const pairs = [{ids: ['a/', 'b/'], joins: [{from: 'a/1.md', to: 'b/2.md', group: 'b/'}, {from: 'a/3.md', group: 'b/'}]}];
  const name = id => id.slice(0, -1);
  const [pair] = pairItems(pairs, name, new Set());
  const [summary, list] = pair.children;
  assert.equal(pair.open, false);
  assert.equal(textOf(summary), 'a and b 2');
  assert.deepEqual(list.children.map(textOf), ['1 to 2', '3 to b']);
  assert.equal(pairItems(pairs, name, new Set([summary.dataset.pair]))[0].open, true);
  const many = [{ids: ['a/', 'b/'], joins: Array.from({length: 200_000}, (_, i) => ({from: `a/${i}.md`, group: 'b/'}))}];
  assert.equal(pairItems(many, name, new Set())[0].children[1].children.length, 200_000);
});

// node --test queue.test.mjs
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {oneAtATime} from './queue.js';

test('reads once at a time, and once more with all that was asked meanwhile', async () => {
  const asked = [];
  const ends = [];
  const load = oneAtATime(given => {
    asked.push(given);
    return new Promise(end => ends.push(end));
  });
  const all = load();
  load({refresh: true});
  load();
  assert.deepEqual(asked, [{}]);
  ends.shift()();
  await wait(0);
  assert.deepEqual(asked, [{}, {refresh: true}]);
  ends.shift()();
  await all;
  assert.equal(asked.length, 2);
});

test('reads again after a failure', async () => {
  let isBroken = true;
  let reads = 0;
  const load = oneAtATime(async () => {
    if (isBroken) throw new Error('broken');
    reads++;
  });
  await assert.rejects(load(), /broken/);
  isBroken = false;
  await load();
  assert.equal(reads, 1);
});

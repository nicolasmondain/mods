import assert from 'node:assert/strict';
import {test} from 'node:test';

import {decide, type ModEvent} from './decide.ts';
import {BANNER_DETAIL, BANNER_TEXT, bannerDetail} from './host.ts';

const started = (text = 'fix the bug'): ModEvent => ({type: 'turn.started', text});
const said = (text: string): ModEvent => ({type: 'assistant.delta', text});
const finished = (status = 'completed'): ModEvent => ({type: 'turn.finished', status});

const card = (requestId: string): ModEvent => ({type: 'approval.request', requestId});
const answered = (requestId: string): ModEvent => ({type: 'approval.resolved', requestId});
const subagent = (agentId: string): ModEvent => ({type: 'agent.started', agentId});
const subagentDone = (agentId: string): ModEvent => ({type: 'agent.finished', agentId});
const job = (jobId: string, state: string): ModEvent => ({type: 'job.updated', jobId, state});

const turn = (...extra: ModEvent[]): ModEvent[] => [started(), ...extra, finished()];

test('shows after a completed turn whose reply asks nothing', () => {
  assert.deepEqual(decide(turn(said('Done, the tests pass.'))), {show: true, reason: 'idle'});
});

test('joins a reply streamed as several deltas', () => {
  assert.deepEqual(decide(turn(said('Done, '), said('the tests '), said('pass.'))), {show: true, reason: 'idle'});
});

test('finds a question asked in an earlier delta of the same reply', () => {
  assert.deepEqual(decide(turn(said('Which branch? '), said('I used main by default.'))), {
    show: false,
    reason: 'question-asked',
  });
});

// Werk keeps one assistant message open across the events that add no transcript item — a background command's
// state or output, the context counter, the model status, a memory recall — so a delta after one of them still
// belongs to the same reply (transcript-reducer.ts: assistant.delta joins the last assistant item, and job.updated,
// tool.output, tool.finished, context.updated, model.status, memory.recalled, approval.resolved and the agent.*
// events update an existing item in place).
const quiet: ModEvent[] = [
  job('j1', 'exited'),
  {type: 'tool.output'},
  {type: 'tool.finished'},
  {type: 'context.updated'},
  {type: 'model.status'},
  {type: 'memory.recalled'},
  {type: 'approval.resolved'},
  {type: 'agent.started'},
  {type: 'agent.tool'},
  {type: 'agent.step'},
  {type: 'agent.finished'},
];

for (const event of quiet) {
  test(`finds a question split by ${event.type}`, () => {
    assert.deepEqual(decide(turn(said('Which branch? '), event, said('I used main.'))), {
      show: false,
      reason: 'question-asked',
    });
  });

  test(`shows for a clean reply split by ${event.type}`, () => {
    assert.deepEqual(decide(turn(said('Done, '), event, said('the tests pass.'))), {show: true, reason: 'idle'});
  });
}

test('shows after a completed turn that said nothing', () => {
  assert.deepEqual(decide(turn()), {show: true, reason: 'idle'});
  assert.deepEqual(decide(turn({type: 'tool.started'})), {show: true, reason: 'idle'});
});

test('hides for a thread that never ran a turn', () => {
  assert.deepEqual(decide([]), {show: false, reason: 'no-turn'});
  assert.deepEqual(decide([job('j1', 'running')]), {show: false, reason: 'no-turn'});
});

test('hides when the last turn ended in anything but completed', () => {
  for (const status of ['failed', 'step-limit', 'context-full', 'interrupted', 'cancelled']) {
    assert.deepEqual(decide([started(), said('Done.'), finished(status)]), {
      show: false,
      reason: 'turn-not-completed',
    });
  }
});

test('hides while the last turn has not finished', () => {
  assert.deepEqual(decide([started(), said('Working on it.')]), {show: false, reason: 'turn-not-completed'});
});

test('reads the last turn only', () => {
  const earlier = [started(), said('Shall I continue?'), finished('failed')];

  assert.deepEqual(decide([...earlier, ...turn(said('Done.'))]), {show: true, reason: 'idle'});
});

test('hides while an approval card is open', () => {
  assert.deepEqual(decide(turn(card('r1'), said('Done.'))), {show: false, reason: 'approval-pending'});
});

test('shows once the card is answered', () => {
  assert.deepEqual(decide(turn(card('r1'), answered('r1'), said('Done.'))), {show: true, reason: 'idle'});
});

test('hides while a second card is still open', () => {
  assert.deepEqual(decide(turn(card('r1'), card('r2'), answered('r1'), said('Done.'))), {
    show: false,
    reason: 'approval-pending',
  });
});

test('hides while a subagent runs', () => {
  assert.deepEqual(decide(turn(subagent('a1'), said('Done.'))), {show: false, reason: 'subagent-running'});
});

test('shows once the subagent finished', () => {
  assert.deepEqual(decide(turn(subagent('a1'), subagentDone('a1'), said('Done.'))), {show: true, reason: 'idle'});
});

test('hides while one of two subagents still runs', () => {
  assert.deepEqual(decide(turn(subagent('a1'), subagent('a2'), subagentDone('a1'), said('Done.'))), {
    show: false,
    reason: 'subagent-running',
  });
});

test('hides while a background job runs', () => {
  assert.deepEqual(decide(turn(job('j1', 'running'), said('Done.'))), {show: false, reason: 'job-running'});
});

test('shows once the job exited', () => {
  assert.deepEqual(decide(turn(job('j1', 'running'), job('j1', 'exited'), said('Done.'))), {
    show: true,
    reason: 'idle',
  });
});

test('hides while one of two background jobs still runs', () => {
  const events = turn(job('j1', 'running'), job('j2', 'running'), job('j1', 'exited'), said('Done.'));

  assert.deepEqual(decide(events), {show: false, reason: 'job-running'});
});

test('shows when the last job state is stopped or ended', () => {
  for (const state of ['stopped', 'ended']) {
    assert.deepEqual(decide(turn(job('j1', 'running'), job('j1', state), said('Done.'))), {
      show: true,
      reason: 'idle',
    });
  }
});

test('hides for a job started in an earlier turn that still runs', () => {
  const earlier = [started(), job('j1', 'running'), said('Started the build.'), finished()];

  assert.deepEqual(decide([...earlier, ...turn(said('Meanwhile, done.'))]), {show: false, reason: 'job-running'});
});

test('hides when the final reply asks a question', () => {
  assert.deepEqual(decide(turn(said('Which branch should I use?'))), {show: false, reason: 'question-asked'});
});

test('reads only the last block of assistant text', () => {
  const asked = [started(), said('Shall I commit?'), {type: 'tool.started', callId: 'c1'}, said('Committed.'), finished()];

  assert.deepEqual(decide(asked), {show: true, reason: 'idle'});
});

test('starts a new reply after an event that adds a transcript item', () => {
  for (const item of [{type: 'mcp.update'}, {type: 'safety.notice'}, {type: 'turn.replied'}, {type: 'memory.updated'}])
    assert.deepEqual(decide(turn(said('Shall I commit?'), item, said('Committed.'))), {show: true, reason: 'idle'});
});

test('skips a last block with no text', () => {
  const events = [started(), said('Shall I commit?'), {type: 'tool.started', callId: 'c1'}, said('   '), finished()];

  assert.deepEqual(decide(events), {show: false, reason: 'question-asked'});
});

test('ignores a question mark outside the final reply', () => {
  const events = [
    {type: 'turn.started', text: 'why is it broken?'},
    {type: 'tool.started', callId: 'c1', tool: 'read_file', subject: 'what?.ts'},
    said('Done.'),
    finished(),
  ];

  assert.deepEqual(decide(events), {show: true, reason: 'idle'});
});

test('keeps the banner text and detail inside Werk limits', () => {
  assert.ok(BANNER_TEXT.length <= 80, `text is ${BANNER_TEXT.length} chars`);
  assert.ok(BANNER_DETAIL.length <= 120, `detail is ${BANNER_DETAIL.length} chars`);
  assert.equal(bannerDetail('feat/finished-conversations'), 'Vous pouvez la fermer — branche feat/finished-conversations');
  assert.ok(bannerDetail('a'.repeat(200)).length <= 120, 'a long branch is cut');
});

test('shows the plain detail when the thread has no branch', () => {
  assert.equal(bannerDetail(), BANNER_DETAIL);
  assert.equal(bannerDetail(undefined), BANNER_DETAIL);
  assert.equal(bannerDetail(''), BANNER_DETAIL);
});

test('cuts the branch name past 60 characters, ellipsis included', () => {
  const exact = 'a'.repeat(60);
  assert.equal(bannerDetail(exact), `Vous pouvez la fermer — branche ${exact}`);
  assert.equal(bannerDetail('a'.repeat(61)), `Vous pouvez la fermer — branche ${'a'.repeat(59)}…`);
});

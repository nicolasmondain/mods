// node --test
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test, {after} from 'node:test';

// host.ts reads ~/.adorno and runs the `gh` of ~/.local/bin first: a home folder of our own gives it both.
const home = mkdtempSync(join(tmpdir(), 'github-reviews-'));
process.env.HOME = process.env.USERPROFILE = home;
after(() => rmSync(home, {recursive: true, force: true}));

function ecrire(path, content, mode) {
  mkdirSync(dirname(join(home, path)), {recursive: true});
  writeFileSync(join(home, path), typeof content === 'string' ? content : JSON.stringify(content), {mode});
}

// The fake `gh` gives the first reply whose `si` words are all in the question.
ecrire('.local/bin/gh', `#!${process.execPath}
let question = '';
process.stdin.on('data', d => (question += d)).on('end', () => {
  const replies = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(join(home, 'gh.json'))}, 'utf8'));
  const found = replies.find(r => r.si.every(w => question.includes(w)));
  process.stdout.write(JSON.stringify(found ? {data: found.data, errors: found.errors} : {errors: [{message: 'No reply for ' + question}]}));
});
`, 0o755);
const MOI = {si: ['viewer{login}'], data: {viewer: {login: 'me'}}};
const github = (...replies) => ecrire('gh.json', [MOI, ...replies]);

const {default: mod} = await import('./host.ts');

function demarrer() {
  const rpc = {};
  const store = new Map();
  mod.onStart({
    storage: {get: k => store.get(k), set: (k, v) => void store.set(k, structuredClone(v)), delete: k => void store.delete(k), all: () => Object.fromEntries(store)},
    rpc: {handle: (name, fn) => (rpc[name] = fn)},
    ui: {registerRailPage() {}},
    emit() {},
    log: {info() {}, warn() {}, error() {}},
  });
  return {rpc};
}

const pr = (number, mine = []) => ({
  number, title: `PR ${number}`, url: `https://github.com/acme/app/pull/${number}`, updatedAt: `2026-01-0${number}T00:00:00Z`, additions: 1, deletions: 0,
  changedFiles: 1, headRefOid: 'abc', repository: {nameWithOwner: 'acme/app'}, author: {login: 'ana'}, mine: {nodes: mine},
});
const ENVOYEE = {state: 'COMMENTED', submittedAt: '2026-01-20T00:00:00Z', comments: {totalCount: 0}};

/** What the bot leaves on this computer for a PR. */
function analyse(number, {body = '', comments = []} = {}) {
  const dir = `.adorno/runs/review-requested-20260110T000000-1-1/pr-${number}`;
  ecrire(`${dir}/analysis.json`, {repo: 'acme/app', number, headSha: 'abc', analyzedAt: '2026-01-10T00:00:00Z', review: {state: 'none'}, draftBody: body || undefined});
  ecrire(`${dir}/review-final.json`, {body, comments});
}

analyse(1, {body: 'Looks good to me.'});
analyse(3);
analyse(4, {body: 'Written before my last review.'});
analyse(7, {comments: [{path: 'a.ts', line: 1, body: 'issue (blocking): x'}]});

test('a review is ready to send when it waits on GitHub or when the bot prepared it', async () => {
  github({si: ['search(', 'submittedAt'], data: {
    req: {nodes: [pr(1), pr(2), pr(3), pr(4, [ENVOYEE]), pr(7)]},
    mine: {nodes: [pr(4, [ENVOYEE]), pr(5, [{state: 'PENDING', submittedAt: null, comments: {totalCount: 2}}]), pr(6, [ENVOYEE])]},
  }});
  const {ok, erreur, prs} = await demarrer().rpc.liste({});
  assert.ok(ok, erreur);
  assert.deepEqual(Object.fromEntries(prs.map(p => [p.number, p.status])), {1: 'encours', 2: 'demandee', 3: 'demandee', 4: 'demandee', 5: 'encours', 7: 'encours'});
});

test('a text prepared with nothing to comment on is the final text', async () => {
  github({si: ['pullRequest(number:$num)'], data: {repository: {pullRequest: {...pr(1), id: 'PR_1', state: 'OPEN'}}}});
  const {ok, erreur, review} = await demarrer().rpc.pr({repo: 'acme/app', number: 1});
  assert.ok(ok, erreur);
  assert.equal(review.final, 'Looks good to me.');
  assert.deepEqual([review.pending, review.comments, review.brouillons], [null, [], []]);
});

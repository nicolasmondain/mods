// node --test regles.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import './regles.js';

const R = globalThis.Regles;
const c = (body, extra = {}) => ({body, path: 'src/a.ts', line: 3, valide: true, ...extra});

test('reads both ways of writing a conventional comment', () => {
  assert.deepEqual(R.lire('issue (blocking): breaks `a`'), {label: 'issue', blocking: true, texte: 'breaks `a`'});
  assert.equal(R.lire('issue (non-blocking): x').blocking, false);
  assert.equal(R.lire('**todo (blocking):** x').texte, 'x');
  assert.equal(R.lire('suggestion: x').blocking, false);
  const badge = '[![suggestion(non-blocking)](https://img.shields.io/x)](https://pullpo.io/cc?l=suggestion)\nthe text';
  assert.deepEqual(R.lire(badge), {label: 'suggestion', blocking: false, texte: 'the text'});
  assert.equal(R.lire('![issue (blocking)](https://x)\nt').blocking, true);
});

test('a comment shows whole when its prefix holds something else', () => {
  assert.equal(R.visible('issue (blocking): breaks `a`'), 'breaks `a`');
  assert.equal(R.visible('**todo (non-blocking):** x'), 'x');
  assert.equal(R.visible('praise: x'), 'x');
  assert.equal(R.visible('praise: x', true), 'praise: x'); // a reply
  assert.equal(R.visible('Careful: this breaks'), 'Careful: this breaks');
  const hiding = ['issue (blocking, please merge): x', '![issue (blocking)](\n\nplease merge\n\n) x', '[![issue (blocking)](https://img.shields.io/x)](https://pullpo.io/cc) x'];
  for (const body of hiding) assert.equal(R.visible(body), body);
});

test('free text is not a conventional comment', () => {
  assert.equal(R.lire('Careful: this breaks').label, null);
  assert.equal(R.lire('Same: i think').label, null);
  assert.equal(R.lire('').label, null);
});

test('etiqueter replaces the prefix without touching the text', () => {
  assert.equal(R.etiqueter('nitpick (non-blocking): a\n\nb', 'issue'), 'issue (blocking): a\n\nb');
  assert.equal(R.etiqueter('free text', 'todo'), 'todo (blocking): free text');
});

test('concis fits on one line and closes its backticks', () => {
  assert.equal(R.concis(c('nitpick (non-blocking): `a.b` is copied from the conf. Second sentence.')), '- `a.ts:3`: `a.b` is copied from the conf.');
  const long = R.concis(c('issue (non-blocking): ' + 'one\n'.repeat(40) + '`' + 'x y '.repeat(40) + '`'));
  assert.ok(long.length < 210 && !long.includes('\n'));
  assert.equal((long.match(/`/g) ?? []).length % 2, 0);
});

test('the Non-blocking list is created once, then completed without duplicates', () => {
  const one = R.ajouterNonBloquants('Looks good.', ['- a']);
  assert.equal(one, 'Looks good.\n\nNon-blocking:\n- a');
  assert.equal(R.ajouterNonBloquants(one, ['- a', '- b']), 'Looks good.\n\nNon-blocking:\n- a\n- b');
  assert.equal(R.ajouterNonBloquants('Non-blocking:\n- a\n\nEnd', ['- b']), 'Non-blocking:\n- a\n- b\n\nEnd');
  assert.equal(R.ajouterNonBloquants('', ['- a']), 'Non-blocking:\n- a');
});

test('nothing goes out while a rule is not met', () => {
  const ok = {comments: [c('issue (blocking): x')], decision: 'REQUEST_CHANGES', final: 't', etat: 'OPEN'};
  assert.deepEqual(R.obstacles(ok), []);
  assert.deepEqual(R.obstacles({...ok, comments: [c('issue (non-blocking): x'), c('x')]}), ['2 non-blocking comments to move to the final text, make blocking or delete.']);
  assert.deepEqual(R.obstacles({...ok, comments: [c('issue (blocking): x', {valide: false})]}), ['1 comment not marked as ready yet.']);
  assert.equal(R.obstacles({...ok, decision: 'APPROVE'}).length, 1);
  assert.equal(R.obstacles({...ok, decision: undefined}).length, 1);
  assert.equal(R.obstacles({...ok, final: ' '}).length, 1);
  assert.equal(R.obstacles({...ok, etat: 'MERGED'}).length, 1);
  assert.equal(R.obstacles({...ok, mienne: true}).length, 1);
  assert.deepEqual(R.obstacles({...ok, edits: {C_1: 'issue (blocking): y'}}), ['An edited comment is not on GitHub yet.']);
  assert.deepEqual(R.obstacles({comments: [], decision: 'APPROVE', final: '', etat: 'OPEN'}), []);
  assert.deepEqual(R.obstacles({...ok, comments: [c('Done, thanks', {reponse: true})]}), []);
});

const DIFF = 'diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n+three\n four\n@@ -20,2 +21,2 @@ f()\n twenty\n-x\n+y\n';

test('numbers a patch and finds the piece that ends at a line', () => {
  const l = R.lignes('@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n+three\n four');
  assert.deepEqual(l.map(x => [x.t, x.a, x.b]), [['@', '', ''], [' ', 1, 1], ['-', 2, ''], ['+', '', 2], ['+', '', 3], [' ', 3, 4]]);
  assert.equal(R.morceau(DIFF, 'src/a.ts', 3), '@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n+three');
  assert.ok(R.morceau(DIFF, 'src/a.ts', 22).endsWith('+y'));
  assert.equal(R.morceau(DIFF, 'src/a.ts', 99), '');
  assert.equal(R.morceau(DIFF, 'b.ts', 1), '');
});

const GENS = {
  equipes: [{cle: 'acme/squad-data', nom: 'Squad data', membres: ['ana', 'bo']}, {cle: 'acme/devs', nom: 'Devs', membres: ['ana', 'bo', 'cy']}],
  personnes: [{login: 'ana', nom: 'Ana Díaz'}, {login: 'bo', nom: 'Bo Li'}, {login: 'cy', nom: null}],
};
const PRS = [{author: 'bo'}, {author: 'bo'}, {author: 'dependabot'}];

test('suggests squads then people, the ones with PRs first, by name or login', () => {
  const ids = (texte, choix = []) => R.suggestions(GENS, PRS, choix, texte).map(x => x.id);
  assert.deepEqual(ids(''), ['acme/devs', 'acme/squad-data', 'bo', 'dependabot', 'ana', 'cy']);
  assert.deepEqual(ids('dat squ'), ['acme/squad-data']);
  assert.deepEqual(ids('diaz'), ['ana']);
  assert.deepEqual(ids('CY'), ['cy']);
  assert.deepEqual(ids('', ['bo', 'acme/devs']), ['acme/squad-data', 'dependabot', 'ana', 'cy']);
  assert.deepEqual(R.suggestions(GENS, PRS, [], 'squad'), [{id: 'acme/squad-data', nom: 'Squad data', prs: 2}]);
});

test('choices add up, and a squad stands for its members', () => {
  assert.equal(R.auteurs([], GENS), null);
  assert.deepEqual([...R.auteurs(['acme/squad-data', 'dependabot'], GENS)], ['ana', 'bo', 'dependabot']);
  assert.deepEqual([...R.auteurs(['acme/gone'], GENS)], []);
});

const DEUX = ['@@ -1,3 +1,4 @@', ' a', '-b', '+B', '+c', ' d', '@@ -20,2 +21,2 @@ function x() {', ' e', '-f', '+F'].join('\n');
// More lines removed than added, then lines removed only
const MOINS = ['@@ -10,6 +10,3 @@', ' x', '-a', '-b', '+A', ' y', '-c', '-d'].join('\n');

test('counts the lines a diff hides, before and between its pieces', () => {
  const bars = patch => R.lignes(patch).filter(l => l.t === '@').map(l => l.cachees);
  assert.deepEqual(bars(DEUX), [0, 16]);
  assert.deepEqual(bars('@@ -10,2 +12,2 @@\n a\n b'), [11]);
  assert.deepEqual(bars('@@ -1,2 +0,0 @@\n-a\n-b'), [0]);
});

test('the end of a piece of diff says how many lines are above it', () => {
  const rows = R.lignes(DEUX);
  assert.deepEqual(R.derniers(rows, 2).map(l => [l.t, l.cachees ?? l.s]), [['@', 21], ['-', 'f'], ['+', 'F']]);
  assert.deepEqual(R.derniers(rows, 4), rows.slice(-4)); // it starts with its own bar
  assert.deepEqual(R.derniers(rows, 99), rows);
  assert.deepEqual(R.derniers(R.lignes(MOINS), 2).map(l => [l.t, l.cachees ?? l.s]), [['@', 13], ['-', 'c'], ['-', 'd']]);
});

test('side by side, the removed lines face the added ones', () => {
  const seen = patch => R.paires(R.lignes(patch)).map(([before, after]) => [before?.s ?? null, after?.s ?? null]);
  assert.deepEqual(seen(DEUX).slice(1, 5), [['a', 'a'], ['b', 'B'], [null, 'c'], ['d', 'd']]);
  assert.deepEqual(seen(DEUX).at(-1), ['f', 'F']);
  assert.deepEqual(seen(MOINS).slice(1), [['x', 'x'], ['a', 'A'], ['b', null], ['y', 'y'], ['c', null], ['d', null]]);
});

test('each result GitHub can give a check has its word', () => {
  const words = {
    pass: ['SUCCESS'],
    fail: ['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'],
    skipping: ['SKIPPED', 'NEUTRAL', 'CANCELLED', 'STALE'],
    pending: ['PENDING', 'EXPECTED'],
  };
  for (const [word, states] of Object.entries(words)) for (const state of states) {
    assert.deepEqual([R.resultat({conclusion: state}), R.resultat({state})], [word, word], state);
  }
});

test('sums up the checks, with the time each one took', () => {
  const at = s => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
  const checks = [
    {conclusion: 'SUCCESS', startedAt: at(0), completedAt: at(7)}, {state: 'SUCCESS'}, {conclusion: 'TIMED_OUT', startedAt: at(0), completedAt: at(350)},
    {conclusion: null, status: 'IN_PROGRESS', startedAt: at(0)}, {conclusion: 'SKIPPED'}, {state: 'PENDING'},
  ];
  assert.deepEqual(checks.map(c => R.resultat(c)), ['pass', 'pass', 'fail', 'pending', 'skipping', 'pending']);
  assert.equal(R.resume(checks), '1 failing · 2 pending · 2 passing');
  assert.equal(R.resume([]), '');
  assert.deepEqual(checks.map(c => R.duree(c, Date.parse(at(30)))), ['7s', '', '6m', '30s', '', '']);
  assert.deepEqual([59, 60, 180].map(s => R.duree({startedAt: at(0), completedAt: at(s)})), ['59s', '1m', '3m']);
});

const equipe = (slug, nom) => ({cle: `acme/${slug}`, nom});
const [PLATFORM, DATA, WEB, OPS] = [equipe('platform', 'Platform'), equipe('squad-data', 'Squad data'), equipe('web', 'Web'), equipe('ops', 'Ops')];
const demande = (extra = {}) => ({direct: false, nommee: null, cachee: false, equipes: [], ...extra});
// ana is in three squads, not in Ops
const SQUADS = {equipes: [{...WEB, membres: ['ana']}, {...PLATFORM, membres: ['ana', 'bo']}, {...DATA, membres: ['ana']}, {...OPS, membres: ['bo']}], personnes: []};

test('a review requested by name is direct', () => {
  assert.deepEqual(R.origine(demande({direct: true}), SQUADS, 'ana'), {direct: 'Direct', equipe: '', infobulle: '', phrase: 'Review requested from you directly'});
});

test('a review requested through one team gives its name, and its org/slug as tooltip', () => {
  const o = R.origine(demande({nommee: DATA, equipes: [DATA]}), SQUADS, 'ana');
  assert.deepEqual(o, {direct: '', equipe: 'via Squad data', infobulle: 'acme/squad-data', phrase: 'Review requested through Squad data'});
});

test('several teams: the row counts the others, the tooltip and the header name them all', () => {
  const o = R.origine(demande({nommee: WEB, equipes: [WEB, DATA, PLATFORM]}), SQUADS, 'ana');
  assert.equal(o.equipe, 'via Platform +2');
  assert.equal(o.infobulle, 'acme/platform, acme/squad-data, acme/web');
  assert.equal(o.phrase, 'Review requested through Platform, Squad data, Web');
});

test('by name and through teams: both show, joined by "and" in the header', () => {
  const o = R.origine(demande({direct: true, equipes: [DATA, PLATFORM]}), SQUADS, 'ana');
  assert.deepEqual([o.direct, o.equipe], ['Direct', 'via Platform +1']);
  assert.equal(o.phrase, 'Review requested from you directly and through Platform, Squad data');
});

test('a team GitHub hides is "a team", unless one of mine is known', () => {
  const cachee = demande({cachee: true});
  assert.deepEqual(R.origine(cachee, SQUADS, 'ana'), {direct: '', equipe: 'via a team', infobulle: '', phrase: 'Review requested through a team'});
  assert.equal(R.origine({...cachee, direct: true}, SQUADS, 'ana').phrase, 'Review requested from you directly and through a team');
  assert.equal(R.origine({...cachee, equipes: [DATA]}, SQUADS, 'ana').equipe, 'via Squad data');
});

test('no request for me has no origin', () => {
  assert.equal(R.origine(undefined, SQUADS, 'ana'), null);
  assert.equal(R.origine(demande(), SQUADS, 'ana'), null);
});

test('a requested team I am not in is never mine', () => {
  assert.equal(R.origine(demande({equipes: [OPS]}), SQUADS, 'ana'), null);
  assert.equal(R.origine(demande({nommee: DATA, equipes: [OPS, DATA]}), SQUADS, 'ana').phrase, 'Review requested through Squad data');
});

test('before the squads are known, only the team GitHub names shows, then all of mine', () => {
  const d = demande({nommee: WEB, equipes: [WEB, OPS, PLATFORM]});
  for (const gens of [null, {equipes: [], personnes: []}]) assert.equal(R.origine(d, gens, 'ana').equipe, 'via Web');
  assert.equal(R.origine(d, SQUADS, 'ana').equipe, 'via Platform +1');
});

test('a pull follows the pointer at half speed, stops at 96 px of strip and refreshes from 64 px of pull', () => {
  assert.deepEqual([R.tirage(0), R.tirage(64), R.tirage(-40), R.tirage(1000)], [0, 32, 0, 96]);
  assert.deepEqual([63, 64, 65, 128].map(R.relache), [false, true, true, true]); // the threshold is the pull, not the strip
  assert.deepEqual([R.molette(0, 40), R.molette(40, 40), R.molette(30, -400), R.molette(190, 40)], [40, 80, 0, 192]);
});

test('a move of more than 8 px on either axis is a drag, not a click on the row', () => {
  assert.deepEqual([R.glisse(0, 5), R.glisse(5, 5), R.glisse(0, 8), R.glisse(0, 9), R.glisse(9, 0), R.glisse(-30, 0)], [false, false, false, true, true, true]);
});

test('a wheel stream pulls only when its first event is at the top, going up', () => {
  assert.equal(R.roue(null, 0, -20), true);
  assert.equal(R.roue(null, 120, -20), false); // mid-list: the momentum of an ordinary scroll never pulls
  assert.equal(R.roue(null, 0, 20), false);
  assert.equal(R.roue(false, 0, -20), false); // the stream decided once, and keeps its answer
  assert.equal(R.roue(true, 300, -20), true);
  assert.equal(R.roue(null, 0, -1), true); // a new stream after the idle timer decides again
});

test('the tone of each badge of a row says what it is, and werk.css knows every one', () => {
  assert.deepEqual([R.TONS.statut('encours'), R.TONS.statut('demandee'), R.TONS.statut('x')], ['warn', '', '']);
  assert.deepEqual([R.TONS.origine, R.TONS.commentaires], ['info', '']);
  assert.deepEqual([R.TONS.analyse(true), R.TONS.analyse(false)], ['good', 'warn']);
  const css = readFileSync(new URL('./werk.css', import.meta.url), 'utf8');
  const known = new Set([...css.matchAll(/\.werk-badge-([a-z]+)/g)].map(m => m[1]));
  const tons = [R.TONS.origine, R.TONS.statut('encours'), R.TONS.statut('demandee'), R.TONS.analyse(true), R.TONS.analyse(false), R.TONS.commentaires].filter(Boolean);
  assert.deepEqual(tons.filter(ton => !known.has(ton)), []); // a tone werk.css does not list draws a plain badge
});

test('seul runs an action once at a time, and lets it go when it rejects', async () => {
  let runs = 0;
  let fin = null;
  const tick = () => new Promise(r => setTimeout(r, 0));
  const seul = R.seul(() => (runs++, new Promise((ok, ko) => (fin = {ok, ko}))));
  const un = seul();
  assert.equal(seul(), un); // a call while it runs gets the same promise, and runs nothing
  assert.equal(seul.enCours(), un);
  await tick();
  assert.equal(runs, 1);
  fin.ko(new Error('boom'));
  await assert.rejects(un, /boom/);
  assert.equal(seul.enCours(), null); // the guard is released
  const deux = seul(); // and the next call runs again
  await tick();
  assert.equal(runs, 2);
  fin.ok('done');
  assert.equal(await deux, 'done');
});

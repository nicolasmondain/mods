// node --test regles.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import './regles.js';

const R = globalThis.Regles;
const c = (body, extra = {}) => ({body, path: 'src/a.ts', line: 3, valide: true, ...extra});

test('lit les deux écritures d\'un conventional comment', () => {
  assert.deepEqual(R.lire('issue (blocking): casse `a`'), {label: 'issue', blocking: true, texte: 'casse `a`'});
  assert.equal(R.lire('issue (non-blocking): x').blocking, false);
  assert.equal(R.lire('**todo (blocking):** x').texte, 'x');
  assert.equal(R.lire('suggestion: x').blocking, false);
  const badge = '[![suggestion(non-blocking)](https://img.shields.io/x)](https://pullpo.io/cc?l=suggestion)\nle texte';
  assert.deepEqual(R.lire(badge), {label: 'suggestion', blocking: false, texte: 'le texte'});
  assert.equal(R.lire('![issue (blocking)](https://x)\nt').blocking, true);
});

test('un texte libre n\'est pas un conventional comment', () => {
  assert.equal(R.lire('Attention : ça casse').label, null);
  assert.equal(R.lire('Same: i think').label, null);
  assert.equal(R.lire('').label, null);
});

test('etiqueter remplace le préfixe sans toucher au texte', () => {
  assert.equal(R.etiqueter('nitpick (non-blocking): a\n\nb', 'issue'), 'issue (blocking): a\n\nb');
  assert.equal(R.etiqueter('libre', 'todo'), 'todo (blocking): libre');
});

test('concis tient en une ligne et ferme ses backticks', () => {
  assert.equal(R.concis(c('nitpick (non-blocking): `a.b` is copied from the conf. Second sentence.')), '- `a.ts:3`: `a.b` is copied from the conf.');
  const long = R.concis(c('issue (non-blocking): ' + 'mot '.repeat(40) + '`' + 'x y '.repeat(40) + '`'));
  assert.ok(long.length < 210 && !long.includes('\n'));
  assert.equal((long.match(/`/g) ?? []).length % 2, 0);
});

test('la liste Non-blocking est créée une fois, puis complétée sans doublon', () => {
  const one = R.ajouterNonBloquants('Looks good.', ['- a']);
  assert.equal(one, 'Looks good.\n\nNon-blocking:\n- a');
  assert.equal(R.ajouterNonBloquants(one, ['- a', '- b']), 'Looks good.\n\nNon-blocking:\n- a\n- b');
  assert.equal(R.ajouterNonBloquants('Non-blocking:\n- a\n\nFin', ['- b']), 'Non-blocking:\n- a\n- b\n\nFin');
  assert.equal(R.ajouterNonBloquants('', ['- a']), 'Non-blocking:\n- a');
});

test('rien ne part tant qu\'une règle n\'est pas tenue', () => {
  const ok = {comments: [c('issue (blocking): x')], decision: 'REQUEST_CHANGES', final: 't', etat: 'OPEN'};
  assert.deepEqual(R.obstacles(ok), []);
  assert.equal(R.obstacles({...ok, comments: [c('issue (non-blocking): x')]}).length, 1);
  assert.equal(R.obstacles({...ok, comments: [c('issue (blocking): x', {valide: false})]}).length, 1);
  assert.equal(R.obstacles({...ok, decision: 'APPROVE'}).length, 1);
  assert.equal(R.obstacles({...ok, decision: undefined}).length, 1);
  assert.equal(R.obstacles({...ok, final: ' '}).length, 1);
  assert.equal(R.obstacles({...ok, etat: 'MERGED'}).length, 1);
  assert.equal(R.obstacles({...ok, mienne: true}).length, 1);
  assert.deepEqual(R.obstacles({comments: [], decision: 'APPROVE', final: '', etat: 'OPEN'}), []);
  assert.deepEqual(R.obstacles({...ok, comments: [c('Done, thanks', {reponse: true})]}), []);
});

const DIFF = 'diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,4 @@\n un\n-deux\n+DEUX\n+trois\n quatre\n@@ -20,2 +21,2 @@ f()\n vingt\n-x\n+y\n';

test('numérote un patch et retrouve le morceau d\'une ligne', () => {
  const l = R.lignes('@@ -1,3 +1,4 @@\n un\n-deux\n+DEUX\n+trois\n quatre');
  assert.deepEqual(l.map(x => [x.t, x.a, x.b]), [['@', '', ''], [' ', 1, 1], ['-', 2, ''], ['+', '', 2], ['+', '', 3], [' ', 3, 4]]);
  assert.equal(R.morceau(DIFF, 'src/a.ts', 3), '@@ -1,3 +1,4 @@\n un\n-deux\n+DEUX\n+trois');
  assert.ok(R.morceau(DIFF, 'src/a.ts', 22).endsWith('+y'));
  assert.equal(R.morceau(DIFF, 'src/a.ts', 99), '');
  assert.equal(R.morceau(DIFF, 'b.ts', 1), '');
});

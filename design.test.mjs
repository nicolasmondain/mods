// node --test design.test.mjs
// Finds the controls of a mod that keep the look of the browser. The rules are in AGENTS.md.
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';

const MODS = join(import.meta.dirname, 'mods');
/** Each control, and the class that gives it Werk's look. */
const CONTROLS = [
  [/<select\b[^>]*>|\b(?:h|el)\('select'[^)]*/g, /werk-select/],
  [/<input\b[^>]*type="checkbox"[^>]*>|\b(?:h|el)\('input', *\{[^}]*type: 'checkbox'[^}]*/g, /werk-checkbox|class: 'lu'/], // .lu: hidden, an icon stands for it
  [/<input\b[^>]*type="range"[^>]*>|\b(?:h|el)\('input', *\{[^}]*type: 'range'[^}]*/g, /werk-range/],
  [/<input\b(?![^>]*type="(?:checkbox|radio|range|hidden)")[^>]*>/g, /werk-input/],
  [/<summary\b[^>]*>|\b(?:h|el)\('summary'[^)]*|\bheading\('summary'[^)]*/g, /werk-fold|class: 'pli'/], // .pli: draws the same chevron
];

const ids = readdirSync(MODS, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => entry.name);
const sheets = ids.map(id => join(MODS, id, 'werk.css')).filter(existsSync);

for (const id of ids) {
  const files = readdirSync(join(MODS, id)).filter(name => /\.(html|js)$/.test(name));
  const sources = files.map(name => [name, readFileSync(join(MODS, id, name), 'utf8')]);

  test(`${id}: every control has the look of Werk`, () => {
    const bare = sources.flatMap(([name, text]) => CONTROLS.flatMap(([control, look]) => (text.match(control) ?? []).filter(found => !look.test(found)).map(found => `${name}: ${found}`)));
    assert.deepEqual(bare, []);
  });

  test(`${id}: a page that uses the kit loads werk.css before its own styles`, () => {
    if (!sources.some(([, text]) => /werk-(btn|input|textarea|select|checkbox|range|tab|badge|fold)\b/.test(text))) return;
    for (const [name, text] of sources.filter(([name]) => name.endsWith('.html'))) {
      assert.match(text.match(/<link rel="stylesheet"[^>]*>|<style/)?.[0] ?? '', /href="werk\.css"/, name);
    }
  });
}

test('werk.css is the same in every mod', () => {
  assert.ok(sheets.length);
  for (const sheet of sheets) assert.equal(readFileSync(sheet, 'utf8'), readFileSync(sheets[0], 'utf8'), sheet);
});

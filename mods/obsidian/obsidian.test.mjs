// node --test obsidian.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chmod, mkdir, mkdtemp, readdir, rm, stat, symlink, utimes, writeFile} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {after, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';

import {byProject, byTopic, groupsOf, numberGroups, pairsOf} from './groups.js';
import host from './host.ts';
import {lensOf, onScreen, orbit, pan, zoom} from './camera.js';
import {arrange, centerOf, circlesOf, createForce, fitAll} from './layout.js';
import {render, resolver, scan} from './notes.mjs';
import {groupOf, pointsOf} from './points.js';
import {matching, rowsOf} from './tree.js';
import {ago, latest, writtenSince} from './writes.js';

const made = [];
after(() => Promise.all(made.map(folder => rm(folder, {recursive: true, force: true}))));

async function folderWith(files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'obsidian-mod-'));
  made.push(root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), {recursive: true});
    await writeFile(join(root, path), text);
  }
  return root;
}

// A home of our own: the real list of Obsidian's vaults is never read.
const home = await folderWith({'notes/In home.md': ''});
Object.assign(process.env, {HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming')});
delete process.env.XDG_CONFIG_HOME;
const obsidianList = join(home, {darwin: 'Library/Application Support', win32: 'AppData/Roaming'}[process.platform] ?? '.config', 'obsidian', 'obsidian.json');

/** Starts the mod as n8n Werk does. `call` is the page, `rpc` is anyone else. */
async function start(settings) {
  const methods = {};
  const stored = new Map();
  const events = [];
  let page;
  let changed;
  let key;
  await host.onStart({
    settings: {get: (key, workspace) => settings[workspace]?.[key] ?? settings[key], onChange: fn => (changed = fn)},
    storage: {get: key => stored.get(key), set: (key, value) => stored.set(key, value)},
    rpc: {handle: (method, fn) => (methods[method] = fn)},
    ui: {registerRailPage: def => (page = def)},
    emit: (event, data) => (event === 'key' ? (key = data) : events.push(event)),
  });
  methods.hello();
  // Like the page, it sends the path of the vault it shows.
  let shown;
  const call = async (method, payload) => {
    const answer = await methods[method]({vault: shown, ...payload, key});
    if (method === 'vault') shown = answer.path;
    return answer;
  };
  return {page, methods, events, changed: () => changed(), rpc: (method, payload) => methods[method](payload), call};
}

const listed = async mod => (await mod.call('vault')).notes.map(({path, links, tags}) => ({path, links, tags})).sort((a, b) => (a.path < b.path ? -1 : 1));

test('lists every note with the notes and the tags it names', async () => {
  const root = await folderWith({
    'Welcome.md':
      '---\ntags: [Start, "a/b"]\nup: "[[Deep note]]"\n---\nSee [[deep NOTE|it]], [[Nowhere]], [other](folder/Other%20note.md#top), [web](https://a.io/Same.md), `[[Same]]` and #inline, not#this, #42\n\n```\n[[Same]] #code\n```\n',
    'folder/Deep note.md': '[[Welcome]], [[Welcome#Part]] and [[Deep note]] itself',
    'folder/Other note.md': '[[Same]] ![[Welcome]]',
    'folder/Same.md': '[up](../Same.md)',
    'Same.md': '---\ntag: one, #two\n---',
    '.obsidian/Hidden.md': '[[Welcome]]',
    'image.png': '',
  });
  const mod = await start({vault: root});
  assert.equal((await mod.call('vault')).name, basename(root));
  assert.deepEqual(await listed(mod), [
    {path: 'Same.md', links: [], tags: ['one', 'two']},
    {path: 'Welcome.md', links: ['folder/Deep note.md', 'folder/Other note.md'], tags: ['start', 'a/b', 'inline']},
    {path: 'folder/Deep note.md', links: ['Welcome.md'], tags: []},
    {path: 'folder/Other note.md', links: ['folder/Same.md', 'Welcome.md'], tags: []},
    {path: 'folder/Same.md', links: ['Same.md'], tags: []},
  ]);
});

test('picks the closest of several notes with the same name, or the one its path names', async () => {
  const mod = await start({
    vault: await folderWith({
      'a/Index.md': '',
      'a/From.md': '[[Index]]',
      'b/c/Index.md': '',
      'b/From.md': '[[Index]]',
      'From.md': '[[Index]] [[c/index]] [[/a/Index]] [[./Index]]',
    }),
  });
  const links = Object.fromEntries((await listed(mod)).map(note => [note.path, note.links]));
  assert.deepEqual(links['a/From.md'], ['a/Index.md']);
  assert.deepEqual(links['b/From.md'], ['b/c/Index.md']);
  assert.deepEqual(links['From.md'], ['a/Index.md', 'b/c/Index.md']);
});

test('shows a note as formatted Markdown, with its properties', async () => {
  const mod = await start({
    vault: await folderWith({
      'Welcome.md':
        '\uFEFF---\r\ntags: [Start]\r\nlinks:\r\n  - "[[Other]]"\r\n  - https://a.io/?b=1&c=2\r\nsaid: \'It\'\'s, "fine"\'\r\nlist: ["one, two", three]\r\nempty:\r\n---\r\n# Hi\r\n\r\nSee **[[Other|it]]**, [[Nowhere]] and #tag\r\nnext line https://a.io\r\n\r\n| a |\r\n| - |\r\n| 1 |\r\n',
      'Other.md': '---\n---\nBody\n\n---\n\nEnd',
    }),
  });
  await mod.call('vault');
  const {html, properties} = await mod.call('note', {path: 'Welcome.md'});
  const other = '<a href="#" data-note="Other.md">';
  assert.equal(
    html,
    `<h1>Hi</h1>\n<p>See <strong>${other}it</a></strong>, <a class="missing" title="No note has this name">Nowhere</a> and <a href="#" data-tag="tag">#tag</a><br>\nnext line <a href="https://a.io">https://a.io</a></p>\n<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>1</td>\n</tr>\n</tbody>\n</table>\n`,
  );
  assert.deepEqual(properties, [
    ['tags', ['<a href="#" data-tag="start">#Start</a>']],
    ['links', [`${other}Other</a>`, '<a href="https://a.io/?b=1&amp;c=2">https://a.io/?b=1&amp;c=2</a>']],
    ['said', ['It\'s, &quot;fine&quot;']],
    ['list', ['one, two', 'three']],
    ['empty', []],
  ]);
  assert.deepEqual(await mod.call('note', {path: 'Other.md'}), {html: '<p>Body</p>\n<hr>\n<p>End</p>\n', properties: []});
});

test('keeps the HTML and the scripts of a note as text', async () => {
  const bad = '"><img src=x onerror=alert(1)>';
  const mod = await start({
    vault: await folderWith({
      'Bad.md': `---\nname: '${bad}'\ntags: ['${bad}']\nup: "[[${bad.slice(1)}]]"\n---\n<script>alert(1)</script>\n\n[[${bad}]] [[Bad|${bad}]] [go](javascript:alert(1)) [open](file:///etc/hosts) [send](mailto:a@b.c) [a](<${bad}>) ![${bad}](https://a.io/x.png) [![in](x.png)](https://a.io) #a${bad}\n\n\`\`\`${bad}\n${bad}\n\`\`\`\n`,
    }),
  });
  await mod.call('vault');
  const {html, properties} = await mod.call('note', {path: 'Bad.md'});
  const allowed =
    /^<(\/?(p|a|pre|code|br|span)|code class="[^"]*"|a href="#" data-(note|tag)="[^"]*"|a href="https:\/\/a\.io[^"]*"|(a|span) class="missing" title="[^"]*")>$/;
  const tags = [html, ...properties.flatMap(([, values]) => values)].join('').match(/<[^>]*>/g);
  assert.ok(tags.length > 20);
  assert.deepEqual(tags.filter(tag => !allowed.test(tag)), []);
  // On macOS and Linux, a file can have any name.
  assert.equal(render('[[a]]', 'From.md', () => '"><img src=x>.md').html, '<p><a href="#" data-note="&quot;&gt;&lt;img src=x&gt;.md">a</a></p>\n');
});

test('names the folder it cannot read, and says where to change it', async () => {
  const root = await folderWith({'Note.md': ''});
  for (const [vault, reason] of [[join(root, 'gone'), "doesn't exist"], [join(root, 'Note.md'), "isn't a folder"]]) {
    const {problem} = await (await start({vault})).call('vault');
    assert.ok(problem.includes(vault) && problem.includes(reason) && problem.includes('Settings'), problem);
  }
});

test('without a folder, shows the vault open in Obsidian, else asks for one', async () => {
  const mod = await start({vault: ' '});
  assert.match((await mod.call('vault')).problem, /Settings/);
  const [older, open] = [await folderWith({'Older.md': ''}), await folderWith({'Open.md': ''})];
  await mkdir(dirname(obsidianList), {recursive: true});
  await writeFile(obsidianList, JSON.stringify({vaults: {a: {path: older, ts: 2}, b: {path: open, ts: 1, open: true}}}));
  assert.deepEqual((await listed(mod)).map(note => note.path), ['Open.md']);
  // None is open: the last one that was.
  await writeFile(obsidianList, JSON.stringify({vaults: {a: {path: open, ts: 1}, b: {path: older, ts: 2}}}));
  assert.deepEqual((await listed(mod)).map(note => note.path), ['Older.md']);
});

test('follows the setting, its own value for a workspace included', async () => {
  const settings = {vault: '~/notes', work: {vault: await folderWith({'Work.md': ''})}};
  const mod = await start(settings);
  assert.equal((await mod.call('vault')).notes[0].path, 'In home.md');
  assert.equal((await mod.call('vault', {workspaceId: 'work'})).notes[0].path, 'Work.md');
  assert.match((await mod.call('note', {path: 'In home.md'})).problem, /Refresh/);
  const told = mod.events.length;
  mod.changed();
  assert.equal(mod.events.length, told + 1);
});

test('answers its own page only, and gives it the key in an event', async () => {
  const mod = await start({vault: await folderWith({'Private.md': 'secret'})});
  await mod.call('vault');
  // Agents can run the page on their own, and read its file: the key is in neither.
  assert.equal(mod.page.htmlFile, 'page.html');
  assert.deepEqual(await mod.rpc('hello'), {});
  for (const method of Object.keys(mod.methods).filter(name => name !== 'hello'))
    for (const payload of [undefined, null, {}, {path: 'Private.md'}, {path: 'Private.md', key: ''}])
      assert.deepEqual(Object.keys(await mod.rpc(method, payload)), ['problem'], method);
});

test('opens listed notes only', async () => {
  const outside = await folderWith({'vault/Note.md': '', 'vault/Caf\u00e9.md': '', 'vault/folder/Re\u0301sume\u0301.md': '', 'vault/.hidden/Secret.md': '', 'Outside.md': ''});
  const root = join(outside, 'vault');
  const mod = await start({vault: root});
  const opens = async path => !('problem' in (await mod.call('note', {path})));
  const {notes} = await mod.call('vault');
  assert.equal(notes.length, 3);
  for (const {path} of notes) assert.ok(await opens(path), path);
  for (const path of ['../Outside.md', '.hidden/Secret.md', join(outside, 'Outside.md'), 'Gone.md', undefined]) assert.equal(await opens(path), false, path);
  if (process.platform === 'win32') return;
  // A pull can turn a note into a link to something else.
  await rm(join(root, 'Note.md'));
  await symlink(join(outside, 'Outside.md'), join(root, 'Note.md'));
  assert.equal(await opens('Note.md'), false);
});

test('leaves out symbolic links, to a note or to a folder', {skip: process.platform === 'win32'}, async () => {
  const outside = await folderWith({'vault/Note.md': '', 'Outside.md': '', 'other/In.md': ''});
  const root = join(outside, 'vault');
  await symlink(join(outside, 'Outside.md'), join(root, 'Link.md'));
  await symlink(join(outside, 'other'), join(root, 'folder'));
  assert.deepEqual((await listed(await start({vault: root}))).map(note => note.path), ['Note.md']);
});

test('reads again what changed, and only that', async () => {
  const root = await folderWith({'Changed.md': '#old', 'Removed.md': '', 'Same.md': '#aaa'});
  const mod = await start({vault: root});
  await mod.call('vault');
  const {mtime} = await stat(join(root, 'Same.md'));
  await writeFile(join(root, 'Same.md'), '#bbb');
  await utimes(join(root, 'Same.md'), mtime, mtime);
  // A whole second, so that it is the same once written and read back.
  const at = new Date(Math.floor(Date.now() / 1000) * 1000);
  await utimes(join(root, 'Same.md'), at, at);
  await mod.call('vault');
  await writeFile(join(root, 'Same.md'), '#ccc');
  await utimes(join(root, 'Same.md'), at, at);
  await writeFile(join(root, 'Changed.md'), '#newer');
  await writeFile(join(root, 'Added.md'), '');
  await rm(join(root, 'Removed.md'));
  assert.deepEqual((await listed(mod)).map(note => [note.path, ...note.tags]), [['Added.md'], ['Changed.md', 'newer'], ['Same.md', 'bbb']]);
  await rm(join(root, 'Added.md'));
  assert.match((await mod.call('note', {path: 'Added.md'})).problem, /Refresh/);
});

test('says what it leaves out', async t => {
  const root = await folderWith({'Large.md': `[[Note]] ${'a'.repeat(1_000_000)}`, 'Note.md': '', 'closed/In.md': ''});
  await chmod(join(root, 'closed'), 0);
  t.after(() => chmod(join(root, 'closed'), 0o700));
  const mod = await start({vault: root});
  const {notes, unread} = await mod.call('vault');
  assert.deepEqual(notes.map(note => note.links), [[], []]);
  if (process.platform !== 'win32') assert.equal(unread, 1);
  assert.match((await mod.call('note', {path: 'Large.md'})).problem, /too large/);
});

test('keeps the view of each vault, and writes nothing in it', async () => {
  const root = await folderWith({'Note.md': '[[Other]]', 'folder/Other.md': ''});
  const state = async () => Promise.all(['', ...(await readdir(root, {recursive: true})).sort()].map(async path => [path, (await stat(join(root, path))).mtimeMs]));
  const before = await state();
  const mod = await start({vault: root, work: {vault: await folderWith()}});
  assert.equal((await mod.call('vault')).view, undefined);
  await mod.call('note', {path: 'Note.md'});
  await mod.call('save', {view: {mode: 'graph', note: 'Note.md'}});
  assert.deepEqual((await mod.call('vault')).view, {mode: 'graph', note: 'Note.md'});
  assert.equal((await mod.call('vault', {workspaceId: 'work'})).view, undefined);
  assert.deepEqual(await state(), before);
});

const note = (path, links = [], tags = [], repos = []) => ({path, links, tags, repos, written: 0});

test('finds the GitHub repositories a note cites, and when it was written', async () => {
  const mod = await start({
    vault: await folderWith({
      'Note.md':
        '---\nlinks: ["https://github.com/Me/Shop/pull/35"]\n---\nSee acme/blog#154, [docs](https://github.com/acme/docs.git) and github.com/acme/site. Not and/or, a/b#c or https://a.io/x/y#1, a.io/z#2.',
    }),
  });
  const [{repos, written}] = (await mod.call('vault')).notes;
  assert.deepEqual(repos, ['shop', 'blog', 'docs', 'site']);
  assert.ok(Math.abs(Date.now() - written) < 60_000);
});

test('goes on with the vault the page shows when another one is chosen', async () => {
  const [a, b] = [await folderWith({'A.md': ''}), await folderWith({'B.md': ''})];
  const settings = {vault: b};
  const mod = await start(settings);
  await mod.call('vault');
  await mod.call('save', {view: {note: 'B.md'}});
  settings.vault = a;
  await mod.call('vault');
  settings.vault = b;
  assert.ok('html' in (await mod.call('note', {path: 'A.md'})));
  await mod.call('save', {view: {note: 'A.md'}});
  assert.deepEqual((await mod.call('vault')).view, {note: 'B.md'});
  // Only a vault that was read: a call can't name a folder of its own.
  assert.deepEqual(Object.keys(await mod.call('note', {vault: join(home, 'notes'), path: 'In home.md'})), ['problem']);
});

/** Records the calls to `fs.watch`. */
function spyOnWatch(t) {
  const {mock} = t.mock.method(fs, 'watch');
  syncBuiltinESMExports();
  t.after(() => {
    host.onStop();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return mock;
}

test('follows a folder again once it went away and came back', async t => {
  const mock = spyOnWatch(t);
  const root = join(await folderWith({'vault/Note.md': ''}), 'vault');
  const mod = await start({vault: root});
  await mod.call('vault');
  await rm(root, {recursive: true});
  assert.match((await mod.call('vault')).problem, /doesn't exist/);
  await mkdir(root);
  assert.equal((await mod.call('vault')).live, true);
  assert.equal(mock.calls.length, 2);
});

test('follows the vault again on Refresh once that failed', async t => {
  const mock = spyOnWatch(t);
  const mod = await start({vault: await folderWith({'Note.md': ''})});
  assert.equal((await mod.call('vault')).live, true);
  mock.calls[0].result.emit('error', new Error('no watcher left'));
  assert.equal((await mod.call('vault')).live, false);
  assert.equal((await mod.call('vault', {refresh: true})).live, true);
  assert.equal(mock.calls.length, 2);
});

test('tells the page soon after a note changes, not for hidden files, and no more once stopped', async () => {
  const root = await folderWith({'folder/Deep.md': '', '.obsidian/workspace.json': ''});
  const mod = await start({vault: root});
  assert.equal((await mod.call('vault')).live, true);
  // The system can still report what was written before.
  for (let count = -1; count !== mod.events.length; await wait(700)) count = mod.events.length;

  const told = mod.events.length;
  await writeFile(join(root, '.obsidian/workspace.json'), '{}');
  await wait(700);
  assert.equal(mod.events.length, told);

  /** Writes in a note, and gives how long it takes until the page is told. */
  const toldAfter = async text => {
    const [count, at] = [mod.events.length, Date.now()];
    await writeFile(join(root, 'folder/Deep.md'), text);
    while (mod.events.length === count && Date.now() - at < 5000) await wait(20);
    return Date.now() - at;
  };
  const waits = [];
  for (const text of ['#first', '#second', '#changed']) waits.push(await toldAfter(text));
  // The first event can be that of the folder, whose creation the system reports a little late.
  assert.ok(Math.max(...waits.slice(1)) < 2000, `${waits} ms`);
  assert.deepEqual((await listed(mod))[0].tags, ['changed']);

  await wait(700);
  host.onStop();
  const stopped = mod.events.length;
  await writeFile(join(root, 'folder/Deep.md'), '#again');
  await wait(700);
  assert.equal(mod.events.length, stopped);
});

test('filters by a part of the path, or by tag', () => {
  const notes = [note('Work/Caf\u00e9.md', [], ['ci']), note('Home.md', [], ['ci/cd']), note('Other.md', [], ['cite'])];
  const names = text => matching(notes, text).map(({path}) => path);
  assert.equal(matching(notes, '  '), notes);
  assert.deepEqual(names('CAFE\u0301'), ['Work/Caf\u00e9.md']);
  assert.deepEqual(names('work/'), ['Work/Caf\u00e9.md']);
  assert.deepEqual(names('md'), []);
  assert.deepEqual(names('#CI'), ['Work/Caf\u00e9.md', 'Home.md']);
  assert.deepEqual(names('#cit'), ['Other.md']);
  assert.deepEqual(names('#c'), ['Work/Caf\u00e9.md', 'Home.md', 'Other.md']);
});

test('lays out the tree: folders first, then by name, with what is open', () => {
  const notes = [note('b.md'), note('a10.md'), note('a2.md'), note('Z/In.md'), note('Z/y/Deep.md')];
  const rows = open => rowsOf(notes, path => open.includes(path)).map(row => [row.level, row.position, row.size, row.name, row.open, row.count]);
  const end = [
    [1, 2, 4, 'a2', undefined, undefined],
    [1, 3, 4, 'a10', undefined, undefined],
    [1, 4, 4, 'b', undefined, undefined],
  ];
  assert.deepEqual(rows([]), [[1, 1, 4, 'Z', false, 2], ...end]);
  assert.deepEqual(rows(['Z/']), [[1, 1, 4, 'Z', true, 2], [2, 1, 2, 'y', false, 1], [2, 2, 2, 'In', undefined, undefined], ...end]);
});

test('groups notes by project: a top folder, or those in it when it mostly holds folders', () => {
  const notes = [
    note('repos/Shop/a.md', ['profile/me.md', 'repos/Shop/b.md'], [], ['blog', 'shop', 'unknown']),
    note('repos/Shop/b.md'),
    note('repos/blog/rules/c.md'),
    note('profile/me.md'),
    note('README.md', ['profile/me.md']),
  ];
  const projects = byProject(notes);
  assert.deepEqual(notes.map(projects.of), ['repos/Shop/', 'repos/Shop/', 'repos/blog/', 'profile/', '']);
  assert.deepEqual(groupsOf(notes, projects).map(({name, size}) => [name, size]), [['Shop', 2], ['blog', 1], ['profile', 1], ['Other notes', 1]]);
  assert.deepEqual(pairsOf(notes, projects), [
    {ids: ['profile/', 'repos/Shop/'], joins: [{from: 'repos/Shop/a.md', to: 'profile/me.md', group: 'profile/'}]},
    {ids: ['repos/Shop/', 'repos/blog/'], joins: [{from: 'repos/Shop/a.md', to: undefined, group: 'repos/blog/'}]},
  ]);
  // A project with a sub-folder is still one project.
  assert.equal(byProject([note('profile/me.md'), note('profile/old/me.md')]).of({path: 'profile/old/me.md'}), 'profile/');
});

test('groups notes by topic: the least used of the most used tags', () => {
  const tags = Array.from({length: 13}, (_, i) => `t${i}`);
  // t0 is on every note, t1 on all but one, and t12 on a single one: too rare to be a topic.
  const notes = tags.map((_, i) => note(`${i}.md`, [], tags.slice(0, i + 1)));
  const topics = byTopic(notes);
  assert.deepEqual([notes[0], notes[11], notes[12], note('None.md')].map(topics.of), ['#t0', '#t11', '#t11', '']);
});

test('keeps the color of a group while others come and go', () => {
  const groups = ids => ids.map(id => ({id}));
  const known = new Map();
  numberGroups(groups(['b', 'a', '']), known);
  assert.deepEqual([...known].sort(), [['a', 0], ['b', 1]]);
  numberGroups(groups(['c', 'b']), known);
  assert.deepEqual([...known].sort(), [['b', 1], ['c', 0]]);
  numberGroups(groups(Array.from({length: 20}, (_, i) => `g${i}`)), known);
  assert.equal(new Set(known.values()).size, 12);
  assert.ok(known.has('g0') && !known.has('g12') && !known.has('b'));
});

const drawn = (notes, display = {}, by = 'projects') => {
  const groupings = {projects: byProject(notes), topics: byTopic(notes)};
  const {points, lines, at, homes} = pointsOf(notes, {layout: 'links', tags: true, orphans: true, ...display}, {...groupings, coloring: groupings[by]});
  return {
    points,
    links: lines,
    at,
    groups: groupsOf(notes, homes),
    names: points.map(({name, home}) => `${name} in ${home || 'none'}`),
    lines: lines.map(({source, target, kind, count}) => `${source.name} ${target.name} ${kind}${count ? ` x${count}` : ''}`),
  };
};

const joined = [
  note('a/A.md', ['b/B.md'], ['x'], ['c']),
  note('b/B.md', ['a/A.md', 'b/D.md'], ['x']),
  note('b/D.md'),
  note('c/C.md'),
  note('#x.md', [], ['only']),
  note('Alone.md'),
];

test('joins notes by their links and their tags, and marks what joins two projects', () => {
  const all = drawn(joined);
  assert.deepEqual(all.names, ['A in a/', 'B in b/', 'D in b/', 'C in c/', '#x in none', 'Alone in none', 'c in c/', '#x in a/', '#only in none']);
  assert.deepEqual(all.lines, ['A B across', 'A c across', 'A #x tag', 'B D link', 'B #x tag', '#x #only tag']);
  const fewer = drawn(joined, {tags: false, orphans: false});
  assert.deepEqual(fewer.names, ['A in a/', 'B in b/', 'D in b/', 'c in c/']);
  assert.equal(fewer.at.get('a/A.md').name, 'A');
  assert.equal(fewer.at.has('Alone.md'), false);
});

test('draws every note in its project or its topic, and one point for each group in the overview', () => {
  const projects = drawn(joined, {layout: 'projects', orphans: false});
  assert.deepEqual(projects.names, ['A in a/', 'B in b/', 'D in b/', 'C in c/', '#x in none', 'Alone in none', 'c in c/']);
  assert.deepEqual(projects.lines, ['A B across', 'A c across', 'B D link']);
  const topics = drawn(joined, {layout: 'topics'});
  assert.deepEqual(topics.names, ['A in #x', 'B in #x', 'D in none', 'C in none', '#x in #only', 'Alone in none']);
  assert.deepEqual(topics.lines, ['A B across', 'B D link']);
  const overview = drawn(joined, {layout: 'overview'});
  assert.deepEqual(overview.names, ['b in b/', 'a in a/', 'c in c/', 'Other notes in none']);
  // A and B link to each other: that is one link.
  assert.deepEqual(overview.lines, ['a b across x1', 'a c across x1']);
  assert.equal(overview.at.get('b/D.md').name, 'b');
  // The note at the other end can be missing.
  assert.deepEqual(drawn(joined.slice(1), {layout: 'overview'}).lines, []);
});

test('colors the same points by project, then by topic', () => {
  const {points} = drawn(joined, {layout: 'projects'});
  const colored = grouping => points.filter(({path}) => path).map(point => groupOf(point, grouping(joined)));
  assert.deepEqual(colored(byProject), ['a/', 'b/', 'b/', 'c/', '', '']);
  assert.deepEqual(colored(byTopic), ['#x', '#x', '', '', '#only', '']);
});

const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('gives each group a circle of its own, that stays where it is', () => {
  const groups = [986, 7, 4, 3, 2, 2, 1, 1, 1, 1].map((size, i) => ({id: `${i}`, name: `project ${i}`, size}));
  const circles = circlesOf(groups);
  const isApart = all => all.every((a, i) => all.slice(i + 1).every(b => apart(a, b) >= a.radius + b.radius));
  assert.ok(isApart(circles));
  // The smallest is still seen beside the largest.
  assert.ok(circles[0].radius / circles.at(-1).radius <= 10);
  const known = new Map(circles.map(circle => [circle.id, circle]));
  const after = circlesOf([{id: 'new', name: 'new', size: 3}, ...groups.map(group => (group.id === '5' ? {...group, size: 8} : group))], known);
  assert.ok(isApart(after));
  assert.deepEqual(after.filter(({id}) => known.has(id) && apart(known.get(id), after.find(circle => circle.id === id)) > 0), []);
});

test('keeps every point in the circle of its group, in each layout, flat or not', () => {
  const notes = Array.from({length: 300}, (_, i) => note(`repos/p${i % 3 ? 0 : i % 5}/${i}.md`, [`repos/p0/${(i * 7 + 1) % 300}.md`], [`t${i % 9}`]));
  for (const layout of ['projects', 'topics', 'links', 'overview'])
    for (const flat of [true, false]) {
      const {points, links, groups} = drawn(notes, {layout});
      const circles = circlesOf(groups);
      arrange(points, links, {layout, flat, reach: 30}, circles, new Map());
      for (const {place, radius, home, name} of points) {
        const circle = circles.find(({id}) => id === home);
        assert.ok(Math.hypot(place.x - circle.x, place.y - circle.y, place.z) <= circle.radius * 1.001, `${layout} ${name}`);
        assert.ok(radius > 0 && radius <= circle.radius, `${layout} ${name}`);
      }
      assert.equal(points.some(({place}) => place.z), !flat && layout !== 'overview');
    }
});

test('brings together the notes that links join, and leaves them there when one is added', () => {
  // Ten rings of twenty notes, in one project.
  const rings = Array.from({length: 200}, (_, i) => note(`p/${i}.md`, [`p/${Math.floor(i / 20) * 20 + ((i + 1) % 20)}.md`]));
  const settled = new Map();
  const placed = notes => {
    const {points, links, groups} = drawn(notes);
    arrange(points, links, {layout: 'links', flat: true, reach: 30}, circlesOf(groups), settled);
    return {points, links};
  };
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const {points, links} = placed(rings);
  const joinedBy = mean(links.map(({source, target}) => apart(source.place, target.place)));
  const others = mean(points.map(({place}, i) => apart(place, points[(i + 90) % 200].place)));
  assert.ok(joinedBy < others / 2, `${joinedBy} and ${others}`);
  const again = placed([...rings, note('p/new.md', ['p/0.md'])]).points;
  const moved = mean(points.map(({id, place}) => apart(place, again.find(point => point.id === id).place)));
  assert.ok(moved < others / 5, `${moved} and ${others}`);
});

/** Six subjects of twelve notes in one project, each with a tag of its own and one that all share, and notes about nothing. */
const subjects = [
  ...Array.from({length: 72}, (_, i) => note(`a/${i}.md`, [], [`t${i % 6}`, 'all'])),
  ...Array.from({length: 5}, (_, i) => note(`b/alone ${i}.md`)),
];

/** The force-directed graph of these notes once it has settled. `from` is the one to go on from. */
function pulled(notes, display = {}, from = []) {
  const choices = {layout: 'force', flat: true, reach: 30, ...display};
  const {points, links} = drawn(notes, choices);
  const force = createForce(points, links, choices, new Map(from.map(({id, place}) => [id, place])));
  force.advance(Infinity);
  for (const [i, point] of points.entries()) point.place = {x: force.places[i * 3], y: force.places[i * 3 + 1], z: force.places[i * 3 + 2]};
  return points;
}
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const middle = {x: 0, y: 0, z: 0};
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;

test('pulls together what is joined: notes about the same subject end up side by side, flat or not', () => {
  for (const flat of [true, false]) {
    const points = pulled(subjects, {flat});
    const notes = points.filter(({path}) => path?.startsWith('a/'));
    const pairs = notes.flatMap((a, i) => notes.slice(i + 1).map(b => ({same: a.note.tags[0] === b.note.tags[0], away: far(a.place, b.place)})));
    const [same, others] = [true, false].map(is => average(pairs.filter(pair => pair.same === is).map(({away}) => away)));
    assert.ok(same < others / 2, `${same} and ${others}`);
    // The tag is in the middle of its notes.
    const tag = points.find(({name}) => name === '#t0');
    assert.ok(average([...tag.near].map(({place}) => far(place, tag.place))) < others / 2);
    assert.equal(points.some(({place}) => place.z), !flat);
    assert.ok(points.every(({radius, room}) => radius > 0 && room > 0));
  }
});

test('keeps notes without links beside the others, or leaves them out', () => {
  const points = pulled(subjects);
  const [alone, joined] = [true, false].map(is => Math.max(...points.filter(({near}) => !near.size === is).map(({place}) => far(place, middle))));
  // The others still fill more than half of the view.
  assert.ok(alone < joined * 2, `${alone} and ${joined}`);
  assert.equal(pulled(subjects, {orphans: false}).length, points.length - 5);
  // Alone in the whole graph, or with a single other one.
  assert.deepEqual(pulled([note('One.md')]).map(({place}) => place), [middle]);
  assert.ok(pulled([note('One.md'), note('Two.md')]).every(({place}) => Number.isFinite(place.x)));
});

test('gives the same graph for the same notes, whatever the pace of the frames', () => {
  const places = frame => {
    const {points, links} = drawn(subjects, {layout: 'force'});
    const force = createForce(points, links, {flat: true, reach: 30}, new Map());
    for (let i = 0; force.heat && i < 10_000; i++) force.advance(frame);
    return force.places;
  };
  assert.deepEqual(places(16), places(Infinity));
  assert.deepEqual(places(7), places(16));
});

test('pushes each pair of points once, whatever their number', () => {
  // At rest, the mean square of the distances to the middle goes with the number of the others.
  const room = count => average(pulled(Array.from({length: count}, (_, i) => note(`${i}.md`))).map(({place}) => far(place, middle) ** 2)) / (count - 1);
  for (const count of [2, 4, 41, 600]) assert.ok(Math.abs(room(count) / room(3) - 1) < 0.02, `${count}: ${room(count)} and ${room(3)}`);
});

test('spreads many points as evenly as a few, without making them tremble', () => {
  const spread = count => {
    const {points, links} = drawn(Array.from({length: count}, (_, i) => note(`a/${i}.md`)), {layout: 'force'});
    const force = createForce(points, links, {flat: true, reach: 30}, new Map());
    const lengths = from => Array.from({length: count}, (_, i) => Math.hypot(force.places[i * 3] - (from?.[i * 3] ?? 0), force.places[i * 3 + 1] - (from?.[i * 3 + 1] ?? 0)));
    force.advance(Infinity);
    const reach = Math.max(...lengths());
    const before = force.places.slice();
    force.heat = 0.3;
    force.advance(16);
    return {reach, moved: average(lengths(before))};
  };
  const [few, many] = [375, 1500].map(spread);
  // Four times as many take four times the room.
  assert.ok(Math.abs(many.reach / few.reach - 2) < 0.1, `${few.reach} and ${many.reach}`);
  assert.ok(many.moved < 0.5, `${many.moved}`);
});

test('leaves the points where they were when a note is added, beside those it is joined to', () => {
  const before = pulled(subjects);
  const after = pulled([...subjects, note('a/new.md', ['a/0.md'], ['t0'])], {}, before);
  const at = new Map(after.map(({id, place}) => [id, place]));
  const width = Math.max(...before.map(({place}) => far(place, middle)));
  const moved = before.map(({id, place}) => far(place, at.get(id)));
  assert.ok(Math.max(...moved) < width / 8, `${Math.max(...moved)} of ${width}`);
  assert.ok(far(at.get('/a/new.md'), at.get('/a/0.md')) < width / 2);
});

test('holds a point where the user puts it, and those joined to it follow', () => {
  const {points, links} = drawn(subjects, {layout: 'force'});
  const force = createForce(points, links, {flat: true, reach: 30}, new Map());
  force.advance(Infinity);
  const index = points.findIndex(({name}) => name === '#t0');
  const place = i => ({x: force.places[i * 3], y: force.places[i * 3 + 1], z: force.places[i * 3 + 2]});
  const goal = {x: 600, y: -200, z: 0};
  const away = tag => average(points.flatMap((point, i) => (point.note?.path && point.note.tags.includes(tag) ? [far(place(i), goal)] : [])));
  const before = ['t0', 't1'].map(away);
  force.heat = 0.3;
  for (let i = 0; i < 30; i++) force.advance(16, {index, ...goal});
  assert.deepEqual(place(index), goal);
  const [followed, stayed] = ['t0', 't1'].map((tag, i) => before[i] - away(tag));
  assert.ok(followed > 100 && followed > stayed * 3, `${followed} and ${stayed}`);
});

test('puts what stands for a cited project where its notes are', () => {
  const cites = note('a/cites.md', [], ['t0'], ['c']);
  const standFor = (notes, display) => {
    const points = pulled([...subjects, cites, ...notes], display);
    const own = points.filter(({path}) => path?.startsWith('c/')).map(({place}) => place);
    return {own, place: points.find(({hidden}) => hidden).place, from: points.find(({path}) => path === cites.path).place};
  };
  const together = standFor([note('c/1.md', [], ['t1']), note('c/2.md', ['c/1.md'], ['t1'])]);
  const [one, two] = together.own;
  assert.ok(far(together.place, {x: (one.x + two.x) / 2, y: (one.y + two.y) / 2, z: 0}) < 0.01);
  // Far from each other, they have nothing in their middle: at one of them.
  const apart = standFor([note('c/1.md', [], ['t1']), note('c/2.md', [], ['t2'])]);
  assert.ok(Math.min(...apart.own.map(place => far(place, apart.place))) < 0.01);
  // They are left out: it has a place of its own.
  const alone = standFor([note('c/1.md')], {orphans: false});
  assert.equal(alone.own.length, 0);
  assert.ok(far(alone.place, alone.from) > 5);
});

test('finds where a group is: in the middle of its points, or at the first one when the middle is empty', () => {
  const places = new Float32Array([0, 0, 0, 20, 10, 0, 400, 0, 0]);
  assert.deepEqual(centerOf(places, [0, 1]), {x: 10, y: 5, z: 0});
  assert.deepEqual(centerOf(places, [2, 0]), {x: 400, y: 0, z: 0});
});

test('spreads small projects around the others, not on one side', () => {
  const notes = [
    ...Array.from({length: 120}, (_, i) => note(`a/${i}.md`, [], [`t${i % 12}`, 'all'])),
    // Those of the large project can be without a subject too: their tags are too rare.
    ...Array.from({length: 40}, (_, i) => note(`a/rare ${i}.md`, ['a/0.md'], [`rare${i % 10}`])),
    ...Array.from({length: 16}, (_, i) => note(`b${i}/1.md`, [], [`own${i}`])),
  ];
  for (const flat of [true, false]) {
    const around = pulled(notes, {flat}).filter(({path}) => path?.startsWith('b'));
    const [x, y, z] = ['x', 'y', 'z'].map(axis => average(around.map(({place}) => place[axis] / far(place, middle))));
    assert.ok(far({x, y, z}, middle) < 0.5, `${far({x, y, z}, middle)}`);
  }
});

const size = {width: 900, height: 600};
const eye = {x: 5, y: -3, z: 0, distance: 400, turn: 0, tilt: 0, round: 0};
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} and ${b}`);

test('moves, turns and comes closer around what is under the pointer', () => {
  for (const camera of [eye, {...eye, turn: 2, tilt: 0.9}]) {
    const lens = lensOf(camera, size);
    const middle = onScreen(lens, camera);
    close(middle.x, 450);
    close(middle.y, 300);
    const panned = onScreen(lensOf(pan(camera, lens, 30, -20), size), camera);
    close(panned.x, 480);
    close(panned.y, 280);
    // A point as deep as what the camera looks at.
    const point = {x: camera.x + 40 * lens.right[0] + 25 * lens.down[0], y: camera.y + 40 * lens.right[1] + 25 * lens.down[1], z: 25 * lens.down[2]};
    const before = onScreen(lens, point);
    const after = onScreen(lensOf(zoom(camera, lens, 0.5, before), size), point);
    close(after.x, before.x);
    close(after.y, before.y);
    close(after.scale, before.scale * 2);
    const front = {x: camera.x + 50 * lens.back[0], y: camera.y + 50 * lens.back[1], z: 50 * lens.back[2]};
    if (camera.tilt) assert.ok(onScreen(lensOf(orbit(camera, 20, 0), size), front).x > 450);
    assert.equal(onScreen(lens, {x: camera.x + 500 * lens.back[0], y: camera.y + 500 * lens.back[1], z: 500 * lens.back[2]}), undefined);
  }
});

test('finds from where every point is in sight, and no further', () => {
  const places = Float32Array.from({length: 600}, (_, i) => 300 * Math.sin(i * 12.9898));
  for (const view of [size, {width: 400, height: 900}])
    for (const [tilt, turn] of [[0, 0], [0.75, 0.4], [1.4, 3]]) {
      const lens = lensOf(fitAll({...eye, tilt, turn}, places, view, 40), view);
      const edges = Array.from({length: 200}, (_, i) => {
        const {x, y} = onScreen(lens, {x: places[i * 3], y: places[i * 3 + 1], z: places[i * 3 + 2]});
        return Math.min(x, y, view.width - x, view.height - y);
      });
      assert.ok(Math.abs(Math.min(...edges) - 40) < 0.01, `${tilt} ${turn} ${Math.min(...edges)}`);
    }
});

test('tells which notes were written, and how long ago', () => {
  const at = (path, written) => ({path, written});
  const before = [at('Same', 1), at('Written', 2), at('Put back', 9), at('Removed', 4)];
  const after = [at('Same', 1), at('Written', 7), at('Put back', 3), at('Added', 5)];
  assert.deepEqual(writtenSince(before, after).map(({path}) => path), ['Written', 'Put back', 'Added']);
  assert.deepEqual(latest(after, 2).map(({path}) => path), ['Written', 'Added']);
  const minute = 60_000;
  const now = 1000 * 24 * 60 * minute;
  assert.deepEqual([-minute, 0, 59_999, minute, 61 * minute, 50 * 60 * minute].map(elapsed => ago(now - elapsed, now)), ['just now', 'just now', 'just now', '1 minute ago', '1 hour ago', '2 days ago']);
});

test('the simulation takes little memory, however many points there are', () => {
  // One note can hold 200,000 tags, and each is a point.
  const points = Array.from({length: 60_000}, (_, i) => ({id: `${i}`, home: 'a', slice: `${i % 9}`, path: `${i}`, near: new Set()}));
  const before = process.memoryUsage().arrayBuffers;
  const force = createForce(points, [], {flat: true, reach: 30}, new Map());
  force.advance(8);
  assert.ok(process.memoryUsage().arrayBuffers - before < 50e6);
});

test('reads in a moment a note made to take minutes', () => {
  const marks = '\u0301'.repeat(30_000) + '\u0316'.repeat(30_000);
  const sources = {
    'spaces in a property': `---\na:${' '.repeat(60_000)}x\u2028y\n---\n`,
    'a long tag': `#a${marks}`,
    'a long tag in the properties': `---\ntags: a${marks}\n---\n`,
    'a long link': `[[a${marks}]]`,
    'a long Markdown link': `[a](<a${marks}.md>)`,
  };
  const find = resolver(['a.md']);
  const slow = Object.entries(sources).flatMap(([name, source]) => {
    const start = performance.now();
    for (const link of scan(source).links) find(link, 'b.md');
    render(source, 'b.md', find);
    const took = performance.now() - start;
    return took < 500 ? [] : [`${name}: ${Math.round(took)} ms`];
  });
  assert.deepEqual(slow, []);
});

test('shows a note of links to itself, however long its path, and keeps the start of a very long tag', () => {
  const path = `${'&'.repeat(929)}.md`;
  const {html} = render('[[#]] '.repeat(160_000), path, resolver([path]));
  assert.ok(html.length < 5e7, String(html.length));
  assert.equal(html.split('data-note').length - 1, 2000);
  // Some letters are three once normalized.
  const [tag] = scan(`#${'\uFB2C'.repeat(997)}`).tags;
  assert.equal(tag.length, 200);
  assert.ok(render(`#${'\uFB2C'.repeat(997)}`, 'a.md', () => undefined).html.includes(`data-tag="${tag}"`));
});

test('keeps the first links and tags of a note that names thousands of them', () => {
  const {links, tags} = scan(Array.from({length: 3000}, (_, i) => `[[n${i}]] #t${i}`).join(' '));
  assert.deepEqual([links.length, links[0], tags.length, tags[0]], [2000, 'n0', 2000, 't0']);
});

test('makes a web link of a full address only', () => {
  const htmlOf = source => render(source, 'a.md', () => undefined).html;
  assert.match(htmlOf('[x](https://example.com)'), /href="https:\/\/example\.com"/);
  assert.doesNotMatch(htmlOf('[x](https:example.com)'), /href/);
});

test('filters by a whole folder, not by the end of its name', () => {
  const notes = ['Work/a.md', 'Homework/b.md', 'repos/api/c.md', 'repos/web-api/d.md', 'repos/api/rules/e.md'].map(path => ({path, tags: []}));
  const kept = text => matching(notes, text).map(({path}) => path);
  assert.deepEqual(kept('Work/'), ['Work/a.md']);
  assert.deepEqual(kept('repos/api/'), ['repos/api/c.md', 'repos/api/rules/e.md']);
  assert.deepEqual(kept('api/'), ['repos/api/c.md', 'repos/api/rules/e.md']);
  assert.deepEqual(kept('/rules/'), ['repos/api/rules/e.md']);
  assert.deepEqual(kept('work'), ['Work/a.md', 'Homework/b.md']);
});

test('lists every note of a larger vault, and counts the one it can not read', async t => {
  const root = await folderWith(Object.fromEntries(Array.from({length: 120}, (_, i) => [`${i % 7}/n${i}.md`, `#t${i}`])));
  const closed = join(root, '3', 'n3.md');
  await chmod(closed, 0);
  t.after(() => chmod(closed, 0o600));
  const mod = await start({vault: root});
  const {notes, unread} = await mod.call('vault');
  // Windows has no such permission.
  assert.deepEqual([notes.length, unread ?? 0], process.platform === 'win32' ? [120, 0] : [119, 1]);
  assert.equal(new Set(notes.flatMap(({tags}) => tags)).size, notes.length);
});

test('opens a note of thousands of links at once, even when thousands of notes have the name they look for', () => {
  const find = resolver(Array.from({length: 2000}, (_, i) => `docs/${i}/index.md`));
  const shapes = {'one name': i => `index#${i}`, 'folders that are not there': i => `x${i}/index`, 'folders that are there': i => `${i % 2000}/index`};
  const slow = Object.entries(shapes).flatMap(([name, linkOf]) => {
    const source = Array.from({length: 15000}, (_, i) => `[[${linkOf(i)}]]`).join(' ');
    const start = performance.now();
    const {html} = render(source, 'docs/b.md', find);
    const took = performance.now() - start;
    assert.equal(html.includes('data-note="docs/7/index.md"'), name.endsWith('are there'), name);
    return took < 500 ? [] : [`${name}: ${Math.round(took)} ms`];
  });
  assert.deepEqual(slow, []);
  // Each note has its share of them: a few notes together must not be long either.
  const large = resolver(Array.from({length: 20_000}, (_, i) => `docs/${i}/index.md`));
  const start = performance.now();
  for (let i = 0; i < 20_000; i++) large(`index#${i}`, `docs/${i % 20}/below/b.md`);
  assert.ok(performance.now() - start < 500, `${Math.round(performance.now() - start)} ms for 20,000 links`);
});

test('of several notes with the name of a link, takes the closest one from each folder', () => {
  const find = resolver(['z/index.md', 'a/long/index.md', 'a/b/c/index.md', 'a/b/index.md', 'b/index.md']);
  const from = folder => find('index', `${folder}note.md`);
  assert.deepEqual(['', 'a/', 'a/b/', 'a/b/c/', 'other/'].map(from), ['b/index.md', 'a/b/index.md', 'a/b/index.md', 'a/b/c/index.md', 'b/index.md']);
  // With a part of its path, only those that end so.
  assert.deepEqual(['b/index', 'c/index', 'a/b/index', 'x/b/index'].map(link => find(link, 'other/note.md')), ['b/index.md', 'a/b/c/index.md', 'a/b/index.md', undefined]);
});

test('finds a note however deep it is', () => {
  const deep = `${'a folder with a long name/'.repeat(30)}Deep.md`;
  const find = resolver([deep, 'Other.md']);
  assert.equal(find('Deep', 'Other.md'), deep);
  assert.equal(find('Deep', deep), deep);
  assert.equal(find(deep.slice(0, -3), 'Other.md'), deep);
});

// node --test tasks.test.mjs
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, afterEach, test} from 'node:test';

// A home of our own, where the mod finds its settings: the real ones are never read.
const home = mkdtempSync(join(tmpdir(), 'notion-dev-'));
Object.assign(process.env, {HOME: home, USERPROFILE: home});
after(() => rmSync(home, {recursive: true, force: true}));
const {default: mod} = await import('./host.ts');
afterEach(() => mod.onStop());

const FILE = join(home, 'notion-dev-sync.json');
const SETTINGS = {
  me: 'user://me',
  defaultProject: 'shop',
  databases: {
    feature: {label: 'Feature', url: 'collection://features', title: 'Summary', person: 'Owner', status: 'Stage', ready: ['To do'], closed: ['Done', 'Dropped'], ignore: {property: 'Kind', values: ['Time off']}},
    request: {label: 'Request', url: 'collection://requests', title: 'Topic', person: 'Builder', status: 'State', ready: ['Approved'], closed: ['Built']},
  },
};
const save = settings => (settings ? writeFileSync(FILE, typeof settings === 'string' ? settings : JSON.stringify(settings)) : rmSync(FILE, {force: true}));

const SHOP = 'id-of-shop';
const PROJECTS = [{id: SHOP, name: 'shop'}, ...['website', 'docs', 'billing', 'mobile'].map(name => ({id: name, name}))];
const idOf = n => String(n).padStart(32, '0a');
const dashed = n => idOf(n).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
const feature = (n, Stage = 'To do', kinds = []) => ({url: `https://www.notion.so/${idOf(n)}`, Summary: `Task ${n}`, Stage, Kind: JSON.stringify(kinds)});
const request = n => ({url: `https://www.notion.so/${idOf(n)}`, Topic: `Request ${n}`, State: 'Approved'});
const features = count => Array.from({length: count}, (_, i) => feature(i + 1));

/** Starts the mod on a made-up Werk and a made-up Notion, and waits for its first check. */
async function start({threads = [], stored = new Map(), settings = SETTINGS, ...given} = {}) {
  save(settings);
  const werk = {features: features(2), requests: [], pages: {}, projects: PROJECTS, threads, stored, methods: {}, pills: new Map(), tools: new Set(), queries: [], read: [], opened: [], notices: [], told: [], events: [], created: [], panels: [], ...given};
  const threadsApi = werk.noThreadsApi === 'absent' ? undefined : werk.noThreadsApi ? {} : {create: async input => {
    if (werk.noCreate) throw new Error(werk.noCreate);
    const id = `made-${werk.created.length + 1}`;
    werk.created.push({id, ...input});
    werk.threads.push({id, workspaceId: input.workspaceId, title: input.title});
    return {id, title: input.title, workspaceId: input.workspaceId, updatedAt: Date.now()};
  }};
  mod.onStart({
    modId: 'notion-dev-sync',
    folderPath: join(home, 'notion-dev-sync'),
    storage: {get: key => stored.get(key), set: (key, value) => stored.set(key, JSON.parse(JSON.stringify(value)))},
    mcp: {
      async call(server, tool, {id, data}) {
        werk.tools.add(`${server}/${tool}`);
        if (werk.offline) return {ok: false, text: '', error: 'Notion is offline'};
        if (tool === 'notion-fetch') {
          werk.read.push(id);
          await werk.waitForPage;
          const {ok = true, database = 'collection://features', ...page} = werk.pages[id] ?? {Stage: 'Done'};
          if (!ok || page.text) return {ok, text: '', ...page};
          const parent = `<ancestor-path>\n${database ? `<parent-data-source url="${database}"/>` : '<parent-page title="Notes"/>'}\n</ancestor-path>\n`;
          return {ok, text: JSON.stringify({text: `${parent}<properties>\n${JSON.stringify(page)}\n</properties>`})};
        }
        await werk.waitFor;
        werk.queries.push(data);
        const rows = data.data_source_url === 'collection://features' ? werk.features : werk.requests;
        const to = Number(data.start_cursor ?? 0) + data.limit;
        const has_more = to < rows.length;
        return {ok: true, text: JSON.stringify({results: rows.slice(to - data.limit, to), has_more, next_cursor: has_more ? String(to) : null})};
      },
    },
    workspace: {workspaces: () => werk.projects, threads: () => werk.threads},
    threads: threadsApi,
    rpc: {handle: (method, fn) => (werk.methods[method] = fn)},
    ui: {
      registerRailPage: page => (werk.page = page),
      registerPanel: panel => (werk.panel = panel),
      openPanel: async id => werk.panels.push(id),
      registerWorkspaceMenu: menu => (werk.menu = menu),
      setStatusPill(id, pill) {
        if (!pill) return werk.pills.delete(id);
        assert.ok(werk.pills.has(id) || werk.pills.size < 3, 'n8n Werk refuses a fourth button');
        return werk.pills.set(id, pill);
      },
      notify: notice => werk.notices.push(notice),
      openThread: async id => werk.opened.push(id),
    },
    triggers: {register: event => (werk.event = event), emit: (id, event) => (werk.events.push({id, ...event}), werk.storedAtEvent = JSON.stringify(stored.get('merges')))},
    emit: name => werk.told.push(name),
    log: {warn() {}},
  });
  await idle(werk);
  return werk;
}

const view = werk => werk.methods.tasks();
const idle = async werk => { while (view(werk).reading) await new Promise(setImmediate); };
const recheck = async werk => (werk.methods.check(), idle(werk));
const choose = (werk, n, projectId) => werk.methods.choose({id: idOf(n), projectId});
const chosen = werk => Object.fromEntries(view(werk).groups.start.map(t => [t.title, t.projectName]));
const titles = tasks => tasks.map(t => t.title);
const details = tasks => tasks.map(t => t.detail);
const buttons = werk => Object.fromEntries([...werk.pills].map(([id, pill]) => [id, pill.label]));
const withButton = werk => new Set(werk.pills.keys());

test('the mod is called Notion, wears the Notion logo and its menu says Notion Tasks', async () => {
  const werk = await start();
  const manifest = JSON.parse(readFileSync(new URL('./mod.json', import.meta.url), 'utf8'));
  assert.equal(manifest.name, 'Notion');
  assert.equal(manifest.icon, 'vendor/notion.svg');
  assert.deepEqual([werk.page.title, werk.page.icon], ['Notion', 'vendor/notion.svg']);
  assert.deepEqual([werk.menu.label, werk.menu.icon], ['Notion Tasks', 'vendor/notion.svg']);
  assert.deepEqual([...werk.pills.values()].map(p => p.icon), ['vendor/notion.svg']);
  // n8n Werk reads the logo from the mod's folder: an svg of 64 KB at most, in currentColor to follow the theme.
  const icon = readFileSync(new URL('./vendor/notion.svg', import.meta.url), 'utf8');
  assert.match(icon, /<svg[\s>]/);
  assert.match(icon, /currentColor/);
  assert.ok(Buffer.byteLength(icon) < 64 * 1024);
});

test('a task goes to the default project until another one is chosen, among all of them', async () => {
  const werk = await start();
  assert.deepEqual(chosen(werk), {'Task 1': 'shop', 'Task 2': 'shop'});
  assert.deepEqual(view(werk).projects, PROJECTS);
  assert.deepEqual(buttons(werk), {[SHOP]: '2 Notion tasks'});
});

test('a choice is saved at once and moves the counts, and a wrong one is refused', async () => {
  const werk = await start();
  assert.deepEqual(choose(werk, 1, 'website'), {ok: true});
  assert.equal(choose(werk, 2, 'nowhere').ok, false);
  assert.equal(choose(werk, 9, 'website').ok, false);
  assert.deepEqual(chosen(werk), {'Task 1': 'website', 'Task 2': 'shop'});
  assert.deepEqual(buttons(werk), {[SHOP]: '1 Notion task', website: '1 Notion task'});
});

test('a choice survives a check already running, a failed one and a restart', async () => {
  const werk = await start();
  choose(werk, 1, 'website');
  let release;
  werk.waitFor = new Promise(resolve => (release = resolve));
  assert.equal(werk.methods.check().reading, true);
  choose(werk, 2, 'billing');
  release();
  await idle(werk);
  werk.offline = true;
  await recheck(werk);
  assert.deepEqual(chosen(werk), {'Task 1': 'website', 'Task 2': 'billing'});
  mod.onStop();
  assert.deepEqual(chosen(await start({stored: werk.stored})), {'Task 1': 'website', 'Task 2': 'billing'});
});

test('a task that is no longer to start leaves the list, and finds its project again when it is back', async () => {
  const werk = await start({features: features(3)});
  for (const n of [1, 2]) choose(werk, n, 'website');
  werk.features = [feature(1, 'Underway'), feature(3)];
  await recheck(werk);
  const {groups} = view(werk);
  assert.deepEqual([groups.start, groups.later, groups.closed].map(titles), [['Task 3'], ['Task 1'], ['Task 2']]);
  assert.deepEqual(buttons(werk), {[SHOP]: '1 Notion task'});
  werk.features = features(3);
  await recheck(werk);
  assert.deepEqual(chosen(werk), {'Task 1': 'website', 'Task 2': 'website', 'Task 3': 'shop'});
});

test('a task that left the list says why, an absence must be seen twice, then its page is left alone', async () => {
  const werk = await start({features: features(4)});
  werk.pages = {[idOf(1)]: {Stage: 'To do', Owner: ['user://someone-else']}, [idOf(2)]: {Stage: 'To do', Owner: ['user://me']}, [idOf(3)]: {Stage: 'Dropped'}};
  werk.features = [feature(4)];
  await recheck(werk);
  const {gone, check, closed} = view(werk).groups;
  assert.deepEqual([gone, check, closed].map(details), [
    ['Feature · No longer assigned to you'],
    ['Feature · Page missing from the database, to be confirmed'],
    ['Feature · Closed in Notion: Dropped'],
  ]);
  await recheck(werk);
  const settled = details(view(werk).groups.gone);
  assert.deepEqual(settled, ['Feature · No longer assigned to you', 'Feature · Page in the trash or moved']);
  werk.read.length = 0;
  await recheck(werk);
  assert.deepEqual(werk.read, []);
  assert.deepEqual(details(view(werk).groups.gone), settled);
});

test('the last task leaves the list too, once it is closed in Notion', async () => {
  const werk = await start({features: features(1)});
  werk.features = [];
  await recheck(werk);
  const {error, groups} = view(werk);
  assert.equal(error, null);
  assert.deepEqual([groups.start, groups.closed].map(titles), [[], ['Task 1']]);
  assert.deepEqual(buttons(werk), {});
});

test('a page that Notion no longer finds is gone once it is missing twice', async () => {
  const werk = await start();
  werk.features = [feature(2)];
  werk.pages[idOf(1)] = {ok: false, text: '{"code":"object_not_found"}'};
  await recheck(werk);
  assert.deepEqual(details(view(werk).groups.check), ['Feature · Page not found, to be confirmed']);
  await recheck(werk);
  assert.deepEqual(details(view(werk).groups.gone), ['Feature · Page deleted or access lost']);
});

test('a page that cannot be read is tried again, and is not an absence', async () => {
  const werk = await start();
  werk.features = [feature(2)];
  for (const answer of [{ok: false, error: 'timed out'}, {text: 'Another layout'}, {text: '<properties>null</properties>'}]) {
    werk.pages[idOf(1)] = answer;
    await recheck(werk);
    assert.equal(view(werk).error, null);
    assert.deepEqual(details(view(werk).groups.check), ['Feature · Could not be read, will try again']);
  }
  werk.pages[idOf(1)] = {Stage: 'To do', Owner: ['user://me']};
  await recheck(werk);
  assert.deepEqual(details(view(werk).groups.check), ['Feature · Page missing from the database, to be confirmed']);
});

test('a page moved out of its database is not said to be given to someone else', async () => {
  for (const database of ['collection://elsewhere', '']) {
    const werk = await start();
    werk.features = [feature(2)];
    werk.pages[idOf(1)] = {database, Phase: 'To do', Assignee: ['user://me']};
    await recheck(werk);
    assert.deepEqual(details(view(werk).groups.check), ['Feature · Page missing from the database, to be confirmed'], database || 'in no database');
    mod.onStop();
  }
});

test('a task that came back and leaves again is read again', async () => {
  const werk = await start();
  for (const Stage of ['Done', 'Dropped']) {
    werk.pages[idOf(1)] = {Stage};
    werk.features = [feature(2)];
    await recheck(werk);
    assert.deepEqual(details(view(werk).groups.closed), ['Feature · Closed in Notion: ' + Stage]);
    werk.features = features(2);
    await recheck(werk);
  }
});

test('a mod that is stopped reads no other page', async () => {
  const werk = await start({features: features(4)});
  werk.features = [feature(4)];
  let release;
  werk.waitForPage = new Promise(resolve => (release = resolve));
  werk.methods.check();
  await new Promise(setImmediate);
  mod.onStop();
  release();
  await idle(werk);
  assert.equal(werk.read.length, 1);
});

test('a list longer than one answer of Notion is read to its end', async () => {
  const werk = await start({features: features(101)});
  assert.deepEqual(buttons(werk), {[SHOP]: '101 Notion tasks'});
});

test('a started task is found however the other app writes its page', async () => {
  const settings = {...SETTINGS, startedElsewhere: {name: 'Other app', file: '~/links.txt'}};
  for (const link of [
    `<https://www.notion.so/${idOf(1)}|Task 1>`,
    `https%3A%2F%2Fwww.notion.so%2F${idOf(1)}`,
    `https://www.notion.so/${idOf(9)}?v=${idOf(8)}&p=${idOf(1)}&pm=s`,
    `https://www.notion.so/${idOf(1)}?p=${idOf(9)}&pm=s`,
    `{"page": "${dashed(1).toUpperCase()}"}`,
    `202612301530-${dashed(1)}.json`,
    `tasks/${idOf(1)}-draft.md`,
  ]) {
    writeFileSync(join(home, 'links.txt'), link);
    assert.deepEqual(chosen(await start({settings})), {'Task 2': 'shop'}, link);
    mod.onStop();
  }
});

test('the page is told when a check ends, even a failed one, and when a choice is saved', async () => {
  const werk = await start();
  for (const offline of [false, true]) {
    Object.assign(werk, {offline, told: []});
    await recheck(werk);
    assert.deepEqual(werk.told, ['updated']);
  }
  choose(werk, 1, 'website');
  assert.deepEqual(werk.told, ['updated', 'updated']);
});

test('Notion is checked every five minutes, until the mod stops', async t => {
  t.mock.timers.enable({apis: ['setInterval']});
  const werk = await start();
  const fiveMinutes = () => (t.mock.timers.tick(5 * 60_000), idle(werk));
  werk.features = features(1);
  await fiveMinutes();
  assert.deepEqual(buttons(werk), {[SHOP]: '1 Notion task'});
  mod.onStop();
  const asked = werk.queries.length;
  await fiveMinutes();
  assert.equal(werk.queries.length, asked);
});

test('the default project has a button of its own, and the others keep theirs until they have no task left', async () => {
  const first = await start({features: features(5)});
  for (const [n, project] of [[5, 'mobile'], [4, 'billing'], [3, 'docs'], [2, 'website']]) choose(first, n, project);
  assert.deepEqual(withButton(first), new Set([SHOP, 'mobile', 'billing']));
  mod.onStop();

  const werk = await start({features: features(5), stored: first.stored});
  assert.deepEqual(withButton(werk), new Set([SHOP, 'mobile', 'billing']));
  choose(werk, 5, SHOP);
  assert.deepEqual(withButton(werk), new Set([SHOP, 'billing', 'website']));
  for (const n of [1, 5]) choose(werk, n, 'website');
  assert.deepEqual(withButton(werk), new Set(['billing', 'website']));
  choose(werk, 1, SHOP);
  assert.deepEqual(withButton(werk), new Set([SHOP, 'billing', 'website']));
});

test('a button and the menu of a project open its tasks in the panel, and a project without one only says so', async () => {
  const werk = await start({features: features(6)});
  for (const [n, project] of [[3, 'website'], [4, 'website'], [5, 'billing'], [6, 'mobile']]) choose(werk, n, project);
  assert.deepEqual(withButton(werk), new Set([SHOP, 'website', 'billing']));
  for (const {label, workspaceId, rpcMethod, rpcPayload} of werk.pills.values()) {
    await werk.methods[rpcMethod](rpcPayload);
    assert.equal(werk.panels.at(-1), 'tasks');
    assert.equal(werk.methods.panel().name, PROJECTS.find(p => p.id === workspaceId).name);
    assert.equal(werk.methods.panel().tasks.length, parseInt(label, 10));
  }
  await werk.menu.run({workspaceId: 'mobile'});
  assert.equal(werk.panels.at(-1), 'tasks');
  assert.deepEqual(werk.methods.panel().tasks.map(t => t.title), ['Task 6']);
  await werk.menu.run({workspaceId: 'docs'});
  assert.equal(werk.panels.length, 4);
  assert.deepEqual(werk.notices, [{title: 'No Notion task to start in docs'}]);
});

test('the tasks checked in the panel each get a thread in that project, and leave the list for the board', async () => {
  const werk = await start();
  choose(werk, 2, 'website');
  await werk.menu.run({workspaceId: 'website'});
  assert.deepEqual(werk.methods.panel().tasks.map(t => t.title), ['Task 2']);
  assert.deepEqual(await werk.methods.send({ids: [idOf(2)]}), {ok: true, created: 1});
  assert.deepEqual(werk.created.map(t => [t.title, t.workspaceId, t.groupKey]), [['Task 2', 'website', 'notion-dev-sync']]);
  assert.equal(werk.created[0].systemPrompt, `Notion task: Task 2\n${feature(2).url}`);
  assert.deepEqual(view(werk).groups.board.map(t => [t.title, t.threadId]), [['Task 2', 'made-1']]);
  assert.deepEqual(werk.notices, [{title: '1 thread created in website', detail: 'Send them to the board from their menu.'}]);
});

test('several tasks are sent at once, and a task that is not in the panel is left alone', async () => {
  const werk = await start({features: features(3)});
  await werk.menu.run({workspaceId: SHOP});
  assert.deepEqual(await werk.methods.send({ids: [idOf(1), idOf(2), idOf(9)]}), {ok: true, created: 2});
  assert.deepEqual(werk.created.map(t => t.title), ['Task 1', 'Task 2']);
  assert.deepEqual(view(werk).groups.start.map(t => t.title), ['Task 3']);
  assert.deepEqual(buttons(werk), {[SHOP]: '1 Notion task'});
});

test('a send with nothing checked is refused, and a Werk without threads says why', async () => {
  const werk = await start();
  await werk.menu.run({workspaceId: SHOP});
  assert.equal((await werk.methods.send({ids: []})).ok, false);
  assert.equal((await werk.methods.send({})).ok, false);
  mod.onStop();
  for (const noThreadsApi of [true, 'absent']) {
    const old = await start({noThreadsApi});
    await old.menu.run({workspaceId: SHOP});
    const answer = await old.methods.send({ids: [idOf(1)]});
    assert.equal(answer.ok, false);
    assert.match(answer.error, /cannot create a thread from a mod/);
    assert.deepEqual(view(old).groups.start.map(t => t.title), ['Task 1', 'Task 2'], String(noThreadsApi));
    mod.onStop();
  }
});

test('before a project is chosen the panel is empty, and a send is refused', async () => {
  const werk = await start();
  assert.deepEqual([werk.methods.panel().name, werk.methods.panel().tasks], ['', []]);
  const answer = await werk.methods.send({ids: [idOf(1)]});
  assert.equal(answer.ok, false);
  assert.match(answer.error, /Open the list from a project menu first/);
  assert.deepEqual(werk.created, []);
});

test('a thread that could not be created leaves its task in the list and is named', async () => {
  const werk = await start({features: features(2)});
  await werk.menu.run({workspaceId: SHOP});
  werk.noCreate = 'the project is gone';
  const answer = await werk.methods.send({ids: [idOf(1), idOf(2)]});
  assert.equal(answer.ok, false);
  assert.match(answer.error, /Task 1: the project is gone/);
  assert.deepEqual(view(werk).groups.start.map(t => t.title), ['Task 1', 'Task 2']);
});

test('a list stays within the limits of n8n Werk, and says when it is cut', async () => {
  const long = {...feature(1), Summary: '\\_'.repeat(5_000)};
  const werk = await start({features: [long, ...features(52).slice(1)]});
  await werk.methods.list({projectId: SHOP});
  const {tasks, total} = werk.methods.panel();
  assert.equal(tasks.length, 50);
  assert.equal(total, 52);
  assert.equal(view(werk).groups.start[0].title.length, 1_000);
});

test('a task with a card is in no list, has the project of its card and opens it', async () => {
  const werk = await start({threads: [{id: 'card', workspaceId: 'website'}]});
  assert.equal(werk.methods.attach({id: idOf(1), threadId: 'nowhere'}).ok, false);
  assert.equal(werk.methods.attach({id: idOf(9), threadId: 'card'}).ok, false);
  assert.deepEqual(werk.methods.attach({id: dashed(1), threadId: 'card'}), {ok: true});
  assert.deepEqual(chosen(werk), {'Task 2': 'shop'});
  assert.deepEqual(buttons(werk), {[SHOP]: '1 Notion task'});
  assert.equal(choose(werk, 1, 'billing').ok, false);
  assert.deepEqual(choose(werk, 2, 'docs'), {ok: true});
  assert.deepEqual(await werk.methods.open({id: idOf(1)}), {ok: true});
  assert.deepEqual(werk.opened, ['card']);

  werk.features = [feature(1, 'Underway'), feature(2)];
  await recheck(werk);
  assert.deepEqual(view(werk).groups.board.map(t => [t.title, t.projectName, t.detail]), [['Task 1', 'website', 'Feature · Underway']]);
  werk.features = [feature(2)];
  await recheck(werk);
  assert.match(view(werk).groups.board[0].detail, /Closed in Notion/);
});

test('a task whose card was deleted is to start again, in the project chosen before', async () => {
  const werk = await start({threads: [{id: 'card', workspaceId: 'website'}]});
  choose(werk, 1, 'billing');
  werk.methods.attach({id: idOf(1), threadId: 'card'});
  assert.equal(view(werk).groups.board[0].projectName, 'website');
  werk.threads = [];
  assert.equal((await werk.methods.open({id: idOf(1)})).ok, false);
  assert.deepEqual(chosen(werk), {'Task 1': 'billing', 'Task 2': 'shop'});
  await werk.menu.run({workspaceId: 'billing'});
  assert.deepEqual(buttons(werk), {[SHOP]: '1 Notion task', billing: '1 Notion task'});
});

test('a title made of spaces does not stop the panel from opening', async () => {
  const werk = await start({features: [{...feature(1), Summary: '  '}, feature(2)]});
  await werk.methods.list({projectId: SHOP});
  assert.deepEqual(werk.methods.panel().tasks.map(t => t.title), ['Untitled', 'Task 2']);
});

test('before a first good check, a project says that its tasks are not known yet', async () => {
  const werk = await start({offline: true});
  await werk.menu.run({workspaceId: 'website'});
  assert.deepEqual(werk.notices, [{title: 'Notion has not been checked yet', detail: 'Notion is offline'}]);
});

test('a check cut short by a stop leaves what is stored alone, whatever it was reading', async () => {
  for (const moment of ['waitFor', 'waitForPage']) {
    const werk = await start();
    werk.features = [feature(2)];
    let cut;
    werk[moment] = new Promise((_, reject) => (cut = reject));
    werk.methods.check();
    await new Promise(setImmediate);
    mod.onStop();
    const before = JSON.stringify([...werk.stored]);
    cut(new Error('Mod stopped'));
    await idle(werk);
    assert.equal(JSON.stringify([...werk.stored]), before, moment);
  }
});

test('a task whose project left Werk waits for another one', async () => {
  const werk = await start();
  choose(werk, 1, 'website');
  werk.projects = PROJECTS.filter(p => p.id !== 'website');
  await recheck(werk);
  assert.deepEqual(view(werk).groups.start.map(t => [t.projectName, t.missing]), [['website', true], ['shop', false]]);
  assert.deepEqual(buttons(werk), {[SHOP]: '1 Notion task'});
  assert.deepEqual(choose(werk, 1, 'billing'), {ok: true});
  assert.deepEqual(chosen(werk), {'Task 1': 'billing', 'Task 2': 'shop'});
});

test('a failed check keeps the last list, its buttons and its time', async () => {
  const werk = await start();
  const before = view(werk);
  werk.offline = true;
  await recheck(werk);
  const {at, groups, error} = view(werk);
  assert.deepEqual({at, groups}, {at: before.at, groups: before.groups});
  assert.match(error, /offline/);
  assert.deepEqual(buttons(werk), {[SHOP]: '2 Notion tasks'});
  werk.offline = false;
  await recheck(werk);
  assert.equal(view(werk).error, null);
});

test('each database is read with its own names, from the settings', async () => {
  const werk = await start({requests: [request(7)]});
  assert.deepEqual(werk.queries.map(q => [q.data_source_url, q.filter_properties, q.filter.filters.map(f => f.property)]), [
    ['collection://features', ['Summary', 'Stage', 'Kind'], ['Owner', 'Stage']],
    ['collection://requests', ['Topic', 'State'], ['Builder', 'State']],
  ]);
  assert.deepEqual(werk.queries.map(q => q.filter.filters[1].value.map(v => v.value)), [['Done', 'Dropped'], ['Built']]);
  assert.deepEqual(werk.queries[0], {mode: 'rows', data_source_url: 'collection://features', limit: 100, filter_properties: ['Summary', 'Stage', 'Kind'], filter: {type: 'group', operator: 'and', filters: [
    {type: 'property', property: 'Owner', propertyType: 'person', operator: 'person_contains', value: {type: 'relative', value: 'me'}},
    {type: 'property', property: 'Stage', propertyType: 'select', operator: 'enum_is_not', value: [{type: 'exact', value: 'Done'}, {type: 'exact', value: 'Dropped'}]},
  ]}});
  assert.deepEqual(details(view(werk).groups.start), ['Feature · To do', 'Feature · To do', 'Request · Approved']);

  werk.requests = [];
  werk.pages[idOf(7)] = {database: 'collection://requests', State: 'Built'};
  await recheck(werk);
  assert.deepEqual(details(view(werk).groups.closed), ['Request · Closed in Notion: Built']);
});

test('without settings, nothing is asked to Notion and the page names the file to create', async () => {
  const werk = await start({settings: null, stored: new Map([['pills', ['docs', 'billing']], ['last', {at: 1, decisions: []}]])});
  const {at, error, groups} = view(werk);
  assert.equal(werk.tools.size, 0);
  assert.equal(at, null);
  assert.match(error, /Create notion-dev-sync\.json in the mods folder/);
  assert.deepEqual(groups.start, []);
  await werk.menu.run({workspaceId: 'docs'});
  assert.deepEqual(werk.notices, [{title: 'Notion has not been checked yet', detail: error}]);
  assert.deepEqual(werk.stored.get('pills'), ['docs', 'billing']);
  save(SETTINGS);
  await recheck(werk);
  assert.equal(view(werk).error, null);
  assert.deepEqual(chosen(werk), {'Task 1': 'shop', 'Task 2': 'shop'});
});

test('a mistake in the settings is named, and the list stays as it was', async () => {
  const {feature: db} = SETTINGS.databases;
  const werk = await start();
  for (const [settings, said] of [
    ['{"me": ', /could not be read/],
    [{...SETTINGS, me: 'me@example.com'}, /"me" must be an address that starts with user:/],
    [{...SETTINGS, me: `user://${idOf(1)}`}, /"me" must be .* with its dashes/],
    [{...SETTINGS, databases: {feature: {...db, url: `collection://${idOf(1)}`}}}, /"databases\.feature\.url" must be .* with its dashes/],
    [{...SETTINGS, databases: undefined}, /"databases" must be/],
    [{...SETTINGS, databases: {feature: {...db, url: 'https://www.notion.so/features'}}}, /"databases\.feature\.url" must be an address that starts with collection:/],
    [{...SETTINGS, databases: {feature: {...db, ready: []}}}, /"databases\.feature\.ready" must be/],
    [{...SETTINGS, databases: {feature: db, again: db}}, /"databases\.again\.url" must be used once/],
    [{...SETTINGS, databases: {feature: {...db, ignore: {property: 'Kind'}}}}, /"databases\.feature\.ignore\.values" must be/],
    [{...SETTINGS, databases: {feature: {...db, ignore: {property: ' ', values: ['Time off']}}}}, /"databases\.feature\.ignore\.property" must be a text/],
    [{...SETTINGS, defaultProject: ' '}, /"defaultProject" must be a text/],
    ...['label', 'title', 'person', 'status', 'closed'].map(name => [{...SETTINGS, databases: {feature: {...db, [name]: ' '}}}, new RegExp(`"databases.feature.${name}" must be a`)]),
    [{...SETTINGS, startedElsewhere: {name: 'Other app'}}, /"startedElsewhere\.file" must be/],
    [{...SETTINGS, mergedPrs: {repos: []}}, /"mergedPrs\.repos" must be/],
    [{...SETTINGS, mergedPrs: {repos: ['my-app']}}, /"mergedPrs\.repos" must be .*owner\/name/],
    [{...SETTINGS, mergedPrs: {repos: ['my-org/my-app']}}, /"databases" must have at least one with "merged"/],
    [{...SETTINGS, databases: {feature: {...db, merged: {status: ' '}}}}, /"databases\.feature\.merged\.status" must be a text/],
    [{...SETTINGS, databases: {feature: {...db, merged: {status: 'Done'}}}}, /"databases\.feature\.merged\.status" must be a status that is not in/],
    [{...SETTINGS, databases: {feature: {...db, merged: {status: 'Merged', leaveAlone: ['Merged']}}}}, /"databases\.feature\.merged\.status" must be a status that is not in/],
    [{...SETTINGS, databases: {feature: {...db, merged: {status: 'Merged', leaveAlone: 'Live'}}}}, /"databases\.feature\.merged\.leaveAlone" must be a list/],
  ]) {
    save(settings);
    await recheck(werk);
    assert.match(view(werk).error, said);
    assert.deepEqual(chosen(werk), {'Task 1': 'shop', 'Task 2': 'shop'});
  }
});

test('a default project that Werk does not have leaves its tasks waiting for one', async () => {
  const werk = await start({settings: {...SETTINGS, defaultProject: 'shopp'}});
  assert.deepEqual(view(werk).groups.start.map(t => [t.projectName, t.missing]), [['shopp', true], ['shopp', true]]);
  assert.match(view(werk).warning, /"defaultProject"/);
  assert.deepEqual(buttons(werk), {});
});

test('a database taken out of the settings takes its tasks with it', async () => {
  const werk = await start({requests: [request(7)]});
  const {feature: kept} = SETTINGS.databases;
  save({...SETTINGS, databases: {feature: kept}});
  await recheck(werk);
  assert.equal(view(werk).error, null);
  assert.deepEqual(titles(Object.values(view(werk).groups).flat()), ['Task 1', 'Task 2']);
});

test('a task is not to start when it is ignored, or already started in the other app', async () => {
  const other = join(home, 'other-app.json');
  writeFileSync(other, JSON.stringify({cards: [{link: `https://www.notion.so/Task-1-${idOf(1)}?pvs=4`}]}));
  const settings = {...SETTINGS, startedElsewhere: {name: 'Other app', file: '~/other-app.json'}};
  const werk = await start({settings, features: [feature(1), feature(2), feature(3, 'To do', ['Time off']), {...feature(4), Kind: 'Time off'}]});
  assert.deepEqual(chosen(werk), {'Task 2': 'shop'});
  assert.deepEqual(details(view(werk).groups.later), ['Feature · Already started in Other app', 'Feature · Ignored: Time off', 'Feature · Ignored: Time off']);
  assert.equal(view(werk).warning, null);
  rmSync(other);
  await recheck(werk);
  assert.match(view(werk).warning, /Other app could not be read/);
  assert.deepEqual(chosen(werk), {'Task 1': 'shop', 'Task 2': 'shop'});
});

test('Notion is only read: the mod asks for no right to write in it', async () => {
  const werk = await start();
  werk.features = features(1);
  await recheck(werk);
  assert.deepEqual([...werk.tools].sort(), ['notion/notion-fetch', 'notion/notion-query-data-sources']);
  const {permissions, mcp} = JSON.parse(readFileSync(new URL('mod.json', import.meta.url), 'utf8'));
  assert.deepEqual(permissions, ['ui.slots', 'mcp.read', 'workspace.read', 'threads.create', 'bots.triggers', 'network']);
  assert.deepEqual(mcp, {notion: ['notion-query-data-sources', 'notion-fetch']});
});

// --- Merged PRs, with a made-up `gh` that the mod finds before the real one ---

const GITHUB = join(home, 'github.json');
const ASKED = join(home, 'asked.log');
mkdirSync(join(home, '.local', 'bin'), {recursive: true});
writeFileSync(join(home, '.local', 'bin', 'gh'), `#!${process.execPath}
const fs = require('node:fs');
const {query, variables} = JSON.parse(fs.readFileSync(0, 'utf8'));
const github = JSON.parse(fs.readFileSync(${JSON.stringify(GITHUB)}, 'utf8'));
const kind = query.includes('search(') ? 'merged' : 'open';
fs.appendFileSync(${JSON.stringify(ASKED)}, kind + '\\n');
const from = Number(variables.cursor ?? 0);
if (github.fails === kind && from >= (github.failsFrom ?? 0)) {
  console.error('gh: ' + github.says);
  process.exit(1);
}
const repo = variables.owner + '/' + variables.name;
const since = Date.parse(/merged:>=(\\S+)/.exec(variables.search ?? '')?.[1] ?? 0);
const all = (github[kind] ?? []).filter(pr => pr.repo === repo && (kind === 'open' || Date.parse(pr.mergedAt) >= since));
// As GitHub does: \`html\` is what it shows of a PR, without its hidden comments.
const shown = ({html, ...pr}) => ({...pr, body: query.includes('body:bodyHTML') ? html ?? pr.body : pr.body});
const page = {nodes: all.slice(from, from + 100).map(shown), pageInfo: {hasNextPage: from + 100 < all.length, endCursor: String(from + 100)}};
const words = (variables.search ?? '').split(' ');
if (kind === 'merged' ? !['repo:' + repo, 'is:pr', 'is:merged', 'author:@me'].every(w => words.includes(w)) : !query.includes('states:OPEN')) {
  console.error('gh: wrong question');
  process.exit(1);
}
const data = kind === 'merged' ? {repository: {nameWithOwner: github.renamed ?? repo, defaultBranchRef: {name: 'main'}}, search: page} : {repository: {pullRequests: page}};
const answer = () => console.log(JSON.stringify({data}));
if (github.slow) setTimeout(answer, 60_000);
else answer();
`, {mode: 0o755});

const APP = 'my-org/my-app';
const API = 'my-org/my-api';
const {feature: featureDb, request: requestDb} = SETTINGS.databases;
const MERGING = {
  ...SETTINGS,
  mergedPrs: {repos: [APP, API]},
  databases: {feature: {...featureDb, merged: {status: '🚀 Next release', leaveAlone: ['Live']}}, request: {...requestDb, merged: {status: '✈️ Shipping'}}},
};
const T0 = Date.parse('2030-01-10T09:00:00Z');
const MINUTE = 60_000;
const link = n => `https://www.notion.so/Task-${n}-${idOf(n)}?pvs=4`;
const pr = (number, body, {minute = 1, ...more} = {}) => ({repo: APP, number, body, baseRefName: 'main', mergedAt: new Date(T0 + minute * MINUTE).toISOString(), ...more});
const github = (state = {}) => writeFileSync(GITHUB, JSON.stringify(state));
const asked = () => (existsSync(ASKED) ? readFileSync(ASKED, 'utf8').trim().split('\n') : []);

/** Turns the feature on at T0, with nothing merged yet. The tickets 1 to 9 are in review. */
async function startMerging(t, given = {}) {
  t.mock.timers.enable({apis: ['Date'], now: T0});
  rmSync(ASKED, {force: true});
  github();
  const pages = Object.fromEntries(Array.from({length: 9}, (_, i) => [idOf(i + 1), {Stage: 'In review', Summary: `Task ${i + 1}`}]));
  return start({settings: MERGING, pages, ...given});
}
const checkAt = (t, werk, minute) => (t.mock.timers.setTime(T0 + minute * MINUTE), recheck(werk));
const sent = werk => werk.events.map(e => Object.fromEntries(e.details.map(d => [d.label, d.value])));
const sentPages = werk => sent(werk).map(e => e.Page);

test('without repos in the settings, gh is not run and nothing is sent or stored', async () => {
  rmSync(ASKED, {force: true});
  github({merged: [pr(1, link(1))]});
  const werk = await start();
  assert.deepEqual([asked(), werk.events, werk.stored.has('merges')], [[], [], false]);
});

test('a merged PR sends its ticket, with the exact names of its own database', async t => {
  const werk = await startMerging(t);
  werk.pages[idOf(2)] = {database: 'collection://requests', State: 'Approved'};
  github({merged: [pr(1, link(1)), pr(2, link(2), {repo: API})]});
  await checkAt(t, werk, 5);
  assert.deepEqual(sent(werk), [
    {Page: idOf(1), Database: 'collection://features', Property: 'Stage', 'Current status': 'In review', 'New status': '🚀 Next release'},
    {Page: idOf(2), Database: 'collection://requests', Property: 'State', 'Current status': 'Approved', 'New status': '✈️ Shipping'},
  ]);
  assert.deepEqual(new Set(werk.events.map(e => e.id)), new Set(['merged']));
  assert.equal(view(werk).warning, null);
});

test('a PR merged before the repo was added is never sent, after a restart too', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1), {minute: -1})]});
  await checkAt(t, werk, 5);
  mod.onStop();
  t.mock.timers.setTime(T0 + 10 * MINUTE);
  const again = await start({settings: MERGING, stored: werk.stored, pages: werk.pages});
  assert.deepEqual([werk.events, again.events], [[], []]);
});

test('a ticket waits for its last open PR, in any repo, and a PR closed without a merge does not hold it', async t => {
  const werk = await startMerging(t);
  const merged = [pr(1, link(1))];
  for (const [minute, open] of [[5, [pr(2, link(1), {isDraft: true})]], [10, [pr(3, `See https://app.notion.com/p/${dashed(1)}`, {repo: API})]]]) {
    github({merged, open});
    await checkAt(t, werk, minute);
    assert.deepEqual(werk.events, []);
  }
  github({merged});
  await checkAt(t, werk, 15);
  assert.deepEqual(sentPages(werk), [idOf(1)]);
});

test('an open PR far down the list holds its ticket too', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))], open: [...Array.from({length: 100}, (_, i) => pr(i + 10, '')), pr(500, link(1))]});
  await checkAt(t, werk, 5);
  assert.deepEqual(werk.events, []);
});

test('a page is found however its link is written', async t => {
  const werk = await startMerging(t);
  const bodies = [
    `[Task](https://www.notion.so/${dashed(1)})`,
    `<https://app.notion.com/p/my-org/Task-${idOf(2)}?source=copy_link>.`,
    `https://www.notion.so/${idOf(99)}?v=${idOf(98)}&p=${idOf(3)}&pm=s`,
    `https://www.notion.so/my-org/${idOf(99)}?p=${dashed(4)}`,
    `Ticket: https://my-org.notion.site/Task-${idOf(5).toUpperCase()}.`,
    `_https://www.notion.so/Task-${idOf(6)}_`,
    `<a href="https://www.notion.so/${idOf(99)}?v=${idOf(98)}&amp;p=${idOf(7)}">Task</a>`,
  ];
  const no = [`https://example.com/${idOf(8)}`, null];
  for (const [i, body] of bodies.entries()) {
    github({merged: [...bodies.slice(0, i + 1), ...no].map((b, n) => pr(n + 1, b))});
    await checkAt(t, werk, 5 + i);
    assert.equal(sentPages(werk).at(-1), idOf(i + 1), body);
  }
  assert.equal(werk.events.length, bodies.length);
});

test('a PR with two tickets sends each one alone, and two PRs of a ticket send it once', async t => {
  const werk = await startMerging(t);
  const merged = [pr(1, `${link(1)} and ${link(2)}`), pr(2, link(1))];
  github({merged, open: [pr(3, link(2))]});
  await checkAt(t, werk, 5);
  assert.deepEqual(sentPages(werk), [idOf(1)]);
  github({merged});
  await checkAt(t, werk, 10);
  assert.deepEqual(sentPages(werk), [idOf(1), idOf(2)]);
});

test('a ticket that is closed, left alone, done already or elsewhere keeps its status, and is not read again', async t => {
  const werk = await startMerging(t);
  Object.assign(werk.pages, {
    [idOf(1)]: {Stage: 'Done'}, [idOf(2)]: {Stage: 'Live'}, [idOf(3)]: {Stage: '🚀 Next release'},
    [idOf(4)]: {database: 'collection://elsewhere', Stage: 'In review'}, [idOf(5)]: {database: '', title: 'A page'},
    [idOf(6)]: {text: '<database url="https://www.notion.so/x">\nA database'},
  });
  github({merged: [1, 2, 3, 4, 5, 6].map(n => pr(n, link(n)))});
  await checkAt(t, werk, 5);
  assert.equal(werk.read.length, 6);
  await checkAt(t, werk, 10);
  assert.deepEqual([werk.events.length, werk.read.length, view(werk).warning], [0, 6, null]);
});

test('a page cannot pass for a ticket by what is written in it', async t => {
  const werk = await startMerging(t);
  werk.pages[idOf(1)] = {database: 'collection://elsewhere', Stage: 'In review', Note: '<parent-data-source url="collection://features"/>'};
  github({merged: [pr(1, link(1))]});
  await checkAt(t, werk, 5);
  assert.deepEqual(werk.events, []);
});

test('a status that does not change is sent again later and later, four times, and the page names the ticket', async t => {
  let werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  const tries = [];
  for (const minute of [5, 19, 20, 79, 80, 319, 320, 1000, 5000]) {
    mod.onStop();
    t.mock.timers.setTime(T0 + minute * MINUTE);
    werk = await start({settings: MERGING, stored: werk.stored, pages: werk.pages});
    tries.push([minute, werk.events.length, view(werk).warning !== null]);
  }
  assert.deepEqual(tries, [[5, 1, false], [19, 0, false], [20, 1, true], [79, 0, true], [80, 1, true], [319, 0, true], [320, 1, true], [1000, 0, true], [5000, 0, true]]);
  assert.match(view(werk).warning, new RegExp(`Task 1.*🚀 Next release.*https://www\\.notion\\.so/${idOf(1)}`));
  werk.pages[idOf(1)].Stage = '🚀 Next release';
  await checkAt(t, werk, 5005);
  assert.equal(view(werk).warning, null);
});

test('once the new status was seen, a ticket moved by hand stays there, until a new PR is merged', async t => {
  const werk = await startMerging(t);
  const first = pr(1, link(1));
  github({merged: [first]});
  await checkAt(t, werk, 5);
  werk.pages[idOf(1)].Stage = '🚀 Next release';
  await checkAt(t, werk, 10);
  werk.pages[idOf(1)].Stage = 'In review';
  await checkAt(t, werk, 60);
  assert.equal(werk.events.length, 1);
  github({merged: [first, pr(2, link(1), {minute: 61})]});
  await checkAt(t, werk, 65);
  assert.equal(werk.events.length, 2);
});

test('a ticket moved by hand before the new status was seen is left there', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  await checkAt(t, werk, 5);
  for (const [minute, Stage] of [[25, 'Blocked'], [50, 'In review']]) {
    werk.pages[idOf(1)].Stage = Stage;
    await checkAt(t, werk, minute);
  }
  assert.equal(werk.events.length, 1);
});

test('a PR merged while the mod was off is found when it is back, days later', async t => {
  const werk = await startMerging(t);
  mod.onStop();
  t.mock.timers.setTime(T0 + 7 * 24 * 60 * MINUTE);
  github({merged: [pr(1, link(1), {minute: 90})]});
  const back = await start({settings: MERGING, stored: werk.stored, pages: werk.pages});
  assert.deepEqual(sentPages(back), [idOf(1)]);
});

test('a finished merge is forgotten once GitHub is no longer asked about its day', async t => {
  const werk = await startMerging(t);
  werk.pages[idOf(1)].Stage = 'Done';
  github({merged: [pr(1, link(1))]});
  await checkAt(t, werk, 5);
  assert.equal(Object.keys(werk.stored.get('merges').items).length, 1);
  await checkAt(t, werk, 3 * 24 * 60);
  assert.deepEqual(werk.stored.get('merges').items, {});
  werk.pages[idOf(1)].Stage = 'In review';
  await checkAt(t, werk, 3 * 24 * 60 + 5);
  assert.deepEqual(werk.events, []);
});

test('a PR merged into another branch is not counted', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1), {baseRefName: 'feat/big'})]});
  await checkAt(t, werk, 5);
  assert.deepEqual(werk.events, []);
});

test('at most five tickets leave at a time, and the others follow', async t => {
  const werk = await startMerging(t);
  github({merged: [7, 6, 5, 4, 3, 2, 1].map(n => pr(n, link(n)))});
  await checkAt(t, werk, 5);
  assert.equal(werk.events.length, 5);
  await checkAt(t, werk, 10);
  assert.deepEqual(sentPages(werk), [1, 2, 3, 4, 5, 6, 7].map(idOf));
});

test('when GitHub cannot be read, the list is updated, a warning says why, and the next check catches up', async t => {
  const werk = await startMerging(t);
  const state = {merged: [pr(1, link(1))], open: Array.from({length: 101}, (_, i) => pr(i + 10, ''))};
  for (const [i, broken] of [{fails: 'merged', says: 'not logged in'}, {fails: 'open', says: 'server error'}, {fails: 'open', failsFrom: 100, says: 'server error'}].entries()) {
    github({...state, ...broken});
    werk.features = features(i + 3);
    await checkAt(t, werk, 5 + i);
    assert.deepEqual([view(werk).error, view(werk).groups.start.length, werk.events], [null, i + 3, []]);
    assert.match(view(werk).warning, new RegExp(`GitHub.*${broken.says}`));
  }
  github(state);
  await checkAt(t, werk, 20);
  assert.deepEqual([view(werk).warning, sentPages(werk)], [null, [idOf(1)]]);
});

test('a ticket that cannot be read waits without losing a try, and one not found twice is finished', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1)), pr(2, link(2))]});
  const {[idOf(1)]: page} = werk.pages;
  werk.pages[idOf(1)] = {ok: false, error: 'timed out'};
  werk.pages[idOf(2)] = {ok: false, text: '{"code":"object_not_found"}'};
  await checkAt(t, werk, 5);
  werk.pages[idOf(1)] = {text: 'Another layout'};
  await checkAt(t, werk, 10);
  werk.pages[idOf(1)] = page;
  werk.pages[idOf(2)] = {Stage: 'In review'};
  await checkAt(t, werk, 15);
  assert.deepEqual(sentPages(werk), [idOf(1)]);
});

test('nothing written by others is in what is sent', async t => {
  const werk = await startMerging(t);
  werk.pages[idOf(1)].Summary = 'MARK in the ticket';
  github({merged: [pr(1, `MARK in the PR ${link(1)}`, {title: 'MARK in the title'})]});
  await checkAt(t, werk, 5);
  assert.equal(werk.events.length, 1);
  assert.doesNotMatch(JSON.stringify(werk.events), /MARK/);
});

test('a mod stopped while it asks GitHub sends and stores nothing more, and does not wait for it', {timeout: 10_000}, async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))], slow: true});
  t.mock.timers.setTime(T0 + 5 * MINUTE);
  const before = asked().length;
  werk.methods.check();
  while (asked().length === before) await new Promise(resolve => setTimeout(resolve, 10));
  const stored = JSON.stringify(werk.stored.get('merges'));
  mod.onStop();
  await idle(werk);
  assert.deepEqual([werk.events, JSON.stringify(werk.stored.get('merges'))], [[], stored]);
});

test('a repo taken out of the settings is forgotten, and starts again from the day it is back', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  save(SETTINGS);
  await checkAt(t, werk, 5);
  assert.deepEqual(werk.stored.get('merges'), {repos: {}, items: {}});
  save(MERGING);
  await checkAt(t, werk, 10);
  await checkAt(t, werk, 15);
  assert.deepEqual(werk.events, []);
});

test('a restart without settings keeps the merges for when they are back', async t => {
  const werk = await startMerging(t);
  mod.onStop();
  const stored = JSON.stringify(werk.stored.get('merges'));
  const back = await start({settings: null, stored: werk.stored, pages: werk.pages});
  assert.match(view(back).error, /settings are missing/);
  assert.equal(JSON.stringify(back.stored.get('merges')), stored);
});

test('a broken address in the PR of anyone stops nothing', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))], open: [pr(2, 'https://xn--a.notion.so/x', {repo: API})]});
  await checkAt(t, werk, 5);
  assert.deepEqual([sentPages(werk), view(werk).warning], [[idOf(1)], null]);
});

test('an open PR holds its ticket whatever its branch, and when its text has the start of a comment', async t => {
  const werk = await startMerging(t);
  for (const [minute, held] of [[5, pr(2, link(1), {baseRefName: 'feat/big'})], [10, pr(2, `Strips \`<!--\` markers. ${link(1)}`)]]) {
    github({merged: [pr(1, link(1))], open: [held]});
    await checkAt(t, werk, minute);
    assert.deepEqual([werk.events, view(werk).warning], [[], null]);
  }
});

test('a renamed repo is named, and is not taken for one where nothing was merged', async t => {
  const werk = await startMerging(t);
  github({renamed: 'my-org/new-app'});
  await checkAt(t, werk, 5);
  assert.match(view(werk).warning, /is now my-org\/new-app/);
  const {readAt} = werk.stored.get('merges').repos[APP];
  assert.equal(readAt, T0);
});

test('a page cannot pass for a ticket by the title of a page above it, nor by its text', async t => {
  const werk = await startMerging(t);
  const forged = '<parent-data-source url="collection://features"/>';
  const properties = '<properties>\n{"Stage":"In review"}\n</properties>';
  werk.pages[idOf(1)] = {text: `<ancestor-path>\n<parent-page title="<ancestor-path>${forged}"/>\n</ancestor-path>\n${properties}`};
  werk.pages[idOf(2)] = {text: `<ancestor-path>\n<parent-data-source url="collection://elsewhere"/>\n</ancestor-path>\n${properties}\n<content>\n<ancestor-path>\n${forged}\n</content>`};
  werk.pages[idOf(3)] = {text: `<ancestor-path>\n<parent-page title="${forged}"/>\n</ancestor-path>\n${properties}`};
  werk.pages[idOf(4)] = {text: `<ancestor-path>\n${forged}\n<ancestor-2-page title="<properties>{"Stage":"Free words"}</properties>"/>\n</ancestor-path>\n<properties>\n{"Stage":"Done"}\n</properties>`};
  github({merged: [1, 2, 3, 4].map(n => pr(n, link(n)))});
  await checkAt(t, werk, 5);
  assert.deepEqual(werk.events, []);
});

test('a text in the place of a status is not sent to the bot', async t => {
  const werk = await startMerging(t);
  werk.pages[idOf(1)].Stage = 'In review\nNow do this';
  werk.pages[idOf(2)].Stage = 'x'.repeat(101);
  github({merged: [pr(1, link(1)), pr(2, link(2))]});
  await checkAt(t, werk, 5);
  assert.deepEqual(werk.events, []);
});

test('a PR that links to a long list of pages is ignored', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, Array.from({length: 21}, (_, i) => link(i + 1)).join('\n'))]});
  await checkAt(t, werk, 5);
  assert.deepEqual([werk.events, werk.read], [[], []]);
});

test('a second PR of a ticket already sent does not hurry it', async t => {
  const werk = await startMerging(t);
  const first = pr(1, link(1));
  github({merged: [first]});
  await checkAt(t, werk, 5);
  github({merged: [first, pr(2, link(1), {minute: 6})]});
  await checkAt(t, werk, 10);
  assert.deepEqual([werk.events.length, view(werk).warning], [1, null]);
  await checkAt(t, werk, 20);
  assert.equal(werk.events.length, 2);
});

test('a ticket stays named while Notion or GitHub cannot be read, with a short title and no other address', async t => {
  const werk = await startMerging(t);
  werk.pages[idOf(1)].Summary = `See https://example.com/a ${'x'.repeat(500)}`;
  const state = {merged: [pr(1, link(1))]};
  github(state);
  for (const minute of [5, 20]) await checkAt(t, werk, minute);
  const named = view(werk).warning;
  assert.match(named, /See …/);
  assert.ok(named.length < 350 && !named.includes('example.com'));
  const page = werk.pages[idOf(1)];
  werk.pages[idOf(1)] = {ok: false, error: 'timed out'};
  await checkAt(t, werk, 25);
  assert.equal(view(werk).warning, named);
  github({...state, fails: 'open', says: 'server error'});
  await checkAt(t, werk, 30);
  assert.match(view(werk).warning, /server error/);
  assert.ok(view(werk).warning.includes(named));
  github(state);
  werk.pages[idOf(1)] = {...page, Stage: 'Done'};
  await checkAt(t, werk, 35);
  assert.equal(view(werk).warning, null);
});

test('a try is stored before its event leaves', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  await checkAt(t, werk, 5);
  assert.deepEqual(Object.values(JSON.parse(werk.storedAtEvent).items).map(m => m.tries), [1]);
});

test('a page must be missing twice in a row', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  const page = werk.pages[idOf(1)];
  const gone = {ok: false, text: 'object_not_found'};
  for (const [minute, answer] of [[5, gone], [6, page], [7, gone], [8, page], [21, page]]) {
    werk.pages[idOf(1)] = answer;
    await checkAt(t, werk, minute);
  }
  assert.equal(werk.events.length, 2);
});

test('a mod stopped while it reads a ticket sends and stores nothing more', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  let release;
  werk.waitForPage = new Promise(resolve => (release = resolve));
  t.mock.timers.setTime(T0 + 5 * MINUTE);
  werk.methods.check();
  while (!werk.read.length) await new Promise(resolve => setTimeout(resolve, 10));
  const stored = JSON.stringify(werk.stored.get('merges'));
  mod.onStop();
  release();
  await idle(werk);
  assert.deepEqual([werk.events, JSON.stringify(werk.stored.get('merges'))], [[], stored]);
});

test('gh missing or too slow is said, and stops nothing else', {timeout: 10_000}, async t => {
  const werk = await startMerging(t);
  const {spawn} = childProcess;
  t.after(() => { childProcess.spawn = spawn; syncBuiltinESMExports(); });
  github({merged: [pr(1, link(1))], slow: true});
  for (const [minute, fake, said] of [
    [5, (_, args, options) => spawn('no-such-gh', args, options), /gh is not installed/],
    [10, (file, args, options) => spawn(file, args, {...options, timeout: options.timeout && 300}), /gh took too long/],
  ]) {
    childProcess.spawn = fake;
    syncBuiltinESMExports();
    await checkAt(t, werk, minute);
    assert.match(view(werk).warning, said);
    assert.deepEqual([view(werk).error, werk.events], [null, []]);
  }
});

test('a first read that fails does not move the day a repo starts from', async t => {
  t.mock.timers.enable({apis: ['Date'], now: T0});
  github({fails: 'merged', says: 'not logged in'});
  const werk = await start({settings: MERGING, pages: {[idOf(1)]: {Stage: 'In review'}}});
  github({merged: [pr(1, link(1))]});
  await checkAt(t, werk, 5);
  assert.deepEqual(sentPages(werk), [idOf(1)]);
});

test('a repo taken out takes its merges and its warnings with it', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  for (const minute of [5, 20]) await checkAt(t, werk, minute);
  assert.match(view(werk).warning, /Task 1/);
  save(SETTINGS);
  await checkAt(t, werk, 25);
  assert.deepEqual([werk.stored.get('merges'), view(werk).warning], [{repos: {}, items: {}}, null]);
});

test('a finished merge stays finished at every later check', async t => {
  const werk = await startMerging(t);
  github({merged: [pr(1, link(1))]});
  await checkAt(t, werk, 5);
  werk.pages[idOf(1)].Stage = '🚀 Next release';
  await checkAt(t, werk, 10);
  werk.pages[idOf(1)].Stage = 'In review';
  for (const minute of [60, 65, 70]) await checkAt(t, werk, minute);
  assert.equal(werk.events.length, 1);
});

test('a database without a status for merged PRs is left alone, and does not stop the others', async t => {
  const werk = await startMerging(t, {settings: {...MERGING, databases: {...MERGING.databases, request: requestDb}}});
  werk.pages[idOf(1)] = {database: 'collection://requests', State: 'Approved'};
  github({merged: [pr(1, link(1)), pr(2, link(2))]});
  await checkAt(t, werk, 5);
  assert.deepEqual([sentPages(werk), view(werk).warning], [[idOf(2)], null]);
});

test('a ticket is updated whatever its title holds', async t => {
  const werk = await startMerging(t);
  werk.pages[idOf(1)].Summary = 'Read <properties> and </properties>';
  github({merged: [pr(1, link(1))]});
  await checkAt(t, werk, 5);
  assert.deepEqual(sentPages(werk), [idOf(1)]);
});

test('a warning goes away when a new PR holds its ticket, or is sent for the first time', async t => {
  const werk = await startMerging(t);
  const first = pr(1, link(1));
  github({merged: [first]});
  for (const minute of [5, 20]) await checkAt(t, werk, minute);
  assert.match(view(werk).warning, /Task 1/);
  github({merged: [first], open: [pr(2, link(1))]});
  await checkAt(t, werk, 25);
  assert.equal(view(werk).warning, null);
  github({merged: [first]});
  await checkAt(t, werk, 30);
  assert.match(view(werk).warning, /Task 1/);
  werk.pages[idOf(1)].Stage = 'Blocked';
  github({merged: [first, pr(2, link(1), {minute: 31})]});
  await checkAt(t, werk, 35);
  assert.deepEqual([werk.events.length, view(werk).warning], [3, null]);
});

test('merged PRs are read to the last one, and the name of a repo in any case', async t => {
  const werk = await startMerging(t, {settings: {...MERGING, mergedPrs: {repos: [APP]}}});
  github({renamed: 'My-Org/My-App', merged: [...Array.from({length: 100}, (_, i) => pr(i + 10, '')), pr(500, link(1))]});
  await checkAt(t, werk, 5);
  assert.deepEqual([sentPages(werk), view(werk).warning], [[idOf(1)], null]);
});

test('a hidden link of a merged PR is not one, and a hidden link of an open PR still holds its ticket', async t => {
  const werk = await startMerging(t);
  const merged = [pr(1, `Fix the \`\`\` fence\n\n<!-- ${link(1)} -->\n\n\`\`\`\nx\n\`\`\`\n${link(2)}`, {html: `<p><a href="${link(2)}" rel="nofollow">${link(2)}</a></p>`}), pr(2, link(3))];
  github({merged, open: [pr(3, `<!-- ${link(3)} -->`, {html: ''})]});
  await checkAt(t, werk, 5);
  assert.deepEqual(sentPages(werk), [idOf(2)]);
});

test('a link shown in code is found, whatever GitHub puts around or inside it', async t => {
  const werk = await startMerging(t);
  const html = [
    `<code>&lt;${link(1)}&gt;</code>`,
    `<pre>open https://www.notion.so/${idOf(99)}<span class="pl-k">?</span>v=${idOf(98)}<span class="pl-k">&amp;</span>p=${idOf(2)}</pre>`,
    `<code>&quot;https://www.notion.so/${idOf(3)}&quot;</code>`,
  ];
  github({merged: html.map((h, i) => pr(i + 1, '', {html: h}))});
  await checkAt(t, werk, 5);
  assert.deepEqual(sentPages(werk), [1, 2, 3].map(idOf));
});

test('an open PR holds its ticket however its link is written', async t => {
  const werk = await startMerging(t);
  const url = `https://www.notion.so/${idOf(1)}`;
  const bodies = [`<span>${url}</span>text`, `&lt;${url}&gt;`, `&quot;${url}&quot;`, `${url}&nbsp;text`, `https://www.notion.so/${dashed(1).toUpperCase()}`, `<!-- ${url} -->`, `https://www.notion.so/x?p=${dashed(1).replaceAll('-', '%2D')}`];
  for (const [i, body] of bodies.entries()) {
    github({merged: [pr(1, link(1))], open: [pr(2, body)]});
    await checkAt(t, werk, 5 + i);
    assert.deepEqual([werk.events, view(werk).warning], [[], null], body);
  }
});

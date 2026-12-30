// node --test tasks.test.mjs
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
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
  const werk = {features: features(2), requests: [], pages: {}, projects: PROJECTS, threads, stored, methods: {}, pills: new Map(), tools: new Set(), queries: [], read: [], lists: [], opened: [], notices: [], told: [], ...given};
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
          const parent = database && `<parent-data-source url="${database}"/>\n`;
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
    rpc: {handle: (method, fn) => (werk.methods[method] = fn)},
    ui: {
      registerRailPage() {},
      registerWorkspaceMenu: menu => (werk.menu = menu),
      setStatusPill(id, pill) {
        if (!pill) return werk.pills.delete(id);
        assert.ok(werk.pills.has(id) || werk.pills.size < 3, 'n8n Werk refuses a fourth button');
        return werk.pills.set(id, pill);
      },
      async pick(list) {
        assert.ok(list.options.every(o => o.label.trim()), 'n8n Werk refuses an empty line');
        werk.lists.push(list);
        return werk.picked ?? null;
      },
      notify: notice => werk.notices.push(notice),
      openExternal: async url => werk.opened.push(url),
      openThread: async id => werk.opened.push(id),
    },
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

test('a button opens as many tasks as it says, and the menu of a project without one opens its list too', async () => {
  const werk = await start({features: features(6)});
  for (const [n, project] of [[3, 'website'], [4, 'website'], [5, 'billing'], [6, 'mobile']]) choose(werk, n, project);
  assert.deepEqual(withButton(werk), new Set([SHOP, 'website', 'billing']));
  for (const {label, workspaceId, rpcMethod, rpcPayload} of werk.pills.values()) {
    await werk.methods[rpcMethod](rpcPayload);
    const {name} = PROJECTS.find(p => p.id === workspaceId);
    assert.equal(werk.lists.at(-1).title, `Notion tasks for ${name}`);
    assert.equal(werk.lists.at(-1).options.length, parseInt(label, 10));
  }
  await werk.menu.run({workspaceId: 'mobile'});
  assert.deepEqual(werk.lists.at(-1).options.map(o => o.label), ['Task 6']);
  await werk.menu.run({workspaceId: 'docs'});
  assert.equal(werk.lists.length, 4);
  assert.deepEqual(werk.notices, [{title: 'No Notion task to start in docs'}]);
});

test('choosing a task in the list opens its Notion page and nothing else', async () => {
  const werk = await start();
  await werk.methods.list({projectId: SHOP});
  assert.deepEqual(werk.opened, []);
  werk.picked = idOf(2);
  await werk.methods.list({projectId: SHOP});
  assert.deepEqual(werk.opened, [feature(2).url]);
  assert.deepEqual(chosen(werk), {'Task 1': 'shop', 'Task 2': 'shop'});
});

test('a list stays within the limits of n8n Werk, and says when it is cut', async () => {
  const long = {...feature(1), Summary: '\\_'.repeat(5_000)};
  const werk = await start({features: [long, ...features(52).slice(1)]});
  await werk.methods.list({projectId: SHOP});
  const [{message, options}] = werk.lists;
  assert.equal(options.length, 50);
  assert.match(message, /first 50 of 52/);
  assert.equal(options[0].label, '_'.repeat(119) + '…');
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

test('a title made of spaces does not stop the list from opening', async () => {
  const werk = await start({features: [{...feature(1), Summary: '  '}, feature(2)]});
  await werk.methods.list({projectId: SHOP});
  assert.deepEqual(werk.lists[0].options.map(o => o.label), ['Untitled', 'Task 2']);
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

test('Notion is only read, and no right to write is asked for', async () => {
  const werk = await start();
  werk.features = features(1);
  await recheck(werk);
  assert.deepEqual([...werk.tools].sort(), ['notion/notion-fetch', 'notion/notion-query-data-sources']);
  const {permissions, mcp} = JSON.parse(readFileSync(new URL('mod.json', import.meta.url), 'utf8'));
  assert.deepEqual(permissions, ['ui.slots', 'mcp.read', 'workspace.read']);
  assert.deepEqual(mcp, {notion: ['notion-query-data-sources', 'notion-fetch']});
});

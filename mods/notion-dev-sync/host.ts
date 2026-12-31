// Notion: your Notion tasks, each with a Werk project. Only reads Notion, and starts nothing yet.
// When the PR of a task is merged, it tells a bot, which writes the new status.
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

import {type Page, watchMerges} from './merges.ts';
import {type Database, readSettings, type Settings} from './settings.ts';
import {buttonsFor, type Choice, defaultIn, groupTasks, noGroups, type Project, titleOf} from './tasks.ts';

/** `kind` is the name of its database in the settings. */
type Ticket = {id: string; kind: string; title: string; status: string; url: string; ignored?: string};
type Known = Ticket & {missing: number; reason?: Gone};
type Gone = 'closed' | 'reassigned' | 'not-found' | 'left-database' | 'unknown';
export type Action = 'import' | 'skip' | 'archive' | 'pause' | 'wait';
export type Decision = {ticket: Ticket; action: Action; why: string};

// The Notion logo, in the mod's own folder: n8n Werk has no Notion icon among its own.
const ICON = 'vendor/notion.svg';
const EVERY_MS = 5 * 60_000;
// n8n Werk's own limits for a list and for its lines.
const MAX_LISTED = 50;

const pageId = (url: string) => /([0-9a-f]{32})(?:[?#]|$)/i.exec(url.replace(/-/g, ''))?.[1]?.toLowerCase() ?? null;

/** The values of a property. Notion gives a list as JSON text, and a single value as it is. */
function valuesOf(value: unknown): string[] {
  try {
    const list = typeof value === 'string' ? JSON.parse(value) : value;
    if (Array.isArray(list)) return list.map(String);
  } catch { /* a single value */ }
  return value ? [String(value)] : [];
}

function decideOpen(t: Ticket, ready: string[], startedIn?: string): Decision {
  const skip = (why: string): Decision => ({ticket: t, action: 'skip', why});
  if (t.ignored) return skip(`Ignored: ${t.ignored}`);
  if (startedIn) return skip(`Already started in ${startedIn}`);
  if (!ready.includes(t.status)) return skip(t.status ? `Nothing to start: ${t.status}` : 'No status');
  return {ticket: t, action: 'import', why: t.status};
}

/** A known ticket that is no longer in the open list. An absence must be seen twice before it counts. */
function decideGone(k: Known): Decision {
  const d = (action: Action, why: string): Decision => ({ticket: k, action, why});
  switch (k.reason) {
    case 'closed': return d('archive', 'Closed in Notion: ' + k.status);
    case 'reassigned': return d('pause', 'No longer assigned to you');
    case 'not-found': return k.missing >= 2 ? d('pause', 'Page deleted or access lost') : d('wait', 'Page not found, to be confirmed');
    case 'left-database': return k.missing >= 2 ? d('pause', 'Page in the trash or moved') : d('wait', 'Page missing from the database, to be confirmed');
    default: return d('wait', 'Could not be read, will try again');
  }
}

function readPage(text: string, db: Database, me: string): {reason: Gone; status?: string} {
  let p: any;
  try { p = JSON.parse(text.split('<properties>', 2)[1]?.split('</properties>', 1)[0] ?? ''); } catch { /* not the page of a task */ }
  if (!p) return {reason: 'unknown'};
  const status = String(p[db.status] ?? '');
  if (db.closed.includes(status)) return {reason: 'closed', status};
  // Outside its database the properties have other names: they don't say who has the task.
  const here = text.includes(`<parent-data-source url="${db.url}"`);
  const mine = JSON.stringify(p[db.person] ?? '').includes(me);
  return {reason: here && !mine ? 'reassigned' : 'left-database', status};
}

/** The tasks another app has: the page IDs in its file, in a link or not. */
function pagesIn(file: string): Set<string> {
  const text = readFileSync(file.replace(/^~(?=[\\/])/, () => homedir()), 'utf8').toLowerCase();
  const ids = text.match(/[0-9a-f]{8}(-?)(?:[0-9a-f]{4}\1){3}[0-9a-f]{12}(?![0-9a-f])/g) ?? [];
  return new Set(ids.map(id => id.replaceAll('-', '')));
}

let stop = () => {};

export default {
  onStart(ctx: any) {
    const file = join(dirname(ctx.folderPath), `${ctx.modId}.json`);
    let settings: Settings | undefined;
    let stopped = false;
    let running: Promise<void> | null = null;
    let last: {at?: number; error?: string; warning?: string; decisions: Decision[]} = ctx.storage.get('last') ?? {decisions: []};

    async function openTickets(kind: string, {url, title, person, status, closed, ignore}: Database): Promise<Ticket[]> {
      const out: Ticket[] = [];
      let cursor: string | undefined;
      do {
        const r = await ctx.mcp.call('notion', 'notion-query-data-sources', {data: {
          mode: 'rows', data_source_url: url, limit: 100, filter_properties: [title, status, ...(ignore ? [ignore.property] : [])],
          filter: {type: 'group', operator: 'and', filters: [
            {type: 'property', property: person, propertyType: 'person', operator: 'person_contains', value: {type: 'relative', value: 'me'}},
            {type: 'property', property: status, propertyType: 'select', operator: 'enum_is_not', value: closed.map(value => ({type: 'exact', value}))},
          ]},
          ...(cursor ? {start_cursor: cursor} : {}),
        }}, {timeoutMs: 20_000});
        if (!r.ok) throw new Error(r.needsAuth ? 'Notion needs you to sign in again' : r.error || r.text.slice(0, 200));
        const page = r.structuredContent?.results ? r.structuredContent : JSON.parse(r.text);
        if (!Array.isArray(page.results)) throw new Error('Unexpected response from Notion');
        for (const row of page.results) {
          const id = pageId(String(row.url ?? ''));
          if (!id) throw new Error('Notion row without a page ID');
          const ignored = ignore && valuesOf(row[ignore.property]).find(v => ignore.values.includes(v));
          out.push({id, kind, url: row.url, status: row[status] ?? '', ignored, title: titleOf(row[title])});
        }
        cursor = page.has_more ? page.next_cursor : undefined;
      } while (cursor);
      return out;
    }

    async function fetchPage(id: string): Promise<Page> {
      const r = await ctx.mcp.call('notion', 'notion-fetch', {id}, {timeoutMs: 15_000}).catch((e: any) => ({ok: false, text: '', error: String(e?.message ?? e)}));
      if (!r.ok) return {text: '', problem: /object_not_found/.test((r.error ?? '') + r.text) ? 'not-found' : 'unreadable'};
      let text = r.structuredContent?.text ?? r.text;
      try { text = JSON.parse(text).text ?? text; } catch { /* already text */ }
      return {text};
    }
    const merges = watchMerges(ctx, fetchPage);

    async function inspect({id, kind}: Known, {databases, me}: Settings): Promise<{reason: Gone; status?: string}> {
      const {text, problem} = await fetchPage(id);
      return problem ? {reason: problem === 'not-found' ? problem : 'unknown'} : readPage(text, databases[kind], me);
    }

    async function check() {
      try {
        // Read each time, and a mistake leaves the last good settings in place.
        const current = (settings = readSettings(file));
        const {databases, startedElsewhere} = current;
        const known: Record<string, Known> = Object.fromEntries(Object.entries<Known>(ctx.storage.get('known') ?? {}).filter(([, k]) => databases[k.kind]));
        // Every database must answer, otherwise no absence is interpreted.
        const lists = await Promise.all(Object.entries(databases).map(([kind, db]) => openTickets(kind, db)));
        const open = new Map(lists.flat().map(t => [t.id, t]));
        let started = new Set<string>(), warning: string | undefined;
        if (startedElsewhere) {
          try { started = pagesIn(startedElsewhere.file); }
          catch { warning = `The file of ${startedElsewhere.name} could not be read: tasks already started there may be listed here.`; }
        }
        for (const t of open.values()) known[t.id] = {...t, missing: 0};
        for (const k of Object.values(known)) {
          // Once it is sure that a page is gone, only the open list can bring it back: it is not read again.
          if (stopped || open.has(k.id) || decideGone(k).action !== 'wait') continue;
          const seen = await inspect(k, current);
          known[k.id] = {...k, reason: seen.reason, status: seen.status || k.status, missing: seen.reason === 'unknown' ? k.missing : k.missing + 1};
        }
        // A mod that starts again has its own list by now: nothing is written over it.
        if (stopped) return;
        const decisions = [...open.values()].map(t => decideOpen(t, databases[t.kind].ready, started.has(t.id) ? startedElsewhere?.name : undefined))
          .concat(Object.values(known).filter(k => !open.has(k.id)).map(decideGone));
        ctx.storage.set('known', known);
        last = {at: Date.now(), decisions, warning};
      } catch (e: any) {
        if (stopped) return;
        last = {...last, error: String(e?.message ?? e).slice(0, 300)};
        ctx.log.warn('check failed', last.error);
      }
      ctx.storage.set('last', last);
      refresh();
      // After a failed check too: Notion may be back, and the merges have their own warning.
      if (!settings || (!settings.mergedPrs && !ctx.storage.get('merges'))) return;
      await merges.check(settings);
      if (!stopped) ctx.emit('updated');
    }
    const run = () => (running ??= check().finally(() => { running = null; }));

    const projects = (): Project[] => ctx.workspace.workspaces().map(({id, name}: Project) => ({id, name}));
    // Kept apart from `known`, which a check copies when it starts and writes back when it ends.
    const choices = (): Record<string, Choice> => ctx.storage.get('tasks') ?? {};
    const groups = () => (settings ? groupTasks(last.decisions, choices(), projects(), ctx.workspace.threads(), settings) : noGroups());
    const noDefault = () => settings && !defaultIn(projects(), settings) && `n8n Werk has no project named "${settings.defaultProject}". Correct "defaultProject" in ${ctx.modId}.json.`;
    const view = () => ({at: (settings && last.at) ?? null, error: last.error ?? null, warning: [last.warning, noDefault(), merges.warning()].filter(Boolean).join('\n') || null,
      reading: running !== null, projects: projects(), groups: groups()});
    // Refusals are returned, not thrown: n8n Werk turns a mod off after three errors in a row.
    const refuse = (error: string) => ({ok: false, error});
    let drawn: string[] = [];

    /** Draws the buttons again and tells the page. */
    function refresh() {
      const {places, buttons} = buttonsFor(groups().start, ctx.storage.get('pills') ?? [], settings && defaultIn(projects(), settings)?.id);
      // Without settings there is no list, and each project keeps its place for when they are back.
      if (settings) ctx.storage.set('pills', places);
      // The old ones go first: a fourth button is refused.
      for (const id of drawn) if (!buttons.has(id)) ctx.ui.setStatusPill(id, null);
      for (const [projectId, {name, count}] of buttons) {
        ctx.ui.setStatusPill(projectId, {slot: 'windowbar', workspaceId: projectId, icon: ICON,
          label: `${count} Notion task${count > 1 ? 's' : ''}`, detail: `To start in ${name}`, rpcMethod: 'list', rpcPayload: {projectId}});
      }
      drawn = [...buttons.keys()];
      ctx.emit('updated');
    }

    function save(id: string, change: Choice) {
      ctx.storage.set('tasks', {...choices(), [id]: {...choices()[id], ...change}});
      refresh();
      return {ok: true};
    }

    function choose(id: string, projectId: string) {
      const {board, ...others} = groups();
      if (board.some(t => t.id === id)) return refuse('This task has a card: its project is the one of the card.');
      if (!Object.values(others).flat().some(t => t.id === id)) return refuse('This task is no longer in the list.');
      const project = projects().find(p => p.id === projectId);
      return project ? save(id, {projectId, projectName: project.name}) : refuse('This project is no longer in Werk.');
    }

    function attach(id: string, threadId: string) {
      if (!last.decisions.some(d => d.ticket.id === id)) return refuse('This task is not in the list.');
      if (!ctx.workspace.threads().some((t: {id: string}) => t.id === threadId)) return refuse('This thread does not exist.');
      return save(id, {threadId});
    }

    async function openCard(id: string) {
      const card = groups().board.find(t => t.id === id);
      if (!card) return refuse('This card no longer exists.');
      await ctx.ui.openThread(card.threadId);
      return {ok: true};
    }

    /** The tasks the panel shows: those of the project it was opened for, that are to start. */
    let panelFor = '';
    const panelTasks = () => {
      const project = projects().find(p => p.id === panelFor);
      return {project, all: project ? groups().start.filter(t => t.projectId === project.id && !t.missing) : []};
    };
    const panelView = () => {
      const {project, all} = panelTasks();
      return {at: (settings && last.at) ?? null, error: last.error ?? null, name: project?.name ?? '',
        total: all.length, tasks: all.slice(0, MAX_LISTED).map(({id, title, detail, url}) => ({id, title, detail, url}))};
    };

    async function openPanel(projectId: string) {
      // A card may have been deleted since the last check: the button gets the count of the list it opens.
      refresh();
      if (!settings || !last.at) return void ctx.ui.notify({title: 'Notion has not been checked yet', detail: last.error});
      panelFor = projectId;
      const {project, all} = panelTasks();
      if (!all.length) return void ctx.ui.notify({title: `No Notion task to start in ${project?.name ?? 'this project'}`});
      await ctx.ui.openPanel('tasks');
      ctx.emit('updated');
    }

    /** One thread per checked task, in the project of the panel. Sending a thread to the board stays the user's click. */
    async function send(ids: unknown) {
      const wanted = new Set(Array.isArray(ids) ? ids.map(String) : []);
      const {project, all} = panelTasks();
      if (!project) return refuse('Open the list from a project menu first.');
      const picked = all.filter(t => wanted.has(t.id));
      if (!picked.length) return refuse('No task is selected.');
      if (typeof ctx.threads?.create !== 'function') return refuse('This version of n8n Werk cannot create a thread from a mod.');
      const failed: string[] = [];
      let made = 0;
      for (const t of picked) {
        try {
          const thread = await ctx.threads.create({title: t.title, workspaceId: project.id, groupKey: 'notion-dev-sync',
            systemPrompt: `Notion task: ${t.title}\n${t.url}`});
          save(t.id, {threadId: thread.id});
          made += 1;
        } catch (e: any) {
          failed.push(`${t.title.slice(0, 60)}: ${String(e?.message ?? e).slice(0, 200)}`);
        }
      }
      if (made) ctx.ui.notify({title: `${made} thread${made > 1 ? 's' : ''} created in ${project.name}`, detail: 'Send them to the board from their menu.'});
      if (!failed.length) return {ok: true, created: made};
      const more = failed.length > 3 ? ` and ${failed.length - 3} more` : '';
      return refuse(`No thread for ${failed.slice(0, 3).join('; ')}${more}`);
    }

    ctx.rpc.handle('tasks', view);
    // The page doesn't wait for the check: `updated` tells it when it ends.
    ctx.rpc.handle('check', () => { void run(); return view(); });
    ctx.rpc.handle('choose', (p: any) => choose(p?.id, p?.projectId));
    ctx.rpc.handle('attach', (p: any) => attach(pageId(String(p?.id)) ?? '', p?.threadId));
    ctx.rpc.handle('open', (p: any) => openCard(p?.id));
    ctx.rpc.handle('list', (p: any) => openPanel(p?.projectId));
    ctx.rpc.handle('panel', panelView);
    ctx.rpc.handle('send', (p: any) => send(p?.ids));
    ctx.triggers.register({id: 'merged', label: 'A Notion ticket has its last PR merged', description: 'The last open PR of a Notion ticket was merged, and its status must change.'});
    ctx.ui.registerRailPage({id: 'main', title: 'Notion', icon: ICON, htmlFile: 'page.html'});
    ctx.ui.registerPanel({id: 'tasks', title: 'Notion Tasks', icon: ICON, htmlFile: 'panel.html'});
    ctx.ui.registerWorkspaceMenu({id: 'list', label: 'Notion Tasks', icon: ICON, run: ({workspaceId}: {workspaceId: string}) => openPanel(workspaceId)});
    const timer = setInterval(() => void run(), EVERY_MS);
    stop = () => {
      stopped = true;
      clearInterval(timer);
      merges.stop();
    };
    // A check reads the settings before anything else, and the first buttons need them.
    void run();
    refresh();
  },
  onStop() { stop(); },
};

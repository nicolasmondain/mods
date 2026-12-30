// The merged PRs, and the Notion tickets they link to: which ones get a new status, and when to ask for it.
// Nothing is written from here: a mod cannot write to Notion without a question each time. A bot does it, when it gets the event.
import {spawn} from 'node:child_process';
import {homedir} from 'node:os';
import {delimiter, join} from 'node:path';

import type {Settings} from './settings.ts';
import {titleOf} from './tasks.ts';

/** A PR and one of the tickets it links to. */
type Merge = {repo: string; number: number; page: string; mergedAt: number; tries: number; sentAt?: number; seen?: string; missing?: number; done?: true};
type Stored = {repos: Record<string, {since: number; readAt: number}>; items: Record<string, Merge>};
type PullRequest = {number: number; body: string | null; baseRefName: string; mergedAt: string};
/** A page of Notion as text, or why there is none. */
export type Page = {text: string; problem?: 'not-found' | 'unreadable'};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The time to wait after each try. There is one try more than there are waits. */
const WAITS = [15 * MINUTE, 60 * MINUTE, 240 * MINUTE];
/** A PR that links to more pages is a list, not the work of a task. */
const MAX_PAGES = 20;
// A bot that already has five events waiting loses the next one.
const MAX_SENT = 5;
const MAX_STATUS = 100;
const MAX_TITLE = 100;
const GH_TIMEOUT = 25_000;
// An app started from the Dock does not have the terminal's PATH.
const PATH = [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH ?? ''].join(delimiter);

const fields = (body: string) => `pageInfo{hasNextPage endCursor} nodes{... on PullRequest{number ${body} baseRefName mergedAt}}`;
// What GitHub shows of a merged PR: a link in a hidden comment is not its task. An open one is read whole: at worst, its task waits.
const MERGED = `query($owner:String!,$name:String!,$search:String!,$cursor:String){repository(owner:$owner,name:$name){nameWithOwner defaultBranchRef{name}} search(type:ISSUE,query:$search,first:100,after:$cursor){${fields('body:bodyHTML')}}}`;
const OPEN = `query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:100,after:$cursor){${fields('body')}}}}`;

/** The Notion pages a PR links to. In the link of a page opened over a database, the path is the database and `p` the page. */
function pagesOf(text: string): string[] {
  const ids = (text.match(/https:\/\/(?:[\w-]+\.)*notion\.(?:so|com|site)\/[^\s)\]<>"'`|]+/gi) ?? []).map(link => {
    // Anyone can write a PR: a broken address must not stop the others.
    const url = URL.parse(link.replaceAll('&amp;', '&'));
    const idIn = (part?: string | null) => /([0-9a-f]{32})[\W_]*$/i.exec((part ?? '').replaceAll('-', ''))?.[1]?.toLowerCase();
    return idIn(url?.searchParams.get('p')) ?? idIn(url?.pathname);
  });
  return [...new Set(ids)].filter(id => id !== undefined);
}

/** What GitHub shows, ready to be searched: in code, it colours the parts of a link and writes the signs around it as entities. */
const plain = (html: string) => html.replace(/<\/?span[^<>]*>/g, '').replace(/&(?:lt|gt|quot|#39);/g, ' ');

export function watchMerges(ctx: any, readPage: (id: string) => Promise<Page>) {
  const children = new Set<ReturnType<typeof spawn>>();
  let stopped = false;
  /** What is said of each ticket, until its status changes: a check that fails takes nothing back. */
  const late = new Map<string, string>();
  let failure = '';

  function askGitHub(query: string, variables: Record<string, string | undefined>): Promise<any> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = {...process.env, PATH, GH_PROMPT_DISABLED: '1', NO_COLOR: '1'};
      for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) delete env[key];
      const child = spawn('gh', ['api', 'graphql', '--input', '-'], {env, timeout: GH_TIMEOUT});
      children.add(child);
      let out = '', problem = '';
      child.stdout.setEncoding('utf8').on('data', (part: string) => { out += part; });
      child.stderr.setEncoding('utf8').on('data', (part: string) => { problem = (problem + part).slice(-300); });
      child.on('error', (e: NodeJS.ErrnoException) => reject(e.code === 'ENOENT' ? new Error('gh is not installed') : e));
      child.on('close', (code, signal) => {
        children.delete(child);
        try {
          if (code !== 0) throw new Error(problem.trim() || (signal ? 'gh took too long' : 'gh failed'));
          resolve(JSON.parse(out).data);
        } catch (e) {
          reject(e);
        }
      });
      // When gh is gone before it reads, `close` says why.
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({query, variables}));
    });
  }

  /** Every PR of an answer, to its last page. */
  async function readAll(repo: string, query: string, search?: string): Promise<PullRequest[]> {
    const [owner, name] = repo.split('/');
    const all: PullRequest[] = [];
    let cursor: string | undefined;
    do {
      const {repository, search: found} = await askGitHub(query, {owner, name, search, cursor});
      // The search finds nothing under an old name, and says nothing about it.
      if (found && repository.nameWithOwner.toLowerCase() !== repo.toLowerCase()) throw new Error(`${repo} is now ${repository.nameWithOwner}. Correct "mergedPrs.repos" in the settings.`);
      const {nodes, pageInfo} = found ?? repository.pullRequests;
      // Code merged into another branch is not in the next deploy.
      all.push(...(found ? nodes.filter((pr: PullRequest) => pr.baseRefName === repository.defaultBranchRef.name) : nodes));
      cursor = pageInfo.hasNextPage ? pageInfo.endCursor : undefined;
    } while (cursor && !stopped);
    return all;
  }

  /** Where GitHub is asked from: the last good read, less a day for what its search shows late. */
  const from = ({since, readAt}: {since: number; readAt: number}) => Math.max(since, readAt - DAY);

  async function findMerges({repos, items}: Stored) {
    await Promise.all(Object.entries(repos).map(async ([repo, dates]) => {
      const readAt = Date.now();
      const found = await readAll(repo, MERGED, `repo:${repo} is:pr is:merged author:@me merged:>=${new Date(from(dates)).toISOString()}`);
      for (const {number, body, mergedAt: date} of found) {
        const mergedAt = Date.parse(date);
        if (mergedAt < dates.since) continue;
        const pages = pagesOf(plain(body ?? ''));
        if (pages.length > MAX_PAGES) continue;
        for (const page of pages) items[`${repo}#${number}:${page}`] ??= {repo, number, page, mergedAt, tries: 0};
      }
      dates.readAt = readAt;
    }));
    for (const [key, {done, repo, mergedAt}] of Object.entries(items)) if (done && mergedAt < from(repos[repo])) delete items[key];
  }

  /** Decides for one ticket. Returns the event to send, or what to tell the user. */
  function decide(merges: Merge[], {text, problem}: Page, {databases}: Settings) {
    const finish = (some: Merge[]) => some.forEach(m => { m.done = true; });
    if (problem === 'not-found') return void merges.forEach(m => { m.missing = (m.missing ?? 0) + 1; if (m.missing > 1) m.done = true; });
    if (problem) return;
    for (const m of merges) delete m.missing;

    // The parent comes first in the path. Further on are titles, where anyone can write the address of a database.
    // The real tags have a line of their own, which a title cannot have.
    const [head, rest] = text.split('\n<properties>\n', 2);
    const path = (head.split('<ancestor-path>')[1] ?? '').trimStart();
    const db = Object.values(databases).find(({url}) => path.startsWith(`<parent-data-source url="${url}"`));
    if (rest === undefined && !head.includes('<database ')) return;
    if (!db?.merged) return void finish(merges);
    let properties: Record<string, unknown>;
    try { properties = JSON.parse(rest.split('\n</properties>', 1)[0]); } catch { return; }

    const status = String(properties[db.status] ?? '');
    const target = db.merged.status;
    // A bot reads it: a text is not a status.
    if (status.length > MAX_STATUS || /[\r\n]/.test(status)) return void finish(merges);
    if ([target, ...db.closed, ...(db.merged.leaveAlone ?? [])].includes(status)) return void finish(merges);
    // Neither the status it had nor the new one: someone moved it since.
    finish(merges.filter(m => m.tries && m.seen !== status));
    const left = merges.filter(m => !m.done);
    // A PR merged just after another one of the ticket does not hurry it.
    const last = Math.max(...left.map(m => m.sentAt ?? 0));
    const due = Date.now() >= last + WAITS[0] && left.some(({tries, sentAt = 0}) => !tries || Date.now() >= sentAt + (WAITS[tries - 1] ?? Infinity));
    const event = {page: left[0]?.page, database: db.url, property: db.status, status, target};
    return {left, event: due ? event : undefined, title: titleOf(properties[db.title]).replace(/https?:\/\/\S+/g, '…').slice(0, MAX_TITLE), target};
  }

  async function check(settings: Settings) {
    const wanted = settings.mergedPrs?.repos ?? [];
    const before: Stored | undefined = ctx.storage.get('merges');
    const {repos: known, items: all} = structuredClone(before ?? {repos: {}, items: {}});
    const now = Date.now();
    const stored: Stored = {
      repos: Object.fromEntries(wanted.map(repo => [repo, known[repo] ?? {since: now, readAt: now}])),
      items: Object.fromEntries(Object.entries(all).filter(([, {repo}]) => wanted.includes(repo))),
    };
    const store = () => ctx.storage.set('merges', stored);
    // Before GitHub is asked: a first read that fails must not move the date the repo starts from.
    store();

    try {
      await findMerges(stored);
      if (stopped) return;
      store();
      // The oldest first, whichever repo answered first.
      const toDo = Object.values(stored.items).filter(m => !m.done).sort((a, b) => a.mergedAt - b.mergedAt || a.number - b.number);
      const waiting = Map.groupBy(toDo, m => m.page);
      // Everyone's, and all of them: a single one keeps its ticket waiting.
      const open = waiting.size ? (await Promise.all(wanted.map(repo => readAll(repo, OPEN)))).flat() : [];
      // Its ID anywhere in the text is enough: at worst, the ticket waits.
      const texts = open.map(pr => (pr.body ?? '').replace(/-|%2d/gi, '').toLowerCase());
      const held = new Set([...waiting.keys()].filter(page => texts.some(text => text.includes(page))));
      for (const page of late.keys()) if (!waiting.has(page) || held.has(page)) late.delete(page);
      let sent = 0;

      for (const [page, merges] of waiting) {
        if (held.has(page)) continue;
        const answer = await readPage(page);
        if (stopped) return;
        const {left = [], event, title, target} = decide(merges, answer, settings) ?? {};
        const send = event && sent < MAX_SENT;
        if (send) for (const m of left) Object.assign(m, {tries: m.tries + 1, sentAt: Date.now(), seen: event.status});
        // Stored first: an event that leaves always counts as a try.
        store();
        if (send) {
          sent += 1;
          ctx.triggers.emit('merged', {
            summary: 'The last open PR of a Notion ticket was merged',
            details: [
              {label: 'Page', value: event.page},
              {label: 'Database', value: event.database},
              {label: 'Property', value: event.property},
              {label: 'Current status', value: event.status || '(empty)'},
              {label: 'New status', value: event.target},
            ],
          });
        }
        if (merges.every(m => m.done) || (left.length && left.every(m => m.tries < 2))) late.delete(page);
        else if (left.length) late.set(page, `The PR of "${title}" is merged, but its status in Notion is still not "${target}". Check the bot that writes it, or change it by hand: https://www.notion.so/${page}`);
      }
      failure = '';
    } catch (e: any) {
      if (stopped) return;
      failure = `The merged PRs could not be read on GitHub: ${String(e?.message ?? e).slice(0, 300)}`;
      ctx.log.warn('merged PRs not read', failure);
    }
  }

  return {
    check,
    warning: () => [failure, ...late.values()].filter(Boolean).join('\n'),
    stop() {
      stopped = true;
      for (const child of children) child.kill();
    },
  };
}

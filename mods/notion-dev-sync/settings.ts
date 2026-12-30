// Your settings: the Notion databases to read, and what their statuses mean.
// The file is next to the mod's folder, not in it: replacing the mod with a new version leaves it alone.
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';

export type Database = {
  label: string;
  url: string;
  title: string;
  person: string;
  status: string;
  ready: string[];
  closed: string[];
  /** A task with one of these values is never to start: time off, for example. */
  ignore?: {property: string; values: string[]};
  /** The status a task gets when its last PR is merged. One that is closed, or has a status to leave alone, keeps its own. */
  merged?: {status: string; leaveAlone?: string[]};
};

export type Settings = {
  /** Your address in Notion, `user://…`. It tells a task given to someone else from one that was moved. */
  me: string;
  /** The name of a Werk project. */
  defaultProject: string;
  databases: Record<string, Database>;
  /** Another app that starts tasks too: the Notion pages named in its file are the tasks it has. */
  startedElsewhere?: {name: string; file: string};
  /** The GitHub repos, as `owner/name`, whose merged PRs change the status of their tasks. */
  mergedPrs?: {repos: string[]};
};

const isText = (value: unknown) => typeof value === 'string' && value.trim() !== '';
const isList = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(isText);

/** The settings, or an error that says what to do. */
export function readSettings(file: string): Settings {
  const fileName = basename(file);
  let s: any;
  try {
    s = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e: any) {
    throw new Error(e?.code === 'ENOENT'
      ? `The settings are missing. Create ${fileName} in the mods folder, as the README of the mod shows.`
      : `${fileName} could not be read: ${e?.message ?? e}`);
  }

  const need = (ok: boolean, name: string, what: string) => {
    if (!ok) throw new Error(`In ${fileName}, "${name}" must be ${what}.`);
  };
  const needTexts = (part: any, path: string, names: string[]) => names.forEach(name => need(isText(part?.[name]), path + name, 'a text'));

  needTexts(s, '', ['defaultProject']);
  // Notion takes an ID without its dashes, but writes them in its answers.
  need(/^user:\/\/(?!.*[0-9a-f]{32})\S+$/.test(s.me), 'me', 'an address that starts with user://, with its dashes and no space');
  const databases = Object.entries<any>(s.databases ?? {});
  need(databases.length > 0, 'databases', 'a group of at least one database');

  for (const [key, db] of databases) {
    const path = `databases.${key}.`;
    needTexts(db, path, ['label', 'title', 'person', 'status']);
    need(/^collection:\/\/(?!.*[0-9a-f]{32})\S+$/.test(db.url), `${path}url`, 'an address that starts with collection://, with its dashes and no space');
    need(databases.find(([, other]) => other?.url === db.url)?.[1] === db, `${path}url`, 'used once: a database has one entry');
    for (const name of ['ready', 'closed']) need(isList(db[name]), path + name, 'a list of statuses');
    if (db.ignore) {
      needTexts(db.ignore, `${path}ignore.`, ['property']);
      need(isList(db.ignore.values), `${path}ignore.values`, 'a list of values');
    }
    if (db.merged) {
      const {status, leaveAlone = []} = db.merged;
      needTexts(db.merged, `${path}merged.`, ['status']);
      need(Array.isArray(leaveAlone) && leaveAlone.every(isText), `${path}merged.leaveAlone`, 'a list of statuses');
      need(![...db.closed, ...leaveAlone].includes(status), `${path}merged.status`, 'a status that is not in "closed" or "leaveAlone"');
    }
  }

  if (s.startedElsewhere) needTexts(s.startedElsewhere, 'startedElsewhere.', ['name', 'file']);
  if (s.mergedPrs) {
    const {repos} = s.mergedPrs;
    need(isList(repos) && repos.every((repo: string) => /^[\w-]+\/[\w.-]+$/.test(repo)), 'mergedPrs.repos', 'a list of repos written owner/name');
    if (!databases.some(([, db]) => db.merged)) throw new Error(`In ${fileName}, "databases" must have at least one with "merged".`);
  }
  return s;
}

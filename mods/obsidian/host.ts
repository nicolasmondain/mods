// Obsidian: shows a vault and never writes in it. Its methods answer its own page only, not agents or bots.
import {randomUUID} from 'node:crypto';
import {type FSWatcher, watch} from 'node:fs';
import {readdir, readFile, realpath, stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {basename, join, resolve} from 'node:path';

import {render, resolver, scan} from './notes.mjs';

// shortcut: stops at 20,000 notes or folders, draw the tree and the graph in parts to go past it.
const MAX_LISTED = 20_000;
// shortcut: a larger note is listed without its links and doesn't open, raise it if one is worth reading here.
const MAX_BYTES = 1_000_000;
const READ_AT_ONCE = 50;
// Long enough to gather the writes of a save or a git checkout, short enough to feel live.
const TOLD_AFTER_MS = 300;
const WHERE = 'Settings → Mods → Obsidian';
const OUTDATED = 'This note is no longer in the vault. Refresh to update the list.';

/** The parts of n8n Werk's mod API used here. */
interface Context {
  settings: {get(key: string, workspaceId?: string): string | undefined; onChange(fn: () => void): void};
  storage: {get(key: string): unknown; set(key: string, value: unknown): void};
  rpc: {handle(method: string, fn: (call: Call | null | undefined) => unknown): void};
  ui: {registerRailPage(page: {id: string; title: string; icon: string; htmlFile: string}): void};
  emit(event: string, data?: string): void;
}

/** What the page sends. */
interface Call {
  key?: string;
  workspaceId?: string;
  /** The path of the vault it shows: another one can have been chosen since. */
  vault?: string;
  refresh?: boolean;
  path?: string;
  view?: unknown;
}

interface Note {
  mtimeMs: number;
  size: number;
  /** As written in the note. */
  links: string[];
  tags: string[];
  /** The GitHub repositories it cites, by name. */
  repos: string[];
}

interface Vault {
  notes: Map<string, Note>;
  resolve: ReturnType<typeof resolver>;
}

const codeOf = (error: unknown) => (error instanceof Error && 'code' in error ? String(error.code) : undefined);

/** The vault open in Obsidian, else the last one opened. Nothing when Obsidian isn't there. */
async function openInObsidian(): Promise<string | undefined> {
  const config =
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : process.platform === 'win32'
        ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
        : (process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'));

  try {
    const list: {vaults: Record<string, {path: string; ts: number; open?: boolean}>} = JSON.parse(
      await readFile(join(config, 'obsidian', 'obsidian.json'), 'utf8'),
    );
    const [first] = Object.values(list.vaults).sort((a, b) => Number(b.open ?? false) - Number(a.open ?? false) || b.ts - a.ts);
    return first?.path;
  } catch {
    return undefined;
  }
}

async function folderFrom(setting = ''): Promise<string | undefined> {
  const path = setting.trim();
  return path ? resolve(path.replace(/^~(?=$|[\\/])/, () => homedir())) : openInObsidian();
}

/** The .md files of a vault. As in Obsidian, hidden folders are left out. Symbolic links too: they can leave the vault, or loop. */
async function list(root: string): Promise<{paths: string[]; unread: number; more: boolean}> {
  const paths: string[] = [];
  const folders = [''];
  let unread = 0;

  for (const folder of folders) {
    if (paths.length > MAX_LISTED || folders.length > MAX_LISTED) break;
    const entries = await readdir(join(root, folder), {withFileTypes: true}).catch((error: unknown) => {
      if (!folder) throw error;
      unread++;
      return [];
    });

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) folders.push(`${folder}${entry.name}/`);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) paths.push(folder + entry.name);
    }
  }

  return {paths: paths.slice(0, MAX_LISTED), unread, more: paths.length > MAX_LISTED || folders.length > MAX_LISTED};
}

/** A note, read again only if its file changed. Nothing when it can't be read: the page says how many. */
async function read(file: string, known?: Note): Promise<Note | undefined> {
  try {
    const {mtimeMs, size} = await stat(file);
    if (known?.mtimeMs === mtimeMs && known.size === size) return known;
    return {mtimeMs, size, ...(size > MAX_BYTES ? {links: [], tags: [], repos: []} : scan(await readFile(file, 'utf8')))};
  } catch {
    return undefined;
  }
}

/** Tells when something changes in a folder, soon after and without saying what. Hidden files, like Obsidian's own, don't count. */
function follow(root: string, tell: () => void) {
  let watcher: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      tell();
    }, TOLD_AFTER_MS);
  };
  const close = () => {
    watcher?.close();
    watcher = undefined;
  };

  try {
    watcher = watch(root, {recursive: true, persistent: false}, (_, name) => {
      if (!name?.split(/[\\/]/).some(part => part.startsWith('.'))) soon();
    });
    watcher.on('error', () => {
      close();
      soon();
    });
  } catch {
    // Some systems limit what can be watched: the page says that it isn't live.
  }

  return {
    root,
    isLive: () => watcher !== undefined,
    stop() {
      close();
      clearTimeout(timer);
    },
  };
}

let stop = () => {};

export default {
  onStart(ctx: Context) {
    const vaults = new Map<string, Vault>();
    // shortcut: only the last vault read is followed, follow each if several can be shown at once.
    let followed: ReturnType<typeof follow> | undefined;
    const unfollow = () => {
      followed?.stop();
      followed = undefined;
    };
    stop = unfollow;

    // Agents and bots can call a mod's methods without asking, and a vault can hold what they must not read: each call needs
    // a key. It goes out in an event: agents can run the page and read its file, but `werk_mods` gives them no event.
    // It doesn't stop a program that talks to n8n Werk's own local socket, where every event goes too.
    const key = randomUUID();
    ctx.rpc.handle('hello', () => {
      ctx.emit('key', key);
      return {};
    });

    // What's expected to fail is returned: n8n Werk turns off a mod after three errors in a row.
    const handle = (method: string, fn: (call: Call) => unknown) =>
      ctx.rpc.handle(method, call => (call?.key === key ? fn(call) : {problem: 'Notes can only be read on the Obsidian page.'}));

    handle('vault', async call => {
      const root = await folderFrom(ctx.settings.get('vault', call.workspaceId));
      if (!root) return {problem: `Choose the folder of your vault in ${WHERE}.`};

      // Before the notes are listed, so that none written in between is missed. After an error, only Refresh tries again: the
      // error itself asks for a read, and would go round in circles.
      if (followed?.root !== root || (call.refresh && !followed.isLive())) {
        unfollow();
        followed = follow(root, () => ctx.emit('changed'));
      }

      let found: Awaited<ReturnType<typeof list>>;
      try {
        found = await list(root);
      } catch (error) {
        // It is followed again if it comes back.
        unfollow();
        const code = codeOf(error);
        if (!code) throw error;
        const reason = {ENOENT: "doesn't exist", ENOTDIR: "isn't a folder"}[code] ?? `can't be read (${code})`;
        return {problem: `${root} ${reason}. Check the vault folder in ${WHERE}.`};
      }

      const before = vaults.get(root)?.notes;
      const notes: Vault['notes'] = new Map();
      let {unread} = found;
      for (let i = 0; i < found.paths.length; i += READ_AT_ONCE) {
        const paths = found.paths.slice(i, i + READ_AT_ONCE);
        const batch = await Promise.all(paths.map(path => read(join(root, path), before?.get(path))));
        for (const [n, note] of batch.entries()) {
          if (note) notes.set(paths[n], note);
          else unread++;
        }
      }

      const vault = {notes, resolve: resolver(notes.keys())};
      vaults.set(root, vault);

      return {
        name: basename(root),
        path: root,
        notes: Array.from(notes, ([path, {links, tags, repos, mtimeMs}]) => {
          const named = new Set(links.map(link => vault.resolve(link, path)));
          return {path, links: [...named].filter(other => other && other !== path), tags, repos, written: Math.round(mtimeMs)};
        }),
        unread,
        more: found.more,
        live: followed?.isLive() ?? false,
        view: ctx.storage.get(root),
      };
    });

    handle('note', async call => {
      const {vault: root = '', path = ''} = call;
      const vault = vaults.get(root);
      // Only what the list holds: no path leads out of the vault, or to a hidden folder.
      if (!vault?.notes.has(path)) return {problem: OUTDATED};

      try {
        const file = join(root, path);
        // Since it was listed, it may have become a link to something outside the vault.
        if ((await realpath(file)) !== join(await realpath(root), path)) return {problem: OUTDATED};
        if ((await stat(file)).size > MAX_BYTES) return {problem: 'This note is too large to be shown here (over 1 MB).'};
        return render(await readFile(file, 'utf8'), path, vault.resolve);
      } catch (error) {
        const code = codeOf(error);
        if (!code) throw error;
        return {problem: code === 'ENOENT' ? OUTDATED : `This note can't be read (${code}).`};
      }
    });

    handle('save', call => {
      if (call.vault && vaults.has(call.vault)) ctx.storage.set(call.vault, call.view);
      return {};
    });

    ctx.settings.onChange(() => ctx.emit('changed'));
    ctx.ui.registerRailPage({id: 'vault', title: 'Obsidian', icon: 'gem', htmlFile: 'page.html'});
  },

  onStop() {
    stop();
  },
};

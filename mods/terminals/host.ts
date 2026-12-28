import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {basename, join} from 'node:path';

const MAX_BUFFER = 256 * 1024;
const SEND_MS = 16;

type Shell = {
  id: string; cwd: string; name: string; pty: any; exited: boolean;
  buffer: string; end: number; unsent: string; timer?: ReturnType<typeof setTimeout>;
};

const shells = new Map<string, Shell>();

// Loaded through app.asar: node-pty derives its spawn-helper path from it. The app ships it, so nothing to install.
function loadPty(): any {
  const resources = (process as any).resourcesPath;
  if (!resources) throw new Error('node-pty not found: this mod needs the packaged n8n Werk app.');
  return createRequire(import.meta.url)(join(resources, 'app.asar', 'node_modules', 'node-pty'));
}

function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined && !/^(ELECTRON_|CHROME_|N8N_WERK_|NODE_OPTIONS$)/.test(k)) env[k] = v;
  env.COLORTERM = 'truecolor';
  if (!env.LANG && !env.LC_ALL) env.LANG = 'en_US.UTF-8'; // An app opened from the Dock has no locale.
  return env;
}

function close(s: Shell) {
  shells.delete(s.id);
  clearTimeout(s.timer);
  if (!s.exited) try { s.pty?.kill(); } catch { /* already gone */ }
}

export default {
  onStart(ctx: any) {
    const changed = () => ctx.emit('changed');
    const get = (p: any) => shells.get(String(p?.id));

    // Same rule as the app's own terminal tabs: they belong to the checkout, not to one conversation.
    const folder = (p: any): string => {
      let dir: string | undefined;
      if (p?.threadId) dir = ctx.threads.workspaceDirs(String(p.threadId))[0]?.path; // Empty for a thread not saved yet.
      dir ||= p?.workspacePath;
      return dir && existsSync(dir) ? dir : homedir();
    };

    const flush = (s: Shell) => {
      clearTimeout(s.timer);
      s.timer = undefined;
      if (!s.unsent) return;
      const data = s.unsent;
      s.unsent = '';
      ctx.emit('data', {id: s.id, data, end: s.end});
    };

    const output = (s: Shell, data: string) => {
      s.buffer += data;
      if (s.buffer.length > MAX_BUFFER * 1.25) s.buffer = s.buffer.slice(-MAX_BUFFER);
      s.end += data.length;
      s.unsent += data;
      s.timer ??= setTimeout(() => flush(s), SEND_MS);
    };

    const spawn = (s: Shell, cols: number, rows: number) => {
      const win = process.platform === 'win32';
      const command = win ? 'powershell.exe' : process.env.SHELL || '/bin/zsh';
      try {
        s.pty = loadPty().spawn(command, win ? [] : ['-l'], {name: 'xterm-256color', cols, rows, cwd: s.cwd, env: shellEnv()});
      } catch (e: any) {
        s.exited = true;
        output(s, "\x1b[31mCouldn't start the shell: " + (e?.message ?? e) + '\x1b[0m\r\n');
        ctx.log.error('spawn failed', String(e?.stack ?? e));
        return changed();
      }
      s.pty.onData((d: string) => output(s, d));
      s.pty.onExit(({exitCode}: {exitCode: number}) => {
        if (shells.get(s.id) !== s) return;
        s.exited = true;
        // A plain "exit" closes the tab; after an error it stays, so its output can be read.
        if (exitCode === 0) close(s);
        else output(s, '\r\n\x1b[2m[exited with code ' + exitCode + ']\x1b[0m\r\n');
        changed();
      });
    };

    ctx.rpc.handle('list', (p: any) => {
      const cwd = folder(p);
      return {
        cwd,
        shells: [...shells.values()].filter(s => s.cwd === cwd).map(s => {
          let title = s.name;
          if (!s.exited) try { title = basename(String(s.pty?.process || title)).replace(/^-/, ''); } catch { /* exiting */ }
          return {id: s.id, title, exited: s.exited};
        }),
      };
    });
    ctx.rpc.handle('open', (p: any) => {
      const s: Shell = {id: randomUUID(), cwd: folder(p), name: basename(process.env.SHELL || 'shell'), pty: null, exited: false, buffer: '', end: 0, unsent: ''};
      shells.set(s.id, s);
      changed();
      return {id: s.id};
    });
    ctx.rpc.handle('snapshot', (p: any) => {
      const s = get(p);
      if (!s) return null;
      flush(s);
      return {data: s.buffer, end: s.end};
    });
    ctx.rpc.handle('write', (p: any) => {
      const s = get(p);
      if (s && !s.exited) s.pty?.write(String(p.data));
    });
    // The first size starts the shell, so its first prompt is drawn at the right width.
    ctx.rpc.handle('resize', (p: any) => {
      const s = get(p), cols = Math.floor(p?.cols), rows = Math.floor(p?.rows);
      if (!s || s.exited || !(cols > 1 && rows > 0)) return;
      if (!s.pty) return spawn(s, cols, rows);
      try { s.pty.resize(cols, rows); } catch { /* exited meanwhile */ }
    });
    ctx.rpc.handle('close', (p: any) => {
      const s = get(p);
      if (s) { close(s); changed(); }
    });
    ctx.rpc.handle('link', (p: any) => {
      const url = new URL(String(p?.url));
      if (!/^https?:$/.test(url.protocol)) throw new Error('Only web links open.');
      return ctx.ui.openExternal(url.href);
    });

    ctx.ui.registerPanel({id: 'terminals', title: 'Terminals', icon: 'terminal', when: 'always', htmlFile: 'panel.html'});
  },
  onStop() {
    for (const s of [...shells.values()]) close(s);
  },
};

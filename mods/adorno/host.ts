// adorno: the run viewer, in n8n Werk.
// The mod starts `bin/kit serve` (127.0.0.1, read-only) and stops it with Werk. Werk does not show a local site in a
// mod page, so the mod reads the viewer's files from that server and mounts them in its page. The viewer's /api/…
// calls go through the mod. Nothing is copied: the page follows the version of your adorno clone.
import {execFile, spawn} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const PORT = 8765;
const START_MS = 60_000; // the first start gives uv time to set up Python
const STORED = /^adorno-[a-z-]{1,60}$/;
const PULL = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._/#?=&-]*)?$/;

let ctx: any;
let server: any = null; // the process the mod started; null when it reuses a server that is already running
let base = '';
let starting: Promise<string> | null = null;
let stopped = false;
let shellPath = '';

/** The clone adorno was installed from, recorded by `bin/kit install --global`. */
function checkout(): string {
  const record = join(homedir(), '.adorno', 'installed.json');
  let source = '';
  try {
    source = JSON.parse(readFileSync(record, 'utf8')).source;
  } catch {
    throw new Error(`The adorno install was not found (${record}). Run bin/kit install --global from your clone.`);
  }
  if (!existsSync(join(source, 'bin', 'kit'))) throw new Error(`The adorno clone is no longer in ${source}. Run bin/kit install --global again from the new one.`);
  return source;
}

/** True if it is adorno's server that answers there. */
async function answers(url: string): Promise<boolean> {
  try {
    const r = await fetch(`${url}/index.html`, {signal: AbortSignal.timeout(2000)});
    return r.ok && (r.headers.get('server') ?? '').startsWith('adorno-journal');
  } catch {
    return false;
  }
}

/** The terminal's PATH: an app started from the Dock does not have the one that leads to uv. */
const terminalPath = () =>
  new Promise<string>(resolve => {
    execFile(process.env.SHELL || '/bin/zsh', ['-lic', 'printf "\\n__PATH__%s\\n" "$PATH"'], {timeout: 8000}, (_e, out) => {
      const found = /^__PATH__(.+)$/m.exec(String(out ?? ''))?.[1]?.trim();
      resolve(found || `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`);
    });
  });

function kill() {
  if (server?.pid)
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      // already stopped
    }
  server = null;
}

/** Stops the server the mod started, and waits until it is gone: it holds the port until then. */
async function stopServer() {
  const old = server;
  if (!old) return;
  const gone = new Promise(resolve => old.once('exit', resolve));
  kill();
  base = '';
  await Promise.race([gone, new Promise(resolve => setTimeout(resolve, 5000))]);
}

async function start(): Promise<string> {
  // A `kit serve` started by hand serves the same runs: reuse it, and never stop it.
  const usual = `http://127.0.0.1:${PORT}`;
  if (await answers(usual)) return usual;
  await stopServer(); // one that no longer answers would stay behind, with nothing left to stop it
  const dir = checkout();
  shellPath ||= await terminalPath();
  // Port taken by another program: any free port will do, the server prints its own.
  const taken = await fetch(usual, {signal: AbortSignal.timeout(2000)}).then(() => true, () => false);
  const env: Record<string, any> = {...process.env, PATH: shellPath, PYTHONUNBUFFERED: '1'};
  for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'PYTHONPATH', 'PYTHONHOME']) delete env[key];
  if (stopped) throw new Error('Mod stopped.');
  const child = spawn(join(dir, 'bin', 'kit'), ['serve', '--port', String(taken ? 0 : PORT)], {cwd: dir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe']});
  server = child;
  let err = '';
  const url = await new Promise<string>((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`The server did not start within ${START_MS / 1000} s. ${err}`)), START_MS);
    let out = '';
    child.stdout.on('data', d => {
      out = (out + d).slice(-4000);
      const found = /^http:\/\/127\.0\.0\.1:\d+/m.exec(out)?.[0];
      if (found && out.includes('/\n')) {
        clearTimeout(limit);
        resolve(found);
      }
    });
    child.stderr.on('data', d => (err = (err + d).slice(-1500)));
    child.on('error', e => (clearTimeout(limit), reject(e)));
    child.on('exit', code => {
      clearTimeout(limit);
      if (server === child) {
        server = null;
        base = '';
      }
      reject(new Error(err.trim() || `kit serve stopped (code ${code}).`));
    });
  }).catch(e => {
    if (server === child) kill();
    throw e;
  });
  return url;
}

/** The server's address, started or restarted if needed; one start at a time. */
async function url(): Promise<string> {
  if (base && (await answers(base))) return base;
  base = '';
  starting ??= start()
    .then(found => (base = found))
    .finally(() => {
      starting = null;
    });
  return starting;
}

async function read(path: string) {
  const r = await fetch(`${await url()}${path}`, {signal: AbortSignal.timeout(25_000), redirect: 'error'});
  return {status: r.status, type: r.headers.get('content-type') ?? '', body: await r.text()};
}

const file = async (name: string) => {
  const r = await read(`/${name}`);
  if (r.status !== 200) throw new Error(`${name}: the adorno server answered ${r.status}.`);
  return r.body;
};
const data = (type: string, content: string | Buffer) => `data:${type};base64,${Buffer.from(content as any).toString('base64')}`;

/** A style sheet with its fonts inlined: the isolated page cannot ask the server for them. */
async function style(name: string) {
  let css = await file(name);
  for (const font of new Set([...css.matchAll(/url\("(fonts\/[\w-]+\.woff2)"\)/g)].map(m => m[1]!))) {
    const r = await fetch(`${await url()}/${font}`, {signal: AbortSignal.timeout(25_000), redirect: 'error'});
    if (!r.ok) throw new Error(`${font}: the adorno server answered ${r.status}.`);
    css = css.replaceAll(`url("${font}")`, `url("${data('font/woff2', Buffer.from(await r.arrayBuffer()))}")`);
  }
  return css;
}

/** The parts of the viewer, to mount in the mod's page. */
async function parts() {
  const html = await file('index.html');
  const modules: Record<string, string> = {};
  // Each module, and the ones it imports: `./x.js` becomes `adorno/x.js`, resolved by the import map.
  const load = async (name: string): Promise<void> => {
    if (name in modules) return;
    modules[name] = '';
    const needs = new Set<string>();
    const code = (await file(name)).replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])\.\/([\w-]+\.js)\2/g, (_m, before, q, dep) => {
      needs.add(dep);
      return `${before}${q}adorno/${dep}${q}`;
    });
    modules[name] = data('text/javascript', code);
    await Promise.all([...needs].map(load));
  };
  const names = (re: RegExp) => [...html.matchAll(re)].map(m => m[1]!);
  const entries = names(/<script type="module" src="([\w-]+\.js)">/g);
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1];
  if (!entries.length || !body) throw new Error('The adorno viewer has changed shape: the mod needs an update.');
  await Promise.all(entries.map(load));
  return {
    styles: await Promise.all(names(/<link rel="stylesheet" href="([\w-]+\.css)">/g).map(style)),
    scripts: await Promise.all(names(/<script src="([\w-]+\.js)">/g).map(file)),
    imports: Object.fromEntries(Object.entries(modules).map(([name, src]) => [`adorno/${name}`, src])),
    entries: entries.map(name => `adorno/${name}`),
    body,
    saved: ctx.storage.get('navigateur') ?? {},
  };
}

/** Runs in the page: waits for the server, then mounts the viewer and gives it back what the isolated page lacks. */
async function boot() {
  const w = window as any;
  const rpc = (method: string, payload?: unknown) => w.n8nWerkMod.rpc(method, payload);
  const $ = (id: string) => document.getElementById(id) as any;
  const fail = (message: string) => {
    $('attente').hidden = true;
    $('panne').hidden = false;
    $('message').textContent = message;
  };
  $('retry').onclick = () => {
    $('panne').hidden = true;
    $('attente').hidden = false;
    void rpc('relancer').then(wait, (e: any) => fail(e.message));
  };
  async function wait(): Promise<void> {
    try {
      for (;;) {
        const state = await rpc('etat');
        if (state.error) return fail(state.error);
        if (state.parts) return mount(state.parts);
        await new Promise(r => setTimeout(r, 500));
      }
    } catch (e: any) {
      fail(e.message);
    }
  }
  function mount(p: any) {
    // Reads from the server go through the mod.
    w.fetch = async (path: unknown) => {
      const r = await rpc('lire', {path: String(path)});
      return new Response(r.body, {status: r.status, headers: {'content-type': r.type}});
    };
    // The theme and the memory's sort order are kept from one opening to the next.
    const kept = new Map<string, string>(Object.entries(p.saved));
    const store = (key: string, value: string | null) => void rpc('garder', {key, value}).catch(() => {});
    Object.defineProperty(w, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => kept.get(String(k)) ?? null,
        setItem: (k: string, v: string) => (kept.set(String(k), String(v)), store(String(k), String(v))),
        removeItem: (k: string) => (kept.delete(String(k)), store(String(k), null)),
      },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {writeText: (text: string) => rpc('copier', {text}).then((r: any) => (r.ok ? undefined : Promise.reject(new Error('refused'))))},
    });
    // Links to GitHub open in your browser.
    document.addEventListener(
      'click',
      e => {
        const a = (e.target as any)?.closest?.('a[href]');
        if (!a || !/^https?:/.test(a.getAttribute('href'))) return;
        e.preventDefault();
        void rpc('ouvrir', {url: a.href}).catch(() => {});
      },
      true,
    );
    const add = (tag: string, text: string, type?: string) => {
      const el = document.createElement(tag) as any;
      if (type) el.type = type;
      el.textContent = text;
      document.head.append(el);
    };
    $('mod').remove();
    // Werk sets its own background, text size and light or dark mode on the page; the viewer has its own.
    add('style', 'html{font-size:100%;background:none;color-scheme:dark!important}html[data-color-mode=light]{color-scheme:light!important}');
    // Werk also sets its variables as inline styles on <html>, and sets them again when its theme changes: they would
    // win over the viewer's, which have the same names.
    const html = document.documentElement;
    const own = () => {
      for (const name of [...html.style]) if (name.startsWith('--')) html.style.removeProperty(name);
    };
    own();
    new MutationObserver(own).observe(html, {attributes: true, attributeFilter: ['style']});
    for (const css of p.styles) add('style', css);
    document.body.innerHTML = p.body;
    add('script', JSON.stringify({imports: p.imports}), 'importmap');
    for (const js of p.scripts) add('script', js);
    // These scripts wait for the page to finish loading, which has already happened here.
    document.dispatchEvent(new Event('DOMContentLoaded'));
    for (const name of p.entries) add('script', `import ${JSON.stringify(name)};`, 'module');
  }
  await wait();
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style id="mod">
main{max-width:560px;margin:15vh auto;padding:24px}h1{font-size:18px}[hidden]{display:none}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px var(--font-mono,monospace);background:var(--color-surface-soft);padding:12px;border-radius:8px}
button{font:inherit;color:inherit;background:none;border:1px solid var(--color-hairline);border-radius:6px;padding:6px 12px;cursor:pointer}
#attente{text-align:center;color:var(--color-muted-ink)}</style></head><body><main>
<p id="attente" role="status">Starting the adorno server…</p>
<div id="panne" role="alert" hidden><h1>The adorno viewer could not start</h1><pre id="message"></pre><button id="retry">Retry</button></div>
</main><script>(${boot.toString()})()</script></body></html>`;

let lastError = '';
const launch = () =>
  url().then(
    () => (lastError = ''),
    e => {
      lastError = e.message;
      if (!stopped) ctx.log.error(lastError);
    },
  );
const within = <T,>(ms: number, work: Promise<T>) =>
  Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The adorno server is taking too long to respond.')), ms).unref())]);

// Werk turns off a mod when the same action fails three times in a row: actions return their errors, never throw.
export default {
  onStart(context: any) {
    ctx = context;
    stopped = false;
    ctx.rpc.handle('etat', async () => {
      if (lastError) return {error: lastError};
      if (!base) {
        void launch();
        return {};
      }
      try {
        return {parts: await within(25_000, parts())};
      } catch (e: any) {
        return {error: e.message};
      }
    });
    // The server keeps the list of files from its start: once the clone is updated, it has to be restarted.
    ctx.rpc.handle('relancer', async () => {
      lastError = '';
      await stopServer();
      return {ok: true};
    });
    ctx.rpc.handle('lire', async (p: any) => {
      const failed = (status: number, error: string) => ({status, type: 'application/json', body: JSON.stringify({error})});
      try {
        // Checked as the server will get it: the URL parser resolves "..", however it is written.
        const {origin, pathname, search} = new URL(String(p?.path ?? ''), 'http://adorno');
        if (origin !== 'http://adorno' || !/^\/api\/(runs|memory|usage|skills)(\/|$)/.test(pathname)) return failed(403, 'refused');
        return await within(25_000, read(pathname + search));
      } catch (e: any) {
        return failed(503, e.message);
      }
    });
    ctx.rpc.handle('garder', (p: any) => {
      const key = String(p?.key ?? '');
      if (!STORED.test(key) || String(p?.value ?? '').length > 200_000) return {ok: false};
      const all = {...(ctx.storage.get('navigateur') ?? {})};
      if (p.value === null) delete all[key];
      else all[key] = String(p.value);
      ctx.storage.set('navigateur', all);
      return {ok: true};
    });
    ctx.rpc.handle('copier', (p: any) =>
      new Promise(resolve => {
        const child = spawn('/usr/bin/pbcopy', [], {stdio: ['pipe', 'ignore', 'ignore'], env: {LANG: 'fr_FR.UTF-8'}});
        child.on('error', () => resolve({ok: false}));
        child.on('close', code => resolve({ok: code === 0}));
        child.stdin.on('error', () => {});
        child.stdin.end(String(p?.text ?? ''));
      }),
    );
    ctx.rpc.handle('ouvrir', (p: any) => {
      const link = String(p?.url ?? '');
      if (!PULL.test(link)) return {ok: false};
      execFile('/usr/bin/open', [link], () => {});
      return {ok: true};
    });
    ctx.ui.registerRailPage({id: 'adorno', title: 'adorno', icon: 'sparkles', renderHtml: () => PAGE});
    // Not awaited: Werk limits the time a mod takes to start.
    void launch();
  },
  onStop() {
    stopped = true;
    kill();
  },
};

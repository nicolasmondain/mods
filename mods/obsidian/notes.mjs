// What a note holds: its properties, the notes and tags it names, and its HTML. HTML written in a note stays text.
import {posix} from 'node:path';
import MarkdownIt from './vendor/markdown-it.mjs';

/** @typedef {(link: string, from: string) => string | undefined} Resolve The note a link names, seen from another. */

const WIKILINK = /!?\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/y;
const TAG = /#([\p{L}\p{M}\p{N}_/-]+)/uy;
const {escapeHtml} = new MarkdownIt().utils;
/** The letters that count in a name or a tag. To normalize a longer text takes a time that grows with the square of its length. */
const LONGEST = 1000;
// shortcut: the first links and tags of a note count, and its other links stay text when it is opened. Raise it if a note has more.
const MOST = 2000;
/** The system bounds the length of a path, not that of what a note holds. */
const foldPath = path => path.normalize().toLowerCase();
const fold = text => foldPath(text.slice(0, LONGEST));
/** A tag is also a name on the page. Some letters are three once normalized: it is cut after that. */
const foldTag = text => fold(text).slice(0, 200);

// --- Reading Markdown ---

function at(pattern, state) {
  pattern.lastIndex = state.pos;
  return state.linkLevel ? null : pattern.exec(state.src);
}

function wikilink(state, silent) {
  const found = at(WIKILINK, state);
  if (!found) return false;
  if (!silent) {
    const token = state.push('wikilink', '', 0);
    token.meta = found[1];
    token.content = found[2] ?? found[1];
  }
  state.pos += found[0].length;
  return true;
}

// As in Obsidian: at the start or after a space, and not only digits.
function tag(state, silent) {
  const found = /^\s?$/.test(state.src.charAt(state.pos - 1)) ? at(TAG, state) : null;
  if (!found || /^\d+$/.test(found[1])) return false;
  if (!silent) state.push('tag', '', 0).content = found[1];
  state.pos += found[0].length;
  return true;
}

/** The note a Markdown link names. Nothing for an address, like `https:` or `mailto:`. */
function noteIn(href) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return undefined;
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

// shortcut: a link to a heading opens the note at its top, scroll to the heading if notes use such links.
function linkTo(link, env) {
  if (env.left-- <= 0) return '<a>';
  const path = env.resolve(link, env.from);
  return path ? `<a href="#" data-note="${escapeHtml(path)}">` : '<a class="missing" title="No note has this name">';
}

const tagLink = name => `<a href="#" data-tag="${escapeHtml(foldTag(name))}">#${escapeHtml(name)}</a>`;

function reader(preset) {
  const md = new MarkdownIt(preset, {breaks: true, linkify: true}).enable('linkify');
  md.linkify.set({fuzzyEmail: false, fuzzyLink: false});
  md.inline.ruler.before('link', 'wikilink', wikilink);
  Object.assign(md.renderer.rules, {
    wikilink: (tokens, i, _, env) => `${linkTo(tokens[i].meta, env)}${escapeHtml(tokens[i].content)}</a>`,
    tag: (tokens, i) => tagLink(tokens[i].content),
    image: (tokens, i) => `<span class="missing" title="Images aren't shown">${escapeHtml(tokens[i].content || tokens[i].attrGet('src'))}</span>`,
    link_open(tokens, i, _, env) {
      const href = tokens[i].attrGet('href');
      const note = noteIn(href);
      if (note !== undefined) return linkTo(note, env);
      return /^https?:\/\//i.test(href) ? `<a href="${escapeHtml(href)}">` : '<a>';
    },
  });
  return md;
}

const markdown = reader('default');
markdown.inline.ruler.before('link', 'tag', tag);
// Properties are plain text, where only addresses and [[links]] stand out.
const plain = reader('zero');

// --- Properties ---

function split(source) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const found = /^---[ \t]*\n(?:([\s\S]*?)\n)??---[ \t]*(?:\n|$)/.exec(text);
  return {yaml: found?.[1] ?? '', body: found ? text.slice(found[0].length) : text};
}

function unquote(text) {
  const value = text.trim();
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  if (!/^".*"$/.test(value)) return value;
  try {
    return String(JSON.parse(value));
  } catch {
    return value.slice(1, -1);
  }
}

function valuesIn(text) {
  if (!/^\[(?!\[).*\]$/.test(text)) return text ? [unquote(text)] : [];
  const items = text.slice(1, -1).match(/\s*(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,]+)/g) ?? [];
  return items.map(unquote).filter(Boolean);
}

/**
 * shortcut: text and lists, what Obsidian's own editor writes. Other YAML is shown as it is, use a YAML parser if notes need it.
 * @param {string} yaml
 * @returns {[name: string, values: string[]][]}
 */
function propertiesIn(yaml) {
  const found = [];
  for (const line of yaml.split('\n')) {
    const named = /^([^\s#-][^:]*):(?:\s([^]*))?$/.exec(line);
    const rest = line.trim();
    if (named) found.push([unquote(named[1]), valuesIn((named[2] ?? '').trim())]);
    else if (rest && !rest.startsWith('#')) found.at(-1)?.[1].push(unquote(rest.replace(/^-\s+/, '')));
  }
  return found;
}

const isTags = name => /^tags?$/i.test(name);
const tagsIn = values => values.flatMap(value => value.split(/[\s,]+/)).map(value => value.replace(/^#/, '')).filter(Boolean);

// `owner/name#12`, or an address on GitHub. The lengths are GitHub's, and keep a very long line from being read over and over.
const REPO = /github\.com\/[\w-]{1,39}\/([\w.-]{1,100})|(?<![\w./-])[\w-]{1,39}\/([\w.-]{1,100})#\d/gi;
const reposIn = source => [...new Set(Array.from(source.matchAll(REPO), found => fold(found[1] ?? found[2]).replace(/\.git$|\.+$/, '')))];

// --- What the rest of the mod uses ---

/**
 * What a note names: its links, as written, its tags, and the GitHub repositories it cites.
 * @param {string} source
 * @returns {{links: string[], tags: string[], repos: string[]}}
 */
export function scan(source) {
  const {yaml, body} = split(source);
  const links = new Set();
  const tags = new Set(propertiesIn(yaml).flatMap(([name, values]) => (isTags(name) ? tagsIn(values) : [])).map(foldTag));
  const visit = tokens => {
    for (const token of tokens) {
      if (token.type === 'wikilink') links.add(token.meta);
      if (token.type === 'link_open') links.add(noteIn(token.attrGet('href')));
      if (token.type === 'tag') tags.add(foldTag(token.content));
      if (token.children) visit(token.children);
    }
  };
  visit(plain.parseInline(yaml, {}));
  visit(markdown.parse(body, {}));
  links.delete(undefined);
  return {links: [...links].slice(0, MOST), tags: [...tags].slice(0, MOST), repos: reposIn(source)};
}

/**
 * A note as HTML. The names of its properties are text, their values are HTML.
 * @param {string} source
 * @param {string} from
 * @param {Resolve} resolve
 * @returns {{html: string, properties: [name: string, values: string[]][]}}
 */
export function render(source, from, resolve) {
  const {yaml, body} = split(source);
  // How many more links are looked for, in the text and in the properties.
  const env = {from, resolve, left: MOST};
  return {
    html: markdown.render(body, env),
    properties: propertiesIn(yaml).map(([name, values]) => [
      name,
      isTags(name) ? [tagsIn(values).map(tagLink).join(' ')] : values.map(value => plain.renderInline(value, env)),
    ]),
  };
}

/**
 * Notes whose paths end the same, `skip` letters in all, in the order of their letters. `above` parts them by what comes before:
 * their name at first, then the folder it is in, and so on.
 * @typedef {{paths: string[], skip: number, above?: Map<string, Ending>, closest?: Map<string, string | undefined>}} Ending
 */

/** @param {Ending} ending */
function partsOf({paths, skip}) {
  const parts = new Map();
  for (const path of paths) {
    const end = path.length - skip;
    if (end < 0) continue;
    const part = path.slice(path.lastIndexOf('/', end - 1) + 1, end);
    if (!parts.has(part)) parts.set(part, {paths: [], skip: skip + part.length + 1});
    parts.get(part).paths.push(path);
  }
  return parts;
}

/** How many of these paths come before a text. They are in the order of their letters. */
function countBefore(paths, text) {
  let [low, high] = [0, paths.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (paths[middle] < text) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The closest of these notes in a folder, or in the whole vault when it is empty: the shortest path, then the first one. */
function closestIn(ending, folder) {
  const {paths, closest = new Map()} = ending;
  ending.closest = closest;
  if (!closest.has(folder)) {
    // `0` comes right after `/`: what is in the folder is between the two.
    const own = folder ? paths.slice(countBefore(paths, folder), countBefore(paths, `${folder.slice(0, -1)}0`)) : paths;
    closest.set(folder, own.reduce((best, path) => (best && best.length <= path.length ? best : path), undefined));
  }
  return closest.get(folder);
}

/**
 * Finds notes as Obsidian does: by name or by the end of their path, whatever the case. Of several, the closest. A note can hold
 * thousands of links to a name that thousands of notes have: what is worked out for a link is kept for the others.
 * @param {Iterable<string>} paths
 * @returns {Resolve}
 */
export function resolver(paths) {
  const exact = new Map(Array.from(paths, path => [foldPath(path.slice(0, -3)), path]));
  /** @type {Ending} */
  const all = {paths: [...exact.keys()].sort(), skip: 0};
  const find = (wanted, folder) => {
    let ending = all;
    for (const part of wanted.split('/').reverse()) {
      ending.above ??= partsOf(ending);
      ending = ending.above.get(part);
      if (!ending) return undefined;
    }
    return ending.paths.length === 1 ? ending.paths[0] : (closestIn(ending, folder) ?? closestIn(ending, ''));
  };
  return (link, from) => {
    const folder = foldPath(from.slice(0, from.lastIndexOf('/') + 1));
    const wanted = fold(link.split('#')[0].trim()).replace(/\.md$/, '');
    if (!wanted) return from;
    if (wanted.startsWith('/')) return exact.get(wanted.slice(1));
    if (/^\.\.?\//.test(wanted)) return exact.get(posix.join(folder, wanted));
    return exact.get(folder + wanted) ?? exact.get(find(wanted, folder));
  };
}

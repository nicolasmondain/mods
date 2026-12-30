// The Obsidian page: the tree on the left, a note or the graph on the right. The host reads the files.
import {$, el, fill} from './dom.js';
import {byKind, byProject, byTopic, groupsOf, numberGroups, pairsOf} from './groups.js';
import {oneAtATime} from './queue.js';
import {legendItems, noteLink, pairItems, propertyList, writeItems} from './side.js';
import {dress, readColors} from './theme.js';
import {matching, nameOf, rowsOf} from './tree.js';
import {choicesFrom, createSwitch, pressKey, putBack, VIEWS} from './views.js';
import {ago, latest, writtenSince} from './writes.js';

const LISTED = 8;
// The key comes at once, or not at all: an agent can run this page outside the app's window.
const KEY_MS = 5000;
// shortcut: of a larger change, like a git checkout, only the latest writes are animated. Raise it if some are missed.
const ANIMATED = 50;
const REPLAY_MS = 200;

const {context, onEvent, rpc} = window.n8nWerkMod;
const [tree, filter, note, display] = ['tree', 'filter', 'note', 'display'].map($);
/** What each call to the host needs. It comes in an event: only the app's own window gets those. */
let key;

let vault = {name: 'Obsidian', notes: []};
/** The notes the filter keeps. */
let shown = [];
let rows = [];
let view = {mode: 'graph'};
/** The open folders. */
let open = new Set();
/** A filter opens every folder: those closed since. */
const closed = new Set();
/** The row the keyboard is on. */
let focused;
/** What is drawn of the tree, of the open note, of the pairs of projects and of the latest writes. They are left alone when nothing changes in them. */
let noteShown;
let treeShown;
let pairsShown;
let writesShown;
/** What notes are grouped by. It comes from the whole vault: a filter changes neither groups nor colors. */
let groupings;
/** The number of each group, for its color. */
const numbers = {project: new Map(), topic: new Map(), kind: new Map()};
let colors;
/** The view on the page, and what puts another one there. */
let graph;
const showView = createSwitch($('canvas'), {openNote, openGroup});
let replaying;

// A failure the host didn't expect is shown like those it did.
const call = (method, payload) => rpc(method, {...payload, key, vault: vault.path, workspaceId: context.workspaceId}).catch(error => ({problem: error.message}));
/** What the form of the choices holds. */
const formValues = () => Object.fromEntries(new FormData(display));
const save = () => call('save', {view: {...view, open: [...open], display: formValues()}});
const filtering = () => filter.value.trim() !== '';

// --- Tree ---

function rowElement({path, name, level, position, size, open: expanded, count}) {
  const row = el('div', {role: 'treeitem', tabIndex: path === focused ? 0 : -1, ariaLevel: level, ariaPosInSet: position, ariaSetSize: size, dataset: {path}});
  row.style.setProperty('--level', level);
  if (expanded !== undefined) {
    row.ariaExpanded = expanded;
    row.innerHTML = '<werk-icon name="chevron-right"></werk-icon>';
  }
  // The title is on the name: on the row, a screen reader would say it twice.
  row.append(el('span', {className: 'name', title: name}, name));
  if (count) row.append(el('span', {className: 'count'}, count));
  if (path === view.note) row.ariaSelected = true;
  return row;
}

function focusRow(path) {
  tree.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
  focused = path;
  const row = tree.children[rows.findIndex(item => item.path === path)];
  row.tabIndex = 0;
  row.focus();
}

function drawTree() {
  rows = rowsOf(shown, path => (filtering() ? !closed.has(path) : open.has(path)));
  const isShown = path => rows.some(row => row.path === path);
  if (!isShown(focused)) focused = isShown(view.note) ? view.note : rows[0]?.path;
  const drawing = JSON.stringify([rows, focused, view.note, filtering()]);
  if (drawing === treeShown) return;
  treeShown = drawing;
  const hadFocus = tree.contains(document.activeElement);
  tree.replaceChildren(...rows.map(rowElement));
  tree.hidden = !rows.length;
  $('nothing').hidden = rows.length > 0 || !filtering();
  if (hadFocus && focused) focusRow(focused);
}

/** Lights up the rows of notes just written, or the closed folders they are in. */
function flash(paths) {
  const light = {background: ['color-mix(in srgb, var(--color-attention-ink) 45%, transparent)', 'transparent']};
  for (const path of paths) tree.children[rows.findLastIndex(row => path.startsWith(row.path))]?.animate(light, 2400);
}

function pick({path, open: expanded}) {
  focused = path;
  if (expanded === undefined) return openNote(path, false);
  const folders = filtering() ? closed : open;
  if (!folders.delete(path)) folders.add(path);
  drawTree();
  save();
}

tree.addEventListener('click', event => {
  const path = event.target.closest('[role="treeitem"]')?.dataset.path;
  if (path) pick(rows.find(row => row.path === path));
});

tree.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const at = rows.findIndex(row => row.path === focused);
  const row = rows[at];
  const moves = {ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1};
  if (event.key === 'ArrowRight' && row.open) moves.ArrowRight = at + 1;
  if (event.key === 'ArrowLeft' && !row.open) moves.ArrowLeft = rows.findLastIndex((other, i) => i < at && other.level < row.level);
  const to = rows[moves[event.key]];
  if (to) focusRow(to.path);
  else if (['Enter', ' '].includes(event.key) || (event.key === 'ArrowRight' && row.open === false) || (event.key === 'ArrowLeft' && row.open)) pick(row);
  else if (!(event.key in moves)) return;
  event.preventDefault();
});

// --- Note ---

async function showNote() {
  const path = view.note;
  const known = vault.notes.some(other => other.path === path);
  const {problem, html = '', properties = []} = known ? await call('note', {path}) : {};
  // Another note was picked in the meantime.
  if (path !== view.note) return;
  const from = vault.notes.filter(({links}) => links.includes(path)).map(other => other.path);
  const drawing = JSON.stringify([known && path, problem, html, properties, from]);
  if (drawing === noteShown) return;
  noteShown = drawing;

  note.ariaLabel = known ? nameOf(path) : 'Note';
  if (!known) return fill(note, [el('p', {className: 'werk-empty'}, 'Pick a note in the list.')]);
  const title = [el('p', {className: 'path'}, path.split('/').slice(0, -1).join(' / ')), el('h1', {tabIndex: -1}, nameOf(path))];
  if (problem) return fill(note, [...title, el('p', {role: 'alert'}, problem)]);

  // This is HTML made by the host, as the values of the properties: what the note holds is escaped there.
  const content = el('div', {className: 'content', innerHTML: html});
  const linked = el('section', {}, el('h2', {}, 'Linked from'), el('ul', {}, from.map(other => el('li', {}, noteLink(other)))));
  fill(note, [...title, ...(properties.length ? [propertyList(properties)] : []), content, ...(from.length ? [linked] : [])]);
}

/** From a link or the graph, the reader moves on to the note. From the tree, the keyboard stays there. */
async function openNote(path, moveOn = true) {
  view = {...view, mode: 'note', note: path};
  const folders = path.split('/').slice(0, -1);
  for (const i of folders.keys()) open.add(`${folders.slice(0, i + 1).join('/')}/`);
  if (moveOn) focused = path;
  drawTree();
  tree.querySelector('[aria-selected]')?.scrollIntoView({block: 'nearest'});
  drawMain();
  save();
  await showNote();
  if (path !== view.note) return;
  note.scrollTop = 0;
  if (moveOn) note.querySelector('h1')?.focus();
}

// --- Graph ---

function drawGraph() {
  const choices = choicesFrom(formValues());
  const {offers} = VIEWS[choices.layout];
  for (const choice of document.querySelectorAll('[data-choice]')) choice.hidden = !offers.includes(choice.dataset.choice);
  const turns = choices.layout === 'brain' || (offers.includes('dims') && !choices.flat);
  const pulls = choices.layout === 'force' ? 'Drag a point to pull it. ' : '';
  $('hint').textContent = `${pulls}Drag, or use the arrow keys, to ${turns ? 'turn, with Shift to move' : 'move'}. Scroll, or press + and -, to zoom. Press 0 to see it all.`;
  // Not by a link to the hint: it says nothing to a screen reader while Details is closed.
  $('canvas').ariaDescription = $('hint').textContent;
  // The force-directed graph names the projects whatever is chosen: there, only colors change.
  $('grouping').textContent = choices.layout === 'force' ? 'Color by' : 'Group by';

  // With the colors of the regions, the list beside the brain is that of the projects, without a color.
  const isPlain = choices.by === 'region';
  const by = isPlain ? 'project' : choices.by;
  const coloring = groupings[by];
  const colorOf = id => colors.groups[numbers.project.get(id) ?? numbers.topic.get(id) ?? numbers.kind.get(id)] ?? colors.rest;
  // A filter dims the other notes: every project stays in sight.
  const lit = filtering() ? new Set(shown.map(({path}) => path)) : undefined;
  const {project: projects, topic: topics, kind: kinds} = groupings;
  graph = showView(vault.notes, choices, {projects, topics, kinds, coloring, colors, colorOf, lit, openPath: view.note, vaultPath: vault.path});

  const groups = groupsOf(vault.notes, coloring);
  const colored = groups.filter(({id}) => numbers[by].has(id));
  const rest = groups.filter(({id}) => !numbers[by].has(id)).reduce((sum, {size}) => sum + size, 0);
  $('by').textContent = by === 'topic' ? 'Topics' : 'Projects';
  fill($('legend'), legendItems(rest ? [...colored, {id: '', name: 'Other notes', size: rest}] : colored, {colorOf: isPlain ? () => colors.rest : colorOf, filter: filter.value}));
}

function openGroup(id) {
  // From the overview, on to the notes of the group.
  if (display.elements.view.value === 'overview') display.elements.view.value = 'projects';
  filterBy(id === filter.value ? '' : id);
  save();
}

/** @param {{path: string}[]} written Those just written. */
function drawWrites(written = []) {
  $('live').textContent = vault.live ? 'Live' : 'Not live, use Refresh';
  $('live').classList.toggle('on', Boolean(vault.live));
  const {of, name} = groupings.project;
  const projectOf = item => of(item) && name(of(item));
  const writes = latest(vault.notes, LISTED);
  const now = Date.now();
  const drawing = JSON.stringify(writes.map(item => [item.path, projectOf(item), ago(item.written, now)]));
  // A note written again lights up again.
  if (drawing === writesShown && !written.length) return;
  writesShown = drawing;
  fill($('latest'), writeItems(writes, {projectOf, fresh: new Set(written.map(({path}) => path)), now}));
}

function drawPairs() {
  const pairs = pairsOf(vault.notes, groupings.project);
  const drawing = JSON.stringify(pairs);
  if (drawing === pairsShown) return;
  pairsShown = drawing;
  const opened = new Set(Array.from($('pairs').querySelectorAll('details[open] > summary'), ({dataset}) => dataset.pair));
  fill($('pairs'), pairItems(pairs, groupings.project.name, opened));
  $('unpaired').hidden = pairs.length > 0;
}

function stopReplay() {
  clearTimeout(replaying);
  replaying = undefined;
  $('replay').textContent = 'Replay';
  $('played').textContent = '';
}

/** Animates the latest writes again, one after the other. */
function replay() {
  const writes = latest(shown, ANIMATED);
  const next = () => {
    const write = writes.pop();
    if (!write || $('graph').hidden) return stopReplay();
    graph.pulse([write.path]);
    $('played').textContent = `${nameOf(write.path)}, ${ago(write.written, Date.now())}`;
    replaying = setTimeout(next, REPLAY_MS);
  };
  $('replay').textContent = 'Stop';
  next();
}

// --- Page ---

function filterBy(text) {
  filter.value = text;
  closed.clear();
  draw();
}

function drawMain() {
  const some = vault.notes.length > 0;
  $('bar').hidden = !some;
  note.hidden = !some || view.mode !== 'note';
  $('graph').hidden = !some || view.mode !== 'graph';
  $('choices').hidden = $('graph').hidden;
  document.querySelector(`[name="mode"][value="${view.mode}"]`).checked = true;
  if (!$('graph').hidden) drawGraph();
}

function draw() {
  shown = matching(vault.notes, filter.value);
  const number = value => value.toLocaleString('en');
  const {name, notes, unread, more, problem} = vault;
  $('name').textContent = name;
  const count = [
    !problem && `${filtering() ? `${number(shown.length)} of ` : ''}${number(notes.length)} ${notes.length === 1 ? 'note' : 'notes'}`,
    more && 'the others are left out',
    unread && `${number(unread)} can't be read`,
  ]
    .filter(Boolean)
    .join(', ');
  // It is read aloud when it changes: not on each write.
  if (count !== $('count').textContent) $('count').textContent = count;
  drawTree();
  drawMain();
}

function restore(saved = {}) {
  view = {mode: saved.mode ?? 'graph', note: saved.note};
  // The first time, the top folders are open: the shape of the vault shows at a glance.
  open = new Set(saved.open ?? vault.notes.map(({path}) => `${path.split('/')[0]}/`));
  display.reset();
  if (saved.display) putBack(saved.display, display.elements);
}

async function read(asked) {
  const answer = await call('vault', asked);
  const before = vault;
  vault = {name: 'Obsidian', notes: [], ...answer};
  const isOther = vault.path !== before.path;
  if (isOther) restore(answer.view);
  const project = byProject(vault.notes);
  groupings = {project, topic: byTopic(vault.notes), kind: byKind(project)};
  for (const [by, grouping] of Object.entries(groupings)) numberGroups(groupsOf(vault.notes, grouping), numbers[by]);
  $('problem').textContent = answer.problem ?? (vault.notes.length ? '' : `There are no notes in ${vault.path}.`);
  draw();

  const written = isOther ? [] : latest(writtenSince(before.notes, vault.notes), ANIMATED);
  drawWrites(written);
  drawPairs();
  const paths = written.map(({path}) => path);
  flash(paths);
  if (!$('graph').hidden) graph.pulse(paths);
  await showNote();
}

const load = oneAtATime(read);

filter.addEventListener('input', () => {
  closed.clear();
  draw();
});
document.querySelector('main').addEventListener('click', event => {
  const {note: path, tag, filter: id} = event.target.closest('[data-note], [data-tag], [data-filter]')?.dataset ?? {};
  if (!path && !tag && !id) return;
  event.preventDefault();
  if (path) openNote(path);
  else filterBy(tag ? `#${tag}` : id === filter.value ? '' : id);
});
$('modes').addEventListener('change', event => {
  view.mode = event.target.value;
  drawMain();
  save();
});
for (const part of [$('choices'), display]) {
  part.addEventListener('input', drawMain);
  part.addEventListener('change', save);
}
$('further').addEventListener('click', () => pressKey(graph, {key: '-'}));
$('closer').addEventListener('click', () => pressKey(graph, {key: '+'}));
$('fit').addEventListener('click', () => pressKey(graph, {key: '0'}));
/** The frame of the focus. A browser would show it with the mouse too, once Shift is down. */
const frame = isShown => $('canvas').classList.toggle('framed', isShown);
$('canvas').addEventListener('focus', () => frame($('canvas').matches(':focus-visible')));
$('canvas').addEventListener('pointerdown', () => frame(false));
$('canvas').addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey || !pressKey(graph, event)) return;
  event.preventDefault();
  frame(true);
});
$('replay').addEventListener('click', () => (replaying ? stopReplay() : replay()));
$('refresh').addEventListener('click', () => {
  $('count').textContent = 'Reading the vault\u2026';
  load({refresh: true});
});
onEvent((event, data) => {
  if (event === 'key') key = data;
  // Once the key is there, then when notes are written or the vault folder is changed in Settings.
  if (key) load();
});
function dye() {
  colors = readColors();
  dress($('canvas'), colors);
}
dye();
new MutationObserver(() => {
  dye();
  drawMain();
}).observe(document.documentElement, {attributes: true, attributeFilter: ['style', 'data-color-mode']});
setInterval(() => $('graph').hidden || drawWrites(), 30_000);
// On a narrow page the lists lie over the graph.
const narrow = matchMedia('(max-width: 900px)');
const unfold = () => ($('side').open = !narrow.matches);
narrow.addEventListener('change', unfold);
unfold();
rpc('hello').catch(error => ($('problem').textContent = error.message));
setTimeout(() => {
  if (key) return;
  $('count').textContent = '';
  $('problem').textContent = "The notes only come in n8n Werk's own window. Open this page there.";
}, KEY_MS);

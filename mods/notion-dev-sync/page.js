// The Notion Dev page: the tasks as the host sorts them, and the project of each one to start.
const {onEvent, rpc} = window.n8nWerkMod;
const $ = id => document.getElementById(id);
const FOLDED = {later: 'Not to start', closed: 'Closed in Notion', gone: 'Removed or reassigned', check: 'Not sure yet'};
const RETRY_MS = 1000;

/** The folded groups the user opened. */
const unfolded = new Set();
/** The list on screen, without its projects: a check that changes nothing else leaves it alone. */
let drawn;
let refused = '';
/** Check now was pressed: its answer is read out. The checks made every 5 minutes are not. */
let asked = false;
/** When a key was last pressed in the list. */
let typedAt = 0;

function el(tag, {key, ...props}, ...content) {
  const element = Object.assign(document.createElement(tag), props);
  if (key) element.dataset.key = key;
  element.append(...content);
  return element;
}

const withKey = key => $('groups').querySelector(`[data-key="${key}"]`);

function when(at) {
  const date = new Date(at);
  const time = date.toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});
  const today = date.toDateString() === new Date().toDateString();
  return today ? `at ${time}` : `on ${date.toLocaleDateString('en-GB', {day: 'numeric', month: 'long'})} at ${time}`;
}

const heading = (tag, props, title, tasks) => el(tag, props, title, ' ', el('span', {className: 'count'}, String(tasks.length)));
const about = ({id, title, url, detail}) => el('div', {}, el('a', {key: `title ${id}`, href: url}, title), el('p', {className: 'detail'}, detail));

function startRow(task, projects) {
  const text = about(task);
  text.append(el('p', {className: 'warning'}));
  const select = el('select', {key: `project ${task.id}`, className: 'werk-select', ariaLabel: `Project for ${task.title}`},
    el('option', {value: '', disabled: true, hidden: true}, 'Choose a project'),
    ...projects.map(({id, name}) => el('option', {value: id}, name)));
  select.addEventListener('change', () => ask('choose', {id: task.id, projectId: select.value}));
  return el('li', {}, text, select);
}

/** Puts a task's project in its row. The dropdown stays the same one: a new one would forget the letters typed so far. */
function showProject({id, projectId, projectName, missing}) {
  const select = withKey(`project ${id}`);
  const value = missing ? '' : projectId;
  if (select.value !== value) select.value = value;
  select.closest('li').querySelector('.warning').textContent = missing ? `${projectName} is not in Werk. Choose another project.` : '';
}

function cardRow(task) {
  const button = el('button', {key: `card ${task.id}`, type: 'button', className: 'werk-btn werk-btn-sm', ariaLabel: `Open card: ${task.title}`}, 'Open card');
  button.addEventListener('click', () => ask('open', {id: task.id}));
  return el('li', {}, about(task), el('div', {className: 'card'}, el('span', {title: task.projectName}, task.projectName), button));
}

function fold(name, title, tasks) {
  const part = el('details', {open: unfolded.has(name)}, heading('summary', {key: `group ${name}`, className: 'werk-fold'}, title, tasks), el('ul', {}, ...tasks.map(task => el('li', {}, about(task)))));
  part.addEventListener('toggle', () => (part.open ? unfolded.add(name) : unfolded.delete(name)));
  return part;
}

function parts({start, board, ...others}, projects) {
  const note = start.length
    ? 'A project is saved as soon as you choose it. Nothing starts from here yet.'
    : 'Nothing to start. A task of yours shows here when it has one of the ready statuses of your settings, unless it is already started.';
  const all = [el('section', {}, heading('h2', {}, 'To start', start), el('p', {className: 'detail'}, note), el('ul', {}, ...start.map(task => startRow(task, projects))))];
  if (board.length) all.push(el('section', {}, heading('h2', {}, 'On a board', board), el('ul', {}, ...board.map(cardRow))));
  for (const [name, title] of Object.entries(FOLDED)) if (others[name].length) all.push(fold(name, title, others[name]));
  return all;
}

function tell(...problems) {
  const text = problems.filter(Boolean).join('\n');
  if ($('problem').textContent === text) return;
  const focused = $('problem').contains(document.activeElement) && document.activeElement.href;
  // The split keeps each address, at the odd places.
  $('problem').replaceChildren(...text.split(/(https:\/\/\S+)/).map((part, i) => (i % 2 ? el('a', {href: part}, part) : part)));
  const again = focused && [...$('problem').querySelectorAll('a')].find(a => a.href === focused);
  if (!again) return;
  // The box scrolls to the link, the page does not move.
  again.focus({preventScroll: true});
  $('problem').scrollTop = again.offsetTop - 40;
}

function draw({at, error, warning, reading, projects, groups}) {
  $('state').ariaLive = asked ? 'polite' : 'off';
  $('state').textContent = reading ? 'Checking Notion…' : at ? `${error ? 'Last good check' : 'Checked'} ${when(at)}` : 'No good check yet';
  if (!reading) asked = false;
  tell(refused, error && `The last check failed. ${error}`, warning);

  const start = groups.start.map(({id, title, url, detail}) => [id, title, url, detail]);
  const next = JSON.stringify([at !== null, projects, {...groups, start}]);
  if (next !== drawn) {
    // An open dropdown would close under the user's hand, and a closed one would forget the letters typed so far.
    if ($('groups').querySelector('select:open') || Date.now() - typedAt < RETRY_MS) return void setTimeout(load, RETRY_MS);
    drawn = next;
    const key = document.activeElement?.dataset.key;
    $('groups').replaceChildren(...(at ? parts(groups, projects) : []));
    if (key) withKey(key)?.focus({preventScroll: true});
  }
  if (at) groups.start.forEach(showProject);
}

const call = (method, payload) => rpc(method, payload).catch(error => ({ok: false, error: error.message}));

async function load(method = 'tasks') {
  const view = await call(method);
  if (view.groups) draw(view);
  else tell(view.error);
}

/** Asks the host for a change, which it then tells about. After a refusal, the page goes back to what is stored. */
async function ask(method, payload) {
  const {ok, error} = await call(method, payload);
  refused = ok ? '' : error;
  if (!ok) await load();
}

$('check').addEventListener('click', () => {
  asked = true;
  refused = '';
  load('check');
});
$('groups').addEventListener('keydown', () => { typedAt = Date.now(); });
onEvent(() => load());
load();

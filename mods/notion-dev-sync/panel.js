// The Notion Tasks panel: the tasks of one project, checked, each to become a thread of that project.
const {onEvent, rpc} = window.n8nWerkMod;
const $ = id => document.getElementById(id);
/** The tasks checked, kept when the panel is drawn again. */
const checked = new Set();
let drawn = '';
let refused = '';
let busy = false;

function el(tag, props, ...content) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...content);
  return element;
}

function row(task) {
  const box = el('input', {type: 'checkbox', className: 'werk-checkbox', checked: checked.has(task.id), ariaLabel: `Select ${task.title}`});
  box.addEventListener('change', () => {
    if (box.checked) checked.add(task.id);
    else checked.delete(task.id);
    count();
  });
  const item = el('li', {}, el('label', {className: 'task'}, box,
    el('span', {className: 'text'},
      el('a', {href: task.url, title: task.title}, task.title),
      el('span', {className: 'detail'}, task.detail))));
  item.dataset.id = task.id;
  return item;
}

/** The count of the checked tasks, the select-all box and the button follow them. */
function count() {
  const boxes = [...$('tasks').querySelectorAll('input.werk-checkbox')];
  const on = boxes.filter(box => box.checked).length;
  $('count').textContent = `${on} of ${boxes.length} selected`;
  $('every').checked = boxes.length > 0 && on === boxes.length;
  $('every').indeterminate = on > 0 && on < boxes.length;
  $('send').disabled = busy || on === 0;
  $('send').textContent = on > 1 ? `Create ${on} threads` : 'Create thread';
}

function tell(text) {
  if ($('problem').textContent !== text) $('problem').textContent = text;
}

function draw({at, error, name, total, tasks}) {
  const time = at ? new Date(at).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'}) : '';
  $('state').textContent = !at ? 'No good check yet' : name ? `${name} · checked ${time}` : `Checked ${time}`;
  tell([refused, error && `The last check failed. ${error}`].filter(Boolean).join('\n'));
  for (const id of [...checked]) if (!tasks.some(task => task.id === id)) checked.delete(id);
  const next = JSON.stringify([name, tasks]);
  if (next !== drawn) {
    drawn = next;
    $('tasks').replaceChildren(...tasks.map(row));
  }
  $('all').hidden = tasks.length === 0;
  $('foot').hidden = tasks.length === 0;
  $('hint').textContent = !name ? 'Open this list from a project\u2019s \u2022\u2022\u2022 menu, under Notion Tasks.'
    : !tasks.length ? `No Notion task to start in ${name}.`
    : total > tasks.length ? `These are the first ${tasks.length} of ${total}: the Notion page has them all.` : '';
  count();
}

async function load() {
  const view = await rpc('panel').catch(error => ({ok: false, error: error.message}));
  if (view.tasks) draw(view);
  else tell(view.error);
}

$('every').addEventListener('change', () => {
  for (const box of $('tasks').querySelectorAll('input.werk-checkbox')) {
    box.checked = $('every').checked;
    const id = box.closest('li').dataset.id;
    if (box.checked) checked.add(id);
    else checked.delete(id);
  }
  count();
});

$('send').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  count();
  const answer = await rpc('send', {ids: [...checked]}).catch(error => ({ok: false, error: error.message}));
  busy = false;
  refused = answer.ok ? '' : answer.error;
  if (answer.ok) checked.clear();
  await load();
});

onEvent(() => load());
load();

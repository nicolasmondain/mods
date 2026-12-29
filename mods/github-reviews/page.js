/* global LUCIDE, Regles, mermaid */
const mod = window.n8nWerkMod;
const R = Regles;
const $ = id => document.getElementById(id);
const STATUTS = {encours: 'Draft to send', demandee: 'To review'};
const FILTRES = {tout: 'All', ...STATUTS};
const GROUPES = {statut: 'By status', depot: 'By repo'};
const DECISIONS = {COMMENT: 'Comment', REQUEST_CHANGES: 'Request changes', APPROVE: 'Approve'};
const ETATS = {APPROVED: ['Approved', 'good'], CHANGES_REQUESTED: ['Changes requested', 'bad'], COMMENTED: ['Commented', ''], DISMISSED: ['Dismissed', ''], PENDING: ['Pending', 'warn']};

const S = {prs: [], groupe: 'statut', filtre: 'tout', replies: new Set(), choix: [], gens: {personnes: [], equipes: [], erreurs: [], lecture: true}, cherche: '', chargement: false, erreur: '', cle: null, d: null, onglet: 'commentaires', vue: 'conversation', fichiers: null, deux: false, occupe: false};

// --- Small helpers ---------------------------------------------------------------------------------------------------

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (['value', 'checked', 'disabled', 'open'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false && x !== ''));
  return el;
}
const lien = (url, ...kids) => (/^https:\/\//.test(url ?? '') ? h('a', {href: url}, ...kids) : h('span', null, ...kids));
/** An icon: from the kit Werk gives to mods, else from vendor/lucide.js. */
function icone(name, size = 14, cls = '') {
  const el = h('span', {class: `ic ${cls}`, 'aria-hidden': 'true'});
  el.innerHTML = Object.hasOwn(LUCIDE, name) ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LUCIDE[name]}</svg>` : mod.icon(name, {size});
  return el;
}
const lienIcone = url => /^https:\/\//.test(url ?? '') && h('a', {class: 'icone', href: url, title: 'Open on GitHub', 'aria-label': 'Open on GitHub'}, h('werk-icon', {name: 'external-link', size: '14'}));
const badge = (text, tone) => h('span', {class: `werk-badge${tone ? ` werk-badge-${tone}` : ''}`}, text);
const bouton = (text, onclick, {style = '', ...props} = {}) => h('button', {type: 'button', class: `werk-btn ${style}`, onclick, disabled: S.occupe, ...props}, text);
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quand = iso => {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  if (min < 43200) return `${Math.round(min / 1440)} d ago`;
  return new Date(iso).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'});
};

/** A button that asks for a second click. */
function confirmer(text, sure, action, props) {
  let armed = 0;
  const b = bouton(text, () => {
    if (armed) {
      clearTimeout(armed);
      return action();
    }
    b.textContent = sure;
    armed = setTimeout(() => {
      armed = 0;
      b.textContent = text;
    }, 4000);
  }, props);
  return b;
}

/** Redraws a box, and gives the focus back to the element with the same `data-cle`. */
function redessiner(box, ...kids) {
  const key = box.contains(document.activeElement) && document.activeElement.dataset.cle;
  box.replaceChildren(...kids);
  if (key) [...box.querySelectorAll('[data-cle]')].find(e => e.dataset.cle === key)?.focus({preventScroll: true});
}

let fade;
function dire(text, bad) {
  const el = $('annonce');
  el.textContent = text;
  el.className = `vu${bad ? ' erreur' : ''}`;
  clearTimeout(fade);
  fade = setTimeout(() => (el.className = ''), bad ? 9000 : 3000);
}

async function rpc(method, payload) {
  const r = await mod.rpc(method, payload);
  if (!r?.ok) throw new Error(r?.erreur ?? 'No response from the mod.');
  return r;
}

const images = new Map();
function image(el, url) {
  if (!images.has(url)) images.set(url, rpc('image', {url}).then(r => r.data));
  images.get(url).then(d => (el.src = d), () => {
    images.delete(url);
    if (!el.classList.contains('avatar')) el.replaceWith(lien(url, el.alt || 'View the image'));
  });
  return el;
}
const avatar = who => (who?.avatarUrl ? image(h('img', {class: 'avatar', alt: ''}), who.avatarUrl) : h('span', {class: 'avatar'}));

/** Draws in a frame that cannot reach this page: a diagram is text written by others, and this page can write to GitHub. */
function atelier() {
  onmessage = async ({data: {code, theme}, ports: [port]}) => {
    try {
      mermaid.initialize({startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme, fontFamily: 'system-ui, sans-serif'});
      const {svg} = await mermaid.render('schema', code);
      const el = new DOMParser().parseFromString(svg, 'text/html').querySelector('svg');
      // An image needs a size in pixels, and Mermaid gives a width in %.
      el.setAttribute('width', el.viewBox.baseVal.width);
      el.setAttribute('height', el.viewBox.baseVal.height);
      port.postMessage(new XMLSerializer().serializeToString(el));
    } catch {
      port.postMessage(''); // no Mermaid, or a mistake in the diagram
    }
  };
}

let cadre;
async function dessin(code, theme) {
  const frame = await (cadre ??= new Promise(ok => {
    // shortcut: the address of Werk's own Mermaid is not documented for mods, ship Mermaid with the mod if it goes away
    const el = h('iframe', {class: 'atelier', sandbox: 'allow-scripts', 'aria-hidden': 'true', srcdoc: `<script src="werk-preview://kit/mermaid.js"></script><script>(${atelier})()</script>`, onload: () => ok(el.contentWindow)});
    document.body.append(el);
  }));
  const {port1, port2} = new MessageChannel();
  const svg = await new Promise(ok => {
    port1.onmessage = e => ok(e.data);
    frame.postMessage({code, theme}, '*', [port2]);
  });
  const img = h('img', {src: `data:image/svg+xml,${encodeURIComponent(svg)}`});
  await img.decode(); // refuses an empty drawing
  return {src: img.src, style: `min-width:${Math.round(img.naturalWidth * 0.7)}px`}; // any smaller, its text cannot be read
}

const schemas = new Map();
/** A Mermaid diagram. Its code shows until it is drawn, and stays if it cannot be. */
function schema(code) {
  const theme = document.documentElement.dataset.colorMode === 'dark' ? 'dark' : 'default';
  const key = `${theme} ${code}`;
  if (!schemas.has(key)) schemas.set(key, dessin(code, theme));
  const box = h('div', {class: 'schema'}, h('pre', null, code));
  schemas.get(key).then(image => box.replaceChildren(h('img', {...image, alt: code})), () => {});
  return box;
}
new MutationObserver(() => document.querySelectorAll('.schema').forEach(e => e.replaceWith(schema(e.firstChild.alt ?? e.textContent)))).observe(document.documentElement, {attributeFilter: ['data-color-mode']});

/** The HTML rendered by GitHub, filtered again: it comes from text written by others, and this page can write to GitHub. */
function md(html) {
  const doc = new DOMParser().parseFromString(html ?? '', 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,form,link,meta,base,button,template').forEach(e => e.remove());
  for (const v of doc.querySelectorAll('video')) {
    const a = doc.createElement('a');
    a.href = v.getAttribute('src') ?? v.querySelector('source')?.getAttribute('src') ?? '';
    a.textContent = 'Watch the video';
    v.replaceWith(a);
  }
  for (const e of doc.querySelectorAll('section[data-type="mermaid"]')) e.replaceWith(schema(e.querySelector('pre')?.textContent ?? ''));
  const pics = [];
  for (const e of doc.body.querySelectorAll('*')) {
    for (const a of [...e.attributes]) if (/^on|^style$|^id$|^srcset$|^formaction$/i.test(a.name)) e.removeAttribute(a.name);
    if (e.tagName === 'A') {
      const url = e.getAttribute('href') ?? '';
      if (url.startsWith('/')) e.setAttribute('href', `https://github.com${url}`);
      else if (!url.startsWith('https://')) e.removeAttribute('href');
    } else if (e.tagName === 'IMG') {
      pics.push([e, e.getAttribute('src') ?? '']);
      e.removeAttribute('src');
    } else if (e.tagName === 'INPUT') e.setAttribute('disabled', '');
    else e.removeAttribute('src');
  }
  const out = h('div', {class: 'md'});
  out.append(...doc.body.childNodes);
  if (!out.textContent.trim() && !pics.length) out.append(h('span', {class: 'muted'}, 'No description.'));
  for (const [e, url] of pics) image(e, url);
  return out;
}

/** Plain text where only `backticks` are formatted. */
const simple = text => String(text ?? '').split(/(`[^`\n]+`)/).map(p => (/^`.+`$/.test(p) ? h('code', null, p.slice(1, -1)) : p));

const ton = l => ({'+': 'a', '-': 'd'})[l.t] ?? '';

/** A piece of diff. `fin`: its last lines only. `cible`: the last one is the line commented. `deux`: side by side. */
function diff(patch, {fin, cible, fils = [], deux = false} = {}) {
  let rows = R.lignes(patch);
  if (fin) rows = R.derniers(rows, fin);
  const body = h('tbody');
  const span = deux ? 4 : 2;
  const cellules = (l, n) => [h('td', {class: `n ${l ? ton(l) : 'rien'}`}, l && String(n)), h('td', {class: l ? ton(l) : 'rien'}, l?.s)];
  const ligne = (l, cells) => {
    if (l.t !== '@') body.append(h('tr', null, cells));
    else if (l.cachees) body.append(h('tr', {class: 'cache'}, h('td', {colspan: span}, s(l.cachees, 'hidden line'))));
    for (const f of fils) if (l.b !== '' && f.line === l.b) body.append(h('tr', {class: 'f'}, h('td', {colspan: span}, fil(f, false))));
  };
  if (deux) for (const [avant, apres] of R.paires(rows)) ligne(apres ?? avant, [cellules(avant, avant?.a), cellules(apres, apres?.b)]);
  else for (const l of rows) ligne(l, cellules(l, l.t === '-' ? '−' : l.b));
  if (cible) body.lastChild?.classList.add('cible');
  return h('div', {class: `diff${deux ? ' deux' : ''}`}, h('table', null, deux && h('colgroup', null, h('col', {class: 'n'}), h('col'), h('col', {class: 'n'}), h('col')), body));
}

// --- List -------------------------------------------------------------------------------------------------------------

const cle = p => `${p.repo}#${p.number}`;

function carte(p) {
  return h('button', {type: 'button', class: 'pr', 'data-cle': cle(p), 'aria-current': String(S.cle === cle(p)), onclick: () => ouvrir(p)},
    h('b', null, p.title),
    h('small', null, `${S.groupe === 'depot' ? '' : `${p.repo.split('/')[1]} `}#${p.number}`, h('span', null, p.author), h('span', null, quand(p.updatedAt))),
    h('small', null,
      S.groupe === 'depot' && badge(STATUTS[p.status], p.status === 'encours' ? 'warn' : ''),
      p.comments > 0 && badge(s(p.comments, 'comment')),
      p.analysee && badge(p.analyseAJour ? 'Analyzed' : 'Outdated analysis'),
      h('span', {class: 'plus'}, `+${p.additions}`), h('span', {class: 'moins'}, `-${p.deletions}`)));
}

const garderVue = () => rpc('vue', {filtre: S.filtre, groupe: S.groupe, replies: [...S.replies], choix: S.choix, deux: S.deux}).catch(() => {});

/** A collapsible group. A search opens every group, without changing the ones the user collapsed. */
function groupe(name, list) {
  return h('details', {class: 'groupe', open: !!S.cherche || !S.replies.has(name), ontoggle: e => {
    if (S.cherche || e.target.open !== S.replies.has(name)) return;
    if (e.target.open) S.replies.delete(name);
    else S.replies.add(name);
    garderVue();
  }}, h('summary', {'data-cle': name}, h('werk-icon', {name: 'chevron-right', size: '14'}), h('span', {class: 'grow'}, name), h('span', null, String(list.length))), list.map(carte));
}

function dessinerPrs() {
  const words = S.cherche.toLowerCase().split(/\s+/).filter(Boolean);
  const authors = R.auteurs(S.choix, S.gens);
  const kept = S.prs.filter(p => (S.filtre === 'tout' || p.status === S.filtre) && (!authors || authors.has(p.author)) && words.every(w => `${p.title} ${p.repo} #${p.number} ${p.author}`.toLowerCase().includes(w)));
  const groups = new Map(S.groupe === 'statut' ? Object.values(STATUTS).map(n => [n, []]) : []);
  const order = Object.keys(STATUTS);
  if (S.groupe === 'depot') kept.sort((a, b) => a.repo.localeCompare(b.repo) || order.indexOf(a.status) - order.indexOf(b.status));
  for (const p of kept) {
    const g = S.groupe === 'statut' ? STATUTS[p.status] : p.repo;
    groups.set(g, [...(groups.get(g) ?? []), p]);
  }
  const box = document.querySelector('.prs');
  const top = box.scrollTop;
  redessiner(box,
    ...(S.erreur ? [h('div', {class: 'note erreur'}, S.erreur)] : []),
    ...[...groups].filter(([, l]) => l.length).map(([name, l]) => groupe(name, l)),
    ...(kept.length ? [] : [h('div', {class: 'werk-empty'}, S.chargement ? 'Loading from GitHub…' : S.prs.length ? 'No matching reviews.' : 'No reviews for now.')]),
  );
  box.scrollTop = top;
}

const LIGNES = 50; // shortcut: 50 squads and 50 people shown at once, typing finds the others; page the list if scrolling it becomes a need
const estSquad = id => id.includes('/');
const nomDe = id => S.gens.equipes.find(e => e.cle === id)?.nom ?? S.gens.personnes.find(p => p.login === id)?.nom ?? id;
let suivreGens = () => {};

/** What the mod knows of the squads and people. It reads GitHub in the background, then sends a `gens` event. */
async function chargerGens(p) {
  try {
    S.gens = await rpc('gens', p);
  } catch (e) {
    S.gens = {...S.gens, erreurs: [e.message], lecture: false};
  }
  suivreGens();
  if (S.choix.length) dessinerPrs(); // without a choice, the squads change nothing in the list
}

/** The field that suggests squads and people, then the chosen ones, each with a button to remove it. */
function champGens() {
  let list = [];
  let at = 0;
  const rows = h('div', {role: 'listbox', id: 'gens', tabindex: '-1', 'aria-label': 'Squads and people'});
  const notes = h('div', {role: 'status', class: 'muted'});
  const box = h('div', {class: 'gens', hidden: true, onmousedown: e => e.preventDefault()}, rows, notes); // a click leaves the focus in the field
  const chips = h('div', {class: 'puces', role: 'group', 'aria-label': 'Chosen squads and people'});
  const dit = h('div', {role: 'status', class: 'lu'}); // heard by a screen reader, not seen

  const marquer = i => {
    at = i;
    const options = rows.querySelectorAll('[role=option]');
    options.forEach((o, n) => o.setAttribute('aria-selected', String(n === at)));
    if (options[at]) input.setAttribute('aria-activedescendant', options[at].id);
    else input.removeAttribute('aria-activedescendant');
  };
  const voir = () => rows.querySelector('[aria-selected=true]')?.scrollIntoView({block: 'nearest'});
  const option = x => {
    const n = list.indexOf(x);
    return h('div', {role: 'option', id: `gens-${n}`, onclick: () => choisir(x.id), onmousemove: () => n !== at && marquer(n)},
      h('b', null, x.nom), h('span', {class: 'muted grow'}, x.id !== x.nom && x.id), x.prs > 0 && h('span', {class: 'muted'}, s(x.prs, 'PR')));
  };
  /** Opens the suggestions, or redraws them. `garde`: the one to leave highlighted if it is still there. */
  const montrer = garde => {
    const all = R.suggestions(S.gens, S.prs, S.choix, input.value);
    const groups = [['Squads', all.filter(x => estSquad(x.id))], ['People', all.filter(x => !estSquad(x.id))]].map(([name, l]) => [name, l.slice(0, LIGNES)]).filter(([, l]) => l.length);
    list = groups.flatMap(([, l]) => l);
    rows.replaceChildren(...groups.map(([name, l]) => h('div', {role: 'group', 'aria-labelledby': `gens-${name}`}, h('div', {role: 'presentation', id: `gens-${name}`, class: 'titre'}, name), l.map(option))));
    const more = all.length - list.length;
    notes.replaceChildren(...[
      S.gens.lecture ? 'Loading squads and people from GitHub…' : !all.length && 'No squad or person matches.',
      more > 0 && `${more} more: type a name to find them.`,
      ...S.gens.erreurs,
    ].filter(Boolean).map(t => h('p', null, t)));
    box.hidden = false;
    input.setAttribute('aria-expanded', String(list.length > 0));
    marquer(Math.max(0, list.findIndex(x => x.id === garde)));
    voir();
  };
  const fermer = () => {
    box.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const poser = (ids, fait) => {
    S.choix = ids;
    garderVue();
    suivreGens();
    dessinerPrs();
    dit.textContent = `${fait}. ${s(document.querySelectorAll('.pr').length, 'PR')} in the list.`;
  };
  const choisir = id => {
    input.value = '';
    fermer();
    poser([...S.choix, id], `${nomDe(id)} added`);
    chips.scrollTop = chips.scrollHeight; // the new one is the last
  };
  const retirer = id => {
    input.focus();
    poser(S.choix.filter(x => x !== id), `${nomDe(id)} removed`);
  };

  const touche = e => {
    if (e.isComposing) return;
    const step = {ArrowDown: 1, ArrowUp: -1}[e.key];
    if (step) {
      e.preventDefault();
      if (box.hidden) montrer();
      else if (list.length) {
        marquer((at + step + list.length) % list.length);
        voir();
      }
    } else if (e.key === 'Enter' && !box.hidden && list[at]) {
      e.preventDefault();
      choisir(list[at].id);
    } else if (e.key === 'Escape') {
      if (box.hidden) input.value = '';
      fermer();
    } else if (e.key === 'Backspace' && !e.repeat && !input.value && S.choix.length) retirer(S.choix.at(-1));
  };
  const input = h('input', {
    class: 'werk-input', type: 'text', role: 'combobox', placeholder: 'Squad or person', 'aria-label': 'Filter by squad or person', 'aria-autocomplete': 'list',
    'aria-expanded': 'false', 'aria-controls': 'gens', autocomplete: 'off', spellcheck: 'false',
    oninput: () => montrer(), onclick: () => box.hidden && montrer(), onblur: fermer, onkeydown: touche,
  });

  suivreGens = () => {
    redessiner(chips, ...S.choix.map(id => h('span', {class: 'werk-badge', title: id}, h('span', null, nomDe(id)), h('button', {type: 'button', 'data-cle': id, 'aria-label': `Remove ${nomDe(id)}`, onclick: () => retirer(id)}, h('werk-icon', {name: 'x', size: '12'})))));
    if (!box.hidden) montrer(list[at]?.id);
  };
  suivreGens();
  return [h('div', {class: 'choisir'}, input, box, dit), chips];
}

function dessinerListe() {
  const choix = (key, items, label) => h('select', {class: 'werk-select', 'aria-label': label, 'data-choix': key, onchange: e => {
    S[key] = e.target.value;
    garderVue();
    dessinerPrs();
  }}, Object.entries(items).map(([k, n]) => h('option', {value: k, selected: S[key] === k}, n)));
  $('liste').replaceChildren(
    h('div', {class: 'outils'},
      h('div', {class: 'row'}, h('h1', {class: 'grow'}, 'Reviews given'), bouton('Refresh', () => (chargerGens({relire: true}), charger()), {style: 'werk-btn-sm', id: 'actualiser'})),
      h('input', {class: 'werk-input', type: 'search', placeholder: 'Title, repo, author, number', 'aria-label': 'Search for a PR', value: S.cherche, oninput: e => ((S.cherche = e.target.value), dessinerPrs())}),
      h('div', {class: 'filtres'}, choix('filtre', FILTRES, 'Filter by status'), choix('groupe', GROUPES, 'Group by')),
      champGens()),
    h('div', {class: 'prs'}));
  dessinerPrs();
}

/** Only redraws the PRs: text being typed or an open dropdown survives a refresh. */
async function charger() {
  const etat = on => {
    S.chargement = on;
    $('actualiser').disabled = on;
    $('actualiser').textContent = on ? 'Loading…' : 'Refresh';
    dessinerPrs();
  };
  S.erreur = '';
  etat(true);
  try {
    S.prs = (await rpc('liste')).prs;
  } catch (e) {
    S.erreur = e.message;
  }
  etat(false);
}

// --- One PR --------------------------------------------------------------------------------------------------------------

const cible = () => ({repo: S.d.pr.repo, number: S.d.pr.number});
const modifie = () => Object.keys(S.d?.review.edits ?? {}).length;

async function ouvrir(p) {
  await sauver();
  const key = cle(p);
  S.cle = key;
  S.d = null;
  S.fichiers = null;
  S.vue = 'conversation';
  dessinerPrs();
  $('detail').replaceChildren(h('div', {class: 'corps'}, h('p', {class: 'muted'}, `Loading ${key}…`)));
  try {
    const r = await rpc('pr', {repo: p.repo, number: p.number});
    if (S.cle !== key) return;
    S.d = r;
    if (!r.review.pending && !r.review.brouillons.length && !r.review.envoyees.length && !r.review.final && S.onglet === 'commentaires') S.onglet = 'pr';
    dessiner();
    $('detail').scrollTop = 0;
  } catch (e) {
    if (S.cle === key) $('detail').replaceChildren(h('div', {class: 'corps'}, h('div', {class: 'note erreur'}, e.message), h('p', {style: 'margin-top:12px'}, bouton('Retry', () => ouvrir(p), {disabled: false}))));
  }
}

const ETAT = {DRAFT: ['git-pull-request-draft', 'Draft', ''], OPEN: ['git-pull-request', 'Open', 'ouverte'], MERGED: ['git-merge', 'Merged', 'mergee'], CLOSED: ['git-pull-request-closed', 'Closed', 'fermee']};
const AVIS = {APPROVED: ['Approved', 'plus'], CHANGES_REQUESTED: ['Changes', 'moins'], REVIEW_REQUIRED: ['Pending', 'doux']};
const checksDe = pr => pr.tip.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
const compte = n => n > 0 && h('span', null, String(n));

/** Checks, review and threads at a glance, as in the PR tab of Source Control. */
function bande(pr) {
  const checks = checksDe(pr);
  const n = r => checks.filter(c => R.resultat(c) === r).length;
  const [glyph, ton] = n('fail') ? ['circle-x', 'moins'] : n('pending') ? ['loader-circle', 'doux tourne'] : ['circle-check', checks.length ? 'plus' : 'doux'];
  const [avis, couleur] = AVIS[pr.reviewDecision] ?? ['None', 'doux'];
  const ouverts = pr.reviewThreads.nodes.filter(t => !t.isResolved).length;
  const cellule = (name, title, ...kids) => h('div', {title}, h('span', null, name), h('b', null, ...kids));
  return h('div', {class: 'bande'},
    cellule('Checks', R.resume(checks) || 'No checks', icone(glyph, 11, ton), h('code', null, checks.length ? `${n('pass')}/${checks.length}` : '-')),
    cellule('Review', null, h('span', {class: couleur}, couleur === 'plus' && icone('check', 11), avis)),
    cellule('Threads', s(ouverts, 'open thread'), icone('message-square', 11, 'doux'), h('code', null, String(ouverts))));
}

function dessiner() {
  const {pr, review} = S.d;
  const tabs = {pr: ['PR'], analyse: ['Analysis'], commentaires: ['Comments', review.comments.length + review.brouillons.length]};
  const [glyph, etat, ton] = ETAT[pr.isDraft ? 'DRAFT' : pr.state];
  const box = $('detail');
  const top = box.scrollTop;
  const aller = k => {
    const y = box.scrollTop;
    S.onglet = k;
    dessiner();
    box.scrollTop = Math.min(y, box.querySelector('.entete').offsetHeight); // the tabs stay where they are
  };
  const fleches = e => {
    const step = {ArrowRight: 1, ArrowLeft: -1}[e.key];
    if (!step) return;
    const keys = Object.keys(tabs);
    aller(keys[(keys.indexOf(S.onglet) + step + keys.length) % keys.length]);
    box.querySelector('.onglet[aria-selected=true]').focus();
  };
  redessiner(box,
    h('div', {class: 'entete'},
      h('div', {class: 'row'}, h('span', {class: `etat ${ton}`}, icone(glyph, 11), etat), h('span', {class: 'grow'}),
        h('a', {class: 'action', href: pr.url, 'data-cle': 'github'}, 'GitHub', icone('external-link', 11)),
        h('button', {type: 'button', class: 'action', title: 'Reload', 'aria-label': 'Reload', 'data-cle': 'recharger', disabled: S.occupe, onclick: () => ouvrir(cible())}, icone('refresh-cw', 12))),
      h('h2', null, pr.title),
      h('p', {class: 'ref'}, h('code', null, `#${pr.number}`), h('code', null, pr.headRefName), 'into', h('code', null, pr.baseRefName), `· ${pr.repo} · ${pr.author?.login ?? 'ghost'}`),
      bande(pr),
      pr.mergeable === 'CONFLICTING' && h('div', {class: 'note erreur row'}, icone('alert-circle', 14), h('span', {class: 'grow'}, `This branch has conflicts with ${pr.baseRefName}. Resolve them before merging.`))),
    h('div', {class: 'onglets', role: 'tablist', 'aria-label': 'Pull request', onkeydown: fleches}, Object.entries(tabs).map(([k, [name, n]]) => h('button', {type: 'button', class: 'onglet', role: 'tab', id: `onglet-${k}`, 'data-onglet': k, 'data-cle': `onglet-${k}`, tabindex: S.onglet === k ? '0' : '-1', 'aria-selected': String(S.onglet === k), onclick: () => aller(k)}, name, compte(n)))),
    h('div', {class: 'corps', role: 'tabpanel', 'aria-labelledby': `onglet-${S.onglet}`}, {pr: vuePr, analyse: vueAnalyse, commentaires: vueCommentaires}[S.onglet]()));
  box.scrollTop = top;
}

// --- PR tab, like on GitHub -----------------------------------------------------------------------------------------

const entete = (who, text, url, ...more) => h('header', null, avatar(who), h('b', null, who?.login ?? 'ghost'), h('span', {class: 'muted'}, text), ...more, h('span', {class: 'grow'}), lienIcone(url));

function fil(t, extrait = true) {
  const [first, ...rest] = t.comments.nodes;
  if (!first) return h('div');
  const inner = h('div', null,
    extrait && first.diffHunk && diff(first.diffHunk, {fin: 6}),
    [first, ...rest].map(c => h('div', {class: 'reponse'}, h('div', {class: 'row', style: 'margin-bottom:6px'}, avatar(c.author), h('b', null, c.author?.login ?? 'ghost'), h('span', {class: 'muted'}, quand(c.createdAt)), c.state === 'PENDING' && badge('Pending', 'warn'), lienIcone(c.url)), md(c.bodyHTML))));
  const title = [h('span', {class: 'grow'}, `${t.path}${t.line ? `:${t.line}` : ''}`), t.isResolved && badge('Resolved', 'good'), t.isOutdated && badge('Outdated')];
  return h('details', {class: 'fichier', style: 'margin:0', open: !t.isResolved}, h('summary', null, title), inner);
}

/** The headers of the files stick under the toolbar, which is taller when it wraps. */
const mesure = new ResizeObserver(([e]) => $('detail').style.setProperty('--barre', `${Math.floor(e.target.getBoundingClientRect().height)}px`));

function vuePr() {
  const {pr} = S.d;
  const checks = checksDe(pr);
  const vues = {conversation: ['Conversation'], commits: ['Commits', pr.commits.totalCount], checks: ['Checks', checks.length], fichiers: ['Files', pr.changedFiles]};
  const outils = h('div', {class: 'outils-vue'}); // filled by the files
  const barre = h('div', {class: 'barre'},
    h('div', {class: 'werk-tabs', role: 'group', 'aria-label': 'Show'}, Object.entries(vues).map(([k, [name, n]]) => h('button', {type: 'button', class: `werk-tab${S.vue === k ? ' active' : ''}`, 'data-vue': k, 'data-cle': `vue-${k}`, 'aria-pressed': String(S.vue === k), onclick: () => ((S.vue = k), dessiner())}, name, compte(n)))),
    h('span', {class: 'grow'}), outils);
  mesure.disconnect();
  mesure.observe(barre);
  return h('div', null, barre, {conversation: () => conversation(pr, checks), commits: () => commits(pr), checks: () => controles(checks), fichiers: () => fichiers(pr, outils)}[S.vue]());
}

function conversation(pr, checks) {
  const events = [
    ...pr.comments.nodes.map(c => [c.createdAt, () => h('article', {class: 'bulle'}, entete(c.author, quand(c.createdAt), c.url), md(c.bodyHTML))]),
    ...pr.reviews.nodes.filter(r => r.state !== 'PENDING' && (r.bodyHTML || r.state !== 'COMMENTED')).map(r => [r.submittedAt, () => h('article', {class: 'bulle'}, entete(r.author, quand(r.submittedAt), r.url, badge(...ETATS[r.state])), r.bodyHTML && md(r.bodyHTML))]),
    ...pr.reviewThreads.nodes.filter(t => t.comments.nodes.length).map(t => [t.comments.nodes[0].createdAt, () => fil(t)]),
  ].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const bad = checks.filter(echec).length;
  return h('div', {class: 'gh'},
    h('div', {class: 'fil'}, h('article', {class: 'bulle'}, entete(pr.author, quand(pr.createdAt), pr.url), md(pr.bodyHTML)), events.map(([, make]) => make())),
    h('div', {class: 'cote'},
      h('div', null, h('h3', null, 'Reviewers'), pr.latestReviews.nodes.length ? pr.latestReviews.nodes.map(r => h('div', {class: 'row', style: 'margin-bottom:4px'}, r.author?.login ?? 'ghost', badge(...ETATS[r.state]))) : h('span', {class: 'muted'}, 'No reviews submitted')),
      h('div', null, h('h3', null, 'Checks'), checks.length ? (bad ? badge(s(bad, 'failure'), 'bad') : badge('No failures', 'good')) : h('span', {class: 'muted'}, 'No checks')),
      h('div', null, h('h3', null, 'Merge'), pr.mergeable === 'CONFLICTING' ? badge('Conflicts', 'bad') : pr.mergeable === 'MERGEABLE' ? badge('No conflicts', 'good') : h('span', {class: 'muted'}, 'Unknown')),
      h('div', null, h('h3', null, 'Labels'), pr.labels.nodes.length ? h('div', {class: 'row'}, pr.labels.nodes.map(l => badge(l.name))) : h('span', {class: 'muted'}, 'None'))));
}

const commits = pr => h('div', {class: 'bulle'}, [...pr.commits.nodes].reverse().map(({commit: c}) => h('div', {class: 'ligne'}, h('span', {class: 'grow'}, c.messageHeadline), h('span', {class: 'muted'}, `${c.author?.user?.login ?? c.author?.name ?? ''} · ${quand(c.committedDate)}`), lien(c.url, h('code', null, c.abbreviatedOid)))));

const echec = c => ['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(c.conclusion ?? c.state);
function controles(checks) {
  if (!checks.length) return h('div', {class: 'werk-empty'}, 'No checks on the latest commit.');
  const tone = c => (echec(c) ? ['Failed', 'bad'] : (c.conclusion ?? c.state) === 'SUCCESS' ? ['Passed', 'good'] : ['SKIPPED', 'NEUTRAL', 'CANCELLED'].includes(c.conclusion) ? ['Ignored', ''] : ['In progress', 'warn']);
  return h('div', {class: 'bulle'}, [...checks].sort((a, b) => echec(b) - echec(a)).map(c => h('div', {class: 'ligne'}, badge(...tone(c)), h('span', {class: 'grow'}, c.name ?? c.context), lien(c.detailsUrl ?? c.targetUrl, 'Details'))));
}

/** How many files are marked as viewed, as a ring that fills. */
function anneau(n, total) {
  const tour = 2 * Math.PI * 6.5;
  const el = h('span', {class: 'anneau', 'aria-hidden': 'true'});
  el.innerHTML = `<svg width="16" height="16"><circle cx="8" cy="8" r="6.5"/>${n ? `<circle cx="8" cy="8" r="6.5" stroke-dasharray="${tour}" stroke-dashoffset="${tour * (1 - n / total)}"/>` : ''}</svg>`;
  return el;
}

/** The name of a file first, then its folder, which gives way when space runs out. */
function chemin(path) {
  const i = path.lastIndexOf('/');
  return h('span', {class: 'chemin', title: path}, h('b', null, path.slice(i + 1)), i > 0 && h('span', null, path.slice(0, i)));
}

/** The lines added and removed, with five squares for the mix. */
function bilan({additions, deletions}) {
  const part = n => Math.round((n / (additions + deletions || 1)) * 5);
  const vert = part(additions);
  const rouge = Math.min(5 - vert, part(deletions));
  return h('span', {class: 'bilan'}, h('span', {class: 'plus'}, `+${additions}`), h('span', {class: 'moins'}, `−${deletions}`),
    h('span', {class: 'carres', 'aria-hidden': 'true'}, Array.from({length: 5}, (_, i) => h('i', {class: i < vert ? 'p' : i < vert + rouge ? 'm' : ''}))));
}

function fichiers(pr, outils) {
  const box = h('div', {class: 'fichiers'});
  const {vus} = S.d;
  const st = (S.fichiers ??= {liste: [], page: 0, encours: false, erreur: '', plis: new Map()});
  const vu = f => vus[f.path] === f.sha; // a mark goes away when the file changes
  const plie = f => st.plis.get(f.path) ?? (vu(f) || f.status === 'removed' || f.additions + f.deletions > 600);
  const more = async () => {
    if (st.encours) return;
    st.encours = true;
    st.erreur = '';
    draw();
    try {
      const r = await rpc('fichiers', {...cible(), page: st.page + 1});
      st.liste.push(...r.fichiers);
      st.page++;
    } catch (e) {
      st.erreur = e.message;
    }
    st.encours = false;
    if (S.fichiers === st && S.vue === 'fichiers' && S.onglet === 'pr') st.draw(); // in the box on screen: the page may have been drawn again
  };
  // A diff is only drawn as it nears the screen: a 1,000-file PR stays smooth.
  const eye = new IntersectionObserver(list => {
    for (const e of list) if (e.isIntersecting) {
      eye.unobserve(e.target);
      e.target.dispatchEvent(new Event('dessine'));
    }
  }, {root: $('detail'), rootMargin: '800px'});

  const one = f => {
    const ferme = plie(f);
    const fils = pr.reviewThreads.nodes.filter(t => t.path === f.path && t.line);
    const slot = h('div', {class: 'code', hidden: ferme});
    slot.addEventListener('dessine', () => slot.replaceChildren(f.patch ? diff(f.patch, {fils, deux: S.deux}) : h('p', {class: 'sans'}, 'GitHub does not provide the diff of this file (binary or too large). ', lien(f.lien, 'View on GitHub'))), {once: true});
    const changer = (pli, cle) => {
      const colle = card.getBoundingClientRect().top < card.firstChild.getBoundingClientRect().top - 1;
      st.plis.set(f.path, pli);
      eye.unobserve(slot);
      const next = one(f);
      card.replaceWith(next);
      if (pli && colle) next.scrollIntoView({block: 'start'}); // the folded file stays where its header was
      [...next.querySelectorAll('[data-cle]')].find(e => e.dataset.cle === cle).focus({preventScroll: true});
      compter();
    };
    const marquer = async e => {
      const sha = e.target.checked ? f.sha : null;
      if (sha) vus[f.path] = sha;
      else delete vus[f.path];
      const garde = rpc('vu', {...cible(), path: f.path, sha});
      changer(!!sha, `vu:${f.path}`);
      await garde.catch(err => dire(`Viewed mark not saved: ${err.message}`, true));
    };
    const card = h('section', {class: `fiche${ferme ? ' plie' : ''}${vu(f) ? ' vue' : ''}`}, h('header', null, h('div', null,
      h('button', {type: 'button', class: 'plier', title: ferme ? 'Expand file' : 'Collapse file', 'aria-label': f.path, 'aria-expanded': String(!ferme), 'data-cle': `plier:${f.path}`, onclick: () => changer(!ferme, `plier:${f.path}`)}, icone(ferme ? 'chevron-right' : 'chevron-down', 16)),
      chemin(f.path), f.avant && h('span', {class: 'avant', title: f.avant}, `from ${f.avant}`),
      f.status === 'added' && h('span', {class: 'pastille plus'}, 'New'), f.status === 'removed' && h('span', {class: 'pastille moins'}, 'Deleted'),
      fils.length > 0 && h('span', {class: 'pastille'}, s(fils.length, 'thread')), h('span', {class: 'grow'}), bilan(f),
      h('label', {class: `coche${vu(f) ? ' oui' : ''}`}, h('input', {type: 'checkbox', class: 'lu', checked: vu(f), 'aria-label': `Viewed: ${f.path}`, 'data-cle': `vu:${f.path}`, onchange: marquer}), icone(vu(f) ? 'circle-check' : 'circle', 15), 'Viewed'),
      lienIcone(f.lien))), slot);
    if (!ferme) eye.observe(slot);
    return card;
  };

  /** The toolbar: files viewed, layout of the diffs, fold or unfold them all. */
  const compter = () => {
    const n = st.liste.filter(vu).length;
    const tous = st.liste.every(plie);
    const pli = tous ? 'Expand all files' : 'Collapse all files';
    const mode = (deux, name, glyph) => h('button', {type: 'button', class: `werk-tab${S.deux === deux ? ' active' : ''}`, title: name, 'aria-label': name, 'aria-pressed': String(S.deux === deux), 'data-cle': `vue-${glyph}`, onclick: () => ((S.deux = deux), garderVue(), draw())}, icone(glyph, 14));
    redessiner(outils,
      h('span', {class: 'compte', title: `${n} of ${s(pr.changedFiles, 'file')} viewed`}, anneau(n, pr.changedFiles), `${n}/${pr.changedFiles}`),
      h('div', {class: 'werk-tabs', role: 'group', 'aria-label': 'Diff layout'}, mode(false, 'Inline diff', 'rows-2'), mode(true, 'Side-by-side diff', 'columns-2')),
      h('button', {type: 'button', class: 'plier tous', title: pli, 'aria-label': pli, 'data-cle': 'tout-plier', disabled: tous && st.liste.every(vu), onclick: () => {
        st.plis = new Map(st.liste.map(f => [f.path, tous ? vu(f) : true]));
        draw();
      }}, icone(tous ? 'chevrons-up-down' : 'chevrons-down-up', 14)));
  };
  const draw = () => {
    const top = $('detail').scrollTop;
    eye.disconnect();
    box.replaceChildren(...st.liste.map(one), ...(st.erreur ? [h('div', {class: 'note erreur'}, st.erreur)] : []), st.encours ? h('p', {class: 'muted'}, 'Loading files…') : st.liste.length < pr.changedFiles && st.page < 30 ? bouton(`Load more (${st.liste.length} of ${pr.changedFiles})`, more) : '');
    $('detail').scrollTop = top;
    compter();
  };
  st.draw = draw;
  if (st.page || st.encours) draw();
  else void more();
  return box;
}

// --- Analysis tab --------------------------------------------------------------------------------------------------------

async function analyser(lancer) {
  const key = S.cle;
  try {
    const r = await rpc('analyse', {...cible(), lancer, head: S.d.pr.headRefOid});
    if (S.cle !== key || !S.d) return;
    S.d.analyse = r.analyse;
    if (S.onglet === 'analyse') dessiner();
  } catch (e) {
    dire(e.message, true);
  }
}

function vueAnalyse() {
  const {analyse: a, pr} = S.d;
  const c = a.claude;
  const old = c && c.headSha !== pr.headRefOid;
  const list = (items, tag = 'ul') => h(tag, null, items.map(i => h('li', null, simple(i))));
  const lance = bouton(a.enCours ? 'Analyzing…' : c ? 'Analyze again' : 'Analyze the code', () => analyser(true), {style: c && !old ? '' : 'werk-btn-primary', disabled: a.enCours, 'data-action': 'analyser'});
  return h('div', {class: 'lecture analyse'},
    h('div', {class: 'row'}, h('p', {class: 'muted grow'}, c ? `Analysis done ${quand(c.at)}${c.coupe ? ', on part of the diff only (PR too large)' : ''}.` : 'Claude reads the diff and explains what the code does: the product side, then the technical side.'), lance),
    old && h('div', {class: 'note alerte'}, 'The PR has new commits since this analysis.'),
    a.erreur && h('div', {class: 'note erreur'}, a.erreur),
    c && h('section', {class: 'bloc'}, h('h3', {class: 'section'}, 'Product view'), h('p', null, simple(c.produit.resume)), c.produit.changements.length > 0 && list(c.produit.changements), h('p', null, h('b', null, 'Impact: '), simple(c.produit.impact))),
    c && h('section', {class: 'bloc'}, h('h3', {class: 'section'}, 'Technical view'), h('p', null, simple(c.technique.resume)),
      h('ol', null, c.technique.etapes.map(e => h('li', null, h('b', null, simple(e.titre)), h('div', null, simple(e.detail)), h('div', {class: 'muted'}, e.fichiers.map(f => h('div', null, h('code', null, f))))))),
      c.technique.attention.length > 0 && [h('h3', {class: 'section', style: 'font-size:13px;margin-top:8px'}, 'Review closely'), list(c.technique.attention)]),
    a.adorno && h('section', {class: 'bloc'}, h('h3', {class: 'section'}, "Adorno's analysis"), h('p', {class: 'muted'}, `Done ${quand(a.adorno.at)}${a.adorno.aJour ? '' : ', on an older commit'}.`),
      h('p', null, h('b', null, 'Context: '), simple(a.adorno.context)), h('p', null, h('b', null, 'Goal: '), simple(a.adorno.goal)),
      a.adorno.points.length > 0 && h('details', null, h('summary', {style: 'cursor:pointer'}, s(a.adorno.points.length, 'finding kept', 'findings kept')), h('ul', null, a.adorno.points.map(p => h('li', null, badge(p.blocking ? 'Blocking' : 'Non-blocking', p.blocking ? 'bad' : ''), ' ', h('b', null, simple(p.title)), h('div', null, simple(p.detail)), p.file && lien(p.lien, h('code', null, `${p.file}${p.line ? `:${p.line}` : ''}`))))))),
    !c && !a.adorno && !a.enCours && h('div', {class: 'werk-empty'}, 'No analysis for this PR yet.'));
}

// --- Comments tab ---------------------------------------------------------------------------------------------------

let timer = 0;
function plusTard() {
  clearTimeout(timer);
  timer = setTimeout(sauver, 600);
}
/** Keeps the texts being typed in the mod, never on GitHub. */
async function sauver() {
  if (!timer || !S.d) return;
  clearTimeout(timer);
  timer = 0;
  const {review} = S.d;
  await rpc('brouillon', {...cible(), edits: review.edits, final: review.final === review.origine ? null : review.final, decision: review.decision}).catch(e => dire(`Draft not saved: ${e.message}`, true));
}

async function agir(method, payload, done) {
  if (S.occupe) return null;
  await sauver();
  const key = S.cle;
  S.occupe = true;
  dessiner();
  let r = null;
  try {
    r = await rpc(method, {...cible(), ...payload});
    if (S.cle === key && S.d) S.d.review = r.review;
    dire(done);
  } catch (e) {
    dire(e.message, true);
  }
  S.occupe = false;
  if (S.d) dessiner(); // another PR may be open by now, drawn while everything was disabled
  return r;
}

function etiquette(body) {
  const l = R.lire(body);
  if (!l.label) return badge('No prefix', 'warn');
  return badge(`${l.label} (${l.blocking ? 'blocking' : 'non-blocking'})`, l.blocking ? 'bad' : 'warn');
}

/** genre: `attente` (in my pending review), `brouillon` (prepared by adorno, not on GitHub), `envoye` (already sent). */
function carteCommentaire(c, genre) {
  const {review} = S.d;
  const id = genre === 'brouillon' ? `b${c.idx}` : c.id;
  const text = () => review.edits[id] ?? c.body;
  const tag = h('span', null, etiquette(text()));
  const state = h('span', {class: 'muted'});
  const actions = h('div', {class: 'row'});
  const alert = h('div');
  const area = h('textarea', {class: 'werk-textarea', 'aria-label': `Comment on ${c.path}`, disabled: S.occupe, oninput: e => {
    if (e.target.value === c.body) delete review.edits[id];
    else review.edits[id] = e.target.value;
    plusTard();
    refresh();
  }});
  area.value = text();
  const rendre = () => {
    const l = R.lire(area.value);
    area.value = R.etiqueter(area.value, ['issue', 'todo', 'question', 'suggestion', 'chore'].includes(l.label) ? l.label : 'issue');
    area.dispatchEvent(new Event('input'));
    area.focus();
  };
  function refresh() {
    const dirty = area.value !== c.body;
    const l = R.lire(area.value);
    const ok = c.reponse || l.blocking;
    tag.replaceChildren(c.reponse ? badge('Reply') : etiquette(area.value));
    state.textContent = dirty ? 'Edited, not on GitHub yet' : '';
    alert.replaceChildren(...(ok || genre === 'envoye' ? [] : [h('div', {class: 'note alerte row'}, h('span', {class: 'grow'}, 'Non-blocking comments go in the final text, cut to their first sentence.'),
      bouton('Move to the final text', () => versTexte(genre === 'brouillon' ? {brouillons: [c.idx]} : {ids: [c.id]}), {style: 'werk-btn-sm', disabled: S.occupe || dirty, title: dirty ? 'Update or undo your edit first' : null}),
      bouton('Make blocking', rendre, {style: 'werk-btn-sm'}))]));
    const off = S.occupe || !area.value.trim();
    if (genre === 'attente')
      actions.replaceChildren(
        c.valide && !dirty ? badge('Ready, goes out with the review', 'good') : bouton(dirty ? 'Update and mark as ready' : 'Mark as ready', () => agir('commentaire', {id: c.id, base: c.body, body: area.value, valider: true}, 'Marked as ready. It will go out with the review.'), {style: 'werk-btn-primary', disabled: off || !ok, 'data-action': 'valider'}),
        bouton('Update', () => agir('commentaire', {id: c.id, base: c.body, body: area.value}, 'Updated in your pending review.'), {disabled: off || !dirty}),
        confirmer('Delete', 'Confirm deletion', () => agir('supprimer', {id: c.id, base: c.body}, 'Comment deleted.'), {style: 'werk-btn-danger'}), state);
    else if (genre === 'brouillon')
      actions.replaceChildren(
        bouton('Add to the review', () => agir('ajouter', {brouillon: c.idx, body: area.value}, 'Added to your pending review.'), {style: 'werk-btn-primary', disabled: off || !ok}),
        confirmer('Delete', 'Confirm deletion', () => agir('supprimer', {brouillon: c.idx}, 'Draft deleted.'), {style: 'werk-btn-danger'}), state);
    else
      actions.replaceChildren(
        bouton('Update', () => agir('commentaire', {id: c.id, base: c.body, body: area.value}, 'Comment updated on GitHub.'), {disabled: off || !dirty}),
        confirmer('Delete', 'Delete for everyone', () => agir('supprimer', {id: c.id, base: c.body}, 'Comment deleted from GitHub.'), {style: 'werk-btn-danger'}), state);
  }
  refresh();
  return h('article', {class: 'carte', 'data-genre': genre},
    h('header', null, tag, lien(c.fichier, `${c.path}${c.line ? `:${c.line}` : ''}`), c.outdated && badge('Outdated'), h('span', {class: 'grow'}), c.url && lien(c.url, 'View the comment')),
    c.hunk && diff(c.hunk, {fin: 10, cible: true}),
    h('div', {class: 'saisie'}, alert, area, actions));
}

const versTexte = p => agir('versTexte', {...p, final: S.d.review.final}, 'Moved to the final text.');

function vueCommentaires() {
  const {review, pr} = S.d;
  const non = c => !c.reponse && !R.lire(c.body).blocking;
  const nonIds = review.comments.filter(c => non(c) && !(c.id in review.edits)).map(c => c.id);
  const nonIdx = review.brouillons.filter(c => non(c) && !(`b${c.idx}` in review.edits)).map(c => c.idx);
  const total = nonIds.length + nonIdx.length;
  const aValider = review.comments.filter(c => !c.valide && !non(c)).length;
  const open = pr.state === 'OPEN';
  return h('div', {class: 'lecture'},
    !open && h('div', {class: 'note'}, `This PR is ${pr.state === 'MERGED' ? 'merged' : 'closed'}: a review can no longer be sent from here.`),
    total > 1 && h('div', {class: 'note alerte row'}, h('span', {class: 'grow'}, `${total} comments are not blocking.`), confirmer('Move all to the final text', `Move the ${total} comments`, () => versTexte({ids: nonIds, brouillons: nonIdx}), {style: 'werk-btn-sm', 'data-action': 'tout-passer'})),
    review.comments.length > 0 && [h('div', {class: 'row'}, h('h3', {class: 'section grow'}, 'In your pending review'), aValider > 1 && !modifie() && bouton('Mark all as ready', () => agir('toutValider', {}, 'Comments marked as ready.'), {style: 'werk-btn-sm'}), lien(review.pending?.url, 'View on GitHub')), review.comments.map(c => carteCommentaire(c, 'attente'))],
    review.brouillons.length > 0 && [h('h3', {class: 'section'}, 'Prepared by adorno, not on GitHub yet'), review.brouillons.map(c => carteCommentaire(c, 'brouillon'))],
    !review.comments.length && !review.brouillons.length && h('div', {class: 'werk-empty'}, 'No comments to send on this PR.'),
    open && vueFinale(),
    review.envoyees.length > 0 && [h('h3', {class: 'section', style: 'margin-top:16px'}, 'Already sent'), h('p', {class: 'muted'}, 'If you edit or delete a comment here, the author sees it right away.'),
      review.envoyees.map(v => [h('div', {class: 'row'}, badge(...(ETATS[v.state] ?? [v.state])), h('span', {class: 'muted'}, quand(v.at)), lien(v.url, 'View the review')), v.body && h('div', {class: 'note texte'}, v.body), v.comments.map(c => carteCommentaire(c, 'envoye'))])]);
}

function vueFinale() {
  const {review, pr} = S.d;
  const stop = h('div');
  const send = bouton('Send the review', apercu, {style: 'werk-btn-primary', 'data-action': 'envoyer'});
  const save = bouton('Update the text', () => agir('texte', {final: review.final}, review.pending && review.final.trim() ? 'Text updated in your pending review.' : 'Text saved in Werk.'));
  const check = () => {
    const list = R.obstacles({comments: review.comments, decision: review.decision, final: review.final, mienne: pr.mienne, etat: pr.state});
    if (modifie()) list.push('An edited comment is not on GitHub yet.');
    stop.replaceChildren(...(list.length ? [h('div', {class: 'note'}, h('b', null, 'Before sending'), h('ul', {style: 'margin:4px 0 0;padding-left:18px'}, list.map(t => h('li', null, t))))] : []));
    send.disabled = S.occupe || list.length > 0;
    save.disabled = S.occupe || review.final === review.origine;
  };
  verifier = check;
  const area = h('textarea', {class: 'werk-textarea', id: 'final', disabled: S.occupe, oninput: e => ((review.final = e.target.value), plusTard(), check())});
  area.value = review.final;
  check();
  return h('section', {class: 'final'},
    h('label', {class: 'section', for: 'final'}, 'Final text'), area,
    review.brouillons.length > 0 && h('p', {class: 'muted'}, 'Drafts you have not added will not go out with the review.'),
    h('fieldset', {class: 'choix'}, h('legend', {class: 'section', style: 'margin-bottom:8px'}, 'Decision'), Object.entries(DECISIONS).map(([k, n]) => h('label', null, h('input', {type: 'radio', name: 'decision', value: k, checked: review.decision === k, disabled: S.occupe || (pr.mienne && k !== 'COMMENT'), onchange: () => ((review.decision = k), plusTard(), check())}), n))),
    stop, h('div', {class: 'row'}, send, save));
}
let verifier = () => {};
document.addEventListener('input', e => e.target.matches('.carte textarea') && verifier());

function apercu() {
  const {review, pr} = S.d;
  const back = document.activeElement;
  const close = () => {
    veil.remove();
    back?.focus();
  };
  const go = bouton('Send', async () => {
    close();
    const r = await agir('envoyer', {final: review.final, decision: review.decision, head: pr.headRefOid, attendu: review.comments.map(c => ({id: c.id, body: c.body}))}, 'Review sent.');
    if (r?.envoyee) {
      S.prs = S.prs.filter(p => cle(p) !== cle(pr));
      dessinerPrs();
      if (S.cle === cle(pr)) void ouvrir(pr);
    }
  }, {style: 'werk-btn-primary'});
  const veil = h('div', {class: 'werk-modal-backdrop', onclick: e => e.target === veil && close(), onkeydown: e => {
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') {
      const all = [...veil.querySelectorAll('button')];
      const next = all[(all.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + all.length) % all.length];
      e.preventDefault();
      next.focus();
    }
  }}, h('div', {class: 'werk-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'titre-envoi', style: 'display:grid;gap:12px'},
    h('h2', {id: 'titre-envoi', class: 'section'}, `Send the review of #${pr.number}?`),
    h('p', null, `Decision: ${DECISIONS[review.decision]}. ${review.comments.length ? s(review.comments.length, 'comment') : 'No comments'}. ${pr.author?.login ?? 'The author'} will be notified.`),
    h('div', {class: 'note texte'}, review.final.trim() || 'No final text.'),
    h('div', {class: 'row', style: 'justify-content:flex-end'}, bouton('Cancel', close), go)));
  document.body.append(veil);
  go.focus();
}

// --- Start ------------------------------------------------------------------------------------------------------------------

mod.onEvent((event, data) => {
  if (event === 'analyse' && data?.key === S.cle && S.d) void analyser(false);
  if (event === 'gens') void chargerGens({cache: true});
});
window.addEventListener('pagehide', () => void sauver());
$('detail').append(h('div', {class: 'werk-empty', style: 'height:60vh'}, 'Pick a review from the list.'));
dessinerListe();
void chargerGens({});
rpc('liste', {cache: true}).then(({prs, vue}) => {
  S.prs = prs;
  if (vue.filtre in FILTRES) S.filtre = vue.filtre;
  if (vue.groupe in GROUPES) S.groupe = vue.groupe;
  S.replies = new Set(vue.replies);
  S.choix = vue.choix ?? [];
  S.deux = !!vue.deux;
  dessinerListe();
}).catch(() => {}).then(charger);

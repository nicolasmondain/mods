/* global LUCIDE, Regles, mermaid */
const mod = window.n8nWerkMod;
const R = Regles;
const $ = id => document.getElementById(id);
const STATUTS = {encours: 'Draft to send', demandee: 'To review'};
const FILTRES = {tout: 'All', ...STATUTS, sortie: 'Removed'};
const GROUPES = {statut: 'By status', depot: 'By repo'};
const DECISIONS = {COMMENT: 'Comment', APPROVE: 'Approve', REQUEST_CHANGES: 'Request changes'};
const ETATS = {APPROVED: ['Approved', 'good'], CHANGES_REQUESTED: ['Changes requested', 'bad'], COMMENTED: ['Commented', ''], DISMISSED: ['Dismissed', ''], PENDING: ['Pending', 'warn']};

const S = {prs: [], moi: '', groupe: 'statut', filtre: 'tout', replies: new Set(), choix: [], gens: {personnes: [], equipes: [], erreurs: [], lecture: true}, bots: null, cherche: '', chargement: false, erreur: '', cle: null, d: null, onglet: 'commentaires', vue: 'conversation', fichiers: null, deux: false, checksPlies: false, constats: false, fenetre: false, retour: '', edition: new Set(), occupe: false};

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
/** An icon: from the kit Werk gives to mods, else from vendor/lucide.js for the five it lacks. */
function icone(name, size = 14, cls = '') {
  const el = h('span', {class: `ic ${cls}`, 'aria-hidden': 'true'});
  el.innerHTML = Object.hasOwn(LUCIDE, name) ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LUCIDE[name]}</svg>` : mod.icon(name, {size});
  return el;
}
const lienIcone = (url, nom = 'Open on GitHub') => /^https:\/\//.test(url ?? '') && h('a', {class: 'icone', href: url, title: nom, 'aria-label': nom}, h('werk-icon', {name: 'external-link', size: '14'}));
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

/** A button that asks for a second click. `text`: its text, or its icon. */
function confirmer(text, sure, action, props = {}) {
  let armed = 0;
  const armer = on => {
    b.classList.toggle('arme', on);
    b.replaceChildren(on ? sure : text);
    if (props['aria-label']) b.setAttribute('aria-label', on ? sure : props['aria-label']);
  };
  const b = bouton(text, e => {
    if (e.detail > 1) return; // the second click of a double click is not an answer
    if (armed) {
      clearTimeout(armed);
      return action();
    }
    armer(true);
    armed = setTimeout(() => {
      armed = 0;
      armer(false);
    }, 4000);
  }, props);
  return b;
}

/** Gives the focus to the element with this `data-cle`. False if there is none, or if it is disabled. */
function viser(box, key) {
  const el = key ? [...box.querySelectorAll('[data-cle]')].find(e => e.dataset.cle === key) : null;
  el?.focus({preventScroll: true});
  return !!el && el === document.activeElement;
}

/** Redraws a box, and gives the focus back to the element with the same `data-cle`. */
function redessiner(box, ...kids) {
  const key = box.contains(document.activeElement) && document.activeElement.dataset.cle;
  box.replaceChildren(...kids);
  viser(box, key);
}

let fade;
/** Puts a text in the live region of the page, said to a screen reader alone: no toast. A toast still on screen goes, its timer with it. */
function annoncer(text) {
  clearTimeout(fade);
  const el = $('annonce');
  el.className = '';
  el.textContent = text;
}

/** The same, shown as a toast for a few seconds. */
function dire(text, bad) {
  annoncer(text);
  const el = $('annonce');
  el.className = `vu${bad ? ' erreur' : ''}`;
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
const avatar = who => (who?.avatarUrl ? image(h('img', {class: 'avatar', alt: ''}), who.avatarUrl) : h('span', {class: 'avatar', 'aria-hidden': 'true'}, nom(who)[0].toUpperCase()));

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
/** A Mermaid diagram. Its code shows until it is drawn, and stays if it cannot be. Once drawn, only a screen reader finds it. */
function schema(code) {
  const theme = document.documentElement.dataset.colorMode === 'dark' ? 'dark' : 'default';
  const key = `${theme} ${code}`;
  if (!schemas.has(key)) schemas.set(key, dessin(code, theme));
  const box = h('div', {class: 'schema'}, h('pre', null, code));
  schemas.get(key).then(image => box.replaceChildren(h('img', {...image, alt: 'Diagram, followed by its code'}), h('span', {class: 'lu'}, code)), () => {});
  return box;
}
new MutationObserver(() => document.querySelectorAll('.schema').forEach(e => e.replaceWith(schema(e.textContent)))).observe(document.documentElement, {attributeFilter: ['data-color-mode']});

/** The HTML rendered by GitHub, filtered again: it comes from text written by others, and this page can write to GitHub. */
function md(html) {
  const doc = new DOMParser().parseFromString(html ?? '', 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,form,link,meta,base,button,template,animate,set').forEach(e => e.remove());
  for (const v of doc.querySelectorAll('video')) {
    const a = doc.createElement('a');
    a.href = v.getAttribute('src') ?? v.querySelector('source')?.getAttribute('src') ?? '';
    a.textContent = 'Watch the video';
    v.replaceWith(a);
  }
  for (const e of doc.querySelectorAll('section[data-type="mermaid"]')) e.replaceWith(schema(e.querySelector('pre')?.textContent ?? ''));
  const pics = [];
  for (const e of doc.body.querySelectorAll('*')) {
    for (const a of [...e.attributes]) if (/^on|^style$|^id$|^srcset$|^formaction$|^xlink:href$/i.test(a.name)) e.removeAttribute(a.name);
    if (e.tagName === 'A') {
      const url = e.getAttribute('href') ?? '';
      if (url.startsWith('/')) e.setAttribute('href', `https://github.com${url}`);
      else if (!url.startsWith('https://')) e.removeAttribute('href');
    } else if (e.tagName === 'IMG') {
      pics.push([e, e.getAttribute('src') ?? '']);
      e.removeAttribute('src');
    } else if (e.tagName === 'INPUT') e.setAttribute('disabled', '');
    else for (const name of ['src', 'href']) e.removeAttribute(name); // the link of an SVG or of an image map: its address is not checked above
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

/** The strip that follows a pull of the list, above its first group. Its height is the pull; it turns only while it shows. */
const bandeau = h('div', {class: 'tire', 'aria-hidden': 'true'}, icone('loader-circle', 16));

/** How my review was requested. A tooltip is not in the name of the row: a screen reader gets its text apart. */
const badgesOrigine = o => o && [
  o.direct && badge(o.direct, R.TONS.origine),
  o.equipe && badge([h('span', {title: o.infobulle || null}, o.equipe), o.infobulle && h('span', {class: 'lu'}, ` (${o.infobulle})`)], R.TONS.origine),
];

function carte(p) {
  return h('button', {type: 'button', class: 'pr', 'data-cle': cle(p), 'aria-current': String(S.cle === cle(p)), onclick: () => ouvrir(p)},
    h('b', null, p.title),
    h('small', null, `${S.groupe === 'depot' ? '' : `${p.repo.split('/')[1]} `}#${p.number}`, h('span', null, p.author), h('span', null, quand(p.updatedAt))),
    h('small', null,
      S.groupe === 'depot' && badge(STATUTS[p.status], R.TONS.statut(p.status)),
      badgesOrigine(R.origine(p.demande, S.gens, S.moi)),
      p.comments > 0 && badge(s(p.comments, 'comment'), R.TONS.commentaires),
      p.analysee && badge(p.analyseAJour ? 'Analyzed' : 'Outdated analysis', R.TONS.analyse(p.analyseAJour)),
      h('span', {class: 'plus'}, `+${p.additions}`), h('span', {class: 'moins'}, `−${p.deletions}`)));
}

const garderVue = () => rpc('vue', {filtre: S.filtre, groupe: S.groupe, replies: [...S.replies], choix: S.choix, deux: S.deux}).catch(() => {});

/** A collapsible group. A search opens every group, without changing the ones the user collapsed. */
function groupe(name, list) {
  return h('details', {class: 'groupe', open: !!S.cherche || !S.replies.has(name), ontoggle: e => {
    if (S.cherche || e.target.open !== S.replies.has(name)) return;
    if (e.target.open) S.replies.delete(name);
    else S.replies.add(name);
    garderVue();
  }}, h('summary', {class: 'pli', 'data-cle': name}, icone('chevron-right', 12), h('span', null, name), h('span', null, String(list.length))), list.map(carte));
}

function dessinerPrs() {
  const words = S.cherche.toLowerCase().split(/\s+/).filter(Boolean);
  const authors = R.auteurs(S.choix, S.gens);
  const side = S.prs.filter(p => p.sortie === (S.filtre === 'sortie')); // the removed PRs only show under Removed
  const kept = side.filter(p => (!(S.filtre in STATUTS) || p.status === S.filtre) && (!authors || authors.has(p.author)) && words.every(w => `${p.title} ${p.repo} #${p.number} ${p.author}`.toLowerCase().includes(w)));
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
    bandeau,
    ...(S.erreur ? [h('div', {class: 'note erreur'}, S.erreur)] : []),
    ...[...groups].filter(([, l]) => l.length).map(([name, l]) => groupe(name, l)),
    ...(kept.length ? [] : [h('div', {class: 'werk-empty'}, S.chargement ? 'Loading from GitHub…' : side.length ? 'No matching reviews.' : 'No reviews for now.')]),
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
  dessinerPrs();
  if (S.d) $('origine').replaceWith(ligneOrigine()); // alone: a text being typed in the header stays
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
    const all = R.suggestions(S.gens, S.prs.filter(p => !p.sortie), S.choix, input.value);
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

let suivreBot = () => {};

/** The bot that analyzes the PRs. The mod stores its id alone; the names are read again at each opening. */
function champBot() {
  const liste = h('select', {class: 'werk-select', 'aria-label': 'Bot that analyzes the PRs', 'data-choix': 'bot', onchange: e => void choisirBot(e.target.value)}, h('option', {value: ''}, 'No bot'));
  const note = h('p', {class: 'muted'});
  const box = h('div', {class: 'bot'}, liste, note);
  suivreBot = () => {
    if (!S.bots) return;
    const {bots, choisi} = S.bots;
    liste.replaceChildren(h('option', {value: ''}, 'No bot'), ...bots.map(b => h('option', {value: b.id}, b.name)));
    liste.value = choisi ?? '';
    note.textContent = bots.length ? 'No bot assigned: analyses are off. Pick the bot that prepares them.' : 'No bot in n8n Werk yet. Create one in Bots, then pick it here.';
    note.hidden = !!choisi;
  };
  suivreBot();
  return box;
}

let choixBot = 0; // two quick picks: the answers can come back in any order, the last one counts

/** Picks the bot of the analyses. Only the Analysis tab asks for one: it is read again, since the bot decides its Analyze button. */
async function choisirBot(id) {
  const n = ++choixBot;
  try {
    const bots = await rpc('bots', {id});
    if (n !== choixBot) return; // a later pick is the one that counts
    S.bots = bots;
  } catch (e) {
    if (n === choixBot) dire(e.message, true);
  }
  if (n !== choixBot) return;
  suivreBot(); // puts the dropdown back on what the mod holds
  if (S.d) await analyser(false); // the Analysis tab reads the bot the page now has
}

function dessinerListe() {
  const choix = (key, items, label) => h('select', {class: 'werk-select', 'aria-label': label, 'data-choix': key, onchange: e => {
    S[key] = e.target.value;
    garderVue();
    dessinerPrs();
  }}, Object.entries(items).map(([k, n]) => h('option', {value: k, selected: S[key] === k}, n)));
  const prs = h('div', {class: 'prs'});
  $('liste').replaceChildren(
    h('div', {class: 'outils'},
      h('h1', {class: 'grow'}, 'Automatic reviews'),
      h('input', {class: 'werk-input', type: 'search', placeholder: 'Title, repo, author, number', 'aria-label': 'Search for a PR', value: S.cherche, oninput: e => ((S.cherche = e.target.value), dessinerPrs())}),
      champBot(),
      h('div', {class: 'filtres'}, choix('filtre', FILTRES, 'Filter by status'), choix('groupe', GROUPES, 'Group by')),
      champGens()),
    prs);
  tirer(prs);
  dessinerPrs();
}

/** Only redraws the PRs: text being typed or an open dropdown survives a refresh. A read already running is the one that answers. */
const charger = R.seul(async () => {
  S.erreur = '';
  S.chargement = true;
  dessinerPrs();
  try {
    ({prs: S.prs, moi: S.moi} = await rpc('liste'));
  } catch (e) {
    S.erreur = e.message;
  }
  S.chargement = false;
  dessinerPrs();
});

/** Reads the list from GitHub again, and the squads and people. One refresh at a time: a pull while it runs waits for it. */
const rafraichir = R.seul(() => Promise.all([chargerGens({relire: true}), charger()]));

/** Pulling the list down from its top refreshes it: a pointer drag, or a trackpad that scrolls past the top. */
function tirer(box) {
  const REPOS = 24; // px of strip while the refresh runs
  let depart = null, tire = 0, antiClic = false, minuteur = 0, roue = null; // tire: px of pull
  const poser = px => {
    tire = px;
    const occupe = !!rafraichir.enCours();
    bandeau.style.height = `${occupe ? REPOS : R.tirage(px)}px`;
    bandeau.firstChild.classList.toggle('tourne', occupe || R.relache(px)); // it turns once a release would refresh
  };
  const relacher = () => {
    clearTimeout(minuteur);
    depart = null;
    roue = null;
    if (!R.relache(tire)) return poser(0);
    void rafraichir().finally(() => poser(0)); // the strip settles to its resting height while the refresh runs
    poser(tire);
  };
  box.addEventListener('pointerdown', e => {
    antiClic = false;
    if (e.button !== 0 || box.scrollTop > 0 || rafraichir.enCours()) return;
    depart = {x: e.clientX, y: e.clientY};
  });
  box.addEventListener('pointermove', e => {
    if (depart === null) return;
    if (!e.buttons) return relacher(); // the release was lost: the gesture ends here
    if (!antiClic) {
      if (!R.glisse(e.clientX - depart.x, e.clientY - depart.y)) return; // not a drag yet: the click still opens the row
      antiClic = true;
      box.setPointerCapture(e.pointerId); // the release reaches the box wherever the pointer goes, and the listeners die with it
    }
    if (e.clientY > depart.y && box.scrollTop === 0) poser(e.clientY - depart.y); // the list follows the pointer
  });
  box.addEventListener('pointerup', () => depart !== null && relacher());
  box.addEventListener('pointercancel', () => depart !== null && relacher());
  box.addEventListener('wheel', e => {
    roue = R.roue(roue, box.scrollTop, e.deltaY); // a stream that started below the top never pulls, whatever its momentum
    clearTimeout(minuteur);
    minuteur = setTimeout(relacher, 200); // 200 ms of quiet end the stream, whether it pulled or not
    if (!roue || rafraichir.enCours()) return;
    poser(R.molette(tire, -e.deltaY));
  }, {passive: true});
  box.addEventListener('click', e => { // a drag on a row is not a click on it
    if (!antiClic || !e.detail) return; // a keyboard activation (detail 0) is never the end of a drag
    antiClic = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);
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
  S.fenetre = false;
  S.edition.clear();
  S.constats = false;
  dessinerPrs();
  $('detail').replaceChildren(h('div', {class: 'corps'}, h('div', {class: 'werk-empty', style: 'height:60vh', 'aria-hidden': 'true'}, icone('loader-circle', 24, 'tourne'))));
  annoncer(`Loading ${key}…`); // the spinner is for the eye: the live region of the page says it, once it is there
  try {
    const r = await rpc('pr', {repo: p.repo, number: p.number});
    if (S.cle !== key) return;
    S.d = r;
    if (!r.review.pending && !r.review.brouillons.length && !r.review.envoyees.length && !r.review.final && S.onglet === 'commentaires') S.onglet = 'pr';
    dessiner();
    annoncer(''); // the spinner is gone, and its status with it
    $('detail').scrollTop = 0;
    if (document.activeElement === document.body) $('detail').querySelector('h2').focus(); // what had the focus is gone
  } catch (e) {
    if (S.cle !== key) return;
    $('detail').replaceChildren(h('div', {class: 'corps'}, h('div', {class: 'note erreur'}, e.message), h('p', {style: 'margin-top:12px'}, bouton('Retry', () => ouvrir(p), {disabled: false}))));
    annoncer('');
  }
}

/** Opens the thread of this PR, made on the first click. Its agent already knows the PR and its analyses. */
async function discuter() {
  if (S.discute) return;
  const key = S.cle;
  const ou = cible(); // another PR can open while the drafts are saved
  S.discute = true;
  dessiner(true);
  try {
    await sauver();
    await rpc('discuter', ou);
    if (S.cle === key && S.d) S.d.fil = true;
  } catch (e) {
    dire(e.message, true);
  }
  S.discute = false;
  if (S.d) dessiner(true);
}

const ETAT = {DRAFT: ['git-pull-request-draft', 'Draft', ''], OPEN: ['git-pull-request', 'Open', 'ouverte'], MERGED: ['git-merge', 'Merged', 'mergee'], CLOSED: ['git-pull-request-closed', 'Closed', 'fermee']};
const AVIS = {APPROVED: ['Approved', 'plus'], CHANGES_REQUESTED: ['Changes', 'moins'], REVIEW_REQUIRED: ['Pending', 'doux']};
const checksDe = pr => pr.tip.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
const compte = n => n > 0 && h('span', null, String(n));

/** Checks, review and threads at a glance, as in the PR tab of Source Control. */
function bande(pr) {
  // shortcut: counts the 60 threads and 100 checks that the host reads, page them if a PR goes past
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

/** Shows a tab. The tabs stay where they are on screen. */
function aller(k) {
  const box = $('detail');
  const y = box.scrollTop;
  S.onglet = k;
  dessiner();
  box.scrollTop = Math.min(y, box.querySelector('.entete').offsetHeight);
}

/** The tabs. They stay on screen, wherever the reader is. */
function barreOnglets() {
  const {review} = S.d;
  const tabs = {pr: ['PR'], analyse: ['Analysis'], commentaires: ['Comments', review.comments.length + review.brouillons.length]};
  const fleches = e => {
    const step = {ArrowRight: 1, ArrowLeft: -1}[e.key];
    if (!step) return;
    const keys = Object.keys(tabs);
    aller(keys[(keys.indexOf(S.onglet) + step + keys.length) % keys.length]);
    document.querySelector('.onglet[aria-selected=true]').focus();
  };
  return h('div', {class: 'onglets'},
    h('div', {role: 'tablist', 'aria-label': 'Pull request', onkeydown: fleches}, Object.entries(tabs).map(([k, [name, n]]) => h('button', {type: 'button', class: 'onglet', role: 'tab', id: `onglet-${k}`, 'data-onglet': k, 'data-cle': `onglet-${k}`, tabindex: S.onglet === k ? '0' : '-1', 'aria-selected': String(S.onglet === k), onclick: () => aller(k)}, name, compte(n)))));
}

/** How my review was requested, in full. Hidden without a request: the squads can still change it. */
function ligneOrigine() {
  const o = R.origine(S.d.pr.demande, S.gens, S.d.moi);
  return h('p', {id: 'origine', class: o && 'ref', hidden: !o}, o?.phrase);
}

/** Takes the open PR out of the list, or puts it back. Only the mod remembers it: nothing goes to GitHub. */
async function sortir(sortie) {
  const key = S.cle;
  try {
    await rpc('sortir', {...cible(), sortie});
  } catch (e) {
    return dire(e.message, true);
  }
  for (const p of S.prs) if (cle(p) === key) p.sortie = sortie;
  dessinerPrs();
  if (S.cle === key && S.d) { // another PR may be open by now
    S.d.sortie = sortie;
    dessiner(true);
  }
  dire(sortie ? 'Removed from the list. Find it under Removed.' : 'Put back in the list.');
}

/** Draws the PR. `garde`: its body stays as it is, and so does the place of the reader. */
function dessiner(garde = false) {
  const {pr, sortie} = S.d;
  const [glyph, etat, ton] = ETAT[pr.isDraft ? 'DRAFT' : pr.state];
  const box = $('detail');
  const top = box.scrollTop;
  const corps = (garde && box.querySelector('.corps')) || h('div', {class: 'corps', role: 'tabpanel', 'aria-labelledby': `onglet-${S.onglet}`}, {pr: vuePr, analyse: vueAnalyse, commentaires: vueCommentaires}[S.onglet]());
  redessiner(box,
    h('div', {class: 'entete'},
      h('div', {class: 'row'}, h('span', {class: `etat ${ton}`}, icone(glyph, 11), etat), h('span', {class: 'grow'}),
        pr.state === 'OPEN' && h('div', {class: 'revue', onkeydown: touchesRevue, onfocusout: quitterRevue}, revue()),
        h('button', {type: 'button', class: 'action', title: 'Talk about this PR with an agent that already knows it', 'data-cle': 'discuter', 'aria-disabled': String(!!S.discute), onclick: discuter}, icone('message-square', 11), S.discute ? 'Opening…' : S.d.fil ? 'Continue the thread' : 'Ask an agent'),
        h('a', {class: 'action', href: pr.url, 'data-cle': 'github'}, 'GitHub', icone('external-link', 11)),
        // The second click of a double click would undo the first.
        h('button', {type: 'button', class: 'action', 'data-cle': 'sortir', onclick: e => e.detail < 2 && sortir(!sortie)}, sortie ? 'Put back in list' : 'Remove from list'),
        h('button', {type: 'button', class: 'action', title: 'Reload', 'aria-label': 'Reload', 'data-cle': 'recharger', disabled: S.occupe, onclick: () => ouvrir(cible())}, icone('refresh-cw', 12))),
      h('h2', {tabindex: '-1'}, pr.title),
      h('p', {class: 'ref'}, h('code', null, `#${pr.number}`), h('code', null, pr.headRefName), 'into', h('code', null, pr.baseRefName), `· ${pr.repo} · ${pr.author?.login ?? 'ghost'}`),
      ligneOrigine(),
      bande(pr),
      pr.mergeable === 'CONFLICTING' && h('div', {class: 'note erreur row'}, icone('alert-circle', 14), h('span', {class: 'grow'}, `This branch has conflicts with ${pr.baseRefName}. Resolve them before merging.`))),
    barreOnglets(), corps);
  box.scrollTop = top;
  battre();
}

// --- PR tab, like on GitHub -----------------------------------------------------------------------------------------

const nom = who => who?.login ?? 'ghost';

/** A message, as in Werk's PR tab: who wrote it and when, a link to it, then its text. `quoi`: what the link opens. `html` null: no text to show. */
const bulle = (m, at, html, quoi, ...more) => h('article', {class: 'bulle'},
  h('header', null, avatar(m.author), h('b', null, nom(m.author)), h('span', null, quand(at)), more, h('span', {class: 'grow'}), lienIcone(m.url, quoi && `Open the ${quoi} of ${nom(m.author)} on GitHub`)),
  html !== null && md(html));

/** A thread, as in Werk's PR tab. A resolved one starts folded. `extrait`: with the code it is about, when that code is not already above it. */
function fil(t, extrait = true) {
  const notes = t.comments.nodes;
  if (!notes.length) return h('div');
  return h('details', {class: 'echange', open: !t.isResolved},
    h('summary', {class: 'pli', 'data-cle': `fil:${notes[0].url}`}, icone('chevron-right', 12), extrait ? chemin(t.path, t.line) : h('b', null, `Line ${t.line}`), h('span', {class: 'grow'}),
      t.isOutdated && h('span', {class: 'pastille'}, 'Outdated'), t.isResolved && h('span', {class: 'resolu'}, icone('check', 11), 'Resolved')),
    extrait && notes[0].diffHunk && diff(notes[0].diffHunk, {fin: 6}),
    notes.map(c => bulle(c, c.createdAt, c.bodyHTML, 'comment', c.state === 'PENDING' && badge('Pending', 'warn'))));
}

/** The headers of the files stick under the toolbar, which is taller when it wraps. */
const mesure = new ResizeObserver(([e]) => $('detail').style.setProperty('--barre', `${Math.floor(e.target.getBoundingClientRect().height)}px`));

function vuePr() {
  const {pr} = S.d;
  const checks = checksDe(pr);
  const vues = {conversation: ['Conversation'], commits: ['Commits', pr.commits.totalCount], checks: ['Checks', checks.length], fichiers: ['Files', pr.changedFiles]};
  const outils = h('div', {class: 'outils-vue'}); // filled by the files
  const barre = h('div', {class: 'barre'},
    h('div', {class: 'werk-tabs', role: 'group', 'aria-label': 'Show'}, Object.entries(vues).map(([k, [name, n]]) => h('button', {type: 'button', class: `werk-tab${S.vue === k ? ' active' : ''}`, 'data-vue': k, 'data-cle': `vue-${k}`, 'aria-pressed': String(S.vue === k), onclick: () => ((S.vue = k), aller('pr'))}, name, compte(n)))),
    h('span', {class: 'grow'}), outils);
  mesure.disconnect();
  mesure.observe(barre);
  return h('div', null, barre, {conversation: () => conversation(pr), commits: () => commits(pr), checks: () => controles(checks), fichiers: () => fichiers(pr, outils)}[S.vue]());
}

function conversation(pr) {
  const events = [
    ...pr.comments.nodes.map(c => [c.createdAt, () => bulle(c, c.createdAt, c.bodyHTML, 'comment')]),
    ...pr.reviews.nodes.filter(r => r.state !== 'PENDING' && (r.bodyHTML || r.state !== 'COMMENTED')).map(r => [r.submittedAt, () => bulle(r, r.submittedAt, r.bodyHTML || null, 'review', badge(...ETATS[r.state]))]),
    ...pr.reviewThreads.nodes.filter(t => t.comments.nodes.length).map(t => [t.comments.nodes[0].createdAt, () => fil(t)]),
  ].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const info = (title, kids, none) => h('section', null, h('h3', null, title), kids.length ? kids : h('span', {class: 'doux'}, none));
  const merge = {CONFLICTING: ['Conflicts', 'bad'], MERGEABLE: ['No conflicts', 'good']}[pr.mergeable];
  return h('div', {class: 'gh'},
    h('div', {class: 'fil'}, bulle(pr, pr.createdAt, pr.bodyHTML), events.map(([, make]) => make())),
    h('div', {class: 'cote'},
      info('Reviewers', pr.latestReviews.nodes.map(r => h('div', {class: 'row'}, nom(r.author), badge(...ETATS[r.state]))), 'No reviews submitted'),
      info('Merge', merge ? [badge(...merge)] : [], 'Unknown'),
      info('Labels', pr.labels.nodes.length ? [h('div', {class: 'row'}, pr.labels.nodes.map(l => badge(l.name)))] : [], 'None')));
}

/** The commits on a line, the latest first, as in Werk's Source Control. */
const commits = pr => h('ol', {class: 'commits'}, [...pr.commits.nodes].reverse().map(({commit: c}, i) => h('li', null, h('div', {class: 'commit'},
  h('p', null, c.messageHeadline),
  h('div', {class: 'meta'}, lien(c.url, c.abbreviatedOid), '·', h('span', {class: 'auteur'}, c.author?.user?.login ?? c.author?.name ?? 'ghost'), '·', h('span', null, quand(c.committedDate)), i === 0 && h('span', {class: 'tete'}, 'HEAD'))))));

const RESULTATS = {fail: ['circle-x', 'echoue', 'Failed'], pending: ['loader-circle', 'court tourne', 'In progress'], pass: ['circle-check', 'passe', 'Passed'], skipping: ['circle-dashed', 'muted', 'Ignored']};

/** The checks of the latest commit, the failed ones first, under a summary that folds them. */
function controles(checks) {
  if (!checks.length) return h('div', {class: 'werk-empty'}, 'No checks on the latest commit.');
  const rate = c => R.resultat(c) === 'fail';
  const list = h('ul', null, [...checks].sort((a, b) => rate(b) - rate(a)).map(c => {
    const [glyph, ton, mot] = RESULTATS[R.resultat(c)];
    const flow = c.checkSuite?.workflowRun?.workflow?.name;
    const name = `${flow ? `${flow} / ` : ''}${c.name ?? c.context}`;
    return h('li', null, h('span', {title: mot}, icone(glyph, 14, ton), h('span', {class: 'lu'}, `${mot}: `)), h('span', {class: 'grow', title: name}, name), h('span', {class: 'duree'}, R.duree(c)), lienIcone(c.detailsUrl ?? c.targetUrl, `Details of ${name}`));
  }));
  const sum = R.resume(checks);
  if (!sum) return h('div', {class: 'controles'}, list);
  return h('details', {class: 'controles', open: !S.checksPlies, ontoggle: e => (S.checksPlies = !e.target.open)}, h('summary', {class: 'pli', 'data-cle': 'checks'}, icone('chevron-right', 12), sum), list);
}

/** How many files are marked as viewed, as a ring that fills. */
function anneau(n, total) {
  const tour = 2 * Math.PI * 6.5;
  const el = h('span', {class: 'anneau', 'aria-hidden': 'true'});
  el.innerHTML = `<svg width="16" height="16"><circle cx="8" cy="8" r="6.5"/>${n ? `<circle cx="8" cy="8" r="6.5" stroke-dasharray="${tour}" stroke-dashoffset="${tour * (1 - n / total)}"/>` : ''}</svg>`;
  return el;
}

/** The name of a file first, then its folder, which gives way when space runs out. */
function chemin(path, line) {
  const i = path.lastIndexOf('/');
  return h('span', {class: 'chemin', title: path}, h('b', null, `${path.slice(i + 1)}${line ? `:${line}` : ''}`), i > 0 && h('span', null, path.slice(0, i)));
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
  const reste = () => st.liste.length < pr.changedFiles && st.page < 30; // GitHub gives 3,000 files at most
  /** Reads the next page of files, and goes on while a mark is on a file that is not there yet: the ring counts them all. */
  const more = async clic => {
    if (st.encours) return;
    const n = st.liste.length;
    st.encours = true;
    st.erreur = '';
    while (st.encours) {
      st.draw(true); // in the box on screen: the page may have been drawn again since
      try {
        const r = await rpc('fichiers', {...cible(), page: st.page + 1});
        st.liste.push(...r.fichiers);
        st.page++;
      } catch (e) {
        st.erreur = e.message;
      }
      if (S.fichiers !== st) return; // another PR is open
      const lus = new Set(st.liste.map(f => f.path));
      st.encours = !st.erreur && reste() && Object.keys(vus).some(p => !lus.has(p));
    }
    st.draw(true);
    if (clic && document.activeElement === document.body) viser($('detail'), st.erreur ? 'suite' : `plier:${st.liste[n]?.path}`); // the button is gone: on to the first new file, or to the new button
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
      viser(next, cle);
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
      lienIcone(f.lien, `Open ${f.path} on GitHub`))), slot);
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
  /** Draws the files again, or with `suite` only the ones that are not there yet. The file being read stays in place. */
  const draw = suite => {
    const bas = outils.parentElement.getBoundingClientRect().bottom;
    const i = suite ? -1 : [...box.children].findIndex(e => e.getBoundingClientRect().bottom > bas);
    const y = i < 0 ? 0 : Math.max(box.children[i].getBoundingClientRect().top, bas);
    if (suite) box.querySelectorAll(':scope > :not(.fiche)').forEach(e => e.remove());
    else {
      eye.disconnect();
      box.replaceChildren();
    }
    box.append(...st.liste.slice(box.children.length).map(one), ...[
      st.erreur && h('div', {class: 'note erreur', role: 'alert'}, st.erreur),
      st.encours ? h('p', {class: 'muted'}, 'Loading files…') : reste() && bouton(`Load more (${st.liste.length} of ${pr.changedFiles})`, more, {disabled: false, 'data-cle': 'suite'}),
    ].filter(Boolean));
    if (i >= 0) {
      // Drawn now, the ones hidden behind the bars included: drawn later, they would push the reader down
      for (const e of [...box.children].slice(Math.max(0, i - 3), i + 1)) e.querySelector('.code:not([hidden])')?.dispatchEvent(new Event('dessine'));
      $('detail').scrollTop += box.children[i].getBoundingClientRect().top - y;
    }
    compter();
  };
  st.draw = draw;
  if (st.page || st.encours) draw();
  else void more();
  return box;
}

// --- Analysis tab --------------------------------------------------------------------------------------------------------

/** What the wait says for the state it is in: the bot works, its turn ended without an analysis, or the 25 minutes passed. */
function motAttente(attente) {
  const etat = attente?.etat ?? '';
  const nom = attente?.name ?? '';
  return {
    waiting: [`Waiting for ${nom}…`, `Started ${quand(attente?.since)}. The bot works in its own conversation; the analysis appears here when it lands.`],
    answered: [`${nom} answered without writing an analysis for this PR.`, 'It only analyzes the PRs where your review is requested, not already analyzed or holding a pending review, at most 5 per pass.'],
    timeout: [`${nom} has not finished.`, 'Its pass can take twenty minutes or more: the analysis appears here when it lands.'],
  }[etat];
}

async function analyser(lancer) {
  const key = S.cle;
  try {
    const r = await rpc('analyse', {...cible(), lancer, head: S.d.pr.headRefOid});
    if (S.cle !== key || !S.d) return;
    const avant = S.d.analyse;
    S.d.analyse = r.analyse;
    // The live region says what the wait became: the analysis landed, or the wait ended without one.
    const fin = motAttente(r.analyse.attente);
    if (r.analyse.adorno && r.analyse.adorno.at !== avant?.adorno?.at) annoncer(`The analysis of ${key} is ready.`);
    else if (fin && r.analyse.attente.etat !== avant?.attente?.etat) annoncer(fin[0]);
    if (S.onglet === 'analyse') redessiner(document.querySelector('.corps'), vueAnalyse());
    battre();
  } catch (e) {
    dire(e.message, true);
  }
}

let battement = 0; // the time a wait takes, drawn again while the bot works
/** Draws the Analysis tab again every 30 s while a bot is asked, so its elapsed time stays true. */
function battre() {
  clearInterval(battement);
  battement = S.d && S.onglet === 'analyse' && S.d.analyse.attente?.etat === 'waiting'
    ? setInterval(() => S.d && S.onglet === 'analyse' && redessiner(document.querySelector('.corps'), vueAnalyse()), 30_000)
    : 0;
}

/** Opens the conversation of the bot, where its pass runs. */
async function ouvrirFilBot() {
  try {
    await rpc('filBot', {});
  } catch (e) {
    dire(e.message, true);
  }
}

/** The analysis the bot prepared for this PR, and where the ask stands. */
function vueAnalyse() {
  const {adorno, bot, attente} = S.d.analyse;
  const attend = attente?.etat === 'waiting';
  const but = 'The bot runs its review pass in its own conversation and leaves the analysis here.';
  const manque = 'No bot assigned: analyses are off. Pick the bot that prepares them.';
  // Only the three endings say where the ask stands: a new analysis ends the wait without a word.
  const mot = motAttente(attente);
  // Never disabled: the keyboard would lose its place while the bot works.
  const lance = bot && bouton([icone(attend ? 'loader-circle' : adorno ? 'refresh-cw' : 'sparkles', 14, attend ? 'tourne' : ''), attend ? 'Analyzing…' : adorno ? 'Analyze again' : 'Analyze'], () => attend || analyser(true), {style: adorno ? '' : 'werk-btn-primary', disabled: false, 'aria-disabled': String(attend), 'data-action': 'analyser', 'data-cle': 'analyser'});
  const conversation = bouton("Open the bot's conversation", () => void ouvrirFilBot(), {style: 'werk-btn-ghost', disabled: false, 'data-cle': 'fil-bot'});
  if (!adorno) return h('div', {class: 'vide'}, icone('sparkles', 20), h('b', null, mot ? mot[0] : 'No analysis for this PR yet'), h('p', null, mot ? mot[1] : bot ? but : manque), lance, mot && conversation);
  const constat = p => h('li', {class: 'bulle'}, h('div', {class: 'row'}, h('b', null, simple(p.title)), badge(p.blocking ? 'Blocking' : 'Non-blocking', p.blocking ? 'bad' : '')), h('p', null, simple(p.detail)), p.file && lien(p.lien, repere(`${p.file}${p.line ? `:${p.line}` : ''}`)));
  return h('div', {class: 'lecture analyse'},
    h('div', {class: 'bandeau'}, h('div', {class: 'grow'}, mot && h('p', {class: 'neuf'}, mot[0]), mot && h('p', null, mot[1]), !bot && h('p', null, manque)), mot && conversation, lance),
    h('section', {class: 'partie'}, h('h3', null, "Adorno's analysis"), h('p', {class: 'muted'}, `Done ${quand(adorno.at)}${adorno.aJour ? '' : ', on an older commit'}.`),
      h('p', null, h('b', null, 'Context: '), simple(adorno.context)), h('p', null, h('b', null, 'Goal: '), simple(adorno.goal)),
      adorno.points.length > 0 && h('details', {open: S.constats, ontoggle: e => (S.constats = e.target.open)}, h('summary', {class: 'pli', 'data-cle': 'constats'}, icone('chevron-right', 12), s(adorno.points.length, 'finding kept', 'findings kept')), h('ul', {class: 'constats'}, adorno.points.map(constat)))));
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

/** Runs an action on my review, then shows what it became. It stays on the PR of the click, even if another one opens meanwhile. */
async function agir(method, payload, done) {
  if (S.occupe) return null;
  const key = S.cle;
  const ou = cible();
  const place = document.activeElement?.dataset.cle;
  const garde = () => S.onglet !== 'commentaires'; // only this tab shows my review: the others stay as they are
  S.occupe = true;
  S.d.refus = '';
  await sauver();
  if (S.d) dessiner(garde());
  let r = null;
  try {
    r = await rpc(method, {...ou, ...payload});
    if (S.cle === key && S.d) {
      S.d.review = r.review;
      if (r.envoyee) S.fenetre = false;
    }
    dire(done);
  } catch (e) {
    if (S.fenetre && S.cle === key && S.d) S.d.refus = e.message; // the window shows it
    else dire(e.message, true);
  }
  S.occupe = false;
  if (S.d) {
    dessiner(garde());
    const id = payload.id ?? payload.brouillon;
    for (const k of [place, S.fenetre && 'final', `modifier:${id}`, `onglet-${S.onglet}`]) if (document.activeElement !== document.body || viser($('detail'), k)) break;
  }
  return r;
}

function etiquette(body) {
  const l = R.lire(body);
  if (!l.label) return badge('No prefix', 'warn');
  return badge(`${l.label} (${l.blocking ? 'blocking' : 'non-blocking'})`, l.blocking ? 'bad' : 'warn');
}

/** The number of a comment: the same on its card and in the "Review changes" window. */
const epingle = n => h('span', {class: 'epingle'}, String(n));
const repere = text => h('span', {class: 'repere', title: text}, text);
const alerte = (text, ...actions) => h('div', {class: 'note alerte'}, icone('alert-triangle', 14), h('div', {class: 'grow'}, text), actions);
const TOUCHE = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl ';
const BLOQUANTS = ['issue', 'todo', 'question', 'suggestion', 'chore'];

/** One of my comments, under its code. `genre`: `attente` (in my pending review), `brouillon` (prepared by adorno, not on GitHub) or `envoye` (already sent). `n`: its number. */
function carteCommentaire(c, genre, n) {
  const {review} = S.d;
  const {id} = c;
  const ou = `${c.path.split('/').pop()}${c.line ? `, line ${c.line}` : ''}`;
  const dessous = h('div', {class: 'dessous'}); // alone to change: the code above it keeps its scroll

  const poser = body => {
    if (body === c.body) delete review.edits[id];
    else review.edits[id] = body;
    plusTard();
  };
  const modifier = body => {
    S.edition.add(id);
    if (body !== undefined) poser(body);
    montrer();
    viser(dessous, `texte:${id}`);
  };
  const annuler = () => {
    S.edition.delete(id);
    poser(c.body);
    montrer();
    viser(dessous, `modifier:${id}`);
  };
  const enregistrer = (body, valider) => {
    S.edition.delete(id);
    void agir('commentaire', {id: c.id, base: c.body, body, valider}, valider ? 'Marked as ready. It will go out with the review.' : genre === 'envoye' ? 'Comment updated on GitHub.' : 'Updated in your pending review.');
  };
  const ajouter = body => {
    S.edition.delete(id);
    void agir('ajouter', {brouillon: c.id, body}, 'Added to your pending review.');
  };
  const supprimer = () => (genre === 'brouillon' ? agir('supprimer', {brouillon: c.id}, 'Draft deleted.') : agir('supprimer', {id: c.id, base: c.body}, genre === 'envoye' ? 'Comment deleted from GitHub.' : 'Comment deleted.'));

  /** A comment that does not block moves to the final text, or becomes blocking. */
  const nonBloquant = (body, dirty) => {
    const {label} = R.lire(body);
    return alerte('Non-blocking comments go in the final text, cut to their first sentence.',
      bouton('Move to the final text', () => versTexte(genre === 'brouillon' ? {brouillons: [c.id]} : {ids: [c.id]}), {style: 'werk-btn-sm', disabled: S.occupe || dirty, title: dirty ? 'Update or undo your edit first' : null}),
      bouton('Make blocking', () => modifier(R.etiqueter(body, BLOQUANTS.includes(label) ? label : 'issue')), {style: 'werk-btn-sm'}));
  };

  const lecture = () => {
    const ok = c.reponse || R.lire(c.body).blocking;
    const [mot, ton] = genre === 'envoye' ? ['Sent', ''] : genre === 'brouillon' ? ['Draft, not on GitHub yet', 'attention'] : c.valide ? ['Ready, goes out with the review', 'bon'] : ['Pending', 'attention'];
    const props = {style: 'werk-btn-primary werk-btn-sm', 'data-cle': `action:${id}`};
    const action = genre === 'brouillon' ? bouton('Add to the review', () => ajouter(c.body), props) : genre === 'attente' && !c.valide && bouton('Mark as ready', () => enregistrer(c.body, true), {...props, 'data-action': 'valider'});
    return [
      h('div', {class: 'propos'}, n && epingle(n),
        h('div', {class: 'grow'}, h('p', {class: 'texte'}, simple(R.visible(c.body, c.reponse))),
          h('div', {class: 'row'}, c.reponse ? badge('Reply') : etiquette(c.body), c.line && repere(`Line ${c.line}`), h('span', {class: `point ${ton}`}, mot), ok && action)),
        h('div', {class: 'ronds'},
          lienIcone(c.url, `Open the comment on ${ou} on GitHub`),
          bouton(icone('pencil', 12), () => modifier(), {style: 'rond', title: 'Edit comment', 'aria-label': `Edit the comment on ${ou}`, 'data-cle': `modifier:${id}`}),
          confirmer(icone('x', 14), genre === 'envoye' ? 'Delete for everyone' : 'Confirm deletion', supprimer, {style: 'rond', title: 'Delete comment', 'aria-label': `Delete the comment on ${ou}`, 'data-cle': `supprimer:${id}`}))),
      !ok && genre !== 'envoye' && nonBloquant(c.body, false),
    ];
  };

  const editeur = () => {
    const tag = h('span');
    const state = h('span', {class: 'indice'});
    const alert = h('div');
    const area = h('textarea', {rows: '2', 'aria-label': `Comment on ${ou}`, 'data-cle': `texte:${id}`, disabled: S.occupe, oninput: () => {
      poser(area.value);
      suivre();
    }, onkeydown: e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') annuler();
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go.click();
    }});
    area.value = review.edits[id] ?? c.body;
    const update = bouton('Update', () => enregistrer(area.value), {style: genre === 'envoye' ? 'werk-btn-primary' : '', 'data-cle': `update:${id}`});
    const go = genre === 'envoye' ? update : bouton('', () => (genre === 'brouillon' ? ajouter(area.value) : enregistrer(area.value, true)), {style: 'werk-btn-primary', 'data-action': genre === 'attente' ? 'valider' : null, 'data-cle': `action:${id}`});
    const suivre = () => {
      const dirty = area.value !== c.body;
      const ok = c.reponse || R.lire(area.value).blocking;
      const off = S.occupe || !area.value.trim();
      tag.replaceChildren(c.reponse ? badge('Reply') : etiquette(area.value));
      state.textContent = dirty ? 'Edited, not on GitHub yet' : `${TOUCHE}↵ to ${{attente: 'mark as ready', brouillon: 'add to the review', envoye: 'update'}[genre]} · Esc to cancel`;
      update.disabled = off || !dirty;
      if (genre === 'envoye') return;
      go.textContent = genre === 'brouillon' ? 'Add to the review' : dirty ? 'Update and mark as ready' : 'Mark as ready';
      go.disabled = off || !ok || (!!c.valide && !dirty);
      alert.replaceChildren(...(ok ? [] : [nonBloquant(area.value, dirty)]));
    };
    suivre();
    return [h('div', {class: 'redaction'}, area, h('div', null, tag, state, h('div', {class: 'boutons'}, bouton('Cancel', annuler, {style: 'werk-btn-ghost'}), genre === 'attente' && update, go))), alert];
  };

  const montrer = () => dessous.replaceChildren(...(S.edition.has(id) || id in review.edits ? editeur() : lecture()).filter(Boolean));
  montrer();
  return h('article', {class: 'carte', 'data-genre': genre, 'data-id': id},
    h('header', null, chemin(c.path), c.outdated && h('span', {class: 'pastille'}, 'Outdated'), h('span', {class: 'grow'}), lienIcone(c.fichier, `Open ${c.path} on GitHub`)),
    c.hunk && diff(c.hunk, {fin: 10, cible: true}), dessous);
}

const versTexte = p => agir('versTexte', {...p, final: S.d.review.final}, 'Moved to the final text.');

/** The final text as it will be posted. It is written in the "Review changes" window. */
const texteFinal = () => h('div', {class: 'final-lu texte'}, S.d.review.final.trim() ? simple(S.d.review.final.trim()) : h('span', {class: 'muted'}, 'No final text yet.'));
const carteFinale = () => h('section', {class: 'carte'},
  h('header', null, h('h3', {class: 'section grow'}, 'Final text'), bouton('Edit', () => fenetre(true), {style: 'werk-btn-sm', disabled: false, 'aria-label': 'Edit the final text', 'data-cle': 'texte'})),
  h('div', {class: 'dessous'}, texteFinal()));

function vueCommentaires() {
  const {review, pr} = S.d;
  const non = c => !c.reponse && !R.lire(c.body).blocking;
  const aPasser = () => [review.comments, review.brouillons].map(l => l.filter(c => non(c) && !(c.id in review.edits)).map(c => c.id));
  const total = aPasser().flat().length;
  const toutPasser = () => {
    const [ids, brouillons] = aPasser(); // read again: a comment edited since the tab was drawn stays, with its words
    if (ids.length + brouillons.length) void versTexte({ids, brouillons});
    else dire('Update or undo your edits first.', true);
  };
  const aValider = review.comments.filter(c => !c.valide && !non(c)).length;
  const open = pr.state === 'OPEN';
  return h('div', {class: 'lecture'},
    !open && h('div', {class: 'note'}, `This PR is ${pr.state === 'MERGED' ? 'merged' : 'closed'}: a review can no longer be sent from here.`),
    total > 1 && alerte(`${total} comments are not blocking.`, confirmer('Move all to the final text', 'Confirm the move', toutPasser, {style: 'werk-btn-sm', 'data-action': 'tout-passer'})),
    review.comments.length > 0 && [h('div', {class: 'row'}, h('h3', {class: 'section grow'}, 'In your pending review'), aValider > 1 && !modifie() && bouton('Mark all as ready', () => agir('toutValider', {}, 'Comments marked as ready.'), {style: 'werk-btn-sm'}), lien(review.pending?.url, 'View on GitHub')), review.comments.map((c, i) => carteCommentaire(c, 'attente', i + 1))],
    review.brouillons.length > 0 && [h('h3', {class: 'section'}, 'Prepared by adorno, not on GitHub yet'), review.brouillons.map((c, i) => carteCommentaire(c, 'brouillon', review.comments.length + i + 1))],
    !review.comments.length && !review.brouillons.length && h('div', {class: 'werk-empty'}, 'No comments to send on this PR.'),
    open && carteFinale(),
    review.envoyees.length > 0 && [h('h3', {class: 'section', style: 'margin-top:16px'}, 'Already sent'), h('p', {class: 'muted'}, 'If you edit or delete a comment here, the author sees it right away.'),
      review.envoyees.map(v => [h('div', {class: 'row'}, badge(...(ETATS[v.state] ?? [v.state])), h('span', {class: 'muted'}, quand(v.at)), lien(v.url, 'View the review')), v.body && h('div', {class: 'note texte'}, v.body), v.comments.map(c => carteCommentaire(c, 'envoye'))])]);
}

// --- The "Review changes" window ------------------------------------------------------------------------------------

const obstacles = () => R.obstacles({...S.d.review, mienne: S.d.pr.mienne, etat: S.d.pr.state});

/** Opens or closes the window. The page is not drawn again, so the reader keeps their place. `focus`: back to what opened it. */
function fenetre(ouverte, focus = true) {
  const box = document.querySelector('.revue');
  if (ouverte) S.retour = document.activeElement?.dataset.cle;
  S.fenetre = ouverte;
  S.d.refus = '';
  box.replaceChildren(...revue());
  if (ouverte) $('final').focus();
  else if (focus && !viser($('detail'), S.retour)) viser(box, 'revue');
}

/** The button, then the window when it is open. */
function revue() {
  const n = S.d.review.comments.length;
  return [
    h('button', {type: 'button', class: 'werk-btn werk-btn-primary principale', 'aria-haspopup': 'dialog', 'aria-expanded': String(S.fenetre), 'data-cle': 'revue', onclick: () => fenetre(!S.fenetre)}, h('span', null, 'Review', h('span', {class: 'large'}, ' changes')), n > 0 && h('span', {class: 'nombre'}, String(n)), icone('chevron-down', 12)),
    S.fenetre && panneau(),
  ].filter(Boolean);
}

function panneau() {
  const {review, pr, refus, envoi} = S.d;
  const n = review.comments.length;
  const files = new Set(review.comments.map(c => c.path)).size;
  const stop = h('div', {role: 'status', id: 'freins'});
  const send = bouton([S.occupe && envoi && icone('loader-circle', 13, 'tourne'), 'Post to GitHub', icone('external-link', 12)], () => envoyer(), {style: 'werk-btn-primary', 'data-action': 'envoyer', 'data-cle': 'envoyer'});
  const save = bouton('Save the text', () => agir('texte', {final: review.final}, review.final.trim() ? 'Text updated in your pending review.' : 'Text saved in Werk.'), {style: 'werk-btn-ghost', title: 'Updates your pending review on GitHub, without sending it', 'data-cle': 'garder'});
  const check = () => {
    const list = obstacles();
    if (stop.textContent !== list.join('')) stop.replaceChildren(...(list.length ? [alerte(h('ul', null, list.map(t => h('li', null, t))))] : [])); // a screen reader only hears what changed
    send.disabled = S.occupe || list.length > 0;
    save.disabled = S.occupe || review.final === review.origine;
  };
  const area = h('textarea', {id: 'final', rows: '2', 'aria-label': 'Final text', placeholder: `Leave a review summary on PR #${pr.number}…`, 'data-cle': 'final', disabled: S.occupe, oninput: e => {
    review.final = e.target.value;
    plusTard();
    check();
    document.querySelector('.final-lu')?.replaceWith(texteFinal());
  }});
  area.value = review.final;
  check();
  const souci = c => (c.id in review.edits ? 'Edited' : !c.reponse && !R.lire(c.body).blocking ? 'Not blocking' : !c.valide && 'Not ready');
  const ligne = (c, i) => h('li', null, h('button', {type: 'button', onclick: () => voirCarte(c.id)}, epingle(i + 1),
    h('span', {class: 'grow'}, h('span', {class: 'extrait'}, simple(R.visible(c.body, c.reponse))),
      h('span', {class: 'row'}, c.reponse ? badge('Reply') : etiquette(c.body), repere(`${c.path.split('/').pop()}${c.line ? ` · Line ${c.line}` : ''}`), souci(c) && h('span', {class: 'souci'}, souci(c))))));
  return h('div', {class: 'fenetre', role: 'dialog', 'aria-label': 'Review changes', 'aria-describedby': 'freins', tabindex: '-1'},
    h('header', null, h('h2', null, 'Review changes', n > 0 && h('span', null, ` · ${n}`)), files > 0 && h('span', null, s(files, 'file'))),
    h('div', {class: 'haut'}, h('div', {class: 'verdict', role: 'radiogroup', 'aria-label': 'Decision'}, Object.entries(DECISIONS).map(([k, name]) => h('label', null,
      h('input', {type: 'radio', name: 'decision', value: k, checked: review.decision === k, disabled: S.occupe || (pr.mienne && k !== 'COMMENT'), 'data-cle': `decision-${k}`, onchange: () => {
        review.decision = k;
        plusTard();
        check();
      }}), icone('check', 11), name)))),
    h('div', {class: 'suite'},
      n > 0 && h('ul', {class: 'partants'}, review.comments.map(ligne)),
      review.brouillons.length > 0 && h('p', {class: 'muted'}, 'Drafts you have not added will not go out with the review.'),
      stop,
      refus && h('div', {class: 'note erreur', role: 'alert'}, refus),
      h('div', {class: 'redaction'}, area, h('div', null, h('span', {class: 'indice'}, `${TOUCHE}↵`), review.pending && save, bouton('Cancel', () => fenetre(false), {style: 'werk-btn-ghost', disabled: false, 'data-cle': 'fermer'}), send))));
}

async function envoyer() {
  if (S.occupe || obstacles().length) return;
  const {review, pr} = S.d;
  S.d.envoi = true;
  const r = await agir('envoyer', {final: review.final, decision: review.decision, head: pr.headRefOid, attendu: review.comments.map(c => ({id: c.id, body: c.body}))}, 'Review sent. The PR left the list.');
  if (S.d) S.d.envoi = false;
  if (!r?.envoyee) return;
  S.prs = S.prs.filter(p => cle(p) !== cle(pr));
  dessinerPrs();
  if (S.cle === cle(pr)) void ouvrir(pr);
}

/** Closes the window, and goes to one of its comments in the Comments tab. */
function voirCarte(id) {
  fenetre(false, false);
  if (S.onglet !== 'commentaires') aller('commentaires');
  [...document.querySelectorAll('.carte')].find(e => e.dataset.id === id)?.scrollIntoView({block: 'start'});
  if (!viser($('detail'), `modifier:${id}`)) viser($('detail'), `texte:${id}`);
}

const touchesRevue = e => {
  if (!S.fenetre || e.isComposing) return;
  if (e.key === 'Escape') fenetre(false);
  else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void envoyer();
  }
};
/** The keyboard goes past the window: it closes, rather than hide what comes next. */
const quitterRevue = e => S.fenetre && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && fenetre(false, false);
document.addEventListener('pointerdown', e => S.fenetre && !e.target.closest('.revue') && fenetre(false, false));

// --- Start ------------------------------------------------------------------------------------------------------------------

mod.onEvent((event, data) => {
  if (event === 'analyse' && data?.key === S.cle && S.d) void analyser(false);
  if (event === 'gens') void chargerGens({cache: true});
});
window.addEventListener('pagehide', () => void sauver());
$('detail').append(h('div', {class: 'werk-empty', style: 'height:60vh'}, 'Pick a review from the list.'));
dessinerListe();
void chargerGens({});
rpc('bots')
  .then(b => {
    S.bots = b;
    suivreBot();
  })
  .catch(e => dire(e.message, true));
rpc('liste', {cache: true}).then(({prs, moi, vue}) => {
  S.prs = prs;
  S.moi = moi;
  if (vue.filtre in FILTRES) S.filtre = vue.filtre;
  if (vue.groupe in GROUPES) S.groupe = vue.groupe;
  S.replies = new Set(vue.replies);
  S.choix = vue.choix ?? [];
  S.deux = !!vue.deux;
  dessinerListe();
}).catch(() => {}).then(charger);

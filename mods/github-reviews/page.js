/* global Regles */
const mod = window.n8nWerkMod;
const R = Regles;
const $ = id => document.getElementById(id);
const STATUTS = {encours: 'En cours', demandee: 'Demandées'};
const FILTRES = {tout: 'Toutes', ...STATUTS};
const GROUPES = {statut: 'Par statut', depot: 'Par projet'};
const DECISIONS = {COMMENT: 'Commentaire', REQUEST_CHANGES: 'Request changes', APPROVE: 'Approved'};
const ETATS = {APPROVED: ['Approuvée', 'good'], CHANGES_REQUESTED: ['Changements demandés', 'bad'], COMMENTED: ['Commentée', ''], DISMISSED: ['Écartée', ''], PENDING: ['En attente', 'warn']};

const S = {prs: [], groupe: 'statut', filtre: 'tout', replies: new Set(), cherche: '', chargement: false, erreur: '', cle: null, d: null, onglet: 'commentaires', vue: 'conversation', fichiers: null, occupe: false};

// --- Petits outils ---------------------------------------------------------------------------------------------------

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
const badge = (text, tone) => h('span', {class: `werk-badge${tone ? ` werk-badge-${tone}` : ''}`}, text);
const bouton = (text, onclick, {style = '', ...props} = {}) => h('button', {type: 'button', class: `werk-btn ${style}`, onclick, disabled: S.occupe, ...props}, text);
const s = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const quand = iso => {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  if (min < 1440) return `il y a ${Math.round(min / 60)} h`;
  if (min < 43200) return `il y a ${Math.round(min / 1440)} j`;
  return new Date(iso).toLocaleDateString('fr-FR', {day: 'numeric', month: 'short', year: 'numeric'});
};

/** Un bouton qui demande un second clic. */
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
  if (!r?.ok) throw new Error(r?.erreur ?? 'Pas de réponse du mod.');
  return r;
}

const images = new Map();
function image(el, url) {
  if (!images.has(url)) images.set(url, rpc('image', {url}).then(r => r.data));
  images.get(url).then(d => (el.src = d), () => {
    images.delete(url);
    if (!el.classList.contains('avatar')) el.replaceWith(lien(url, el.alt || "Voir l'image"));
  });
  return el;
}
const avatar = who => (who?.avatarUrl ? image(h('img', {class: 'avatar', alt: ''}), who.avatarUrl) : h('span', {class: 'avatar'}));

/** Le HTML rendu par GitHub, encore filtré : il vient de texte écrit par d'autres et la page peut écrire sur GitHub. */
function md(html) {
  const doc = new DOMParser().parseFromString(html ?? '', 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,form,link,meta,base,button,template').forEach(e => e.remove());
  for (const v of doc.querySelectorAll('video')) {
    const a = doc.createElement('a');
    a.href = v.getAttribute('src') ?? v.querySelector('source')?.getAttribute('src') ?? '';
    a.textContent = 'Voir la vidéo';
    v.replaceWith(a);
  }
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
  if (!out.textContent.trim() && !pics.length) out.append(h('span', {class: 'muted'}, 'Pas de description.'));
  for (const [e, url] of pics) image(e, url);
  return out;
}

/** Texte simple où seuls les `backticks` sont mis en forme. */
const simple = text => String(text ?? '').split(/(`[^`\n]+`)/).map(p => (/^`.+`$/.test(p) ? h('code', null, p.slice(1, -1)) : p));

function diff(patch, {fin, cible, fils = []} = {}) {
  let rows = R.lignes(patch);
  if (fin) rows = rows.slice(-fin);
  const kind = {'+': 'a', '-': 'd', '@': 'h', ' ': ''};
  const body = h('tbody');
  rows.forEach((l, i) => {
    body.append(h('tr', {class: `${kind[l.t]}${cible && i === rows.length - 1 ? ' cible' : ''}`}, h('td', {class: 'n'}, String(l.a)), h('td', {class: 'n'}, String(l.b)), h('td', {class: 's'}, l.t === '@' ? '' : l.t), h('td', null, l.s)));
    for (const f of fils) if (l.b !== '' && f.line === l.b) body.append(h('tr', {class: 'f'}, h('td', {colspan: 4}, fil(f, false))));
  });
  return h('div', {class: 'diff'}, h('table', null, body));
}

// --- Liste -------------------------------------------------------------------------------------------------------------

const cle = p => `${p.repo}#${p.number}`;

function carte(p) {
  return h('button', {type: 'button', class: 'pr', 'data-cle': cle(p), 'aria-current': String(S.cle === cle(p)), onclick: () => ouvrir(p)},
    h('b', null, p.title),
    h('small', null, `${S.groupe === 'depot' ? '' : `${p.repo.split('/')[1]} `}#${p.number}`, h('span', null, p.author), h('span', null, quand(p.updatedAt))),
    h('small', null,
      S.groupe === 'depot' && badge(STATUTS[p.status], p.status === 'encours' ? 'warn' : ''),
      p.comments > 0 && badge(s(p.comments, 'commentaire')),
      p.analysee && badge(p.analyseAJour ? 'Analysée' : 'Analyse ancienne'),
      h('span', {class: 'plus'}, `+${p.additions}`), h('span', {class: 'moins'}, `-${p.deletions}`)));
}

const garderVue = () => rpc('vue', {filtre: S.filtre, groupe: S.groupe, replies: [...S.replies]}).catch(() => {});

/** Un groupe repliable. Une recherche ouvre tous les groupes, sans changer ceux que l'utilisateur a repliés. */
function groupe(name, list) {
  return h('details', {class: 'groupe', open: !!S.cherche || !S.replies.has(name), ontoggle: e => {
    if (S.cherche || e.target.open !== S.replies.has(name)) return;
    if (e.target.open) S.replies.delete(name);
    else S.replies.add(name);
    garderVue();
  }}, h('summary', null, h('werk-icon', {name: 'chevron-right', size: '14'}), h('span', {class: 'grow'}, name), h('span', null, String(list.length))), list.map(carte));
}

function dessinerPrs() {
  const words = S.cherche.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = S.prs.filter(p => (S.filtre === 'tout' || p.status === S.filtre) && words.every(w => `${p.title} ${p.repo} #${p.number} ${p.author}`.toLowerCase().includes(w)));
  const groups = new Map(S.groupe === 'statut' ? Object.values(STATUTS).map(n => [n, []]) : []);
  const order = Object.keys(STATUTS);
  if (S.groupe === 'depot') kept.sort((a, b) => a.repo.localeCompare(b.repo) || order.indexOf(a.status) - order.indexOf(b.status));
  for (const p of kept) {
    const g = S.groupe === 'statut' ? STATUTS[p.status] : p.repo;
    groups.set(g, [...(groups.get(g) ?? []), p]);
  }
  const box = document.querySelector('.prs');
  const top = box.scrollTop;
  box.replaceChildren(
    ...(S.erreur ? [h('div', {class: 'note erreur'}, S.erreur)] : []),
    ...[...groups].filter(([, l]) => l.length).map(([name, l]) => groupe(name, l)),
    ...(kept.length ? [] : [h('div', {class: 'werk-empty'}, S.chargement ? 'Lecture de GitHub…' : S.prs.length ? 'Aucune review ne correspond.' : 'Aucune review pour le moment.')]),
  );
  box.scrollTop = top;
}

function dessinerListe() {
  const choix = (key, items, label) => h('select', {class: 'werk-select', 'aria-label': label, 'data-choix': key, onchange: e => {
    S[key] = e.target.value;
    garderVue();
    dessinerPrs();
  }}, Object.entries(items).map(([k, n]) => h('option', {value: k, selected: S[key] === k}, n)));
  $('liste').replaceChildren(
    h('div', {class: 'outils'},
      h('div', {class: 'row'}, h('h1', {class: 'grow'}, 'Reviews données'), bouton('Actualiser', () => charger(), {style: 'werk-btn-sm', id: 'actualiser'})),
      h('input', {class: 'werk-input', type: 'search', placeholder: 'Titre, dépôt, auteur, numéro', 'aria-label': 'Chercher une PR', value: S.cherche, oninput: e => ((S.cherche = e.target.value), dessinerPrs())}),
      h('div', {class: 'filtres'}, choix('filtre', FILTRES, 'Filtrer par statut'), choix('groupe', GROUPES, 'Regrouper'))),
    h('div', {class: 'prs'}));
  dessinerPrs();
}

/** Ne redessine que les PR : une saisie ou une liste déroulante ouverte survit à l'actualisation. */
async function charger() {
  const etat = on => {
    S.chargement = on;
    $('actualiser').disabled = on;
    $('actualiser').textContent = on ? 'Lecture…' : 'Actualiser';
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

// --- Une PR --------------------------------------------------------------------------------------------------------------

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
  $('detail').replaceChildren(h('div', {class: 'corps'}, h('p', {class: 'muted'}, `Lecture de ${key}…`)));
  try {
    const r = await rpc('pr', {repo: p.repo, number: p.number});
    if (S.cle !== key) return;
    S.d = r;
    if (!r.review.pending && !r.review.brouillons.length && !r.review.envoyees.length && S.onglet === 'commentaires') S.onglet = 'pr';
    dessiner();
    $('detail').scrollTop = 0;
  } catch (e) {
    if (S.cle === key) $('detail').replaceChildren(h('div', {class: 'corps'}, h('div', {class: 'note erreur'}, e.message), h('p', {style: 'margin-top:12px'}, bouton('Réessayer', () => ouvrir(p)))));
  }
}

function dessiner() {
  const {pr, review} = S.d;
  const count = review.comments.length + review.brouillons.length;
  const tabs = {pr: 'PR', analyse: 'Analyse', commentaires: `Commentaires${count ? ` (${count})` : ''}`};
  const [etat, ton] = pr.isDraft ? ['Draft', ''] : {OPEN: ['Ouverte', 'good'], MERGED: ['Mergée', ''], CLOSED: ['Fermée', 'bad']}[pr.state];
  const box = $('detail');
  const top = box.scrollTop;
  box.replaceChildren(
    h('div', {class: 'entete'},
      h('h2', null, pr.title, ' ', h('span', {class: 'muted'}, `#${pr.number}`)),
      h('div', {class: 'row'}, badge(etat, ton), h('span', {class: 'muted'}, `${pr.author?.login ?? 'ghost'} · ${pr.repo}`), lien(pr.url, 'Ouvrir sur GitHub'), h('span', {class: 'grow'}), bouton('Recharger', () => ouvrir(cible()), {style: 'werk-btn-sm'})),
      h('div', {class: 'onglets', role: 'tablist'}, Object.entries(tabs).map(([k, n]) => h('button', {type: 'button', class: 'onglet', role: 'tab', 'data-onglet': k, 'aria-selected': String(S.onglet === k), onclick: () => ((S.onglet = k), dessiner(), (box.scrollTop = 0))}, n)))),
    h('div', {class: 'corps', role: 'tabpanel'}, {pr: vuePr, analyse: vueAnalyse, commentaires: vueCommentaires}[S.onglet]()));
  box.scrollTop = top;
}

// --- Onglet PR, comme sur GitHub -----------------------------------------------------------------------------------------

const entete = (who, text, url, ...more) => h('header', null, avatar(who), h('b', null, who?.login ?? 'ghost'), h('span', {class: 'muted'}, text), ...more, h('span', {class: 'grow'}), url && lien(url, 'Lien'));

function fil(t, extrait = true) {
  const [first, ...rest] = t.comments.nodes;
  if (!first) return h('div');
  const inner = h('div', null,
    extrait && first.diffHunk && diff(first.diffHunk, {fin: 6}),
    [first, ...rest].map(c => h('div', {class: 'reponse'}, h('div', {class: 'row', style: 'margin-bottom:6px'}, avatar(c.author), h('b', null, c.author?.login ?? 'ghost'), h('span', {class: 'muted'}, quand(c.createdAt)), c.state === 'PENDING' && badge('En attente', 'warn'), lien(c.url, 'Lien')), md(c.bodyHTML))));
  const title = [h('span', {class: 'grow'}, `${t.path}${t.line ? `:${t.line}` : ''}`), t.isResolved && badge('Résolu', 'good'), t.isOutdated && badge('Ancien code')];
  return h('details', {class: 'fichier', style: 'margin:0', open: !t.isResolved}, h('summary', null, title), inner);
}

function vuePr() {
  const {pr} = S.d;
  const checks = pr.tip.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
  const vues = {conversation: 'Conversation', commits: `Commits ${pr.commits.totalCount}`, checks: `Checks ${checks.length}`, fichiers: `Files changed ${pr.changedFiles}`};
  return h('div', null,
    h('p', {class: 'muted', style: 'margin-bottom:12px'}, h('b', null, pr.author?.login ?? 'ghost'), ` : ${s(pr.commits.totalCount, 'commit')} de `, h('code', null, pr.headRefName), ' vers ', h('code', null, pr.baseRefName), ' · ', h('span', {class: 'plus'}, `+${pr.additions}`), ' ', h('span', {class: 'moins'}, `-${pr.deletions}`)),
    h('div', {class: 'werk-tabs'}, Object.entries(vues).map(([k, n]) => h('button', {type: 'button', class: `werk-tab${S.vue === k ? ' active' : ''}`, 'data-vue': k, 'aria-pressed': String(S.vue === k), onclick: () => ((S.vue = k), dessiner())}, n))),
    {conversation: () => conversation(pr, checks), commits: () => commits(pr), checks: () => controles(checks), fichiers: () => fichiers(pr)}[S.vue]());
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
      h('div', null, h('h3', null, 'Reviewers'), pr.latestReviews.nodes.length ? pr.latestReviews.nodes.map(r => h('div', {class: 'row', style: 'margin-bottom:4px'}, r.author?.login ?? 'ghost', badge(...ETATS[r.state]))) : h('span', {class: 'muted'}, 'Aucune review envoyée')),
      h('div', null, h('h3', null, 'Checks'), checks.length ? (bad ? badge(s(bad, 'échec'), 'bad') : badge('Aucun échec', 'good')) : h('span', {class: 'muted'}, 'Aucun check')),
      h('div', null, h('h3', null, 'Merge'), pr.mergeable === 'CONFLICTING' ? badge('Conflits', 'bad') : pr.mergeable === 'MERGEABLE' ? badge('Sans conflit', 'good') : h('span', {class: 'muted'}, 'Inconnu')),
      h('div', null, h('h3', null, 'Labels'), pr.labels.nodes.length ? h('div', {class: 'row'}, pr.labels.nodes.map(l => badge(l.name))) : h('span', {class: 'muted'}, 'Aucun'))));
}

const commits = pr => h('div', {class: 'bulle', style: 'margin-top:16px'}, [...pr.commits.nodes].reverse().map(({commit: c}) => h('div', {class: 'ligne'}, h('span', {class: 'grow'}, c.messageHeadline), h('span', {class: 'muted'}, `${c.author?.user?.login ?? c.author?.name ?? ''} · ${quand(c.committedDate)}`), lien(c.url, h('code', null, c.abbreviatedOid)))));

const echec = c => ['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(c.conclusion ?? c.state);
function controles(checks) {
  if (!checks.length) return h('div', {class: 'werk-empty'}, 'Aucun check sur le dernier commit.');
  const tone = c => (echec(c) ? ['Échec', 'bad'] : (c.conclusion ?? c.state) === 'SUCCESS' ? ['Réussi', 'good'] : ['SKIPPED', 'NEUTRAL', 'CANCELLED'].includes(c.conclusion) ? ['Ignoré', ''] : ['En cours', 'warn']);
  return h('div', {class: 'bulle', style: 'margin-top:16px'}, [...checks].sort((a, b) => echec(b) - echec(a)).map(c => h('div', {class: 'ligne'}, badge(...tone(c)), h('span', {class: 'grow'}, c.name ?? c.context), lien(c.detailsUrl ?? c.targetUrl, 'Détails'))));
}

function fichiers(pr) {
  const box = h('div', {style: 'margin-top:16px'});
  const st = (S.fichiers ??= {liste: [], page: 0, encours: false, erreur: ''});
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
    if (S.fichiers === st && S.vue === 'fichiers' && S.onglet === 'pr') draw();
  };
  // Un diff n'est dessiné qu'à l'approche de l'écran : une PR de 1 000 fichiers reste fluide.
  const eye = new IntersectionObserver(list => {
    for (const e of list) if (e.isIntersecting) {
      eye.unobserve(e.target);
      e.target.dispatchEvent(new Event('dessine'));
    }
  }, {root: $('detail'), rootMargin: '800px'});
  const one = f => {
    const big = f.additions + f.deletions > 600;
    const slot = h('div', {style: 'min-height:40px'});
    const fils = pr.reviewThreads.nodes.filter(t => t.path === f.path && t.line);
    slot.addEventListener('dessine', () => slot.replaceChildren(f.patch ? diff(f.patch, {fils}) : h('div', {class: 'werk-empty'}, h('span', null, 'GitHub ne donne pas le diff de ce fichier (binaire ou trop gros). ', lien(f.lien, 'Voir sur GitHub')))), {once: true});
    const el = h('details', {class: 'fichier', open: !big && f.status !== 'removed'},
      h('summary', null, h('span', {class: 'grow'}, f.avant ? `${f.avant} → ${f.path}` : f.path), fils.length > 0 && badge(s(fils.length, 'fil')), f.status === 'added' && badge('Nouveau', 'good'), f.status === 'removed' && badge('Supprimé', 'bad'), h('span', {class: 'plus'}, `+${f.additions}`), h('span', {class: 'moins'}, `-${f.deletions}`), lien(f.lien, 'Lien')), slot);
    eye.observe(slot);
    return el;
  };
  const draw = () => box.replaceChildren(...st.liste.map(one), ...(st.erreur ? [h('div', {class: 'note erreur'}, st.erreur)] : []), st.encours ? h('p', {class: 'muted'}, 'Lecture des fichiers…') : st.liste.length < pr.changedFiles && st.page < 30 ? bouton(`Charger la suite (${st.liste.length} sur ${pr.changedFiles})`, more) : '');
  if (st.page || st.encours) draw();
  else void more();
  return box;
}

// --- Onglet Analyse --------------------------------------------------------------------------------------------------------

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
  const lance = bouton(a.enCours ? 'Analyse en cours…' : c ? "Refaire l'analyse" : 'Analyser le code', () => analyser(true), {style: c && !old ? '' : 'werk-btn-primary', disabled: a.enCours, 'data-action': 'analyser'});
  return h('div', {class: 'lecture analyse'},
    h('div', {class: 'row'}, h('p', {class: 'muted grow'}, c ? `Analyse faite ${quand(c.at)}${c.coupe ? ', sur une partie du diff seulement (PR trop grosse)' : ''}.` : 'Claude lit le diff et explique ce que fait le code, côté produit puis côté technique.'), lance),
    old && h('div', {class: 'note alerte'}, 'La PR a de nouveaux commits depuis cette analyse.'),
    a.erreur && h('div', {class: 'note erreur'}, a.erreur),
    c && h('section', {class: 'bloc'}, h('h3', {class: 'section'}, 'Point de vue produit'), h('p', null, simple(c.produit.resume)), c.produit.changements.length > 0 && list(c.produit.changements), h('p', null, h('b', null, 'Impact : '), simple(c.produit.impact))),
    c && h('section', {class: 'bloc'}, h('h3', {class: 'section'}, 'Point de vue technique'), h('p', null, simple(c.technique.resume)),
      h('ol', null, c.technique.etapes.map(e => h('li', null, h('b', null, simple(e.titre)), h('div', null, simple(e.detail)), h('div', {class: 'muted'}, e.fichiers.map(f => h('div', null, h('code', null, f))))))),
      c.technique.attention.length > 0 && [h('h3', {class: 'section', style: 'font-size:13px;margin-top:8px'}, 'À relire de près'), list(c.technique.attention)]),
    a.adorno && h('section', {class: 'bloc'}, h('h3', {class: 'section'}, "Lecture d'adorno"), h('p', {class: 'muted'}, `Faite ${quand(a.adorno.at)}${a.adorno.aJour ? '' : ', sur un commit plus ancien'}.`),
      h('p', null, h('b', null, 'Contexte : '), simple(a.adorno.context)), h('p', null, h('b', null, 'But : '), simple(a.adorno.goal)),
      a.adorno.points.length > 0 && h('details', null, h('summary', {style: 'cursor:pointer'}, s(a.adorno.points.length, 'point retenu', 'points retenus')), h('ul', null, a.adorno.points.map(p => h('li', null, badge(p.blocking ? 'Bloquant' : 'Non bloquant', p.blocking ? 'bad' : ''), ' ', h('b', null, simple(p.title)), h('div', null, simple(p.detail)), p.file && lien(p.lien, h('code', null, `${p.file}${p.line ? `:${p.line}` : ''}`))))))),
    !c && !a.adorno && !a.enCours && h('div', {class: 'werk-empty'}, "Pas encore d'analyse pour cette PR."));
}

// --- Onglet Commentaires ---------------------------------------------------------------------------------------------------

let timer = 0;
function plusTard() {
  clearTimeout(timer);
  timer = setTimeout(sauver, 600);
}
/** Garde les textes en cours de saisie dans le mod, jamais sur GitHub. */
async function sauver() {
  if (!timer || !S.d) return;
  clearTimeout(timer);
  timer = 0;
  const {review} = S.d;
  await rpc('brouillon', {...cible(), edits: review.edits, final: review.final === review.origine ? null : review.final, decision: review.decision}).catch(e => dire(`Brouillon non gardé : ${e.message}`, true));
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
    if (S.cle === key) S.d.review = r.review;
    dire(done);
  } catch (e) {
    dire(e.message, true);
  }
  S.occupe = false;
  if (S.cle === key && S.d) dessiner();
  return r;
}

function etiquette(body) {
  const l = R.lire(body);
  if (!l.label) return badge('Sans préfixe', 'warn');
  return badge(`${l.label} (${l.blocking ? 'blocking' : 'non-blocking'})`, l.blocking ? 'bad' : 'warn');
}

/** genre : `attente` (dans ma review en attente), `brouillon` (préparé par adorno, pas sur GitHub), `envoye`. */
function carteCommentaire(c, genre) {
  const {review} = S.d;
  const id = genre === 'brouillon' ? `b${c.idx}` : c.id;
  const text = () => review.edits[id] ?? c.body;
  const tag = h('span', null, etiquette(text()));
  const state = h('span', {class: 'muted'});
  const actions = h('div', {class: 'row'});
  const alert = h('div');
  const area = h('textarea', {class: 'werk-textarea', 'aria-label': `Commentaire sur ${c.path}`, disabled: S.occupe, oninput: e => {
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
    tag.replaceChildren(c.reponse ? badge('Réponse') : etiquette(area.value));
    state.textContent = dirty ? 'Modifié, pas encore sur GitHub' : '';
    alert.replaceChildren(...(ok || genre === 'envoye' ? [] : [h('div', {class: 'note alerte row'}, h('span', {class: 'grow'}, 'Non bloquant : sa place est dans le texte final.'),
      bouton('Passer dans le texte final', () => versTexte(genre === 'brouillon' ? {brouillons: [c.idx]} : {ids: [c.id]}), {style: 'werk-btn-sm', disabled: S.occupe || dirty, title: dirty ? "Mets d'abord à jour le commentaire" : null}),
      bouton('Rendre bloquant', rendre, {style: 'werk-btn-sm'}))]));
    const off = S.occupe || !area.value.trim();
    if (genre === 'attente')
      actions.replaceChildren(
        c.valide && !dirty ? badge('Prêt, part avec la review', 'good') : bouton(dirty ? 'Mettre à jour et valider' : 'Valider', () => agir('commentaire', {id: c.id, base: c.body, body: area.value, valider: true}, 'Validé. Il partira avec la review.'), {style: 'werk-btn-primary', disabled: off || !ok, 'data-action': 'valider'}),
        bouton('Mettre à jour', () => agir('commentaire', {id: c.id, base: c.body, body: area.value}, 'Mis à jour dans ta review en attente.'), {disabled: off || !dirty}),
        confirmer('Supprimer', 'Confirmer la suppression', () => agir('supprimer', {id: c.id, base: c.body}, 'Commentaire supprimé.'), {style: 'werk-btn-danger'}), state);
    else if (genre === 'brouillon')
      actions.replaceChildren(
        bouton('Ajouter à la review', () => agir('ajouter', {brouillon: c.idx, body: area.value}, 'Ajouté à ta review en attente.'), {style: 'werk-btn-primary', disabled: off || !ok}),
        confirmer('Supprimer', 'Confirmer la suppression', () => agir('supprimer', {brouillon: c.idx}, 'Brouillon supprimé.'), {style: 'werk-btn-danger'}), state);
    else
      actions.replaceChildren(
        bouton('Mettre à jour', () => agir('commentaire', {id: c.id, base: c.body, body: area.value}, 'Commentaire modifié sur GitHub.'), {disabled: off || !dirty}),
        confirmer('Supprimer', 'Supprimer pour tout le monde', () => agir('supprimer', {id: c.id, base: c.body}, 'Commentaire supprimé de GitHub.'), {style: 'werk-btn-danger'}), state);
  }
  refresh();
  return h('article', {class: 'carte', 'data-genre': genre},
    h('header', null, tag, lien(c.fichier, `${c.path}${c.line ? `:${c.line}` : ''}`), c.outdated && badge('Ancien code'), h('span', {class: 'grow'}), c.url && lien(c.url, 'Voir le commentaire')),
    c.hunk && diff(c.hunk, {fin: 10, cible: true}),
    h('div', {class: 'saisie'}, alert, area, actions));
}

const versTexte = p => agir('versTexte', {...p, final: S.d.review.final}, 'Passé dans le texte final.');

function vueCommentaires() {
  const {review, pr} = S.d;
  const non = c => !c.reponse && !R.lire(c.body).blocking;
  const nonIds = review.comments.filter(c => non(c) && !(c.id in review.edits)).map(c => c.id);
  const nonIdx = review.brouillons.filter(c => non(c) && !(`b${c.idx}` in review.edits)).map(c => c.idx);
  const total = nonIds.length + nonIdx.length;
  const aValider = review.comments.filter(c => !c.valide && !non(c)).length;
  const open = pr.state === 'OPEN';
  return h('div', {class: 'lecture'},
    !open && h('div', {class: 'note'}, `Cette PR est ${pr.state === 'MERGED' ? 'mergée' : 'fermée'} : une review ne peut plus partir d'ici.`),
    total > 1 && h('div', {class: 'note alerte row'}, h('span', {class: 'grow'}, `${total} commentaires ne sont pas bloquants.`), confirmer('Tout passer dans le texte final', `Déplacer les ${total} commentaires`, () => versTexte({ids: nonIds, brouillons: nonIdx}), {style: 'werk-btn-sm', 'data-action': 'tout-passer'})),
    review.comments.length > 0 && [h('div', {class: 'row'}, h('h3', {class: 'section grow'}, 'Dans ta review en attente'), aValider > 1 && !modifie() && bouton('Tout valider', () => agir('toutValider', {}, 'Commentaires validés.'), {style: 'werk-btn-sm'}), lien(review.pending?.url, 'Voir sur GitHub')), review.comments.map(c => carteCommentaire(c, 'attente'))],
    review.brouillons.length > 0 && [h('h3', {class: 'section'}, 'Préparés par adorno, pas encore sur GitHub'), review.brouillons.map(c => carteCommentaire(c, 'brouillon'))],
    !review.comments.length && !review.brouillons.length && h('div', {class: 'werk-empty'}, 'Aucun commentaire à envoyer sur cette PR.'),
    open && vueFinale(),
    review.envoyees.length > 0 && [h('h3', {class: 'section', style: 'margin-top:16px'}, 'Déjà envoyé'), h('p', {class: 'muted'}, "Modifier ou supprimer un commentaire ici est visible tout de suite par l'auteur."),
      review.envoyees.map(v => [h('div', {class: 'row'}, badge(...(ETATS[v.state] ?? [v.state])), h('span', {class: 'muted'}, quand(v.at)), lien(v.url, 'Voir la review')), v.body && h('div', {class: 'note texte'}, v.body), v.comments.map(c => carteCommentaire(c, 'envoye'))])]);
}

function vueFinale() {
  const {review, pr} = S.d;
  const stop = h('div');
  const send = bouton('Envoyer la review', apercu, {style: 'werk-btn-primary', 'data-action': 'envoyer'});
  const save = bouton('Mettre à jour le texte', () => agir('texte', {final: review.final}, review.pending ? 'Texte mis à jour dans ta review en attente.' : 'Texte gardé dans Werk.'));
  const check = () => {
    const list = R.obstacles({comments: review.comments, decision: review.decision, final: review.final, mienne: pr.mienne, etat: pr.state});
    if (modifie()) list.push('Un commentaire modifié n\'est pas encore mis à jour.');
    stop.replaceChildren(...(list.length ? [h('div', {class: 'note'}, h('b', null, 'Avant d\'envoyer'), h('ul', {style: 'margin:4px 0 0;padding-left:18px'}, list.map(t => h('li', null, t))))] : []));
    send.disabled = S.occupe || list.length > 0;
    save.disabled = S.occupe || review.final === review.origine;
  };
  verifier = check;
  const area = h('textarea', {class: 'werk-textarea', id: 'final', disabled: S.occupe, oninput: e => ((review.final = e.target.value), plusTard(), check())});
  area.value = review.final;
  check();
  return h('section', {class: 'final'},
    h('label', {class: 'section', for: 'final'}, 'Texte final'), area,
    review.brouillons.length > 0 && h('p', {class: 'muted'}, "Les brouillons non ajoutés ne partiront pas avec la review."),
    h('fieldset', {class: 'choix'}, h('legend', {class: 'section', style: 'margin-bottom:8px'}, 'Décision'), Object.entries(DECISIONS).map(([k, n]) => h('label', null, h('input', {type: 'radio', name: 'decision', value: k, checked: review.decision === k, disabled: S.occupe || (pr.mienne && k !== 'COMMENT'), onchange: () => ((review.decision = k), plusTard(), check())}), n))),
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
  const go = bouton('Envoyer', async () => {
    close();
    const r = await agir('envoyer', {final: review.final, decision: review.decision, head: pr.headRefOid, attendu: review.comments.map(c => ({id: c.id, body: c.body}))}, 'Review envoyée.');
    if (r?.envoyee) {
      void charger();
      void ouvrir(cible());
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
    h('h2', {id: 'titre-envoi', class: 'section'}, `Envoyer la review de #${pr.number} ?`),
    h('p', null, `Décision : ${DECISIONS[review.decision]}. ${review.comments.length ? s(review.comments.length, 'commentaire') : 'Aucun commentaire'}. ${pr.author?.login ?? "L'auteur"} sera prévenu.`),
    h('div', {class: 'note texte'}, review.final.trim() || 'Sans texte final.'),
    h('div', {class: 'row', style: 'justify-content:flex-end'}, bouton('Annuler', close), go)));
  document.body.append(veil);
  go.focus();
}

// --- Départ ------------------------------------------------------------------------------------------------------------------

mod.onEvent((event, data) => {
  if (event === 'analyse' && data?.key === S.cle && S.d) void analyser(false);
});
window.addEventListener('pagehide', () => void sauver());
$('detail').append(h('div', {class: 'werk-empty', style: 'height:60vh'}, 'Choisis une review dans la liste.'));
dessinerListe();
rpc('liste', {cache: true}).then(({prs, vue}) => {
  S.prs = prs;
  if (vue.filtre in FILTRES) S.filtre = vue.filtre;
  if (vue.groupe in GROUPES) S.groupe = vue.groupe;
  S.replies = new Set(vue.replies);
  dessinerListe();
}).catch(() => {}).then(charger);

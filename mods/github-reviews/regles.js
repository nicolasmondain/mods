// The review rules, shared by the page (script) and by host.ts (import): a single version for both.
(root => {
  const LABELS = ['issue', 'todo', 'suggestion', 'question', 'nitpick', 'thought', 'chore', 'praise', 'note', 'typo', 'polish', 'quibble'];
  const PLAIN = /^\s*\**([a-z]+)\s*(?:\(([^)\n]*)\))?\**\s*:\**\s*/i;
  const BADGE = /^\s*\[?!\[([a-z]+)\s*\(([^)\]]*)\)\]\([^)]*\)(?:\]\([^)]*\))?\s*/i;

  /** Reads a conventional comment, written as text (`issue (blocking): …`) or as a pullpo badge. */
  function lire(body) {
    const source = String(body ?? '');
    const m = BADGE.exec(source) ?? PLAIN.exec(source);
    const label = m?.[1].toLowerCase();
    if (!m || !LABELS.includes(label)) return {label: null, blocking: false, texte: source.trim()};
    const deco = (m[2] ?? '').toLowerCase().split(',').map(d => d.trim());
    return {label, blocking: deco.includes('blocking') && !deco.includes('non-blocking'), texte: source.slice(m[0].length).trim()};
  }

  /** What the page shows of a comment: its text without the prefix, or all of it when the prefix holds more than a label and its decoration. A reply shows whole: its chip does not say what its prefix does. What goes out has to be seen. */
  const visible = (body, reponse) => (!reponse && /^\s*\**[a-z]+\s*(\(\s*(non-)?blocking\s*\))?\**\s*:/i.test(body) ? lire(body).texte : String(body ?? '').trim());

  const etiqueter = (body, label) => `${label} (blocking): ${lire(body).texte}`;

  /** A non-blocking point on one line, for the final text. */
  function concis(c) {
    const flat = lire(c.body).texte.replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim();
    let phrase = /^.{20,}?[.?!](?=\s|$)/.exec(flat)?.[0] ?? flat;
    if (phrase.length > 180) {
      phrase = phrase.slice(0, 177).replace(/\s+\S*$/, '');
      if ((phrase.match(/`/g) ?? []).length % 2) phrase += '`';
      phrase += '…';
    }
    const file = String(c.path).split('/').pop();
    return `- \`${file}${c.line ? `:${c.line}` : ''}\`: ${phrase}`;
  }

  /** Adds lines to the "Non-blocking:" list of the final text, created if it is missing. */
  function ajouterNonBloquants(final, lines) {
    const text = String(final ?? '').trimEnd();
    if (!lines.length) return text;
    const rows = text.split('\n');
    const head = rows.findIndex(r => /^non-blocking:\s*$/i.test(r.trim()));
    if (head < 0) return `${text}${text ? '\n\n' : ''}Non-blocking:\n${lines.join('\n')}`;
    let end = head + 1;
    while (end < rows.length && /^\s*- /.test(rows[end])) end++;
    rows.splice(end, 0, ...lines.filter(l => !rows.includes(l)));
    return rows.join('\n');
  }

  /** What stops the review from being sent. Empty: it can go out. `comments`: those of the pending review. `edits`: the words typed that GitHub does not have, by comment. */
  function obstacles({comments, decision, final, mienne, etat, edits = {}}) {
    const out = [];
    const own = comments.filter(c => !c.reponse);
    const non = own.filter(c => !lire(c.body).blocking).length;
    const blocking = own.length - non;
    const wait = comments.filter(c => !c.valide).length;
    if (etat && etat !== 'OPEN') out.push('The PR is no longer open.');
    if (non) out.push(`${non} non-blocking comment${non > 1 ? 's' : ''} to move to the final text, make blocking or delete.`);
    if (wait) out.push(`${wait} comment${wait > 1 ? 's' : ''} not marked as ready yet.`);
    if (!['COMMENT', 'REQUEST_CHANGES', 'APPROVE'].includes(decision)) out.push('Pick a decision.');
    if (decision === 'APPROVE' && blocking) out.push('You cannot approve with a blocking comment.');
    if (mienne && decision !== 'COMMENT') out.push('GitHub refuses this decision on your own PR.');
    if (!String(final ?? '').trim() && (decision === 'REQUEST_CHANGES' || (decision === 'COMMENT' && !comments.length))) out.push('The final text is empty.');
    if (Object.keys(edits).length) out.push('An edited comment is not on GitHub yet.');
    return out;
  }

  /** The lines of a patch, with their numbers before and after. */
  function lignes(patch) {
    const out = [];
    let a = 0;
    let b = 0;
    for (const row of String(patch ?? '').split('\n')) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
      if (h) {
        const cachees = Math.max(0, Number(h[2]) - (out.length ? b : 1)); // the lines of the file that the patch skips
        a = Number(h[1]);
        b = Number(h[2]);
        out.push({t: '@', a: '', b: '', s: row, cachees});
      } else if (row[0] === '+') out.push({t: '+', a: '', b: b++, s: row.slice(1)});
      else if (row[0] === '-') out.push({t: '-', a: a++, b: '', s: row.slice(1)});
      else if (row[0] !== '\\' && (row !== '' || out.length)) out.push({t: ' ', a: a++, b: b++, s: row.slice(1)});
    }
    return out;
  }

  /** The last rows of a piece of diff, under a bar that counts the lines above them. */
  function derniers(rows, n) {
    const out = rows.slice(-n);
    if (out.length === rows.length || out[0].t === '@') return out;
    const first = out.find(l => l.b !== '');
    return [{t: '@', a: '', b: '', s: '', cachees: (first ? first.b : out[0].a) - 1}, ...out];
  }

  /** The rows of a side by side diff, [before, after]: the removed lines face the added ones that follow them. */
  function paires(rows) {
    const out = [];
    let moins = [];
    let plus = [];
    const vider = () => {
      for (let i = 0; i < Math.max(moins.length, plus.length); i++) out.push([moins[i] ?? null, plus[i] ?? null]);
      moins = [];
      plus = [];
    };
    for (const l of rows) {
      if (l.t === '-') {
        if (plus.length) vider();
        moins.push(l);
      } else if (l.t === '+') plus.push(l);
      else {
        vider();
        out.push([l, l]);
      }
    }
    vider();
    return out;
  }

  /** What became of a check, in the words of `gh pr checks`: `fail`, `pending`, `pass` or `skipping`. */
  function resultat(c) {
    const r = c.conclusion ?? c.state;
    if (r === 'SUCCESS') return 'pass';
    if (['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(r)) return 'fail';
    return ['SKIPPED', 'NEUTRAL', 'CANCELLED', 'STALE'].includes(r) ? 'skipping' : 'pending';
  }

  /** "1 failing · 2 pending · 3 passing", without the empty parts. */
  function resume(checks) {
    const n = r => checks.filter(c => resultat(c) === r).length;
    return [[n('fail'), 'failing'], [n('pending'), 'pending'], [n('pass'), 'passing']].filter(([k]) => k).map(p => p.join(' ')).join(' · ');
  }

  /** How long a check took, or how long it has been running: `7s`, `6m`. */
  function duree(c, now = Date.now()) {
    if (!c.startedAt) return '';
    const sec = Math.max(0, Math.round(((c.completedAt ? Date.parse(c.completedAt) : now) - Date.parse(c.startedAt)) / 1000));
    return sec < 60 ? `${sec}s` : `${Math.round(sec / 60)}m`;
  }

  /** The piece of diff that ends at a given line of a file, like GitHub's `diffHunk`. */
  function morceau(diff, path, line, side = 'RIGHT') {
    const file = String(diff ?? '').split(/^(?=diff --git )/m).find(f => f.includes(`\n+++ b/${path}\n`) || f.includes(`\n--- a/${path}\n`));
    if (!file) return '';
    for (const hunk of file.split(/^(?=@@ )/m).slice(1)) {
      const rows = hunk.replace(/\n$/, '').split('\n');
      const at = lignes(rows.join('\n')).findIndex(l => l.t !== '@' && (side === 'LEFT' ? l.a : l.b) === line);
      if (at > 0) return rows.slice(0, at + 1).join('\n');
    }
    return '';
  }

  const plat = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  /** The squads, then the people, that match a text. In each, the ones with PRs in the list come first. */
  function suggestions(gens, prs, choix, texte) {
    const words = plat(texte).split(/\s+/).filter(Boolean);
    const count = new Map();
    for (const p of prs) count.set(p.author, (count.get(p.author) ?? 0) + 1);
    const total = logins => logins.reduce((n, l) => n + (count.get(l) ?? 0), 0);
    const known = new Set(gens.personnes.map(p => p.login));
    const outside = [...count.keys()].filter(l => !known.has(l)).map(login => ({login})); // bots, contributors of other organizations
    const match = list => list
      .filter(x => !choix.includes(x.id) && words.every(w => plat(`${x.nom} ${x.id}`).includes(w)))
      .sort((a, b) => !!b.prs - !!a.prs || a.nom.localeCompare(b.nom));
    return [
      ...match(gens.equipes.map(e => ({id: e.cle, nom: e.nom, prs: total(e.membres)}))),
      ...match([...gens.personnes, ...outside].map(p => ({id: p.login, nom: p.nom || p.login, prs: total([p.login])}))),
    ];
  }

  /** The authors kept by the chosen squads (`org/slug`) and people (`login`). null: no filter. */
  function auteurs(choix, gens) {
    if (!choix.length) return null;
    const squads = new Map(gens.equipes.map(e => [e.cle, e.membres]));
    return new Set(choix.flatMap(id => (id.includes('/') ? squads.get(id) ?? [] : id)));
  }

  /** How my review was requested: the badges of the row (`direct`, `equipe`), the tooltip of the team and the sentence of the header. null: no request for me. My teams are the requested squads I am in, and the one GitHub names. */
  function origine(demande, gens, moi) {
    if (!demande) return null;
    const {direct, nommee, cachee, equipes} = demande;
    const squads = new Set((gens?.equipes ?? []).filter(e => e.membres.includes(moi)).map(e => e.cle));
    const miennes = equipes.filter(e => squads.has(e.cle) && e.cle !== nommee?.cle).concat(nommee ?? []).sort((a, b) => a.nom.localeCompare(b.nom));
    const noms = miennes.length ? miennes.map(e => e.nom) : cachee ? ['a team'] : [];
    if (!direct && !noms.length) return null;
    return {
      direct: direct ? 'Direct' : '',
      equipe: noms.length ? `via ${noms[0]}${noms.length > 1 ? ` +${noms.length - 1}` : ''}` : '',
      infobulle: miennes.map(e => e.cle).join(', '),
      phrase: `Review requested ${[direct && 'from you directly', noms.length && `through ${noms.join(', ')}`].filter(Boolean).join(' and ')}`,
    };
  }

  /** The pull of the list: 64 px of pull refresh it, the strip stops at 96 px, a move past 8 px is a drag. */
  const TIRAGE = {seuil: 64, cap: 96, clic: 8};

  /** The height of the strip for a pull of `d` px: the list follows at half speed, from 0 to the cap. */
  const tirage = d => Math.max(0, Math.min(d / 2, TIRAGE.cap));

  /** The pull after a wheel scrolled `d` px on top of a pull of `tire` px: it adds up, from 0 to the pull that caps the strip. */
  const molette = (tire, d) => Math.max(0, Math.min(tire + d, TIRAGE.cap * 2));

  /** Releasing the pull refreshes the list once the pull reached the threshold. */
  const relache = d => d >= TIRAGE.seuil;

  /** A move of more than 8 px, on either axis, is a drag and not a click on the row under it. */
  const glisse = (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy)) > TIRAGE.clic;

  /** Whether this wheel stream may pull the list: its first event decides, and only at the top going up. null: no stream running. */
  const roue = (debut, top, deltaY) => debut ?? (top === 0 && deltaY < 0);

  /** The tone of each badge of a row: the origin is info, Analyzed good, Outdated analysis warn, Draft to send warn, To review none, the comment count neutral. */
  const TONS = {statut: statut => (statut === 'encours' ? 'warn' : ''), origine: 'info', commentaires: '', analyse: ajour => (ajour ? 'good' : 'warn')};

  /** Runs `action` once at a time: a call while it runs gets the same promise, and no second call. `enCours()` is that promise, or null. */
  const seul = action => {
    let enCours = null;
    const lancer = (...args) => (enCours ??= Promise.resolve().then(() => action(...args)).finally(() => (enCours = null)));
    lancer.enCours = () => enCours;
    return lancer;
  };

  root.Regles = {LABELS, lire, visible, etiqueter, concis, ajouterNonBloquants, obstacles, lignes, morceau, suggestions, auteurs, derniers, paires, resultat, resume, duree, origine, tirage, molette, relache, glisse, roue, TONS, seul};
})(globalThis);

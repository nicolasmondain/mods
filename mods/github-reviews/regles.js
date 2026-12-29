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

  /** What stops the review from being sent. Empty: it can go out. `comments`: those of the pending review. */
  function obstacles({comments, decision, final, mienne, etat}) {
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
        a = Number(h[1]);
        b = Number(h[2]);
        out.push({t: '@', a: '', b: '', s: row});
      } else if (row[0] === '+') out.push({t: '+', a: '', b: b++, s: row.slice(1)});
      else if (row[0] === '-') out.push({t: '-', a: a++, b: '', s: row.slice(1)});
      else if (row[0] !== '\\' && (row !== '' || out.length)) out.push({t: ' ', a: a++, b: b++, s: row.slice(1)});
    }
    return out;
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
      .filter(x => !choix.includes(x.id) && words.every(w => plat(`${x.nom} ${x.detail}`).includes(w)))
      .sort((a, b) => !!b.prs - !!a.prs || a.nom.localeCompare(b.nom));
    return [
      ...match(gens.equipes.map(e => ({id: e.cle, nom: e.nom, detail: e.cle, prs: total(e.membres)}))),
      ...match([...gens.personnes, ...outside].map(p => ({id: p.login, nom: p.nom || p.login, detail: p.login, prs: total([p.login])}))),
    ];
  }

  /** The authors kept by the chosen squads (`org/slug`) and people (`login`). null: no filter. */
  function auteurs(choix, gens) {
    if (!choix.length) return null;
    const squads = new Map(gens.equipes.map(e => [e.cle, e.membres]));
    return new Set(choix.flatMap(id => (id.includes('/') ? squads.get(id) ?? [] : id)));
  }

  root.Regles = {LABELS, lire, etiqueter, concis, ajouterNonBloquants, obstacles, lignes, morceau, suggestions, auteurs};
})(globalThis);

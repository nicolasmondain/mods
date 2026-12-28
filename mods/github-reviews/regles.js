// Les règles de review, partagées par la page (script) et par host.ts (import) : une seule version des deux côtés.
(root => {
  const LABELS = ['issue', 'todo', 'suggestion', 'question', 'nitpick', 'thought', 'chore', 'praise', 'note', 'typo', 'polish', 'quibble'];
  const PLAIN = /^\s*\**([a-z]+)\s*(?:\(([^)\n]*)\))?\**\s*:\**\s*/i;
  const BADGE = /^\s*\[?!\[([a-z]+)\s*\(([^)\]]*)\)\]\([^)]*\)(?:\]\([^)]*\))?\s*/i;

  /** Lit un conventional comment, écrit en texte (`issue (blocking): …`) ou en badge pullpo. */
  function lire(body) {
    const source = String(body ?? '');
    const m = BADGE.exec(source) ?? PLAIN.exec(source);
    const label = m?.[1].toLowerCase();
    if (!m || !LABELS.includes(label)) return {label: null, blocking: false, texte: source.trim()};
    const deco = (m[2] ?? '').toLowerCase().split(',').map(d => d.trim());
    return {label, blocking: deco.includes('blocking') && !deco.includes('non-blocking'), texte: source.slice(m[0].length).trim()};
  }

  const etiqueter = (body, label) => `${label} (blocking): ${lire(body).texte}`;

  /** Un point non bloquant en une ligne, pour le texte final. */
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

  /** Ajoute des lignes à la liste « Non-blocking: » du texte final, créée si elle manque. */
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

  /** Ce qui empêche l'envoi. Vide : la review peut partir. `comments` : ceux de la review en attente. */
  function obstacles({comments, decision, final, mienne, etat}) {
    const out = [];
    const own = comments.filter(c => !c.reponse);
    const non = own.filter(c => !lire(c.body).blocking).length;
    const blocking = own.length - non;
    const wait = comments.filter(c => !c.valide).length;
    if (etat && etat !== 'OPEN') out.push("La PR n'est plus ouverte.");
    if (non) out.push(`${non} commentaire${non > 1 ? 's' : ''} non bloquant${non > 1 ? 's' : ''} : à passer dans le texte final, à rendre bloquant ou à supprimer.`);
    if (wait) out.push(`${wait} commentaire${wait > 1 ? 's' : ''} pas encore validé${wait > 1 ? 's' : ''}.`);
    if (!['COMMENT', 'REQUEST_CHANGES', 'APPROVE'].includes(decision)) out.push('Choisis une décision.');
    if (decision === 'APPROVE' && blocking) out.push('Impossible d\'approuver avec un commentaire bloquant.');
    if (mienne && decision !== 'COMMENT') out.push('GitHub refuse cette décision sur ta propre PR.');
    if (!String(final ?? '').trim() && (decision === 'REQUEST_CHANGES' || (decision === 'COMMENT' && !comments.length))) out.push('Le texte final est vide.');
    return out;
  }

  /** Les lignes d'un patch, avec leurs numéros avant et après. */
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

  /** Le morceau de diff qui finit à une ligne donnée d'un fichier, comme le `diffHunk` de GitHub. */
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

  root.Regles = {LABELS, lire, etiqueter, concis, ajouterNonBloquants, obstacles, lignes, morceau};
})(globalThis);

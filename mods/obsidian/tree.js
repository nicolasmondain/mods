// The list of notes: those a filter keeps, and the rows of the tree. No DOM here, so that tests can run it.

/**
 * A folder or a note of the tree. Only folders have `open` and `count`.
 * @typedef {{path: string, name: string, level: number, position: number, size: number, open?: boolean, count?: number}} Row
 */

/** In the order of their letters, and of the numbers in them. */
export const byName = new Intl.Collator('en', {numeric: true}).compare;
export const fold = text => text.normalize().toLowerCase();

export const nameOf = path => path.slice(path.lastIndexOf('/') + 1, -3);

/** The notes whose path holds the text. For `#tag`: those with that tag or one below it, else with a tag that starts so. */
export function matching(notes, text) {
  const wanted = fold(text.trim());
  if (!wanted) return notes;
  if (!wanted.startsWith('#')) {
    // The folders at the top come first: `Archive/` is that one, not `Projects/Archive/`.
    const top = wanted.endsWith('/') ? notes.filter(({path}) => fold(path).startsWith(wanted)) : [];
    if (top.length) return top;
    // A folder is looked for from the start of its name: `Work/` isn't in `Homework/`.
    const start = wanted.endsWith('/') && !wanted.startsWith('/') ? '/' : '';
    return notes.filter(({path}) => `${start}${fold(path.slice(0, -3))}`.includes(`${start}${wanted}`));
  }
  const tag = wanted.slice(1);
  const whole = notes.some(({tags}) => tags.includes(tag));
  return notes.filter(({tags}) => tags.some(name => (whole ? `${name}/`.startsWith(`${tag}/`) : name.startsWith(tag))));
}

/**
 * The rows to show, from top to bottom: in each folder, its folders and then its notes.
 * @param {{path: string}[]} notes
 * @param {(folder: string) => boolean} isOpen
 * @returns {Row[]}
 */
export function rowsOf(notes, isOpen) {
  const newFolder = path => ({path, folders: new Map(), notes: [], count: 0});
  const root = newFolder('');
  for (const {path} of notes) {
    let folder = root;
    for (const name of path.split('/').slice(0, -1)) {
      if (!folder.folders.has(name)) folder.folders.set(name, newFolder(`${folder.path}${name}/`));
      folder = folder.folders.get(name);
      folder.count++;
    }
    folder.notes.push({path, name: nameOf(path)});
  }

  const rows = [];
  const add = ({folders, notes: files}, level) => {
    const size = folders.size + files.length;
    let position = 0;
    for (const [name, folder] of [...folders].sort(([a], [b]) => byName(a, b))) {
      const open = isOpen(folder.path);
      rows.push({path: folder.path, name, level, position: ++position, size, open, count: folder.count});
      if (open) add(folder, level + 1);
    }
    for (const file of files.sort((a, b) => byName(a.name, b.name))) rows.push({...file, level, position: ++position, size});
  };
  add(root, 1);
  return rows;
}

// What notes are grouped and colored by: their project, a folder, or their topic, a tag. No DOM here, so that tests can run it.
import {byName, fold} from './tree.js';

/** How many groups have a color of their own. */
export const NUMBERED = 12;

/** A number of things, in words. */
export const count = (number, one) => `${number.toLocaleString('en')} ${one}${number === 1 ? '' : 's'}`;
const add = (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1);
/** A tag held by more than this share of the notes says nothing of them. */
export const COMMON = 1 / 3;
/** How many things of a kind a card lists, and how many tags: they are short. */
const LISTED = 5;
export const TAGS = 6;
/** The first of these things, as `write` tells each, and how many more there are. */
export const firstOf = (items, write, most = LISTED) => [
  ...items.slice(0, most).map(item => write(item)),
  ...(items.length > most ? [`and ${(items.length - most).toLocaleString('en')} more`] : []),
];

/**
 * @typedef {{path: string, links: string[], tags: string[], repos: string[]}} Note
 *
 * The id of a group is what to type in the filter to see it alone: a folder, or `#tag`. It is empty for the notes left over.
 * `joins` gives the pairs of groups a note joins: its project and each one it links to, or each two of its topics. Its `path` is that of
 * the other note, if there is one: a project can be cited by its repository. `tell` says such joins in words. `heldBy` is the number of
 * notes that have the tag of a topic or one below it, those of a more precise topic included.
 * @typedef {{of(note: Note): string, name(id: string): string, joins(note: Note): {ids: string[], path?: string}[], tell(joins: {to?: string}[]): string, heldBy?(id: string): number}} Grouping
 */

/**
 * A project is a top folder, or a folder in it when most of its notes are deeper, as in `repos/<project>/`.
 * @param {Note[]} notes
 * @returns {Grouping}
 */
export function byProject(notes) {
  const all = new Map();
  const deeper = new Map();
  for (const {path} of notes) {
    const folders = path.split('/').slice(0, -1);
    if (folders.length) add(all, folders[0]);
    if (folders.length > 1) add(deeper, folders[0]);
  }
  const projectOf = path => {
    const [top, below] = path.split('/').slice(0, -1);
    if (!top) return '';
    return below && deeper.get(top) > all.get(top) / 2 ? `${top}/${below}/` : `${top}/`;
  };
  const name = id => (id ? id.split('/').at(-2) : 'Other notes');
  const named = new Map(notes.map(({path}) => projectOf(path)).map(id => [fold(name(id)), id]));

  return {
    name,
    of: ({path}) => projectOf(path),
    joins({path, links, repos}) {
      const own = projectOf(path);
      const joined = [...links.map(link => ({ids: [own, projectOf(link)], path: link})), ...repos.map(repo => ({ids: [own, named.get(repo)]}))];
      return joined.filter(({ids: [, other]}) => own && other && other !== own);
    },
    tell(joins) {
      const cited = joins.filter(({to}) => !to).length;
      const links = joins.length - cited;
      return [links && count(links, 'link'), cited && count(cited, 'citation')].filter(Boolean).join(' and ');
    },
  };
}

/**
 * The topic of a note is the least used of the most used tags: the most precise that still has a color.
 * @param {Note[]} notes
 * @returns {Grouping}
 */
export function byTopic(notes) {
  const uses = new Map();
  for (const {tags} of notes) for (const tag of tags) add(uses, tag);
  const top = new Set([...uses.keys()].sort((a, b) => uses.get(b) - uses.get(a) || byName(a, b)).slice(0, NUMBERED));
  const topicsOf = ({tags}) =>
    tags
      .filter(tag => top.has(tag))
      .sort((a, b) => uses.get(a) - uses.get(b) || byName(a, b))
      .map(tag => `#${tag}`);
  // As the filter does: `#work` keeps the notes that have `#work/alpha`.
  const held = new Map();
  const withParents = tag => tag.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));
  for (const {tags} of notes) for (const tag of new Set(tags.flatMap(withParents))) if (top.has(tag)) add(held, tag);

  return {
    name: id => id || 'Other notes',
    of: note => topicsOf(note)[0] ?? '',
    joins(note) {
      const topics = topicsOf(note);
      return topics.flatMap((topic, i) => topics.slice(i + 1).map(other => ({ids: [topic, other]})));
    },
    tell: joins => count(joins.length, 'shared note'),
    heldBy: id => held.get(id.slice(1)) ?? 0,
  };
}

/**
 * The kind of a note is the folder it is in, inside its project: `decisions`, `rules`.
 * @param {Grouping} projects
 * @returns {Pick<Grouping, 'of' | 'name'>}
 */
export function byKind(projects) {
  return {
    name: id => id.slice(1, -1) || 'Other notes',
    of(note) {
      const [folder] = note.path.slice(projects.of(note).length).split('/').slice(0, -1);
      return folder ? `/${folder}/` : '';
    },
  };
}

/** Every group with its number of notes, the largest first. The notes left over come last. */
export function groupsOf(notes, {of, name}) {
  const sizes = new Map();
  for (const note of notes) add(sizes, of(note));
  return Array.from(sizes, ([id, size]) => ({id, name: name(id), size})).sort((a, b) => Number(!a.id) - Number(!b.id) || b.size - a.size || byName(a.name, b.name));
}

/**
 * Gives a number to the largest groups, for their color. Those that had one keep it.
 * @param {{id: string}[]} groups The largest first.
 * @param {Map<string, number>} known
 */
export function numberGroups(groups, known) {
  const largest = groups
    .map(({id}) => id)
    .filter(Boolean)
    .slice(0, NUMBERED);
  for (const id of known.keys()) if (!largest.includes(id)) known.delete(id);
  const taken = new Set(known.values());
  const free = Array.from({length: NUMBERED}, (_, i) => i).filter(i => !taken.has(i));
  for (const id of largest.sort(byName)) if (!known.has(id)) known.set(id, free.shift());
}

/** Each pair of groups that notes join, and how they do. The most joined first. Two notes that link to each other are joined once. */
export function pairsOf(notes, {joins}) {
  const pairs = new Map();
  const linked = new Set();
  for (const note of notes) {
    for (const {ids, path} of joins(note)) {
      const both = path && [note.path, path].sort().join('\n');
      if (linked.has(both)) continue;
      if (both) linked.add(both);
      const sorted = ids.toSorted();
      const key = sorted.join('\n');
      if (!pairs.has(key)) pairs.set(key, {ids: sorted, joins: []});
      pairs.get(key).joins.push({from: note.path, to: path, group: ids[1]});
    }
  }
  return [...pairs.values()].sort((a, b) => b.joins.length - a.joins.length || byName(a.ids.join(), b.ids.join()));
}

/** What has each tag, for items with a `note`. The tags that most notes have are left out. */
export function holdersOf(items) {
  const holders = new Map();
  for (const item of items) {
    for (const tag of item.note.tags) {
      if (!holders.has(tag)) holders.set(tag, []);
      holders.get(tag).push(item);
    }
  }
  return new Map([...holders].filter(([, held]) => held.length <= items.length * COMMON));
}

// --- What the cards tell, the same in each view ---

/** A group: its notes, then the groups it is the most joined to. `pairs` are those of `pairsOf`. */
export function groupLines({id, size}, pairs, {name, tell, heldBy}) {
  const own = count(size, 'note');
  // By topic, a note is in the most precise of its topics only.
  const held = heldBy?.(id) ?? size;
  const others = pairs.filter(({ids}) => ids.includes(id));
  return [held > size ? `${own} here, ${held.toLocaleString('en')} with this tag` : own, ...firstOf(others, ({ids, joins}) => `${tell(joins)} with ${name(ids.find(other => other !== id))}`)];
}

/** A note: where it is, its number of links and its tags. */
export function noteLines(note, links, {projects, kinds}, ...more) {
  const kind = kinds.of(note);
  const where = [projects.name(projects.of(note)), kind && kinds.name(kind), ...more].filter(Boolean).join(', ');
  const tags = firstOf(note.tags, tag => `#${tag}`, TAGS);
  return [where, count(links, 'link'), tags.join(' ')].filter(Boolean);
}

// What the graph draws: its points and its lines. No DOM here, so that tests can run it.
import {groupsOf, pairsOf} from './groups.js';
import {nameOf} from './tree.js';

/**
 * A note has a `path`. A tag or a group has a `filter`: what to type to see its notes. `home` is the group a point is placed in. Its
 * color comes from its `note`, or from the `group` it stands for, of `size` notes. A hidden point only holds the end of a line.
 * @typedef {{id: string, name: string, home: string, slice: string, note?: {path: string, tags: string[]}, group?: string, size?: number, path?: string, filter?: string, hidden?: boolean, near: Set<Point>}} Point
 */

/** The group a point is colored by. It isn't kept on the point: the choice of colors changes while the points stay. */
export const groupOf = ({group, note}, coloring) => group ?? coloring.of(note);

function mostCommon(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
}

/**
 * @param {import('./groups.js').Note[]} notes
 * @param {{layout: string, tags: boolean, orphans: boolean}} display
 * @param {Record<'projects' | 'topics' | 'coloring', import('./groups.js').Grouping>} groupings
 * @returns {{points: Point[], lines: {source: Point, target: Point, kind: 'across' | 'link' | 'tag', count?: number}[], at: Map<string, Point>, homes: import('./groups.js').Grouping}} `at` gives the point of each note.
 */
export function pointsOf(notes, {layout, tags, orphans}, {projects, topics, coloring}) {
  const homes = {topics, overview: coloring}[layout] ?? projects;
  const isLinked = layout === 'links' || layout === 'force';
  const points = new Map();
  const lines = [];
  // The first character of an id keeps apart a note, a tag and a group of the same name.
  const point = (id, values) => {
    if (!points.has(id)) points.set(id, {id, slice: '', near: new Set(), ...values});
    return points.get(id);
  };
  const join = (source, target, kind, count) => {
    if (!source || !target || source === target || source.near.has(target)) return;
    source.near.add(target);
    target.near.add(source);
    lines.push({source, target, kind, count});
  };

  if (layout === 'overview') {
    for (const {id, name, size} of groupsOf(notes, homes)) point(`:${id}`, {name, filter: id, home: id, group: id, size});
    for (const {ids, joins} of pairsOf(notes, homes)) join(points.get(`:${ids[0]}`), points.get(`:${ids[1]}`), 'across', joins.length);
    return {points: [...points.values()], lines, at: new Map(notes.map(note => [note.path, points.get(`:${homes.of(note)}`)])), homes};
  }

  const slices = homes === projects ? topics : projects;
  for (const note of notes) point(`/${note.path}`, {note, path: note.path, name: nameOf(note.path), home: homes.of(note), slice: slices.of(note)});
  for (const note of notes) {
    const from = points.get(`/${note.path}`);
    const own = projects.of(note);
    for (const path of note.links) {
      const project = projects.of({path});
      join(from, points.get(`/${path}`), own && project && own !== project ? 'across' : 'link');
    }
    // A project cited by its repository has no note to join: the line goes to the middle of its notes.
    const cited = homes === projects ? projects.joins(note).filter(({path}) => !path) : [];
    for (const {ids: [, group]} of cited) join(from, point(`:${group}`, {name: projects.name(group), home: group, group, hidden: true}), 'across');
    if (tags && isLinked) for (const tag of note.tags) join(from, point(`#${tag}`, {name: `#${tag}`, filter: `#${tag}`, note: {path: '', tags: [tag]}}), 'tag');
  }
  // A tag goes with the project that uses it the most.
  for (const tag of points.values()) {
    if (tag.home !== undefined) continue;
    tag.home = mostCommon([...tag.near].map(({home}) => home));
    // There, it starts beside its notes too.
    if (layout === 'force') tag.slice = mostCommon([...tag.near].map(({slice}) => slice));
  }

  const drawn = [...points.values()].filter(({near}) => !isLinked || orphans || near.size);
  return {points: drawn, lines, at: new Map(drawn.filter(({path}) => path).map(note => [note.path, note])), homes};
}

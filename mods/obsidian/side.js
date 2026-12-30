// The lists beside the graph: what the colors mean, the latest writes, the links between projects.
import {el} from './dom.js';
import {css} from './theme.js';
import {nameOf} from './tree.js';
import {ago} from './writes.js';

export const noteLink = path => el('a', {href: '#', title: path, dataset: {note: path}}, nameOf(path));

/** Each group with its color. All but the notes left over are buttons, to filter by them. */
export const legendItems = (groups, {colorOf, filter}) =>
  groups.map(({id, name, size}) => {
    const dot = el('span', {className: 'dot'});
    dot.style.background = css(colorOf(id));
    const content = [dot, el('span', {className: 'name', title: name}, name), el('span', {className: 'count'}, size.toLocaleString('en'))];
    return el('li', {}, id ? el('button', {type: 'button', ariaPressed: filter === id, dataset: {filter: id}}, ...content) : el('div', {}, ...content));
  });

/** @param {Set<string>} fresh The paths of those just written. */
export const writeItems = (notes, {projectOf, fresh, now}) =>
  notes.map(note => el('li', {className: fresh.has(note.path) ? 'written' : ''}, noteLink(note.path), el('span', {}, [projectOf(note), ago(note.written, now)].filter(Boolean).join(', '))));

/** The properties of a note. Their values are HTML made by the host. */
export const propertyList = properties =>
  el('dl', {}, properties.flatMap(([name, values]) => [el('dt', {}, name), ...(values.length ? values : ['']).map(innerHTML => el('dd', {innerHTML}))]));

/** @param {Set<string>} opened The pairs whose notes are shown. */
export const pairItems = (pairs, groupName, opened) =>
  pairs.map(({ids, joins}) => {
    const pair = ids.join('\n');
    return el(
      'details',
      {open: opened.has(pair)},
      el('summary', {className: 'werk-fold', dataset: {pair}}, el('span', {className: 'name'}, ids.map(groupName).join(' and ')), el('span', {className: 'count'}, joins.length)),
      el('ul', {}, joins.map(({from, to, group}) => el('li', {}, noteLink(from), ' to ', to ? noteLink(to) : groupName(group)))),
    );
  });

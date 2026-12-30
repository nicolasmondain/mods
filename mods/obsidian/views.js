// The views of the graph: what makes each one, the choices it offers, by the name of their control on the page, and what a key does.
import {createArc} from './arc.js';
import {createBrain} from './brain.js';
import {createChord} from './chord.js';
import {createGraph} from './graph.js';
import {createMatrix} from './matrix.js';
import {createSankey} from './sankey.js';

const POINTS = ['dims', 'scale', 'lines'];
const LINKED = [...POINTS, 'tags', 'orphans', 'reach'];

export const VIEWS = {
  brain: {create: createBrain, offers: ['tint', 'tags', 'scale', 'lines', 'paused']},
  force: {create: createGraph, offers: [...LINKED, 'group']},
  chord: {create: createChord, offers: ['group', 'scale', 'lines']},
  matrix: {create: createMatrix, offers: ['group', 'tags', 'lines']},
  arc: {create: createArc, offers: ['group', 'tags', 'scale', 'lines']},
  sankey: {create: createSankey, offers: ['lines']},
  projects: {create: createGraph, offers: [...POINTS, 'by']},
  topics: {create: createGraph, offers: [...POINTS, 'by']},
  links: {create: createGraph, offers: [...LINKED, 'by']},
  overview: {create: createGraph, offers: [...POINTS, 'by']},
};

/** Shows one view at a time, and gives it back. Those made by the same function go on from one to the other. */
export function createSwitch(parent, actions) {
  let made;
  let view;
  return (notes, choices, look) => {
    const {create} = VIEWS[choices.layout];
    if (create !== made) {
      view?.remove();
      view = create(parent, actions);
      made = create;
    }
    view.show(notes, choices, look);
    return view;
  };
}

/**
 * The choices of the user, as the views read them.
 * @param {Record<string, string>} values Those of the form. A box that isn't checked has none.
 */
export function choicesFrom({view, dims, tags, orphans, reach, scale, lines, paused, ...groups}) {
  return {
    layout: view,
    flat: dims === '2',
    // Not all of them read best with the same groups: the brain, and the diagrams with the force-directed graph, have a choice of their own.
    by: groups[VIEWS[view].offers.find(name => name in groups)] ?? 'project',
    tags: tags !== undefined,
    orphans: orphans !== undefined,
    reach: Number(reach),
    scale: Number(scale),
    strength: Number(lines),
    motion: paused === undefined,
  };
}

/** Puts back in the form what was saved. A choice that didn't exist then keeps its first value. */
export function putBack(saved, inputs) {
  for (const input of inputs) {
    const value = saved[input.name];
    if (input.type === 'checkbox') input.checked = value !== undefined;
    else if (value !== undefined && input.type === 'radio') input.checked = value === input.value;
    else if (value !== undefined) input.value = value;
  }
}

/** As a drag of so many pixels: the view goes where the arrow points. */
const STEP = 60;
const MOVES = {ArrowLeft: [STEP, 0], ArrowRight: [-STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP]};
const ZOOMS = {'+': 1.25, '=': 1.25, '-': 0.8};

/** Does with a key what the pointer does. Tells whether this key does something. */
export function pressKey(view, {key, shiftKey}) {
  if (key in MOVES) view.move(...MOVES[key], shiftKey);
  else if (key in ZOOMS) view.zoom(ZOOMS[key]);
  else if (key === '0') view.fit();
  else return false;
  return true;
}

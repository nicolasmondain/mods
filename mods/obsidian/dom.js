// What the parts of the page build their elements with.

export const $ = id => document.getElementById(id);

/**
 * @param {string} tag
 * @param {Record<string, any>} props
 * @param {...(Node | string | (Node | string)[])} content A list can be longer than what a call can take.
 */
export function el(tag, {dataset, ...props}, ...content) {
  const element = Object.assign(document.createElement(tag), props);
  Object.assign(element.dataset, dataset);
  for (const part of content.flat()) element.append(part);
  return element;
}

/** Replaces what a part of the page holds. The focus goes back to the same link or button, else to the title, and nothing scrolls. */
export function fill(part, items) {
  const had = part.contains(document.activeElement) ? document.activeElement : part;
  part.replaceChildren(...items);
  if (had.isConnected) return;
  const isSame = other => other.href === had.href && JSON.stringify(other.dataset) === JSON.stringify(had.dataset);
  const again = [...part.querySelectorAll(had.tagName)].find(isSame) ?? part.querySelector('h1') ?? part;
  again.focus({preventScroll: true});
}

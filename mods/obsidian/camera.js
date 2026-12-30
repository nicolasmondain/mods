// The camera of the graph: what it looks at, from how far and at what angle. No DOM here, so that tests can run it.

/** @typedef {{x: number, y: number, z: number, distance: number, turn: number, tilt: number, round: number}} Camera `round` goes from 0, flat, to 1, in 3D. */

// Half of what it sees from top to bottom, for each unit of distance: 45 degrees in all.
const HALF_VIEW = Math.tan(Math.PI / 8);
/** What is closer than this share of the distance isn't drawn. */
export const NEAR = 0.02;
const MAX_TILT = 1.5;

export const between = (low, value, high) => Math.min(high, Math.max(low, value));

/** What it takes to go from the graph to a view of this size, in pixels. */
export function lensOf({x, y, z, distance, turn, tilt}, {width, height}) {
  const [sinTurn, cosTurn, sinTilt, cosTilt] = [Math.sin(turn), Math.cos(turn), Math.sin(tilt), Math.cos(tilt)];
  return {
    x,
    y,
    z,
    distance,
    width,
    height,
    focal: height / 2 / HALF_VIEW,
    right: [cosTurn, sinTurn, 0],
    down: [-sinTurn * cosTilt, cosTurn * cosTilt, -sinTilt],
    back: [-sinTurn * sinTilt, cosTurn * sinTilt, cosTilt],
  };
}

/** Where a point is in the view, how deep, and the pixels one unit takes there. Nothing when it is behind the camera. */
export function onScreen({x, y, z, distance, width, height, focal, right, down, back}, point) {
  const dx = point.x - x;
  const dy = point.y - y;
  const dz = point.z - z;
  const depth = distance - dx * back[0] - dy * back[1] - dz * back[2];
  if (depth < distance * NEAR) return undefined;
  const scale = focal / depth;
  return {
    x: width / 2 + (dx * right[0] + dy * right[1] + dz * right[2]) * scale,
    y: height / 2 + (dx * down[0] + dy * down[1] + dz * down[2]) * scale,
    depth,
    scale,
  };
}

/** Moves a camera by as many pixels, at the depth of what it looks at. */
function slide(camera, {distance, focal, right, down}, across, along) {
  const [i, j] = [(across * distance) / focal, (along * distance) / focal];
  return {...camera, x: camera.x + right[0] * i + down[0] * j, y: camera.y + right[1] * i + down[1] * j, z: camera.z + right[2] * i + down[2] * j};
}

export const pan = (camera, lens, dx, dy) => slide(camera, lens, -dx, -dy);

export const orbit = (camera, dx, dy) => ({...camera, turn: camera.turn + dx * 0.006, tilt: between(0, camera.tilt - dy * 0.006, MAX_TILT)});

/** Comes closer or goes further. What is under the pointer stays there. */
export function zoom(camera, lens, factor, {x, y}) {
  const distance = between(30, camera.distance * factor, 20_000);
  const share = 1 - distance / camera.distance;
  return {...slide(camera, lens, (x - lens.width / 2) * share, (y - lens.height / 2) * share), distance};
}

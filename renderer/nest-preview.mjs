import { edgeDrop, nestWorld } from './nest.mjs';

export function nestLift(at, height, scalePx) {
  if (!at) return 0;
  const base = Math.max(4, height * 0.006);
  const clearance = Math.max(0, Math.ceil(scalePx * 0.45) * 0.25 + 2 - base);
  return Math.max(at.y, clearance / scalePx);
}

export function paintNest(pad, at, point, scalePx) {
  pad.hidden = !at;
  if (!at) return;
  pad.style.left = point.x + 'px';
  pad.style.top = point.y + 'px';
  pad.style.width = Math.ceil(scalePx * 1.78) + 'px';
  pad.style.height = Math.ceil(scalePx * 0.45) + 'px';
}

export function mountNestPreview(pad, project) {
  const ghost = pad.ownerDocument.createElement('div');
  ghost.id = 'desktop-nest-preview';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.hidden = true;
  pad.insertAdjacentElement('afterend', ghost);
  return {
    hide() { ghost.hidden = true; },
    move(x, y, width, height, scalePx, bounds) {
      const at = nestWorld(edgeDrop(x, y, width, height, scalePx), bounds, height, scalePx);
      paintNest(ghost, at, at && project(at.x, nestLift(at, height, scalePx)), scalePx);
    },
  };
}

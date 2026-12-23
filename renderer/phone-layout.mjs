// Treat the telephone as a desktop prop, not as part of the cat's sprite.
// Reserve the expanded two-button stack above the phone even when closed.
// This prevents its click from moving the prop or covering the cat.
const EDGE = 12;
const GAP = 10;
export const PHONE_MENU_WIDTH = 96;
export const PHONE_MENU_SPACE = 75; // two 32px labels + 5px gap + 6px from phone
const clamp = (v, lo, hi) => Math.round(Math.max(lo, Math.min(Math.max(lo, hi), v)));
const intersects = (a, b) => a.left < b.right + GAP && a.right > b.left - GAP
  && a.top < b.bottom + GAP && a.bottom > b.top - GAP;

export function placeDesktopPhone({ width, height, phoneWidth, phoneHeight, cat, nest, previous }) {
  const halfExtra = Math.max(0, (Math.min(PHONE_MENU_WIDTH, width - EDGE * 2) - phoneWidth) / 2);
  const safeLeft = EDGE + halfExtra;
  const safeRight = width - phoneWidth - EDGE - halfExtra;
  const safeTop = EDGE + PHONE_MENU_SPACE;
  const safeBottom = height - phoneHeight - EDGE;
  const make = (x, y) => {
    const left = clamp(x, safeLeft, safeRight);
    const top = clamp(y, safeTop, safeBottom);
    return { left, top };
  };
  const cluster = p => ({
    left:p.left-halfExtra, top:p.top-PHONE_MENU_SPACE,
    right:p.left+phoneWidth+halfExtra, bottom:p.top+phoneHeight,
  });
  const blockers = [cat,nest].filter(Boolean);
  const fits = p => {
    const r = cluster(p);
    return r.left >= EDGE && r.right <= width-EDGE && r.top >= EDGE && r.bottom <= height-EDGE
      && !blockers.some(b=>intersects(r,b));
  };
  // Keep the previous spot while the cat roams, so users can reliably aim at
  // the phone. The caller resets it when the nest or viewport changes.
  if (previous && fits(previous)) return previous;
  const fallback = {left:width/2,right:width/2,top:height-90,bottom:height-EDGE};
  const anchor = nest || cat || fallback;
  const right = anchor.right + GAP + halfExtra;
  const left = anchor.left - GAP - phoneWidth - halfExtra;
  const y = anchor.bottom - phoneHeight - 4;
  const center = (anchor.left + anchor.right - phoneWidth)/2;
  const candidates = [
    make(right,y), make(left,y),
    make(right,anchor.top-PHONE_MENU_SPACE), make(left,anchor.top-PHONE_MENU_SPACE),
    make(center,anchor.top-GAP-phoneHeight),
    make(center,anchor.bottom+GAP+PHONE_MENU_SPACE),
    make(safeRight,safeBottom), make(safeLeft,safeBottom),
    make(safeRight,safeTop), make(safeLeft,safeTop),
  ];
  // A normal desktop always has room. Keep controls available even in a
  // deliberately tiny test viewport, rather than hiding the invitation.
  return candidates.find(fits) || make(safeRight,safeBottom);
}

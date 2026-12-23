// All passive overlays share one collision-free layout. Interactive areas
// and the rendered cat / props are reservations, never covered by a bubble.
const MARGIN = 8;
const GAP = 12; // room for the shadow and the speech tail
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const intersects = (a, b, gap = 0) =>
  a.left < b.right + gap && a.right > b.left - gap &&
  a.top < b.bottom + gap && a.bottom > b.top - gap;

export function placeBubbles(viewport, cat, obstacles, bubbles) {
  const occupied = [cat, ...obstacles].filter(r => r && r.right > r.left && r.bottom > r.top);
  const result = [];
  const cx = (cat.left + cat.right) / 2;
  const cy = (cat.top + cat.bottom) / 2;
  for (const bubble of bubbles) {
    const { width: w, height: h } = bubble;
    const maxX = viewport.width - MARGIN - w;
    const maxY = viewport.height - MARGIN - h;
    if (w <= 0 || h <= 0 || maxX < MARGIN || maxY < MARGIN) {
      result.push(null);
      continue;
    }
    const px = cx - w / 2;
    const py = cat.top - h - GAP;
    // Obstacle boundaries + preferred anchor + viewport edges are sufficient
    // to enumerate free rectangular placements without pixel scanning.
    const xs = new Set([MARGIN, maxX, clamp(px, MARGIN, maxX)]);
    const ys = new Set([MARGIN, maxY, clamp(py, MARGIN, maxY), clamp(cy - h / 2, MARGIN, maxY)]);
    for (const r of occupied) {
      xs.add(clamp(r.left - w - GAP, MARGIN, maxX));
      xs.add(clamp(r.right + GAP, MARGIN, maxX));
      ys.add(clamp(r.top - h - GAP, MARGIN, maxY));
      ys.add(clamp(r.bottom + GAP, MARGIN, maxY));
    }
    let best = null, cost = Infinity;
    for (const x of xs) for (const y of ys) {
      const box = {left:x, top:y, right:x+w, bottom:y+h};
      if (occupied.some(r => intersects(box, r, GAP))) continue;
      const score = Math.hypot(x - px, y - py);
      if (score < cost) { best = box; cost = score; }
    }
    result.push(best);
    if (best) occupied.push(best);
  }
  return result;
}

// A small horizontal reversal is a stroke. Vertical or wider travel starts a drag.
export function gesture(start, scale) {
  let extreme = 0, stroke = false, last = -Infinity;
  const limit = Math.max(14, 23 * scale);
  return (x, y, time) => {
    const dx = x - start.x, dy = y - start.y;
    if (Math.abs(dy) >= 6 || Math.abs(dx) >= limit) return 'drag';
    if (Math.abs(extreme) < 6 || (dx - extreme) * Math.sign(extreme) > 0) {
      if (Math.abs(dx) > Math.abs(extreme)) extreme = dx;
    }
    if (Math.abs(extreme) >= 6 && (extreme - dx) * Math.sign(extreme) >= 5) {
      extreme = dx;
      stroke = true;
      if (time - last >= 650) {
        last = time;
        return 'stroke';
      }
    }
    return stroke ? 'stroking' : 'pending';
  };
}

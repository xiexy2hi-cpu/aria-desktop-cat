const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));

export function edgeDrop(x, y, width, height, scalePx) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) return null;
  if (!(x >= 0 && x <= width && y >= 0 && y <= height)) return null;
  const zone = Math.min(84, scalePx * 1.5, Math.min(width, height) / 5);
  const choices = [
    [x, 'left', y / height], [width - x, 'right', y / height],
    [y, 'top', x / width], [height - y, 'bottom', x / width],
  ];
  const [distance, edge, position] = choices.reduce((a, b) => a[0] <= b[0] ? a : b);
  // A usual horizontal drag along the taskbar should not move the saved nest.
  const threshold = edge === 'bottom' ? Math.min(zone, 24) : zone;
  if (distance > threshold) return null;
  return { edge, position: Math.round(clamp(position) * 1000) / 1000 };
}

export function nestWorld(anchor, bounds, height, scalePx) {
  if (!anchor || !Number.isFinite(anchor.position)) return null;
  const t = clamp(anchor.position);
  const roof = Math.max(0, height / scalePx - 2.35);
  switch (anchor.edge) {
    case 'left': return { x: -bounds, y: (1 - t) * roof };
    case 'right': return { x: bounds, y: (1 - t) * roof };
    case 'top': return { x: (t * 2 - 1) * bounds, y: roof };
    case 'bottom': return { x: (t * 2 - 1) * bounds, y: 0 };
    default: return null;
  }
}


export function containsNestDrop({x,y}, box, ppu) {
  // The pointer holds Aria around the upper body, not down at its feet.
  return x >= box.left && x <= box.right && y >= box.top - ppu * .76 && y <= box.bottom + ppu * .12;
}

export function nestDrop(point, width, height, ppu, box) {
  const {x,y} = point;
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  if (box && containsNestDrop(point, box, ppu)) return {occupied:true};
  const anchor = edgeDrop(x, y, width, height, ppu);
  return anchor ? {anchor,occupied:true} : {occupied:false};
}

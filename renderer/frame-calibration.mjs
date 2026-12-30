// Artwork calibration, independent of animation timing and the rest of the cat.
// The third eating drawing has larger paws/head/torso than the other two.
// Uniformly scale it about the common foot line (y=940 on the 1024px canvas).
// A small left offset aligns the grounded front paws with the preceding pose.
export function frameDrawRect(name, size) {
  if (name !== 'eat_3') return [0, 0, size, size];
  const scale = 0.92;
  return [
    size * (0.5 * (1 - scale) - 16 / 1024),
    size * (940 / 1024) * (1 - scale),
    size * scale,
    size * scale,
  ];
}

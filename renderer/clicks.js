// Keep a candidate single tap until the second press, not the second release.
export function createClicks(emit, delay = 500) {
  let pending, timer, lastDouble, kind, firstTrusted;
  function cancel() {
    clearTimeout(timer);
    pending = lastDouble = kind = firstTrusted = null;
  }
  function flush() {
    const tap = pending;
    cancel();
    if (tap) emit('single', tap);
  }
  function nearby(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y) < 6;
  }
  return {
    cancel,
    down(p) {
      if (pending && p.time - pending.time <= delay && nearby(p, pending)) {
        clearTimeout(timer);
        firstTrusted = pending.trusted === true;
        pending = null;
        kind = 'double';
      } else {
        firstTrusted = null;
        if (pending) flush();
        kind = lastDouble && p.time - lastDouble.time < 320 && nearby(p, lastDouble)
          ? 'rapid' : 'single';
      }
      lastDouble = null;
    },
    up(p) {
      if (!kind) return;
      const action = p.held >= 0.65 ? 'single' : kind;
      const trusted = action === 'double' ? firstTrusted && p.trusted === true : p.trusted;
      firstTrusted = kind = null;
      if (action === 'single' && p.held < 0.65) {
        pending = p;
        timer = setTimeout(flush, delay);
      } else {
        if (action !== 'single') lastDouble = p;
        emit(action, {...p, trusted});
      }
    },
  };
}

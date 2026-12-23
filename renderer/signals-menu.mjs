export const signalLabels = new Map([
  ['miss-you', { tag: '贴贴', art: '♥ 贴贴', icon: '♥' }],
  ['cheer', { tag: '加油', art: '✦ 加油', icon: '✦' }],
  ['goodnight', { tag: '晚安', art: '☾ 晚安', icon: '☾' }],
]);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function placeSignalMenu(width, height, viewport, cat) {
  const margin = 8;
  const gap = 8;
  // Prefer above the cat. At the top edge, flip below it so all buttons stay visible.
  const above = cat.top - height - gap;
  return {
    x: clamp(cat.x - width / 2, margin, viewport.width - width - margin),
    y: clamp(above >= margin ? above : cat.bottom + gap, margin, viewport.height - height - margin),
  };
}

export function makeSignalMenu(document, onChoose, onSettings = () => {}) {
  const panel = document.createElement('div');
  panel.id = 'cat-signal-menu';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Aria 快捷操作');
  panel.hidden = true;
  let hitZone = null;
  function close() {
    panel.hidden = true;
    hitZone = null;
  }

  const signalButtons = [];
  for (const [id, signal] of signalLabels) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.signalChoice = id;
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = signal.icon;
    button.append(icon, signal.tag);
    panel.append(button);
    signalButtons.push(button);
    button.addEventListener('click', () => {
      if (panel.hidden || button.hidden) return;
      close();
      onChoose(id);
    });
  }

  const settings = document.createElement('button');
  settings.type = 'button';
  settings.dataset.settings = 'true';
  settings.setAttribute('aria-label', '设置');
  const gear = document.createElement('span');
  gear.setAttribute('aria-hidden', 'true');
  gear.textContent = '⚙';
  settings.append(gear, '设置');
  settings.addEventListener('click', () => {
    if (panel.hidden) return;
    close();
    onSettings();
  });
  panel.append(settings);

  document.body.append(panel);
  return {
    open(viewport, cat, { paired = true } = {}) {
      for (const b of signalButtons) b.hidden = !paired;
      panel.hidden = false;
      const width = panel.offsetWidth, height = panel.offsetHeight;
      const { x, y } = placeSignalMenu(width, height, viewport, cat);
      panel.style.left = x + 'px';
      panel.style.top = y + 'px';
      // Keep the transparent Electron window interactive across the small gap
      // between the clicked cat and the menu, without blocking the desktop elsewhere.
      hitZone = {
        left: Math.min(x, cat.left) - 5, right: Math.max(x + width, cat.right) + 5,
        top: Math.min(y, cat.top) - 5, bottom: Math.max(y + height, cat.bottom) + 5,
      };
    },
    close,
    isOpen: () => !panel.hidden,
    contains: target => !panel.hidden && panel.contains(target),
    inZone: (x, y) => !!hitZone && x >= hitZone.left && x <= hitZone.right &&
      y >= hitZone.top && y <= hitZone.bottom,
  };
}

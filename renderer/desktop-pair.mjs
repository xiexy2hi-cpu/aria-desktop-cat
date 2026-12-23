const MAX_INVITE_LENGTH = 2048;
const TEST_HINT_MS = 30_000;
const bound = (v, lo, hi) => Math.round(Math.max(lo, Math.min(Math.max(lo, hi), v)));

export function desktopInviteError(error) {
  const detail = String(error?.message || '');
  if (/过期|已使用/.test(detail)) return '这份邀请过期或用过啦，请 TA 再发一份。';
  if (/没找到配对码|格式不对/.test(detail)) return '没找到配对码。把 TA 发来的邀请整段贴过来试试。';
  if (/你已发出邀请/.test(detail)) return '你也发了邀请。先让 TA 接住你的吧。';
  if (/已经配对/.test(detail)) return '你已经有贴贴搭档啦。';
  if (/其他中继/.test(detail)) return '这份邀请比较特别，请到设置里确认后加入。';
  if (/正在准备/.test(detail)) return '我还在准备另一份邀请，等一下再试。';
  return '还没接住这份邀请，等一下再试试。';
}

export function makeDesktopPairControls({ doc, api, phone, onInvite, now = () => performance.now() }) {
  const group = doc.createElement('div');
  group.id = 'desktop-pair-controls';
  group.innerHTML = `
    <div id="desktop-pair-menu" data-part="menu" role="group" aria-label="贴贴邀请" hidden>
      <button type="button" data-part="invite" hidden>邀请 TA</button>
      <button type="button" data-part="open" aria-haspopup="dialog" hidden>我有邀请</button>
    </div>
    <form data-part="form" role="dialog" aria-labelledby="desktop-pair-heading" hidden>
      <label id="desktop-pair-heading" for="desktop-pair-text">TA 给你发邀请啦？</label>
      <textarea id="desktop-pair-text" aria-describedby="desktop-pair-help desktop-pair-status" data-part="input" rows="3" maxlength="2048" spellcheck="false" placeholder="把 TA 发来的邀请整段粘贴在这里"></textarea>
      <small id="desktop-pair-help">原样粘贴，不用删字。也可以只贴配对码。</small>
      <p id="desktop-pair-status" data-part="status" role="status" aria-live="polite"></p>
      <footer><button type="button" data-part="close">取消</button><button type="submit" data-part="submit">接住邀请</button></footer>
    </form>
    <button type="button" data-part="test" title="试贴不会扣次数" hidden>试着贴贴</button>`;
  doc.body.append(group);
  const find = (name) => group.querySelector(`[data-part="${name}"]`);
  const menu = find('menu'), invite = find('invite'), open = find('open');
  const form = find('form'), input = find('input'), status = find('status');
  const close = find('close'), submit = find('submit'), test = find('test');
  let paired, hintUntil = 0, joining = false, testing = false, anchor = null, visible = false, view = null;
  const setBusy = (value) => {
    joining = value;
    submit.disabled = close.disabled = value;
    input.readOnly = value;
  };
  const setMenu = (show, focus = false) => {
    if (menu.hidden !== !show) {
      menu.hidden = invite.hidden = open.hidden = !show;
      phone?.setAttribute('aria-expanded', String(show));
    }
    if (focus && !show && !phone?.hidden) phone?.focus({ preventScroll: true });
  };
  const hideForm = (focus = false) => {
    form.hidden = true;
    input.value = '';
    status.textContent = '';
    anchor = null;
    if (focus && !phone?.hidden) phone?.focus({ preventScroll: true });
  };
  const dismissMenu = () => {
    if (menu.hidden) return false;
    setMenu(false);
    return true;
  };
  const dismiss = (focus = false) => {
    if (!menu.hidden) { setMenu(false, focus); return true; }
    if (!form.hidden && !joining) { hideForm(focus); return true; }
    return false;
  };
  const setPairState = (value) => {
    if (typeof value?.paired !== 'boolean') return;
    if (paired === false && value.paired) hintUntil = now() + TEST_HINT_MS;
    paired = value.paired;
    if (paired) {
      setMenu(false);
      hideForm();
    } else {
      hintUntil = 0;
      testing = false;
    }
  };
  invite.addEventListener('click', () => {
    if (menu.hidden || invite.hidden || paired !== false || joining) return;
    setMenu(false);
    onInvite?.();
  });
  open.addEventListener('click', () => {
    if (menu.hidden || open.hidden || paired !== false || joining) return;
    anchor = view?.phoneBox || open.getBoundingClientRect();
    setMenu(false);
    form.hidden = false;
    if (view) placeForm(view);
    input.focus({ preventScroll: true });
  });
  close.addEventListener('click', () => { if (!joining) hideForm(true); });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !joining) {
      e.preventDefault();
      e.stopPropagation();
      hideForm(true);
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (paired !== false || form.hidden || joining || !api?.joinDesktopInvite) return;
    const raw = input.value;
    if (!raw.trim() || raw.length > MAX_INVITE_LENGTH) {
      status.textContent = '先贴上 TA 的完整邀请或配对码。';
      input.focus({ preventScroll: true });
      return;
    }
    setBusy(true);
    status.textContent = '我去找 TA…';
    try {
      const result = await api.joinDesktopInvite(raw);
      if (result?.paired !== true) throw new Error('还没配对成功，请重试');
      setPairState({ paired: true });
    } catch (error) {
      if (!form.hidden) {
        status.textContent = desktopInviteError(error);
      }
    } finally {
      setBusy(false);
    }
  });
  test.addEventListener('click', () => {
    if (test.hidden || paired !== true || testing || !api?.sendTestCuddle) return;
    testing = true;
    test.hidden = true;
    api.sendTestCuddle();
  });
  const onResult = (value) => {
    if (!value?.test || !testing || value.status === 'sending') return;
    testing = false;
    if (['received', 'test-used'].includes(value.status)) hintUntil = 0;
  };
  const place = (element, x, y, width, height) => {
    element.style.left = `${bound(x, 8, width - element.offsetWidth - 8)}px`;
    element.style.top = `${bound(y, 8, height - element.offsetHeight - 8)}px`;
  };
  const contains = (r, x, y) => r && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  const menuZone = () => {
    if (menu.hidden || !view?.phoneBox) return null;
    const a = menu.getBoundingClientRect(), b = view.phoneBox;
    // The 6px gap remains navigable in the transparent Electron window.
    return {left:Math.min(a.left,b.left)-3,right:Math.max(a.right,b.right)+3,
      top:Math.min(a.top,b.top)-3,bottom:Math.max(a.bottom,b.bottom)+3};
  };
  const placeMenu = ({phoneBox, width, height}) => {
    place(menu, phoneBox.left + (phoneBox.width - menu.offsetWidth) / 2,
      phoneBox.top - menu.offsetHeight - 6, width, height);
  };
  const placeForm = ({width,height}) => {
    const w=form.offsetWidth, h=form.offsetHeight;
    const center=anchor.left + (anchor.width-w)/2;
    // Prefer above the phone; use the free side if near an upper edge.
    const y=anchor.top-h-7;
    const candidates=[[center,y],[center,anchor.bottom+7],
      [anchor.right+7,anchor.top],[anchor.left-w-7,anchor.top]];
    const chosen=candidates.find(([x,y])=>x>=8 && x+w<=width-8 && y>=8 && y+h<=height-8);
    place(form,...(chosen||candidates[0]),width,height);
  };
  const toggleMenu = () => {
    if (!visible || paired !== false || !view?.phoneBox || joining) return;
    if (!form.hidden) { hideForm(true); return; }
    const show=menu.hidden;
    setMenu(show);
    if (show) placeMenu(view);
  };
  const includesTarget = (element,target) => Boolean(target && !element.hidden &&
    (element===target || element.contains?.(target)));
  const containsTarget = target => [menu,form,test].some(el=>includesTarget(el,target));
  const menuAt = (x,y,target) => !menu.hidden &&
    (contains(menuZone(),x,y) || includesTarget(menu,target) || (phone && includesTarget(phone,target)));
  const pointerMoved = (x,y,target) => {
    if (!menu.hidden && !menuAt(x,y,target)) dismissMenu();
  };
  const update = (nextView) => {
    view = nextView;
    const {phoneBox,catPoint,catVisible,width,height} = nextView;
    visible = catVisible;
    if (!visible || paired !== false || !phoneBox) {
      setMenu(false);
      if (!form.hidden) hideForm();
    } else if (!menu.hidden) {
      placeMenu(view);
    }
    if (!form.hidden && anchor && visible) placeForm(view);
    test.hidden = !visible || paired !== true || testing || now() >= hintUntil;
    if (!test.hidden && catPoint) {
      place(test, catPoint.x - test.offsetWidth / 2, catPoint.y - test.offsetHeight - 8, width, height);
    }
  };
  const hit = (x, y) => visible && (contains(menuZone(),x,y) || [form,test].some(el => {
    return !el.hidden && contains(el.getBoundingClientRect(),x,y);
  }));
  return { update, hit, setPairState, onResult, toggleMenu, pointerMoved, menuAt, containsTarget, dismissMenu, dismiss };
}

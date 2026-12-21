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

export function makeDesktopPairControls({ doc, api, now = () => performance.now() }) {
  const group = doc.createElement('div');
  group.id = 'desktop-pair-controls';
  group.innerHTML = `
    <button type="button" data-part="open" aria-haspopup="dialog" aria-expanded="false" hidden>我有邀请</button>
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
  const open = find('open'), form = find('form'), input = find('input'), status = find('status');
  const close = find('close'), submit = find('submit'), test = find('test');
  let paired, hintUntil = 0, joining = false, testing = false, anchor = null, visible = false;
  const setBusy = (value) => {
    joining = value;
    submit.disabled = close.disabled = value;
    input.readOnly = value;
  };
  const hideForm = (focus = false) => {
    form.hidden = true;
    input.value = '';
    status.textContent = '';
    anchor = null;
    open.setAttribute('aria-expanded', 'false');
    if (focus && !open.hidden) open.focus({ preventScroll: true });
  };
  const setPairState = (value) => {
    if (typeof value?.paired !== 'boolean') return;
    if (paired === false && value.paired) hintUntil = now() + TEST_HINT_MS;
    paired = value.paired;
    if (paired) {
      open.hidden = true;
      hideForm();
    } else {
      hintUntil = 0;
      testing = false;
    }
  };
  open.addEventListener('click', () => {
    if (open.hidden || paired !== false || joining) return;
    if (!form.hidden) { hideForm(); return; }
    anchor = open.getBoundingClientRect();
    form.hidden = false;
    open.setAttribute('aria-expanded', 'true');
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
  const update = ({ phoneBox, catPoint, catVisible, width, height }) => {
    visible = catVisible;
    open.hidden = !visible || paired !== false || !phoneBox;
    if (!open.hidden) {
      place(open, phoneBox.left + (phoneBox.width - open.offsetWidth) / 2,
        phoneBox.top - open.offsetHeight - 5, width, height);
    }
    if (!form.hidden && anchor && visible) {
      place(form, anchor.left + (anchor.width - form.offsetWidth) / 2,
        anchor.top - form.offsetHeight - 7, width, height);
    }
    if (!visible && !form.hidden && !joining) hideForm();
    test.hidden = !visible || paired !== true || testing || now() >= hintUntil;
    if (!test.hidden && catPoint) {
      place(test, catPoint.x - test.offsetWidth / 2, catPoint.y - test.offsetHeight - 8, width, height);
    }
  };
  const hit = (x, y) => visible && [open, form, test].some(el => {
    if (el.hidden) return false;
    const rect = el.getBoundingClientRect();
    return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  });
  return { update, hit, setPairState, onResult };
}

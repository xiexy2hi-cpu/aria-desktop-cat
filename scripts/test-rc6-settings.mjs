import assert from 'node:assert/strict';

// Run against the packaged application's real settings renderer on an
// isolated profile. Exercise the user's visible controls, not just state.
export async function verifyCompactSettings(c, until) {
  const read = () => c.eval(`(() => {
    const el=id=>document.getElementById(id);
    const visible=e=>!!(e && !e.closest('[hidden],details:not([open])') && e.getClientRects().length && getComputedStyle(e).visibility!=='hidden' && getComputedStyle(e).display!=='none');
    const more=el('moreSettings');
    return { version:state.version, autoStart:el('openAtLogin').checked,
      common:['openAtLogin','mute','show','hide'].every(id=>visible(el(id).closest('label')||el(id))),
      size:visible(document.querySelector('[data-scale]')), pair:visible(el('pairActions')),
      twoTabs:el('chooseInvite').textContent==='我要邀请'&&el('chooseJoin').textContent==='接受邀请',
      inviteOnly:[...el('invitePanel').querySelectorAll('button,input,textarea')].filter(visible).map(x=>x.id).join()==='createInvite',
      publicCode:visible(el('publicFreeCode'))&&visible(el('licenseCode'))&&visible(el('redeemCode'))&&el('licenseCode').value===''&&!el('licenseCode').hasAttribute('value')&&!el('copyFreeCode'),
      moreClosed:!!more&&!more.open,
      advancedHidden:!visible(el('relayUrl'))&&!visible(el('resetNest'))&&!visible(el('manualInvite')),
      hasNoHorizontalScroll:document.documentElement.scrollWidth<=innerWidth+1 };
  })()`);
  let latest;
  const initial = await until(async()=>{
    const s=latest=await read();return s.version && s.common && s.size && s.pair && s.moreClosed &&
      s.twoTabs && s.inviteOnly && s.publicCode && s.advancedHidden && s.hasNoHorizontalScroll && s;
  },'Initial settings are not compact and readable').catch(error=>{throw Error(error.message+' | '+JSON.stringify(latest))});
  assert.equal(initial.autoStart,true,'New isolated profile did not default to auto-start');

  await c.eval("document.getElementById('chooseJoin').click()");
  await until(()=>c.eval("!document.getElementById('joinPanel').hidden && document.getElementById('invitePanel').hidden && document.activeElement.id==='inviteIn'"),'Receive invite tab did not focus its only input');
  await c.eval("document.getElementById('chooseInvite').click()");

  // Visual evidence is captured separately from the single installed
  // normal package (no competing overlapping settings window).
  console.log('Compact settings initial layout validated:',JSON.stringify(initial));

  // Native login registration is explicitly disabled in isolated builds;
  // here we verify the persisted preference, not the Windows registry.
  await c.eval("document.getElementById('openAtLogin').click()");
  await until(()=>c.eval("state.openAtLogin===false && !document.getElementById('openAtLogin').checked"),'Explicit opt-out not reflected');
  await c.eval("document.getElementById('openAtLogin').click()");
  await until(()=>c.eval("state.openAtLogin===true && document.getElementById('openAtLogin').checked"),'Opt-in did not restore preference');

  await c.eval("document.querySelector('#moreSettings > summary').click()");
  await until(()=>c.eval("document.getElementById('moreSettings').open && document.getElementById('resetNest').getClientRects().length>0"),'Collapsed common advanced controls inaccessible');
  await until(()=>c.eval("!!document.getElementById('relayUrl').closest('details:not([open])')"),'Technical address appeared in common advanced settings');
  await c.eval("document.querySelector('#networkAdvanced > summary').click()");
  await until(()=>c.eval("document.getElementById('networkAdvanced').open && document.getElementById('relayUrl').getBoundingClientRect().height>0"),'Connection Diagnostics does not expose the expert relay override');
  await c.eval("document.querySelector('#networkAdvanced > summary').click(); document.querySelector('#moreSettings > summary').click()");
  console.log('Settings: defaults, direct controls, collapsed network diagnostics and opt-out toggle verified');
}

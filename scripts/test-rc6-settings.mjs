import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

// Run against the packaged application's real settings renderer on an
// isolated profile. Exercise the user's visible controls, not just state.
export async function verifyCompactSettings(c, until) {
  const read = () => c.eval(`(() => {
    const el=id=>document.getElementById(id);
    const visible=e=>!!(e && !e.closest('[hidden],details:not([open])') && e.getClientRects().length && getComputedStyle(e).visibility!=='hidden' && getComputedStyle(e).display!=='none');
    const more=el('moreSettings'), relay=el('relayAdvanced');
    return { version:state.version, autoStart:el('openAtLogin').checked,
      common:['openAtLogin','mute','show','hide'].every(id=>visible(el(id).closest('label')||el(id))),
      size:visible(document.querySelector('[data-scale]')), pair:visible(el('pairActions')),
      moreClosed:!!more&&!more.open, relayClosed:!!relay&&!relay.open,
      advancedHidden:!visible(el('relayUrl'))&&!visible(el('resetNest')),
      hasNoHorizontalScroll:document.documentElement.scrollWidth<=innerWidth+1 };
  })()`);
  let latest;
  const initial = await until(async()=>{
    const s=latest=await read();return s.version && s.common && s.size && s.pair && s.moreClosed &&
      s.relayClosed && s.advancedHidden && s.hasNoHorizontalScroll && s;
  },'Initial settings are not compact and readable').catch(error=>{throw Error(error.message+' | '+JSON.stringify(latest))});
  assert.equal(initial.autoStart,true,'New isolated profile did not default to auto-start');
  // The second-launched settings window is frontmost. Ask Chromium to
  // paint this viewport explicitly, even if the other full-screen pet overlaps it.
  await c.call('Page.bringToFront');
  const shot=await c.call('Page.captureScreenshot',{format:'png',fromSurface:false,captureBeyondViewport:false});
  writeFileSync('aria-settings-compact.png',Buffer.from(shot.data,'base64'));

  // Native login registration is explicitly disabled in isolated builds;
  // here we verify the persisted preference, not the Windows registry.
  await c.eval("document.getElementById('openAtLogin').click()");
  await until(()=>c.eval("state.openAtLogin===false && !document.getElementById('openAtLogin').checked"),'Explicit opt-out not reflected');
  await c.eval("document.getElementById('openAtLogin').click()");
  await until(()=>c.eval("state.openAtLogin===true && document.getElementById('openAtLogin').checked"),'Opt-in did not restore preference');

  await c.eval("document.querySelector('#moreSettings > summary').click()");
  await until(()=>c.eval("document.getElementById('moreSettings').open && document.getElementById('resetNest').getClientRects().length>0"),'Collapsed common advanced controls inaccessible');
  await c.eval("document.querySelector('#moreSettings > summary').click()");
  await c.eval("document.querySelector('#relayAdvanced > summary').click()");
  await until(()=>c.eval("document.getElementById('relayAdvanced').open && document.getElementById('relayUrl').getClientRects().length>0 && document.getElementById('licenseCode').getClientRects().length>0"),'Advanced relay or unlock controls inaccessible');
  await c.eval("document.querySelector('#relayAdvanced > summary').click()");
  console.log('Compact settings: defaults, common controls, both expandable sections and opt-out toggle verified');
}

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const load = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('three direct options retain their wire keys and send only after selection', async () => {
  const {makeSignalMenu} = await import('../renderer/signals-menu.mjs');
  class Element {
    constructor() { this.children = []; this.dataset = {}; this.style = {}; this.events = {}; this.offsetWidth = 168; this.offsetHeight = 44; }
    setAttribute() {}
    append(...nodes) { this.children.push(...nodes); }
    addEventListener(name, callback) { this.events[name] = callback; }
    contains(target) { return this === target || this.children.some(el => el?.contains?.(target)); }
  }
  const body = new Element();
  const sends = []; let opens=0;
  const menu = makeSignalMenu({body, createElement: () => new Element()}, id => sends.push(id), () => opens++);
  const panel = body.children[0];
  const open = () => menu.open({width: 400, height: 280}, {x:200, left:150, right:250,top:180,bottom:240});
  assert.equal(menu.isOpen(),false);
  panel.children[0].events.click();
  assert.deepEqual(sends,[]);
  open();
  assert.deepEqual(panel.children.slice(0,3).map(b=>[b.dataset.signalChoice,b.children[1]]),[['miss-you','贴贴'],['cheer','加油'],['goodnight','晚安']]);
  assert.equal(menu.inZone(200,175),true);
  assert.equal(menu.inZone(15,175),false);
  assert.equal(menu.contains(panel.children[0].children[0]),true);
  assert.deepEqual(sends,[]);
  for (const button of panel.children.slice(0,3)) {
    open(); button.events.click(); button.events.click();
    assert.equal(menu.isOpen(),false);
  }
  assert.deepEqual(sends,['miss-you','cheer','goodnight']);
  menu.open({width:400,height:280},{x:200,left:150,right:250,top:180,bottom:240},{paired:false});
  assert.ok(panel.children.slice(0,3).every(b=>b.hidden));
  panel.children[0].events.click();
  assert.deepEqual(sends,['miss-you','cheer','goodnight']);
  assert.equal(panel.children[3].dataset.settings,'true');
  panel.children[3].events.click(); panel.children[3].events.click();
  assert.equal(opens,1);
  assert.equal(menu.isOpen(),false);
  open();
  assert.ok(panel.children.slice(0,3).every(b=>!b.hidden));
});

test('menu fits near the screen edge and flips below a cat at the top', async () => {
  const {placeSignalMenu} = await import('../renderer/signals-menu.mjs');
  assert.deepEqual(placeSignalMenu(168,44,{width:480,height:320},{x:9,top:8,bottom:64}),{x:8,y:72});
  assert.deepEqual(placeSignalMenu(168,44,{width:480,height:320},{x:477,top:225,bottom:290}),{x:304,y:173});
});

test('send IPC still validates known signal IDs and the desktop main frame', () => {
  const source = load('main.js');
  const start = source.indexOf("ipcMain.on('send-cuddle-signal'");
  const snippet = source.slice(start,source.indexOf("ipcMain.on('confirm-cuddle-render'",start));
  let listener;
  const calls = [];
  const mainFrame = {}, desktop = {mainFrame}, settings = {};
  require('node:vm').runInNewContext(snippet,{
    ipcMain:{on:(_,fn)=>listener=fn}, win:{isDestroyed:()=>false,webContents:desktop},
    isSettingsSender:event=>event.sender===settings, CUDDLE_SIGNALS:new Map([['miss-you','贴贴']]),
    trySendCuddle:(...args)=>calls.push(args),
  });
  listener({sender:desktop,senderFrame:{}},'miss-you');
  listener({sender:desktop,senderFrame:mainFrame},'anything');
  listener({sender:{},senderFrame:mainFrame},'miss-you');
  assert.deepEqual(calls,[]);
  listener({sender:desktop,senderFrame:mainFrame},'miss-you');
  listener({sender:settings},'miss-you');
  assert.deepEqual(calls,[[false,'miss-you'],[false,'miss-you']]);
});
